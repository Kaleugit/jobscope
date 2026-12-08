// One person's discovery run, started by their "run" button:
//
//   1. collection (shared): every source, upserted, then the filters that are
//      true for anyone. Free of tokens. If someone collected in the last 30
//      minutes, that collection is reused instead.
//   2. scoring (theirs): their Experience Barrier and their Work Nature score,
//      against their profile, charged to their AI budget.
//   3. alert (the owner only: SES in sandbox can only write to him).
//
// Nothing runs on a schedule. Idempotent: postings upsert on (source,
// externalId), a person never scores the same text twice, and leases in
// DynamoDB keep two collections, or two runs of one person, from overlapping.

import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { addSpend, allowance } from "../lib/access";
import { keyExpired } from "../lib/ai-key";
import { isMaster } from "../lib/auth";
import { takeSpend } from "../lib/claude";
import { ddb, MARKETS, masterSk, PROFILE_SK, TABLE_NAME, userPk, type MasterProfile, type Profile } from "../lib/db";
import { ensureVerifiedRecipient, sendAlerts } from "../discovery/alerts";
import { buildSources, collect } from "../discovery/collect";
import { evaluatePending, purgeBlocked } from "../discovery/evaluate";
import { claudeGenerateJson, llmConfigFromEnv, llmReady } from "../discovery/llm";
import { RETENTION_MS, userRunSk, type DiscoveredJob, type DiscoverySettings, type JobEval, type Run } from "../discovery/model";
import { evaluationsOf, getSettings, SCORE_WINDOW_MS, scorableJobs, scorePending, viewFor, type ScoreStats } from "../discovery/score";
import { blockedCompany } from "../discovery/rules";
import { dynamoStore, lastRun, type KeyValueStore } from "../discovery/store";

/** Longer than the Lambda's 15 minutes, so a crashed run's lease always lapses. */
const LEASE_MS = 16 * 60_000;
/** A collection this recent is reused: the sources rarely change in half an hour. */
export const COLLECTION_REUSE_MS = 30 * 60_000;

async function acquireLease(sk: string, now: number): Promise<boolean> {
  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: { pk: "DISC#LOCK", sk, expiresAt: now + LEASE_MS },
        ConditionExpression: "attribute_not_exists(pk) OR expiresAt < :now",
        ExpressionAttributeValues: { ":now": now },
      })
    );
    return true;
  } catch (error) {
    if ((error as Error).name === "ConditionalCheckFailedException") return false;
    throw error;
  }
}

const releaseLease = (sk: string) => ddb.send(new DeleteCommand({ TableName: TABLE_NAME, Key: { pk: "DISC#LOCK", sk } }));

export interface DiscoveryEvent {
  trigger?: Run["trigger"];
  workspace?: string;
  username?: string;
}

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ msg, ...extra }));

export async function handler(event: DiscoveryEvent = {}, context?: { getRemainingTimeInMillis(): number }) {
  if (!event.workspace || !event.username) {
    log("skipped: a run belongs to a person and needs workspace and username");
    return { ok: false, skipped: "no workspace" };
  }
  const started = Date.now();
  const lease = `USER#${event.workspace}`;
  if (!(await acquireLease(lease, started))) {
    log("skipped: this person already has a run in progress");
    return { ok: false, skipped: "a run is already in progress" };
  }
  try {
    return await runFor(event.workspace, event.username, started, context);
  } finally {
    await releaseLease(lease);
  }
}

/**
 * The text the score is judged against: what the person wrote in settings, or
 * the summary taken from their resume, or their detailed profile.
 */
export async function adherenceFor(store: KeyValueStore, workspacePk: string, settings: DiscoverySettings): Promise<string> {
  if (settings.adherenceProfile.trim()) return settings.adherenceProfile;
  const profile = await store.get<Profile>(workspacePk, PROFILE_SK);
  if (profile?.adherence?.trim()) return profile.adherence;
  for (const market of MARKETS) {
    const master = await store.get<MasterProfile>(workspacePk, masterSk(market));
    if (master?.content.trim()) return master.content.slice(0, 8_000);
  }
  return "";
}

/** Collects unless someone did it in the last half hour, or is doing it now. */
async function collectShared(store: KeyValueStore, started: number) {
  const last = await lastRun(store);
  if (last && started - new Date(last.startedAt).getTime() < COLLECTION_REUSE_MS) {
    return { run: last, reused: true };
  }
  if (!(await acquireLease("COLLECT", started))) {
    // Someone is collecting right now: score what is already there.
    return { run: last, reused: true };
  }
  try {
    const { run, touchedJobs } = await collect(store, await buildSources(store), "manual");
    log("collected", { newJobs: run.newJobs, touched: touchedJobs.length });

    // The shared filters, on new or changed jobs, plus any a crashed run left behind.
    const unjudged = new Map<string, DiscoveredJob>(touchedJobs.map((j) => [j.jobKey, j]));
    const recent = await store.recentJobs(new Date(started - RETENTION_MS));
    const purged = await purgeBlocked(store, recent);
    if (purged) log("purgedBlocked", { purged });
    const scoreSince = new Date(started - SCORE_WINDOW_MS).toISOString();
    for (const job of recent) {
      if (job.gsi1sk < scoreSince || blockedCompany(job.company)) continue;
      if (job.needsEvaluation && !unjudged.has(job.jobKey)) unjudged.set(job.jobKey, job);
    }
    const evaluated = await evaluatePending(store, [...unjudged.values()]);
    log("evaluated", { ...evaluated, jobs: undefined });
    return { run, reused: false };
  } finally {
    await releaseLease("COLLECT");
  }
}

async function runFor(workspace: string, username: string, started: number, context?: { getRemainingTimeInMillis(): number }) {
  const store = dynamoStore;
  const pk = userPk(workspace);
  const owner = isMaster(username);
  // Leave two minutes for alerts and the run log.
  const deadline = started + (context ? context.getRemainingTimeInMillis() : 14 * 60_000) - 120_000;

  const settings = await getSettings(store, pk, owner);
  const collection = await collectShared(store, started);

  const empty: ScoreStats = {
    calls: 0, evaluated: 0, discardedByRules: 0, scored: 0, review: 0, discardedByLlm: 0, belowMinimum: 0, pending: 0, errors: [],
  };
  const profile = await adherenceFor(store, pk, settings);
  let scored = empty;
  /** Dollars this run's Claude calls cost, all charged to this person. */
  let charged = 0;
  if (!profile.trim()) {
    scored = { ...empty, errors: ["sem perfil: suba seu currículo no dashboard ou escreva o perfil em settings"] };
  } else if (!llmReady() || (await keyExpired())) {
    scored = { ...empty, errors: ["a chave da API do Claude venceu ou não está configurada"] };
  } else {
    takeSpend();
    // Every batch is charged as it finishes, and checked before the next one.
    const canSpend = async () => {
      const spent = takeSpend();
      charged += spent;
      await addSpend(workspace, spent);
      return !(await allowance({ username, workspace })).exhausted;
    };
    scored = await scorePending(store, pk, { ...settings, adherenceProfile: profile }, claudeGenerateJson, llmConfigFromEnv(), {
      deadline,
      canSpend,
    });
    const rest = takeSpend();
    charged += rest;
    await addSpend(workspace, rest);
  }
  log("scored", { ...scored, workspace });

  // Alert: the owner only.
  let alerts: { sent: number; skipped?: string; error?: string } = { sent: 0 };
  if (owner && settings.alertEmail) {
    try {
      await ensureVerifiedRecipient(store, settings);
      const fresh = await getSettings(store, pk, owner);
      const evaluations = await evaluationsOf(store, pk);
      const views = (await scorableJobs(store))
        .filter((job) => evaluations.has(job.jobKey))
        .map((job) => viewFor(job, evaluations.get(job.jobKey)));
      alerts = await sendAlerts(store, fresh, views, async (job, at) => {
        const evaluation = evaluations.get(job.jobKey);
        if (evaluation) await store.put<JobEval>({ ...evaluation, alertedAt: at });
      });
    } catch (error) {
      alerts = { sent: 0, error: (error as Error).message.slice(0, 200) };
    }
  }

  const shared = collection.run;
  const finished: Run = {
    pk,
    sk: userRunSk(new Date(started).toISOString()),
    trigger: "manual",
    startedAt: new Date(started).toISOString(),
    finishedAt: new Date().toISOString(),
    sources: collection.reused ? [] : shared?.sources ?? [],
    newJobs: collection.reused ? 0 : shared?.newJobs ?? 0,
    reusedCollectionAt: collection.reused ? shared?.startedAt : undefined,
    llmCalls: scored.calls,
    alertsSent: alerts.sent,
    costUsd: Number(charged.toFixed(6)),
    evaluation: {
      evaluated: scored.evaluated,
      discardedByRules: scored.discardedByRules,
      scored: scored.scored,
      review: scored.review,
      discardedByLlm: scored.discardedByLlm,
      belowMinimum: scored.belowMinimum,
      pending: scored.pending,
      llmStoppedBy: scored.stoppedBy,
      llmErrors: scored.errors.length ? scored.errors : undefined,
      alertSkipped: alerts.skipped ?? alerts.error,
    },
  };
  for (const key of Object.keys(finished) as (keyof Run)[]) if (finished[key] === undefined) delete finished[key];
  await store.put(finished);
  log("done", { ms: Date.now() - started, workspace });
  return { ok: true, runId: finished.sk, llmCalls: scored.calls };
}

