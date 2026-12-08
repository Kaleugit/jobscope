// One person's discovery run, started by their "run" button:
//
//   1. collection (shared): every source, upserted, then the filters that are
//      true for anyone. Free of tokens. If someone collected in the last 30
//      minutes, that collection is reused instead.
//   2. scoring (theirs): their Experience Barrier and their Work Nature score,
//      against their profile, charged to their AI budget.
//
// Nothing runs on a schedule. Idempotent: postings upsert on (source,
// externalId), a person never scores the same text twice, and leases in
// DynamoDB keep two collections, or two runs of one person, from overlapping.

import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { allowance } from "../lib/access";
import { keyExpired } from "../lib/ai-key";
import { isMaster } from "../lib/auth";
import { chargeTo, takeSpend } from "../lib/claude";
import { getAbout, scoringProfile } from "../lib/about";
import { ddb, PROFILE_SK, TABLE_NAME, userPk, type Profile } from "../lib/db";
import { buildSources, collect } from "../discovery/collect";
import { evaluatePending, purgeBlocked } from "../discovery/evaluate";
import { claudeGenerateJson, llmConfigFromEnv, llmReady } from "../discovery/llm";
import { RETENTION_MS, userRunSk, type DiscoveredJob, type Run } from "../discovery/model";
import { getSettings, SCORE_WINDOW_MS, scorePending, type ScoreStats } from "../discovery/score";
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

/** The text the score is judged against: the resume summary plus "about you". */
export async function adherenceFor(store: KeyValueStore, workspacePk: string): Promise<string> {
  const [profile, about] = await Promise.all([store.get<Profile>(workspacePk, PROFILE_SK), getAbout(workspacePk)]);
  return scoringProfile(profile?.adherence, about?.content);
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
  // Leave two minutes for the run log.
  const deadline = started + (context ? context.getRemainingTimeInMillis() : 14 * 60_000) - 120_000;

  const settings = await getSettings(store, pk, owner);
  const collection = await collectShared(store, started);

  const empty: ScoreStats = {
    calls: 0, evaluated: 0, discardedByRules: 0, scored: 0, review: 0, discardedByLlm: 0, belowMinimum: 0, pending: 0, errors: [],
  };
  const profile = await adherenceFor(store, pk);
  let scored = empty;
  /** Dollars this run's Claude calls cost, all charged to this person. */
  let charged = 0;
  if (!profile.trim()) {
    scored = { ...empty, errors: ["sem perfil: suba seu currículo ou escreva about you no dashboard"] };
  } else if (!llmReady() || (await keyExpired())) {
    scored = { ...empty, errors: ["a chave da API do Claude venceu ou não está configurada"] };
  } else {
    takeSpend();
    // Every call is charged the moment it ends and refused at the cap
    // (chargeTo in lib/claude.ts); here the run also stops cleanly between batches.
    chargeTo({ workspace, username });
    const canSpend = async () => {
      charged += takeSpend();
      return !(await allowance({ username, workspace })).exhausted;
    };
    scored = await scorePending(store, pk, { ...settings, adherenceProfile: profile }, claudeGenerateJson, llmConfigFromEnv(), {
      deadline,
      canSpend,
    });
    charged += takeSpend();
    chargeTo(undefined);
  }
  log("scored", { ...scored, workspace });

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
    },
  };
  for (const key of Object.keys(finished) as (keyof Run)[]) if (finished[key] === undefined) delete finished[key];
  await store.put(finished);
  log("done", { ms: Date.now() - started, workspace });
  return { ok: true, runId: finished.sk, llmCalls: scored.calls };
}

