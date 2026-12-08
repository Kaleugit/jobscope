import type {
  APIGatewayProxyEventV2,
  APIGatewayProxyResultV2,
} from "aws-lambda";
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  ScanCommand,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { randomUUID } from "node:crypto";
import {
  ddb,
  MARKETS,
  PROFILE_SK,
  TABLE_NAME,
  userPk,
  type Application,
  type ExtraItem,
  type Market,
  type Profile,
  ABOUT_SK,
  MAX_ABOUT,
  type AboutYou,
} from "../lib/db";
import { getAbout } from "../lib/about";
import {
  ACCOUNT_SK,
  accountPk,
  bearerFrom,
  hashPassword,
  isMaster,
  isValidUsername,
  issueToken,
  MIN_PASSWORD_LENGTH,
  newWorkspaceId,
  normalizeUsername,
  verifyPassword,
  verifyToken,
  type Account,
} from "../lib/auth";
import { discoveryRoute, jobForPromotion, markPromoted } from "../discovery/routes";
import { EXTRA_KINDS, extraSk, type ExtraKind } from "../lib/extras";
import { KEY_EXPIRED_MESSAGE, keyExpired } from "../lib/ai-key";
import {
  allowance,
  budgetMessage,
  budgetOf,
  DEFAULT_BUDGET_USD,
  DEMO_MESSAGE,
  isDemo,
  spentUsd,
  ownerBudget,
} from "../lib/access";

/** Routes that spend Claude tokens: refused up front once the key is past its end date. */
const AI_ROUTES = new Set([
  "POST /applications",
  "POST /applications/{id}/analyze",
  "POST /profile/analyze",
  "POST /docs",
  "POST /extras",
  "POST /discovery/run",
  "POST /discovery/jobs/{key}/promote",
]);

const sqs = new SQSClient({});
const s3 = new S3Client({});
const ANALYZE_QUEUE_URL = process.env.ANALYZE_QUEUE_URL ?? "";
const DISCOVERY_FN_NAME = process.env.DISCOVERY_FN_NAME ?? "";
const lambda = new LambdaClient({});
const RESUME_BUCKET = process.env.RESUME_BUCKET ?? "";

const ALLOWED_RESUME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
];

const STATUSES = ["wishlist", "applied", "interview", "offer", "rejected"];

function json(statusCode: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

async function listApplications(pk: string): Promise<Application[]> {
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :sk)",
      ExpressionAttributeValues: { ":pk": pk, ":sk": "APP#" },
    })
  );
  return (result.Items ?? []) as Application[];
}

async function createApplication(pk: string, workspace: string, username: string, body: Record<string, unknown>) {
  const url = String(body.url ?? "").trim();
  const jdText = typeof body.jdText === "string" ? body.jdText.trim() : "";

  // The posting URL is the only required input; the AI pipeline fills in
  // company, role and skills. jdText stays supported as an alternative source.
  if (!/^https?:\/\/.+/.test(url) && !jdText) {
    return json(400, { error: "a valid job posting url is required" });
  }

  const now = new Date().toISOString();
  const id = randomUUID();

  const item: Application = {
    pk,
    sk: `APP#${id}`,
    id,
    company: String(body.company ?? "").trim(),
    role: String(body.role ?? "").trim(),
    url: url || undefined,
    status: STATUSES.includes(String(body.status))
      ? (body.status as Application["status"])
      : "applied",
    jdText: jdText || undefined,
    analysisStatus: "pending",
    createdAt: now,
    updatedAt: now,
  };

  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  if (ANALYZE_QUEUE_URL) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: ANALYZE_QUEUE_URL,
        MessageBody: JSON.stringify({
          workspace,
          username,
          id,
          url: url || undefined,
          jdText: jdText || undefined,
        }),
      })
    );
  }

  return json(201, item);
}

/** Reads a posting again, after a failed read: same source, a new try. */
async function reanalyzeApplication(pk: string, workspace: string, username: string, id: string) {
  const result = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk: `APP#${id}` } }));
  const app = result.Item as Application | undefined;
  if (!app) return json(404, { error: "application not found" });
  if (app.analysisStatus === "pending") return json(409, { error: "this posting is already being read" });

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { pk, sk: `APP#${id}` },
      UpdateExpression: "SET analysisStatus = :pending, updatedAt = :now",
      ConditionExpression: "attribute_exists(pk)",
      ExpressionAttributeValues: { ":pending": "pending", ":now": new Date().toISOString() },
    })
  );
  if (ANALYZE_QUEUE_URL) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: ANALYZE_QUEUE_URL,
        MessageBody: JSON.stringify({ workspace, username, id, url: app.url, jdText: app.jdText }),
      })
    );
  }
  return json(202, { ...app, analysisStatus: "pending" });
}

async function updateApplication(pk: string, id: string, body: Record<string, unknown>) {
  const allowed = ["company", "role", "url", "status", "notes"] as const;
  const sets: string[] = ["updatedAt = :updatedAt"];
  const values: Record<string, unknown> = {
    ":updatedAt": new Date().toISOString(),
  };
  const names: Record<string, string> = {};

  for (const field of allowed) {
    if (body[field] !== undefined) {
      if (field === "status" && !STATUSES.includes(String(body.status))) {
        return json(400, { error: `status must be one of: ${STATUSES.join(", ")}` });
      }
      sets.push(`#${field} = :${field}`);
      names[`#${field}`] = field;
      values[`:${field}`] = body[field];
    }
  }

  const result = await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { pk, sk: `APP#${id}` },
      UpdateExpression: `SET ${sets.join(", ")}`,
      ExpressionAttributeNames: Object.keys(names).length ? names : undefined,
      ExpressionAttributeValues: values,
      ConditionExpression: "attribute_exists(pk)",
      ReturnValues: "ALL_NEW",
    })
  );

  return json(200, result.Attributes);
}

async function getProfile(pk: string): Promise<Profile | undefined> {
  const result = await ddb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: { pk, sk: PROFILE_SK },
    })
  );
  return result.Item as Profile | undefined;
}

// Skills come from two different LLM calls, so compare them loosely.
const normalizeSkill = (s: string) => s.toLowerCase().replace(/[.\-_\s]/g, "");

async function skillsSummary(pk: string) {
  const [apps, profile] = await Promise.all([listApplications(pk), getProfile(pk)]);

  const counts = new Map<string, number>();
  for (const app of apps) {
    for (const skill of app.skills ?? []) {
      counts.set(skill, (counts.get(skill) ?? 0) + 1);
    }
  }

  const mySkills = profile?.skills ?? [];
  const mySet = new Set(mySkills.map(normalizeSkill));
  const hasSkill = (name: string) => mySet.has(normalizeSkill(name));

  const skills = [...counts.entries()]
    .map(([name, count]) => ({ name, count, owned: hasSkill(name) }))
    .sort((a, b) => b.count - a.count);

  const requestedSet = new Set([...counts.keys()].map(normalizeSkill));

  // Per-application coverage: how much of what they ask for you already have.
  const analyzed = apps.filter(
    (a) => a.analysisStatus === "done" && (a.skills?.length ?? 0) > 0
  );
  const matches = analyzed
    .map((a) => {
      const required = a.skills ?? [];
      const owned = required.filter(hasSkill).length;
      return {
        id: a.id,
        company: a.company,
        role: a.role,
        required: required.length,
        owned,
        score: Math.round((owned / required.length) * 100),
      };
    })
    .sort((a, b) => b.score - a.score);

  return json(200, {
    totalApplications: apps.length,
    analyzedApplications: apps.filter((a) => a.analysisStatus === "done").length,
    byStatus: Object.fromEntries(
      STATUSES.map((s) => [s, apps.filter((a) => a.status === s).length])
    ),
    skills,
    hasProfile: Boolean(profile && profile.analysisStatus === "done"),
    missingSkills: skills.filter((s) => !s.owned),
    unusedSkills: mySkills.filter((s) => !requestedSet.has(normalizeSkill(s))),
    matches,
    averageMatch: matches.length
      ? Math.round(matches.reduce((sum, m) => sum + m.score, 0) / matches.length)
      : 0,
  });
}

async function createUploadUrl(body: Record<string, unknown>) {
  const fileName = String(body.fileName ?? "").trim();
  const contentType = String(body.contentType ?? "").trim();

  if (!fileName) return json(400, { error: "fileName is required" });
  if (!ALLOWED_RESUME_TYPES.includes(contentType)) {
    return json(400, { error: "resume must be a PDF, DOCX or TXT file" });
  }

  const key = `resumes/${randomUUID()}`;
  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: RESUME_BUCKET,
      Key: key,
      ContentType: contentType,
    }),
    { expiresIn: 300 }
  );

  return json(200, { uploadUrl, key });
}

async function startResumeAnalysis(pk: string, workspace: string, username: string, body: Record<string, unknown>) {
  const key = String(body.key ?? "").trim();
  const fileName = String(body.fileName ?? "").trim();
  const contentType = String(body.contentType ?? "").trim();

  if (!key.startsWith("resumes/") || !fileName) {
    return json(400, { error: "key and fileName are required" });
  }

  const now = new Date().toISOString();
  const previous = await getProfile(pk);

  const profile: Profile = {
    pk,
    sk: PROFILE_SK,
    fileName,
    s3Key: key,
    analysisStatus: "pending",
    uploadedAt: now,
    updatedAt: now,
  };
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: profile }));

  // Replacing a resume: drop the old object so the bucket does not pile up.
  if (previous?.s3Key && previous.s3Key !== key) {
    await s3
      .send(
        new DeleteObjectCommand({ Bucket: RESUME_BUCKET, Key: previous.s3Key })
      )
      .catch((e) => console.error("Failed to delete previous resume:", e));
  }

  if (ANALYZE_QUEUE_URL) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: ANALYZE_QUEUE_URL,
        MessageBody: JSON.stringify({ kind: "resume", workspace, username, key, contentType }),
      })
    );
  }

  return json(202, profile);
}

function parseMarket(value: unknown): Market | undefined {
  const market = String(value ?? "").trim();
  return (MARKETS as readonly string[]).includes(market)
    ? (market as Market)
    : undefined;
}

/** "About you": typed or uploaded as markdown, read with the resume by every AI feature. */
async function readAbout(pk: string) {
  const about = await getAbout(pk);
  return json(200, about ? { content: about.content, fileName: about.fileName, updatedAt: about.updatedAt } : null);
}

async function putAbout(pk: string, body: Record<string, unknown>) {
  const content = typeof body.content === "string" ? body.content.trim() : "";
  const fileName = typeof body.fileName === "string" && body.fileName.trim() ? body.fileName.trim().slice(0, 200) : undefined;
  if (content.length > MAX_ABOUT) {
    return json(413, { error: `about you is limited to ${MAX_ABOUT.toLocaleString("en-US")} characters` });
  }
  // Saving it empty is deleting it.
  if (!content) {
    await ddb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { pk, sk: ABOUT_SK } }));
    return json(200, null);
  }
  const item: AboutYou = { pk, sk: ABOUT_SK, content, fileName, updatedAt: new Date().toISOString() };
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
  return json(200, { content, fileName, updatedAt: item.updatedAt });
}

/** The CV Maker needs a profile: the resume, "about you", or both. */
async function hasProfile(pk: string, profile: Profile | undefined): Promise<boolean> {
  return profile?.analysisStatus === "done" || Boolean(await getAbout(pk));
}

const NO_PROFILE = "upload your resume or write about you in //dashboard first";

async function generateDocuments(pk: string, workspace: string, username: string, body: Record<string, unknown>, owner: boolean) {
  const applicationId = String(body.applicationId ?? "").trim();
  const market = marketFor(body.market, owner);
  if (!applicationId) return json(400, { error: "applicationId is required" });
  if (!market) return json(400, { error: owner ? `market must be one of: ${MARKETS.join(", ")}` : "market must be latam" });

  const [appResult, profile] = await Promise.all([
    ddb.send(
      new GetCommand({
        TableName: TABLE_NAME,
        Key: { pk, sk: `APP#${applicationId}` },
      })
    ),
    getProfile(pk),
  ]);

  const app = appResult.Item as Application | undefined;
  if (!app) return json(404, { error: "application not found" });
  if (!app.skills?.length) {
    return json(409, { error: "this application has not been analyzed yet" });
  }
  if (!(await hasProfile(pk, profile))) return json(409, { error: NO_PROFILE });

  // The cover letter is optional; older clients that do not say get one.
  const withLetter = body.withLetter !== false;
  const now = new Date().toISOString();
  const item = {
    pk,
    sk: `DOCS#${applicationId}`,
    applicationId,
    company: app.company,
    role: app.role,
    market,
    withLetter,
    status: "pending" as const,
    createdAt: now,
    updatedAt: now,
  };
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));

  if (ANALYZE_QUEUE_URL) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: ANALYZE_QUEUE_URL,
        MessageBody: JSON.stringify({
          kind: "docs",
          workspace,
          username,
          applicationId,
          market,
          withLetter,
          lang: typeof body.lang === "string" ? body.lang : undefined,
        }),
      })
    );
  }

  return json(202, item);
}

const MAX_QUESTION = 2_000;

/** Queues one short text; the worker writes it, the page polls while it is pending. */
/** The Finnish market is the owner's own: testers write for LATAM / remote only. */
const marketFor = (value: unknown, owner: boolean): Market | undefined => {
  const market = parseMarket(value);
  return market === "fin" && !owner ? undefined : market;
};

async function requestExtra(pk: string, workspace: string, username: string, body: Record<string, unknown>, owner: boolean) {
  const applicationId = String(body.applicationId ?? "").trim();
  const kind = String(body.kind ?? "") as ExtraKind;
  const market = marketFor(body.market, owner) ?? "latam";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!applicationId) return json(400, { error: "applicationId is required" });
  if (!(EXTRA_KINDS as readonly string[]).includes(kind)) {
    return json(400, { error: `kind must be one of: ${EXTRA_KINDS.join(", ")}` });
  }
  if (kind === "answer" && !question) return json(400, { error: "write the question first" });
  if (question.length > MAX_QUESTION) return json(400, { error: `a question is limited to ${MAX_QUESTION} characters` });

  const [app, profile] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk: `APP#${applicationId}` } })).then((r) => r.Item as Application | undefined),
    getProfile(pk),
  ]);
  if (!app) return json(404, { error: "application not found" });
  if (!(await hasProfile(pk, profile))) return json(409, { error: NO_PROFILE });

  const now = new Date().toISOString();
  const item: ExtraItem = {
    pk,
    sk: extraSk(applicationId, kind),
    applicationId,
    kind,
    market,
    question: question || undefined,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
  if (ANALYZE_QUEUE_URL) {
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: ANALYZE_QUEUE_URL,
        MessageBody: JSON.stringify({ kind: "extra", workspace, username, sk: item.sk }),
      })
    );
  }
  return json(202, extraOut(item));
}

/** "EXTRA#<app>#answer#<ms>" travels as "<app>~answer~<ms>": a path segment cannot carry "#". */
const extraOut = ({ pk: _pk, ...item }: ExtraItem) => ({ ...item, id: item.sk.slice("EXTRA#".length).replace(/#/g, "~") });

async function listExtras(pk: string) {
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :sk)",
      ExpressionAttributeValues: { ":pk": pk, ":sk": "EXTRA#" },
    })
  );
  return json(200, ((result.Items ?? []) as ExtraItem[]).map(extraOut));
}

async function deleteExtra(pk: string, id: string) {
  if (!/^[A-Za-z0-9-]+(~[a-z-]+)(~\d+)?$/.test(id)) return json(400, { error: "bad id" });
  await ddb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { pk, sk: `EXTRA#${id.replace(/~/g, "#")}` } }));
  return json(204, {});
}

async function listDocuments(pk: string) {
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE_NAME,
      KeyConditionExpression: "pk = :pk AND begins_with(sk, :sk)",
      ExpressionAttributeValues: { ":pk": pk, ":sk": "DOCS#" },
    })
  );
  return json(200, result.Items ?? []);
}

async function deleteProfile(pk: string) {
  const profile = await getProfile(pk);
  if (profile?.s3Key) {
    await s3
      .send(
        new DeleteObjectCommand({ Bucket: RESUME_BUCKET, Key: profile.s3Key })
      )
      .catch((e) => console.error("Failed to delete resume object:", e));
  }
  await ddb.send(
    new DeleteCommand({
      TableName: TABLE_NAME,
      Key: { pk, sk: PROFILE_SK },
    })
  );
  return json(204, {});
}

async function login(body: Record<string, unknown>) {
  const username = normalizeUsername(body.username);
  const password = String(body.password ?? "");
  if (!username || !password) {
    return json(400, { error: "username and password are required" });
  }

  const result = await ddb.send(
    new GetCommand({
      TableName: TABLE_NAME,
      Key: { pk: accountPk(username), sk: ACCOUNT_SK },
    })
  );
  const account = result.Item as Account | undefined;

  // Same answer either way, so the response does not reveal which usernames exist.
  if (!account || !verifyPassword(password, account.passwordHash)) {
    return json(401, { error: "invalid username or password" });
  }

  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { pk: accountPk(username), sk: ACCOUNT_SK },
      UpdateExpression: "SET lastLoginAt = :now",
      ExpressionAttributeValues: { ":now": new Date().toISOString() },
    })
  );

  return json(200, {
    token: issueToken(account),
    username: account.username,
    role: account.role,
    isMaster: isMaster(account.username),
    isDemo: isDemo(account),
  });
}

async function createAccount(body: Record<string, unknown>) {
  const username = normalizeUsername(body.username);
  const password = String(body.password ?? "");
  const role = body.role === "demo" ? "demo" : "tester";
  const budget = body.budgetUsd === undefined || body.budgetUsd === "" ? DEFAULT_BUDGET_USD : Number(body.budgetUsd);
  if (!Number.isFinite(budget) || budget < 0 || budget > 1000) {
    return json(400, { error: "budgetUsd must be a number from 0 to 1000" });
  }

  if (!isValidUsername(username)) {
    return json(400, {
      error: "username must be 5 to 32 characters: letters, digits, dot, dash or underscore",
    });
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return json(400, {
      error: `password must be at least ${MIN_PASSWORD_LENGTH} characters`,
    });
  }

  const account: Account = {
    pk: accountPk(username),
    sk: ACCOUNT_SK,
    username,
    passwordHash: hashPassword(password),
    workspace: newWorkspaceId(),
    role,
    budgetUsd: role === "demo" ? undefined : budget,
    note: typeof body.note === "string" ? body.note.trim() : undefined,
    createdAt: new Date().toISOString(),
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: account,
        ConditionExpression: "attribute_not_exists(pk)",
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") {
      return json(409, { error: "that username is taken" });
    }
    throw error;
  }

  return json(201, {
    username: account.username,
    role: account.role,
    budgetUsd: account.budgetUsd,
    note: account.note,
    createdAt: account.createdAt,
  });
}

async function listAccounts() {
  // A scan returns at most 1 MB per page and filters after reading: with the
  // discovery jobs in the same table, accounts sit on later pages. Read them all.
  const accounts: Account[] = [];
  let start: Record<string, unknown> | undefined;
  do {
    const result = await ddb.send(
      new ScanCommand({
        TableName: TABLE_NAME,
        FilterExpression: "sk = :sk",
        ExpressionAttributeValues: { ":sk": ACCOUNT_SK },
        ProjectionExpression: "username, #role, note, createdAt, lastLoginAt, workspace, budgetUsd",
        ExpressionAttributeNames: { "#role": "role" },
        ExclusiveStartKey: start,
      })
    );
    accounts.push(...((result.Items ?? []) as Account[]));
    start = result.LastEvaluatedKey;
  } while (start);
  accounts.sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""));
  const spends = await Promise.all(accounts.map((a) => spentUsd(a.workspace)));
  return json(
    200,
    accounts.map(({ workspace: _w, ...a }, i) => ({
      ...a,
      demo: isDemo(a),
      // The owner has no limit unless he set one; the demo never spends.
      budgetUsd: isDemo(a) ? null : isMaster(a.username) ? ownerBudget(a) : budgetOf(a),
      spentUsd: spends[i],
    }))
  );
}

async function setAccountBudget(username: string, body: Record<string, unknown>) {
  const budget = Number(body.budgetUsd);
  if (!Number.isFinite(budget) || budget < 0 || budget > 1000) {
    return json(400, { error: "budgetUsd must be a number from 0 to 1000" });
  }
  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE_NAME,
        Key: { pk: accountPk(username), sk: ACCOUNT_SK },
        UpdateExpression: "SET budgetUsd = :b",
        ConditionExpression: "attribute_exists(pk)",
        ExpressionAttributeValues: { ":b": budget },
      })
    );
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") return json(404, { error: "no such account" });
    throw error;
  }
  return json(200, { username, budgetUsd: budget });
}

export async function handler(
  event: APIGatewayProxyEventV2
): Promise<APIGatewayProxyResultV2> {
  const id = event.pathParameters?.id ?? "";
  let body: Record<string, unknown> = {};
  if (event.body) {
    try {
      body = JSON.parse(event.body) as Record<string, unknown>;
    } catch {
      return json(400, { error: "invalid JSON body" });
    }
  }

  try {
    if (event.routeKey === "POST /auth/login") {
      return await login(body);
    }

    // Everything past this point belongs to one account's workspace.
    const session = verifyToken(bearerFrom(event.headers ?? {}));
    if (!session) {
      return json(401, { error: "sign in to continue" });
    }
    const pk = userPk(session.workspace);

    if (event.routeKey.includes("/auth/accounts")) {
      if (!isMaster(session.username)) {
        return json(403, { error: "master account only" });
      }
    }

    // The demo only looks: no writes, so no tokens and no visitor undoing the sample data.
    if (isDemo(session) && !event.routeKey.startsWith("GET ")) {
      return json(403, { error: DEMO_MESSAGE });
    }

    if (AI_ROUTES.has(event.routeKey)) {
      if (await keyExpired()) return json(503, { error: KEY_EXPIRED_MESSAGE });
      const allowed = await allowance(session);
      if (allowed.exhausted) return json(403, { error: budgetMessage(allowed.budgetUsd ?? 0) });
    }

    // Every account has its own discovery: jobs are shared, evaluations and
    // runs are per person, and a run is charged to whoever pressed it.
    if (event.routeKey.includes(" /discovery")) {
      if (event.routeKey === "POST /discovery/run") {
        if (!DISCOVERY_FN_NAME) return json(503, { error: "discovery is not deployed" });
        await lambda.send(
          new InvokeCommand({
            FunctionName: DISCOVERY_FN_NAME,
            InvocationType: "Event",
            Payload: Buffer.from(
              JSON.stringify({ trigger: "manual", workspace: session.workspace, username: session.username })
            ),
          })
        );
        return json(202, { started: true });
      }
      if (event.routeKey === "POST /discovery/jobs/{key}/promote") {
        // A Discovered Job becomes an Application in "wishlist", through the
        // same creation path as a pasted URL, with the full description.
        const found = await jobForPromotion(event.pathParameters?.key ?? "", pk);
        if (!found) return json(404, { error: "not found" });
        if (found.job.triage === "promoted" && found.job.applicationId) {
          return json(409, { error: "already promoted", applicationId: found.job.applicationId });
        }
        const created = await createApplication(pk, session.workspace, session.username, {
          url: found.job.sources[0]?.url ?? "",
          jdText: found.description || `${found.job.title} at ${found.job.company}`,
          company: found.job.company,
          role: found.job.title,
          status: "wishlist",
        });
        if (typeof created === "object" && created.statusCode === 201) {
          const application = JSON.parse(String(created.body)) as Application;
          await markPromoted(found.job.jobKey, application.id, pk);
        }
        return created;
      }
      const routed = await discoveryRoute(
        event.routeKey,
        event.pathParameters ?? {},
        event.queryStringParameters ?? {},
        body,
        pk,
        isMaster(session.username),
        isDemo(session)
      );
      return routed ? json(routed.status, routed.body) : json(404, { error: `unknown route: ${event.routeKey}` });
    }

    switch (event.routeKey) {
      case "GET /ai/status": {
        const demo = isDemo(session);
        const [expired, allowed] = await Promise.all([keyExpired(), demo ? undefined : allowance(session)]);
        return json(200, { expired, demo, budgetUsd: allowed?.budgetUsd ?? null, spentUsd: allowed?.spentUsd ?? 0 });
      }
      case "GET /auth/me":
        return json(200, {
          username: session.username,
          role: session.role,
          isMaster: isMaster(session.username),
          isDemo: isDemo(session),
        });
      case "GET /auth/accounts":
        return await listAccounts();
      case "PATCH /auth/accounts/{username}":
        return await setAccountBudget(normalizeUsername(event.pathParameters?.username), body);
      case "POST /auth/accounts":
        return await createAccount(body);
      case "DELETE /auth/accounts/{username}": {
        const username = normalizeUsername(event.pathParameters?.username);
        if (username === session.username) {
          return json(400, { error: "you cannot delete your own account" });
        }
        await ddb.send(
          new DeleteCommand({
            TableName: TABLE_NAME,
            Key: { pk: accountPk(username), sk: ACCOUNT_SK },
          })
        );
        return json(204, {});
      }
    }

    switch (event.routeKey) {
      case "GET /applications":
        return json(200, await listApplications(pk));
      case "POST /applications":
        return await createApplication(pk, session.workspace, session.username, body);
      case "POST /applications/{id}/analyze":
        return await reanalyzeApplication(pk, session.workspace, session.username, event.pathParameters?.id ?? "");
      case "GET /applications/{id}": {
        const result = await ddb.send(
          new GetCommand({
            TableName: TABLE_NAME,
            Key: { pk, sk: `APP#${id}` },
          })
        );
        return result.Item
          ? json(200, result.Item)
          : json(404, { error: "not found" });
      }
      case "PATCH /applications/{id}":
        return await updateApplication(pk, id, body);
      case "DELETE /applications/{id}":
        await ddb.send(
          new DeleteCommand({
            TableName: TABLE_NAME,
            Key: { pk, sk: `APP#${id}` },
          })
        );
        return json(204, {});
      case "GET /skills/summary":
        return await skillsSummary(pk);
      case "GET /profile": {
        const profile = await getProfile(pk);
        return json(200, profile ?? null);
      }
      case "POST /profile/upload-url":
        return await createUploadUrl(body);
      case "POST /profile/analyze":
        return await startResumeAnalysis(pk, session.workspace, session.username, body);
      case "DELETE /profile":
        return await deleteProfile(pk);
      case "GET /profile/about":
        return await readAbout(pk);
      case "PUT /profile/about":
        return await putAbout(pk, body);
      case "GET /docs":
        return await listDocuments(pk);
      case "GET /extras":
        return await listExtras(pk);
      case "POST /extras":
        return await requestExtra(pk, session.workspace, session.username, body, isMaster(session.username));
      case "DELETE /extras/{id}":
        return await deleteExtra(pk, event.pathParameters?.id ?? "");
      case "POST /docs":
        return await generateDocuments(pk, session.workspace, session.username, body, isMaster(session.username));
      case "DELETE /docs/{id}":
        await ddb.send(
          new DeleteCommand({
            TableName: TABLE_NAME,
            Key: { pk, sk: `DOCS#${id}` },
          })
        );
        return json(204, {});
      default:
        return json(404, { error: `unknown route: ${event.routeKey}` });
    }
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") {
      return json(404, { error: "not found" });
    }
    console.error(`Error handling ${event.routeKey}:`, error);
    return json(500, { error: "internal server error" });
  }
}
