// LLM calls of the app side, on Claude (Haiku by default, see claude.ts).
// With a URL, the web fetch tool reads the posting itself.

import type Anthropic from "@anthropic-ai/sdk";
import { MODEL, WEB_FETCH_TOOL, assertAnswered, createMessage, createWithServerTools, fileBlock, logUsage, textOf } from "./claude";

export interface JobInfo {
  company: string;
  role: string;
  skills: string[];
  /** The posting page as fetched, when it was fetched: kept on the application. */
  pageText?: string;
}

const RULES = `You are a recruiting analyst. Extract from the job posting:
- "company": the hiring company name
- "role": the job title
- "skills": technical and professional skills required (tools, languages, frameworks, cloud services, methodologies). Normalize names (e.g. "ReactJS" -> "React", "Amazon Web Services" -> "AWS"). Maximum 25, most important first.

Return ONLY a JSON object like {"company": "...", "role": "...", "skills": ["...", "..."]} with no markdown fences and no commentary. If the page is not a job posting or cannot be read, return {"error": "<short reason>"}.`;

function parseJobInfo(text: string): JobInfo {
  const cleaned = text.replace(/```(?:json)?/g, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`LLM returned no JSON: ${cleaned.slice(0, 200)}`);

  const parsed = JSON.parse(match[0]) as {
    company?: unknown;
    role?: unknown;
    skills?: unknown;
    error?: unknown;
  };

  if (typeof parsed.error === "string") {
    throw new Error(`LLM could not extract job info: ${parsed.error}`);
  }

  const company = typeof parsed.company === "string" ? parsed.company.trim() : "";
  const role = typeof parsed.role === "string" ? parsed.role.trim() : "";
  if (!company || !role) {
    throw new Error("LLM response missing company or role");
  }

  const skills = Array.isArray(parsed.skills)
    ? parsed.skills
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 25)
    : [];

  return { company, role, skills };
}

export interface ResumeProfile {
  name?: string;
  title?: string;
  location?: string;
  skills: string[];
  /** Screening summary for discovery scoring: no name, no contact data. */
  adherence?: string;
}

const RESUME_RULES = `You are a technical recruiter reading a resume. Extract:
- "name": the candidate's full name
- "title": their current or most recent job title
- "location": where the candidate is based, as "City, Country" (or the closest available, e.g. just the country). Omit if the resume does not say.
- "skills": technical and professional skills the candidate actually has (tools, languages, frameworks, cloud services, methodologies). Normalize names (e.g. "ReactJS" -> "React", "Amazon Web Services" -> "AWS"). Maximum 40, most relevant first.
- "summary": 120 to 200 words, in English, describing the candidate for someone screening job postings on their behalf: total years of experience, the roles held, the kind of work actually done and decided (architecture, ownership, client contact, AI use), domains, main stack, and seniority. Only what the resume says. No name, no contact data, no employer-confidential details.

Return ONLY a JSON object like {"name": "...", "title": "...", "location": "...", "skills": ["...", "..."], "summary": "..."} with no markdown fences and no commentary. If the document is not a resume, return {"error": "<short reason>"}.`;

export async function extractResumeProfile(
  fileBase64: string,
  mimeType: string,
  fileName?: string
): Promise<ResumeProfile> {
  const message = await createMessage({
    model: MODEL,
    max_tokens: 4_000,
    output_config: { effort: "low" },
    messages: [
      {
        role: "user",
        content: [await fileBlock(fileBase64, mimeType, fileName), { type: "text", text: RESUME_RULES }],
      },
    ],
  });
  logUsage("resume-extract", message);
  assertAnswered(message);
  const text = textOf(message);

  const cleaned = text.replace(/```(?:json)?/g, "").trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`LLM returned no JSON: ${cleaned.slice(0, 200)}`);

  const parsed = JSON.parse(match[0]) as Record<string, unknown>;
  if (typeof parsed.error === "string") {
    throw new Error(`LLM could not read the resume: ${parsed.error}`);
  }

  const skills = Array.isArray(parsed.skills)
    ? parsed.skills
        .filter((s): s is string => typeof s === "string" && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 40)
    : [];

  if (skills.length === 0) {
    throw new Error("LLM response had no skills");
  }

  return {
    name: typeof parsed.name === "string" ? parsed.name.trim() : undefined,
    title: typeof parsed.title === "string" ? parsed.title.trim() : undefined,
    location:
      typeof parsed.location === "string" ? parsed.location.trim() : undefined,
    skills,
    adherence: typeof parsed.summary === "string" && parsed.summary.trim() ? parsed.summary.trim() : undefined,
  };
}

export interface GeneratedDocs {
  lang: string;
  recipient?: string;
  resumeBodyHtml: string;
  coverLetterBodyHtml: string;
  coverLetterText: string;
  angle?: string;
  cut?: string[];
  keywordsCovered?: string[];
  gapsHeLacks?: string[];
  gapsNoRoom?: string[];
}

/**
 * One generation attempt. `feedback` carries the reason a previous attempt was
 * rejected (an em dash in prose, or content that overflowed the page), so the
 * model corrects instead of rolling the dice again.
 */
export async function generateDocs(
  prompt: string,
  feedback?: string,
  sourceFile?: { base64: string; mimeType: string },
  options: { fetchUrl?: boolean; withLetter?: boolean; onFetched?: (pages: string[]) => void } = {}
): Promise<GeneratedDocs> {
  const content: Anthropic.ContentBlockParam[] = [];
  if (sourceFile) content.push(await fileBlock(sourceFile.base64, sourceFile.mimeType));
  content.push({ type: "text", text: feedback ? `${prompt}\n\n---\n\n${feedback}` : prompt });

  const message = await createWithServerTools("docs-generate", {
    // 16k ran out twice on 2026-12-08 at medium effort: more room, lower effort.
    max_tokens: 32_000,
    output_config: { effort: "low" },
    ...(options.fetchUrl ? { tools: [WEB_FETCH_TOOL] } : {}),
    messages: [{ role: "user", content }],
  }, { onFetched: options.onFetched });
  const text = textOf(message);

  const match = text.replace(/```(?:json)?/g, "").trim().match(/\{[\s\S]*\}/);
  if (!match) throw new Error(`LLM returned no JSON: ${text.slice(0, 200)}`);

  const parsed = JSON.parse(match[0]) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const arr = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "")
      : [];

  const resumeBodyHtml = str(parsed.resumeBodyHtml);
  const coverLetterBodyHtml = str(parsed.coverLetterBodyHtml);
  const withLetter = options.withLetter !== false;
  if (!resumeBodyHtml || (withLetter && !coverLetterBodyHtml)) {
    throw new Error("LLM response missing one of the document fragments");
  }

  return {
    lang: str(parsed.lang) || "en",
    recipient: str(parsed.recipient) || undefined,
    resumeBodyHtml,
    coverLetterBodyHtml: withLetter ? coverLetterBodyHtml : "",
    coverLetterText: withLetter ? str(parsed.coverLetterText) : "",
    angle: str(parsed.angle) || undefined,
    cut: arr(parsed.cut),
    keywordsCovered: arr(parsed.keywordsCovered),
    gapsHeLacks: arr(parsed.gapsHeLacks),
    gapsNoRoom: arr(parsed.gapsNoRoom),
  };
}

export async function extractJobInfo(input: {
  url?: string;
  jdText?: string;
}): Promise<JobInfo> {
  if (!input.url && !input.jdText) {
    throw new Error("extractJobInfo needs a url or jdText");
  }

  // Text already in hand (a job sent from Discovery) beats fetching the page:
  // no tool, no failed fetch, a fraction of the tokens.
  const fetchPage = !input.jdText?.trim();
  const prompt = fetchPage
    ?`${RULES}\n\nJob posting URL (fetch it with the web_fetch tool; call it with exactly {"url": "<the url>"}): ${input.url}`
    : `${RULES}\n\nJob description:\n${input.jdText!.slice(0, 20_000)}`;

  const pages: string[] = [];
  const message = await createWithServerTools("job-extract", {
    max_tokens: 4_000,
    output_config: { effort: "low" },
    ...(fetchPage ? { tools: [WEB_FETCH_TOOL] } : {}),
    messages: [{ role: "user", content: prompt }],
  }, { onFetched: (found) => pages.push(...found) });
  const text = textOf(message);

  const info = parseJobInfo(text);
  const pageText = pages.join("\n\n").trim();
  return pageText ? { ...info, pageText } : info;
}
