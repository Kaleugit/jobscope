// Claude client for discovery and the sequential call queue. Each request
// scores a batch of jobs and comes back as JSON that matches the schema
// (structured outputs), so a broken envelope is the exception, not the rule.

import Anthropic from "@anthropic-ai/sdk";
import { assertAnswered, BudgetExhausted as CapReached, createMessage, hasClaudeKey, logUsage, MODEL, textOf } from "../lib/claude";
import { isKeyRejected, KEY_EXPIRED_MESSAGE, markKeyRejected } from "../lib/ai-key";
import { sleep } from "./http";

export interface LlmConfig {
  /** Spacing between calls. Paid tier: no per-day quota to pace around. */
  intervalMs: number;
  /** Hard cap per run; what is left stays pending for the next run. */
  maxCalls: number;
}

export function llmConfigFromEnv(): LlmConfig {
  return {
    intervalMs: Number(process.env.DISCOVERY_LLM_INTERVAL_MS ?? 0),
    // Each call scores a batch of 8 jobs.
    maxCalls: Number(process.env.DISCOVERY_MAX_LLM_CALLS ?? 30),
  };
}

export const llmReady = hasClaudeKey;

/** The API kept refusing for rate or credit: stop calling for this run. */
export class QuotaExhausted extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExhausted";
  }
}

/** The person's AI budget ran out: stop scoring, the rest waits. */
export class BudgetExhausted extends Error {
  constructor() {
    super("the ai budget is used up");
    this.name = "BudgetExhausted";
  }
}

export type GenerateJson = (prompt: string, schema: Record<string, unknown>) => Promise<string>;

/** One batch request. Rate limits and credit problems stop the run; anything else fails only this batch. */
export const claudeGenerateJson: GenerateJson = async (prompt, schema) => {
  try {
    const message = await createMessage({
      model: MODEL,
      max_tokens: 8_000,
      // Classification against a rubric: low effort holds the quality and keeps a call short.
      output_config: { effort: "low", format: { type: "json_schema", schema } },
      messages: [{ role: "user", content: prompt }],
    });
    logUsage("discovery-score", message);
    assertAnswered(message);
    return textOf(message);
  } catch (error) {
    // The SDK already retried 429s; still limited, or out of credit, means stop.
    if (error instanceof Anthropic.RateLimitError) throw new QuotaExhausted(`rate limited: ${error.message.slice(0, 160)}`);
    if (error instanceof Anthropic.BadRequestError && /credit balance/i.test(error.message)) {
      throw new QuotaExhausted("Anthropic credit balance is too low");
    }
    if (isKeyRejected(error)) {
      await markKeyRejected();
      throw new QuotaExhausted(KEY_EXPIRED_MESSAGE);
    }
    // The account's cap: the whole run stops here.
    if (error instanceof CapReached) throw new BudgetExhausted();
    throw error;
  }
};

export interface QueueResult<T> {
  done: T[];
  /** Items not attempted because the cap or the quota stopped the queue. */
  leftover: number;
  calls: number;
  stoppedBy?: "cap" | "quota" | "budget";
}

/** Runs one call per item, in order, spaced by intervalMs, stopping at the cap or the quota. */
export async function runQueue<I, T>(
  items: I[],
  config: Pick<LlmConfig, "intervalMs" | "maxCalls">,
  work: (item: I) => Promise<T>,
  deadline?: number
): Promise<QueueResult<T>> {
  const done: T[] = [];
  let calls = 0;
  for (let i = 0; i < items.length; i++) {
    if (calls >= config.maxCalls) return { done, leftover: items.length - i, calls, stoppedBy: "cap" };
    if (deadline && Date.now() > deadline) return { done, leftover: items.length - i, calls, stoppedBy: "cap" };
    if (calls > 0 && config.intervalMs > 0) await sleep(config.intervalMs);
    calls++;
    try {
      done.push(await work(items[i]));
    } catch (error) {
      if (error instanceof QuotaExhausted) {
        return { done, leftover: items.length - i, calls, stoppedBy: "quota" };
      }
      if (error instanceof BudgetExhausted) {
        // Checked before the call: this one did not happen.
        return { done, leftover: items.length - i, calls: calls - 1, stoppedBy: "budget" };
      }
      throw error;
    }
  }
  return { done, leftover: 0, calls };
}
