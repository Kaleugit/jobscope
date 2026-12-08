import type { SQSBatchResponse, SQSEvent } from "aws-lambda";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import {
  ddb,
  PROFILE_SK,
  TABLE_NAME,
  userPk,
  type Application,
  type ExtraItem,
  type GeneratedDocsItem,
  type Market,
  type Profile,
  type AboutYou,
} from "../lib/db";
import { getAbout } from "../lib/about";
import { humanVoiceProblems } from "../lib/human-voice";
import {
  extractJobInfo,
  extractResumeProfile,
  generateDocs,
  type GeneratedDocs,
  type JobInfo,
} from "../lib/llm";
import { buildGenerationPrompt } from "../lib/cv-rules";
import { generateExtra } from "../lib/extras";
import { isKeyRejected, KEY_EXPIRED_MESSAGE, markKeyRejected } from "../lib/ai-key";
import { BudgetExhausted, chargeTo, takeSpend } from "../lib/claude";
import {
  compose,
  estimateHeightPx,
  findEmDashInProse,
  PAGE_USABLE_PX,
  voiceWarnings,
} from "../lib/cv-template";

const s3 = new S3Client({});
const RESUME_BUCKET = process.env.RESUME_BUCKET ?? "";

interface JobMessage {
  username?: string;
  kind?: "job";
  workspace: string;
  id: string;
  url?: string;
  jdText?: string;
}

interface ResumeMessage {
  username?: string;
  kind: "resume";
  workspace: string;
  key: string;
  contentType?: string;
}

interface DocsMessage {
  /** Who pays; absent on messages queued before 2026-12-08 evening. */
  username?: string;
  kind: "docs";
  workspace: string;
  applicationId: string;
  market: Market;
  lang?: string;
  /** Absent on messages from before the letter became optional: a letter. */
  withLetter?: boolean;
}

interface ExtraMessage {
  /** Who pays; absent on messages queued before 2026-12-08 evening. */
  username?: string;
  kind: "extra";
  workspace: string;
  sk: string;
}

type AnalyzeMessage = JobMessage | ResumeMessage | DocsMessage | ExtraMessage;

async function saveResult(
  pk: string,
  id: string,
  result: { info?: JobInfo; analysisStatus: "done" | "failed"; jdText?: string }
) {
  const sets = ["analysisStatus = :st", "updatedAt = :now"];
  const values: Record<string, unknown> = {
    ":st": result.analysisStatus,
    ":now": new Date().toISOString(),
  };

  if (result.info) {
    sets.push("company = :company", "#role = :role", "skills = :skills");
    values[":company"] = result.info.company;
    values[":role"] = result.info.role;
    values[":skills"] = result.info.skills;
  }
  if (result.jdText) {
    sets.push("jdText = :jd");
    values[":jd"] = result.jdText.slice(0, 30_000);
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { pk: pk, sk: `APP#${id}` },
        UpdateExpression: `SET ${sets.join(", ")}`,
        // Without this, updating a deleted item would resurrect a ghost row.
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeNames: result.info ? { "#role": "role" } : undefined,
        ExpressionAttributeValues: values,
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") {
      console.log(`Item ${id} no longer exists; discarding analysis result`);
      return;
    }
    throw error;
  }
}

async function saveProfileResult(
  pk: string,
  fields: Record<string, unknown>,
  analysisStatus: "done" | "failed"
) {
  const sets = ["analysisStatus = :st", "updatedAt = :now"];
  const values: Record<string, unknown> = {
    ":st": analysisStatus,
    ":now": new Date().toISOString(),
  };
  const names: Record<string, string> = {};

  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    sets.push(`#${field} = :${field}`);
    names[`#${field}`] = field;
    values[`:${field}`] = value;
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { pk: pk, sk: PROFILE_SK },
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeNames: Object.keys(names).length ? names : undefined,
        ExpressionAttributeValues: values,
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") {
      console.log("Profile no longer exists; discarding resume analysis");
      return;
    }
    throw error;
  }
}

async function analyzeResume(message: ResumeMessage) {
  const pk = userPk(message.workspace);
  const object = await s3.send(
    new GetObjectCommand({ Bucket: RESUME_BUCKET, Key: message.key })
  );
  const bytes = await object.Body!.transformToByteArray();
  const base64 = Buffer.from(bytes).toString("base64");
  const mimeType =
    message.contentType ?? object.ContentType ?? "application/pdf";

  const profile = await extractResumeProfile(base64, mimeType);
  await saveProfileResult(
    pk,
    {
      name: profile.name,
      title: profile.title,
      location: profile.location,
      skills: profile.skills,
      // Discovery scores jobs against this when the person wrote no profile.
      adherence: profile.adherence,
    },
    "done"
  );
  console.log(
    `Analyzed resume: ${profile.name ?? "unknown"} / ${profile.skills.length} skills`
  );
}

async function saveDocsResult(
  pk: string,
  applicationId: string,
  fields: Record<string, unknown>,
  status: "done" | "failed"
) {
  const sets = ["#status = :st", "updatedAt = :now"];
  const values: Record<string, unknown> = {
    ":st": status,
    ":now": new Date().toISOString(),
  };
  const names: Record<string, string> = { "#status": "status" };

  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    sets.push(`#${field} = :${field}`);
    names[`#${field}`] = field;
    values[`:${field}`] = value;
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { pk: pk, sk: `DOCS#${applicationId}` },
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") {
      console.log("Docs entry no longer exists; discarding result");
      return;
    }
    throw error;
  }
}

const MAX_GENERATION_ATTEMPTS = 3;

/**
 * A posting read before page texts were kept has none: the first page a
 * generation fetches is saved on it, so the next one does not fetch again.
 */
function keepPageText(pk: string, applicationId: string) {
  let saved = false;
  return (pages: string[]) => {
    const text = pages.join("\n\n").trim();
    if (saved || !text) return;
    saved = true;
    void ddb
      .send(
        new UpdateCommand({
          TableName: TABLE_NAME,
          Key: { pk, sk: `APP#${applicationId}` },
          UpdateExpression: "SET jdText = :jd",
          ConditionExpression: "attribute_exists(pk) AND attribute_not_exists(jdText)",
          ExpressionAttributeValues: { ":jd": text.slice(0, 30_000) },
        })
      )
      .catch(() => undefined);
  };
}

/** The uploaded resume, read from S3 to attach to the message; none uploaded: undefined. */
async function resumeFileOf(profile: Profile | undefined): Promise<{ base64: string; mimeType: string } | undefined> {
  if (!profile?.s3Key) return undefined;
  const object = await s3.send(new GetObjectCommand({ Bucket: RESUME_BUCKET, Key: profile.s3Key }));
  return {
    base64: Buffer.from(await object.Body!.transformToByteArray()).toString("base64"),
    mimeType: object.ContentType ?? "application/pdf",
  };
}

/**
 * Runs the generate, check, correct loop. The em dash gate blocks publication
 * outright; page overflow comes back as a measured percentage so the model
 * knows how much to cut instead of guessing.
 */
async function buildDocuments(message: DocsMessage) {
  const pk = userPk(message.workspace);
  const [appResult, about, profileResult] = await Promise.all([
    ddb.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { pk, sk: `APP#${message.applicationId}` },
      })
    ),
    getAbout(pk),
    ddb.send(
      new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk: PROFILE_SK } })
    ),
  ]);

  const app = appResult.Item as Application | undefined;
  const profile = profileResult.Item as Profile | undefined;
  if (!app?.skills?.length) {
    throw new Error("this application is no longer available");
  }

  // The profile is the resume plus "about you", read together.
  const sourceFile = await resumeFileOf(profile);
  if (!sourceFile && !about) {
    throw new Error("upload your resume or write about you in //dashboard first");
  }

  const withLetter = message.withLetter !== false;
  const prompt = buildGenerationPrompt({
    hasResume: Boolean(sourceFile),
    withLetter,
    aboutYou: about?.content,
    market: message.market,
    jobUrl: app.url,
    jobText: app.jdText,
    company: app.company,
    role: app.role,
    requiredSkills: app.skills,
    today: new Date().toISOString().slice(0, 10),
    langOverride: message.lang,
  });

  let docs: GeneratedDocs | undefined;
  let feedback: string | undefined;
  let fill = 0;

  for (let attempt = 1; attempt <= MAX_GENERATION_ATTEMPTS; attempt++) {
    const candidate = await generateDocs(prompt, feedback, sourceFile, {
      fetchUrl: !app.jdText && Boolean(app.url),
      withLetter,
      onFetched: keepPageText(pk, message.applicationId),
    });
    const problems: string[] = [];

    if (
      findEmDashInProse(candidate.resumeBodyHtml) ||
      findEmDashInProse(candidate.coverLetterBodyHtml) ||
      humanVoiceProblems(candidate.coverLetterText).some((p) => p.includes("dash"))
    ) {
      problems.push(
        "REJECTED: an em dash appeared in prose. Rewrite without it, using a comma, a colon or a full stop."
      );
    }

    const resumeFill = Math.round(
      (estimateHeightPx(candidate.resumeBodyHtml) / PAGE_USABLE_PX) * 100
    );
    const letterFill = withLetter
      ? Math.round((estimateHeightPx(candidate.coverLetterBodyHtml) / PAGE_USABLE_PX) * 100)
      : 0;
    fill = Math.max(resumeFill, letterFill);

    if (resumeFill > 100) {
      problems.push(
        `REJECTED: the resume fills about ${resumeFill}% of one page. Cut roughly ${resumeFill - 95}% of the content, shortening bullets that overflow by a few characters before removing whole entries.`
      );
    }
    if (letterFill > 100) {
      problems.push(
        `REJECTED: the cover letter fills about ${letterFill}% of one page. Tighten it toward 200 to 250 words.`
      );
    }

    if (problems.length === 0) {
      docs = candidate;
      break;
    }

    console.log(`Attempt ${attempt} rejected: ${problems.join(" | ")}`);
    feedback = `${problems.join("\n")}\n\nReturn the corrected JSON, same shape.`;
    docs = candidate; // keep the last one in case attempts run out
  }

  if (!docs) throw new Error("generation produced nothing");
  if (feedback && fill > 100) {
    console.log("Publishing the last attempt despite the size warning");
  }

  const name = docs.lang.startsWith("pt") ? "Currículo" : "Resume";
  const letterName = docs.lang.startsWith("pt")
    ? "Carta de Apresentação"
    : "Cover Letter";

  await saveDocsResult(
    pk,
    message.applicationId,
    {
      market: message.market,
      lang: docs.lang,
      recipient: docs.recipient,
      resumeHtml: compose({
        lang: docs.lang,
        title: `${name} · ${app.company}`,
        body: docs.resumeBodyHtml,
      }),
      coverLetterHtml: withLetter
        ? compose({
            lang: docs.lang,
            title: `${letterName} · ${app.company}`,
            body: docs.coverLetterBodyHtml,
          })
        : undefined,
      coverLetterText: withLetter ? docs.coverLetterText : undefined,
      angle: docs.angle,
      cut: docs.cut,
      keywordsCovered: docs.keywordsCovered,
      gapsHeLacks: docs.gapsHeLacks,
      gapsNoRoom: docs.gapsNoRoom,
      warnings: withLetter ? voiceWarnings(docs.coverLetterBodyHtml) : [],
      estimatedFill: fill,
    },
    "done"
  );

  console.log(`Generated documents for ${app.role} at ${app.company}`);
}

async function saveExtra(pk: string, sk: string, fields: { status: "done" | "failed"; text?: string; error?: string }) {
  const names: Record<string, string> = { "#status": "status" };
  const values: Record<string, unknown> = { ":st": fields.status, ":now": new Date().toISOString() };
  const sets = ["#status = :st", "updatedAt = :now"];
  if (fields.text !== undefined) {
    sets.push("#text = :text");
    names["#text"] = "text";
    values[":text"] = fields.text;
  }
  if (fields.error !== undefined) {
    sets.push("#error = :error");
    names["#error"] = "error";
    values[":error"] = fields.error;
  }
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { pk, sk },
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") return;
    throw error;
  }
}

/** One LinkedIn message, e-mail or form answer, from the same source as the resume. */
async function buildExtra(message: ExtraMessage) {
  const pk = userPk(message.workspace);
  const extra = (await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk: message.sk } })))
    .Item as ExtraItem | undefined;
  if (!extra) return;

  const get = (sk: string) => ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk } })).then((r) => r.Item);
  const [app, about, profile, docs] = (await Promise.all([
    get(`APP#${extra.applicationId}`),
    getAbout(pk),
    get(PROFILE_SK),
    get(`DOCS#${extra.applicationId}`),
  ])) as [Application | undefined, AboutYou | undefined, Profile | undefined, GeneratedDocsItem | undefined];
  if (!app) throw new Error("this application is no longer available");

  const resumeFile = await resumeFileOf(profile);
  if (!resumeFile && !about) throw new Error("upload your resume or write about you in //dashboard first");

  const text = await generateExtra({
    kind: extra.kind,
    question: extra.question,
    company: app.company,
    role: app.role,
    skills: app.skills ?? [],
    jobUrl: app.url,
    jobText: app.jdText,
    aboutYou: about?.content,
    resumeFile,
    onFetched: keepPageText(pk, extra.applicationId),
    coverLetterText: docs?.status === "done" ? docs.coverLetterText : undefined,
  });
  await saveExtra(pk, message.sk, { status: "done", text });
}

export async function handler(event: SQSEvent): Promise<SQSBatchResponse> {
  const failures: { itemIdentifier: string }[] = [];

  for (const record of event.Records) {
    let message: AnalyzeMessage;
    try {
      message = JSON.parse(record.body) as AnalyzeMessage;
    } catch {
      console.error("Skipping malformed message:", record.body.slice(0, 200));
      continue;
    }

    const lastAttempt = Number(record.attributes.ApproximateReceiveCount) >= 3;
    takeSpend();
    // Every Claude call of this message is checked against this account's cap
    // and charged to it the moment it ends.
    chargeTo({ workspace: message.workspace, username: message.username });

    try {
      if (message.kind === "resume") {
        await analyzeResume(message);
      } else if (message.kind === "docs") {
        await buildDocuments(message);
      } else if (message.kind === "extra") {
        await buildExtra(message);
      } else {
        const info = await extractJobInfo({
          url: message.url,
          jdText: message.jdText,
        });
        await saveResult(userPk(message.workspace), message.id, {
          info,
          analysisStatus: "done",
          // The page just read is kept: the cv-maker writes from it instead of fetching it again.
          jdText: message.jdText ? undefined : info.pageText,
        });
        console.log(
          `Analyzed ${message.id}: ${info.company} / ${info.role} / ${info.skills.length} skills`
        );
      }
    } catch (error) {
      console.error("Analysis failed:", error);
      // A refused key will not work on a retry: record it (every page then
      // says so) and fail the item now instead of three times.
      // A refused key or a reached cap will not change on a retry.
      const rejected = isKeyRejected(error);
      if (rejected) await markKeyRejected();
      const capped = error instanceof BudgetExhausted;
      const reason = rejected ? KEY_EXPIRED_MESSAGE : (error as Error).message;
      // Report as batch failure so SQS retries; after maxReceiveCount the
      // message lands in the DLQ and we mark the item as failed.
      // A resume or a text is never retried behind the person's back: the
      // retry waits 6 minutes on the queue and pays again. It fails now, with
      // the reason on the page, and the person presses regenerate.
      const generated = message.kind === "docs" || message.kind === "extra";
      if (lastAttempt || rejected || capped || generated) {
        if (message.kind === "resume") {
          await saveProfileResult(userPk(message.workspace), {}, "failed");
        } else if (message.kind === "extra") {
          await saveExtra(userPk(message.workspace), message.sk, {
            status: "failed",
            error: reason.slice(0, 300),
          });
        } else if (message.kind === "docs") {
          await saveDocsResult(
            userPk(message.workspace),
            message.applicationId,
            { error: reason.slice(0, 300) },
            "failed"
          );
        } else {
          await saveResult(userPk(message.workspace), message.id, { analysisStatus: "failed" });
        }
      } else {
        failures.push({ itemIdentifier: record.messageId });
      }
    } finally {
      // Already charged call by call (lib/claude.ts); only the counter is reset.
      takeSpend();
      chargeTo(undefined);
    }
  }

  return { batchItemFailures: failures };
}
