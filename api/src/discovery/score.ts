// One person's side of discovery: their settings, the view of a shared job
// through their evaluation, and the scoring of the shared jobs they have not
// judged yet, against their own profile, in batches of 8.

import { BudgetExhausted, runQueue, type GenerateJson, type LlmConfig } from "./llm";
import {
  applyJudgement,
  BATCH_RESPONSE_SCHEMA,
  buildBatchPrompt,
  splitBatchAnswer,
  type BatchItem,
} from "./judge";
import {
  DEFAULT_SETTINGS,
  DISC_JOBDESC_PK,
  DISC_SETTINGS_PK,
  DISC_SETTINGS_SK,
  evalSk,
  PERSONAL_FIELDS,
  USER_SETTINGS_SK,
  type DiscoveredJob,
  type DiscoverySettings,
  type JobDescription,
  type JobEval,
} from "./model";
import { blockedCompany, judgeBarrier } from "./rules";
import type { KeyValueStore } from "./store";

export const BATCH_SIZE = 8;
/** A job whose batches failed this many times goes to review instead of retrying forever. */
export const MAX_LLM_ATTEMPTS = 2;
/** Jobs older than this are not worth a call: a few days before they expire anyway. */
export const SCORE_WINDOW_MS = 21 * 24 * 60 * 60 * 1000;

// ── settings ─────────────────────────────────────────────────────────────

/**
 * A person's discovery settings. The owner's used to be one global item: when
 * the owner has no item of their own yet, that one is read instead.
 */
export async function getSettings(store: KeyValueStore, workspacePk: string, isOwner = false): Promise<DiscoverySettings> {
  const own = await store.get<DiscoverySettings>(workspacePk, USER_SETTINGS_SK);
  const legacy = !own && isOwner ? await store.get<DiscoverySettings>(DISC_SETTINGS_PK, DISC_SETTINGS_SK) : undefined;
  return {
    updatedAt: "",
    ...DEFAULT_SETTINGS,
    ...(legacy ?? {}),
    ...(own ?? {}),
    pk: workspacePk,
    sk: USER_SETTINGS_SK,
  };
}

// ── the view of a shared job through one person's evaluation ─────────────

/** The shared job without anything that belongs to a person (older items still carry the owner's). */
export function sharedPart(job: DiscoveredJob): DiscoveredJob {
  const next = { ...job } as Record<string, unknown>;
  for (const field of PERSONAL_FIELDS) delete next[field];
  // A LATAM verdict the LLM gave belongs to the evaluation that asked for it.
  if (job.latam?.decidedBy === "llm") delete next.latam;
  return { ...(next as unknown as DiscoveredJob), triage: "new", triageHistory: [] };
}

/** What one person sees: the shared job with their evaluation on top. */
export function viewFor(job: DiscoveredJob, evaluation?: JobEval): DiscoveredJob {
  const base = sharedPart(job);
  if (!evaluation) return { ...base, llmStatus: "pending" };
  const { pk: _pk, sk: _sk, jobKey: _k, descriptionHash: _h, publishedAt: _p, ttl: _t, latam, ...personal } = evaluation;
  return { ...base, ...personal, ...(latam ? { latam } : {}) };
}

/** Folds a judged view back into the person's evaluation. */
export function evalFromView(view: DiscoveredJob, previous: JobEval): JobEval {
  const next: JobEval = {
    ...previous,
    llmStatus: view.llmStatus,
    contractType: view.contractType,
    timezoneRequirement: view.timezoneRequirement,
    score: view.score,
    scoreReason: view.scoreReason,
    reviewReason: view.reviewReason,
    llmAttempts: view.llmAttempts,
    discardReason: view.discardReason,
  };
  if (view.latam?.decidedBy === "llm") next.latam = view.latam;
  for (const key of Object.keys(next) as (keyof JobEval)[]) if (next[key] === undefined) delete next[key];
  return next;
}

function newEval(workspacePk: string, job: DiscoveredJob, previous?: JobEval): JobEval {
  return {
    pk: workspacePk,
    sk: evalSk(job.jobKey),
    jobKey: job.jobKey,
    descriptionHash: job.descriptionHash,
    publishedAt: job.publishedAt,
    llmStatus: "pending",
    triage: previous?.triage ?? "new",
    triageHistory: previous?.triageHistory ?? [],
    ...(previous?.applicationId ? { applicationId: previous.applicationId } : {}),
    ...(job.ttl ? { ttl: job.ttl } : {}),
  };
}

export async function evaluationsOf(store: KeyValueStore, workspacePk: string): Promise<Map<string, JobEval>> {
  const items = await store.query<JobEval>(workspacePk, { skBeginsWith: "DEVAL#" });
  return new Map(items.map((e) => [e.jobKey, e]));
}

/** Shared jobs that passed the shared filters, inside the score window. */
export async function scorableJobs(store: KeyValueStore, now = new Date()): Promise<DiscoveredJob[]> {
  const jobs = await store.recentJobs(new Date(now.getTime() - SCORE_WINDOW_MS));
  return jobs.filter((j) => j.llmStatus !== "not_needed" && !j.needsEvaluation && !blockedCompany(j.company));
}

// ── scoring ──────────────────────────────────────────────────────────────

export interface ScoreStats {
  calls: number;
  /** New evaluations opened in this run (jobs this person had not seen). */
  evaluated: number;
  /** Removed by this person's Experience Barrier. */
  discardedByRules: number;
  scored: number;
  review: number;
  discardedByLlm: number;
  /** Scored below this person's Minimum Score. */
  belowMinimum: number;
  /** Still pending after this run (cap, quota, budget or a failed batch). */
  pending: number;
  stoppedBy?: "cap" | "quota" | "budget";
  errors: string[];
}

function failedAttempt(evaluation: JobEval, problem: string): JobEval {
  const attempts = (evaluation.llmAttempts ?? 0) + 1;
  return attempts >= MAX_LLM_ATTEMPTS
    ? { ...evaluation, llmAttempts: attempts, llmStatus: "review", reviewReason: problem }
    : { ...evaluation, llmAttempts: attempts };
}

const description = async (store: KeyValueStore, jobKey: string) =>
  (await store.get<JobDescription>(DISC_JOBDESC_PK, jobKey))?.description ?? "";

/**
 * Opens an evaluation for every shared job this person has not judged (or
 * whose text changed since), applying their Experience Barrier, then scores
 * the pending ones against their profile, freshest first. Stops at the call
 * cap, the API quota, their budget or the deadline; the rest waits for their
 * next run. Shared jobs are never written here.
 */
export async function scorePending(
  store: KeyValueStore,
  workspacePk: string,
  settings: DiscoverySettings,
  generate: GenerateJson,
  config: Pick<LlmConfig, "intervalMs" | "maxCalls">,
  options: { deadline?: number; batchSize?: number; now?: Date; canSpend?: () => Promise<boolean> } = {}
): Promise<ScoreStats> {
  const now = options.now ?? new Date();
  const stats: ScoreStats = {
    calls: 0, evaluated: 0, discardedByRules: 0, scored: 0, review: 0, discardedByLlm: 0, belowMinimum: 0, pending: 0, errors: [],
  };

  const shared = new Map((await scorableJobs(store, now)).map((j) => [j.jobKey, j]));
  const evaluations = await evaluationsOf(store, workspacePk);

  // 1. Open evaluations: the barrier is personal (it reads their years).
  for (const job of shared.values()) {
    const previous = evaluations.get(job.jobKey);
    const stale = previous && previous.descriptionHash !== job.descriptionHash && previous.triage !== "promoted";
    if (previous && !stale) continue;
    const barrier = judgeBarrier(job, await description(store, job.jobKey), settings.ownerYears);
    const evaluation: JobEval = { ...newEval(workspacePk, job, previous), experienceBarrier: barrier };
    if (barrier.blocked) {
      evaluation.llmStatus = "done";
      evaluation.discardReason = `Barreira de Experiência: ${barrier.reason}`;
      stats.discardedByRules++;
    }
    await store.put(evaluation);
    evaluations.set(job.jobKey, evaluation);
    stats.evaluated++;
  }

  // 2. Score what is pending, freshest first.
  const pendingOf = () =>
    [...evaluations.values()]
      .filter((e) => e.llmStatus === "pending" && !e.discardReason && shared.has(e.jobKey))
      .sort((a, b) => (a.publishedAt < b.publishedAt ? 1 : -1));
  const size = options.batchSize ?? BATCH_SIZE;
  const pending = pendingOf();
  const batches: JobEval[][] = [];
  for (let i = 0; i < pending.length; i += size) batches.push(pending.slice(i, i + size));

  const queue = await runQueue(
    batches,
    config,
    async (batch) => {
      if (options.canSpend && !(await options.canSpend())) throw new BudgetExhausted();
      const items: BatchItem[] = [];
      for (const [index, evaluation] of batch.entries()) {
        const job = viewFor(shared.get(evaluation.jobKey)!, evaluation);
        items.push({ id: `p${index + 1}`, job, description: await description(store, evaluation.jobKey) });
      }

      let raw: string;
      try {
        raw = await generate(buildBatchPrompt(items, settings.adherenceProfile), BATCH_RESPONSE_SCHEMA);
      } catch (error) {
        if ((error as Error).name === "QuotaExhausted") throw error;
        // Network or API error: nothing was judged, try again next run.
        stats.errors.push((error as Error).message.slice(0, 200));
        return;
      }

      const answers = splitBatchAnswer(raw);
      for (const [index, item] of items.entries()) {
        const previous = batch[index];
        const entry = answers?.get(item.id);
        let next: JobEval;
        if (!answers) next = failedAttempt(previous, "resposta do LLM não é JSON válido");
        else if (!entry) next = failedAttempt(previous, "o LLM não devolveu resultado para esta vaga");
        else next = evalFromView(applyJudgement(item.job, item.description, entry).job, previous);

        if (next.llmStatus === "review") stats.review++;
        const lowScore = next.llmStatus === "done" && !next.discardReason && (next.score ?? 0) < settings.minScore;
        if (next.triage !== "promoted") {
          if (lowScore) {
            stats.belowMinimum++;
            next.discardReason = `nota ${next.score} abaixo da mínima ${settings.minScore}`;
          } else if (next.discardReason) {
            stats.discardedByLlm++;
          }
        }
        if (next.llmStatus === "done" && !next.discardReason) stats.scored++;
        await store.put(next);
        evaluations.set(next.jobKey, next);
      }
    },
    options.deadline
  );

  stats.calls = queue.calls;
  stats.stoppedBy = queue.stoppedBy;
  stats.pending = pendingOf().length;
  return stats;
}
