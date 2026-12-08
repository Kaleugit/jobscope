// Short texts for one application, written on demand from the CV Maker: two
// LinkedIn messages, an application e-mail, and answers to the questions an
// application form asks. Same source of truth and voice as the resume: the
// profile (the resume plus "about you") and nothing else.

import type Anthropic from "@anthropic-ai/sdk";
import { createWithServerTools, fileBlock, textOf, WEB_FETCH_TOOL } from "./claude";
import { INVARIANTS, VOICE, profileSource } from "./cv-rules";
import { HUMAN_VOICE_RULE, humanVoiceProblems, stripDashes } from "./human-voice";

export const EXTRA_KINDS = ["linkedin-short", "linkedin-medium", "email", "answer"] as const;
export type ExtraKind = (typeof EXTRA_KINDS)[number];

export const extraSk = (applicationId: string, kind: ExtraKind, at = Date.now()) =>
  kind === "answer" ? `EXTRA#${applicationId}#answer#${at}` : `EXTRA#${applicationId}#${kind}`;

const SPECS: Record<ExtraKind, string> = {
  // The two LinkedIn texts follow the recruiter-outreach method in
  // https://preply.com/en/blog/message-recruiter-linkedin/: a personal note
  // with the connection request, then a tailored message once it is accepted.
  "linkedin-short": `TASK: the note sent WITH a LinkedIn connection request to the recruiter or hiring manager of this job. It is a first impression, not the pitch.

Structure, in this order:
1. A short professional greeting. Use the person's first name only if the posting names the recruiter or hiring manager; otherwise just "Hi,". Never invent a name.
2. A personal hook that shows this is not a mass message: something specific about this company or this role taken from the posting (the product, the problem the team is solving, a detail of the role). Never invent a mutual connection, a shared group, an event or an article: only what the posting or the source actually says.
3. The role he is applying to and one concrete reason he fits, taken from the source.

Limits: at most 190 characters, counted (the note must stay under 200). No "I hope this finds you well", no "thank you for connecting", no flattery, no request for a job.`,
  "linkedin-medium": `TASK: the message sent AFTER the recruiter or hiring manager of this job accepts the connection. Between 500 and 900 characters, in two or three short paragraphs.

Method:
1. Do not open with a generic "thank you for connecting". Open with the role and why this company: one specific detail from the posting.
2. Think about what this recruiter needs to fill this role (read the requirements in the posting) and show how he matches it: the one or two experiences from the source closest to what the job needs, with a concrete result when the source has one. Name things; do not list adjectives.
3. Say that his resume is attached as a PDF, and summarize in one sentence the part of it most relevant to this opening.
4. Close with one clear call to action: a short call or conversation about the role. Offer to send any further information. No pressure, no "I look forward to hearing from you" filler.

Keep it brief: no long paragraphs, no detail the role does not ask for.`,
  email: `TASK: an application e-mail for this job. First line "Subject: ..." with the role and his name, then a blank line, then the body: 120 to 180 words, a greeting, why this role, the closest experience from the source, what is attached (resume and cover letter), and a sign-off with his name and the contact data the source gives.`,
  answer: `TASK: answer the application form question below, in first person, as the candidate. Answer only from the source. When the source does not have what the question needs, write the part you can and add, at the end, a note in square brackets for the candidate saying what is missing, instead of inventing it. Match the length to the question: a yes/no or a number gets one line, an open question 60 to 150 words. Answer in the language of the question.`,
};

const RULES = `OUTPUT RULES. Return ONLY the text, ready to paste: no markdown, no headings, no quotes around it, no commentary before or after. Plain text with line breaks. No emoji. Write in the language of the posting unless the task says otherwise.`;

export interface ExtraInput {
  kind: ExtraKind;
  question?: string;
  company: string;
  role: string;
  skills: string[];
  jobUrl?: string;
  jobText?: string;
  /** What the person wrote about themselves ("about you"), when there is any. */
  aboutYou?: string;
  /** The uploaded resume, attached when there is one. */
  resumeFile?: { base64: string; mimeType: string };
  /** Gets the posting page when it had to be fetched, to keep it on the application. */
  onFetched?: (pages: string[]) => void;
  /** The cover letter already generated for this job, to stay consistent with it. */
  coverLetterText?: string;
}

export function buildExtraPrompt(input: ExtraInput): string {
  return [
    `You write a short text for a job application, on behalf of the candidate.`,
    INVARIANTS.split("\n").filter((line) => /^(1|2|3|6|7|8)\. /.test(line)).join("\n"),
    VOICE,
    SPECS[input.kind],
    RULES,
    HUMAN_VOICE_RULE,
    `TARGET: ${input.role} at ${input.company}.`,
    input.jobText
      ? `POSTING TEXT:\n${input.jobText.slice(0, 15_000)}`
      : input.jobUrl
        ? `POSTING URL (fetch it with the web_fetch tool if you need the details; call it with exactly {"url": "<the url>"}): ${input.jobUrl}`
        : "",
    `SKILLS THE POSTING ASKS FOR: ${input.skills.join(", ")}`,
    input.coverLetterText ? `COVER LETTER ALREADY WRITTEN FOR THIS JOB (stay consistent with it):\n${input.coverLetterText}` : "",
    profileSource(Boolean(input.resumeFile), input.aboutYou),
    input.kind === "answer" ? `QUESTION:\n${input.question ?? ""}` : "",
  ]
    .filter(Boolean)
    .join("\n\n---\n\n");
}

/** The voice rule is checked, not trusted: an em dash in prose becomes a comma. */
export function cleanExtra(text: string): string {
  return text
    .trim()
    .replace(/^```[a-z]*\n?|```$/g, "")
    .trim();
}

/** The voice rule is checked, not trusted: the final text never carries a dash. */
const finalText = (text: string) => stripDashes(cleanExtra(text)).trim();

/** The LinkedIn connection note must stay under this, counted. */
export const LINKEDIN_SHORT_LIMIT = 200;

export async function generateExtra(input: ExtraInput): Promise<string> {
  const content: Anthropic.ContentBlockParam[] = [];
  if (input.resumeFile) {
    content.push(await fileBlock(input.resumeFile.base64, input.resumeFile.mimeType));
  }
  content.push({ type: "text", text: buildExtraPrompt(input) });
  const ask = (messages: Anthropic.MessageParam[]) =>
    createWithServerTools("extra-generate", {
      max_tokens: 4_000,
      output_config: { effort: "low" },
      ...(!input.jobText && input.jobUrl ? { tools: [WEB_FETCH_TOOL] } : {}),
      messages,
    }, { onFetched: input.onFetched });
  const first: Anthropic.MessageParam[] = [{ role: "user", content }];
  const draft = cleanExtra(textOf(await ask(first)));
  // Dashes, AI phrases and the note's length are checked in code. Any problem
  // gets one rewrite with the exact list; a dash left after it is removed.
  const problems = humanVoiceProblems(draft);
  if (input.kind === "linkedin-short" && draft.length > LINKEDIN_SHORT_LIMIT) {
    problems.push(`it has ${draft.length} characters; the limit is 190.`);
  }
  let text = draft;
  if (problems.length > 0) {
    console.log(JSON.stringify({ msg: "extra_rewrite", kind: input.kind, problems }));
    text = cleanExtra(
      textOf(
        await ask([
          ...first,
          { role: "assistant", content: draft },
          {
            role: "user",
            content: `Rewrite it. Problems found:\n- ${problems.join("\n- ")}\nReturn only the corrected text.`,
          },
        ])
      )
    );
  }
  text = finalText(text);
  if (!text) throw new Error("the model returned an empty text");
  return text;
}
