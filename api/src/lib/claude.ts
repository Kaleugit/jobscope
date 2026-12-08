// The one Claude client every LLM call goes through. It owns the model choice,
// the refusal check and the usage log: each call prints one "llm_usage" line
// with its tokens and its cost in dollars, so the price of every button can be
// read from CloudWatch instead of guessed.

import Anthropic from "@anthropic-ai/sdk";
import mammoth from "mammoth";
import { addSpend, allowance, budgetMessage } from "./access";

/** Haiku is the cheapest model; ANTHROPIC_MODEL overrides it without a deploy of code. */
export const MODEL = process.env.ANTHROPIC_MODEL || "claude-haiku-5-5";

/** Dollars per million tokens. Haiku 5.5 up to 100K input tokens; a prompt here never gets close. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
};

let client: Anthropic | undefined;

export function claude(): Anthropic {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not configured");
  client ??= new Anthropic({ maxRetries: 3 });
  return client;
}

export const hasClaudeKey = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** Which feature spent the tokens: the label the cost table is built from. */
export type Feature = "job-extract" | "resume-extract" | "docs-generate" | "extra-generate" | "discovery-score";

export function costUsd(model: string, usage: Anthropic.Usage): number {
  const price = PRICES[model] ?? PRICES["claude-haiku-5-5"];
  const input =
    usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1;
  return (input * price.input + usage.output_tokens * price.output) / 1_000_000;
}

/**
 * Dollars spent since the last take. The workers handle one message at a time,
 * so they take it after each message and charge it to that workspace.
 */
let pendingSpend = 0;
export function takeSpend(): number {
  const spent = pendingSpend;
  pendingSpend = 0;
  return spent;
}

/**
 * Who pays for the calls of the task at hand. Each worker sets it before the
 * task; every call then checks the cap before it starts and records its cost
 * the moment it ends. Deterministic on purpose: a loop or a retry nobody meant
 * stops at the cap, whatever the code around it does.
 */
let payer: { workspace: string; username?: string } | undefined;
export function chargeTo(next: { workspace: string; username?: string } | undefined) {
  payer = next;
}

/** The account's cap is reached: no call is made. Never retried. */
export class BudgetExhausted extends Error {}

/** The only way this codebase calls Claude. */
export async function createMessage(params: Anthropic.MessageCreateParamsNonStreaming): Promise<Anthropic.Message> {
  if (payer) {
    const allowed = await allowance(payer);
    if (allowed.exhausted) throw new BudgetExhausted(budgetMessage(allowed.budgetUsd ?? 0));
  }
  // Streamed: the SDK refuses a non-streamed request whose max_tokens could
  // run past 10 minutes (about 21k tokens), and a resume needs more room.
  const message = await claude().messages.stream(params).finalMessage();
  if (payer) await addSpend(payer.workspace, costUsd(MODEL, message.usage));
  return message;
}

export function logUsage(feature: Feature, message: Anthropic.Message, extra: Record<string, unknown> = {}) {
  pendingSpend += costUsd(MODEL, message.usage);
  console.log(
    JSON.stringify({
      msg: "llm_usage",
      feature,
      model: message.model,
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      webFetches: message.usage.server_tool_use?.web_fetch_requests ?? 0,
      costUsd: Number(costUsd(MODEL, message.usage).toFixed(6)),
      ...extra,
    })
  );
}

/** A safety decline comes back as HTTP 200: it is checked before the text is read. */
export function assertAnswered(message: Anthropic.Message) {
  if (message.stop_reason === "refusal") {
    throw new Error(`the model declined: ${message.stop_details?.explanation ?? "no reason given"}`);
  }
  if (message.stop_reason === "max_tokens") {
    throw new Error("the model ran out of output tokens before finishing");
  }
}

export function textOf(message: Anthropic.Message): string {
  return message.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
}

/** A fetch the tool refused because the model sent a malformed input. */
function badFetch(message: Anthropic.Message): boolean {
  return (message.content as unknown as Record<string, unknown>[]).some(
    (block) =>
      block.type === "web_fetch_tool_result" &&
      (block.content as Record<string, unknown> | undefined)?.error_code === "invalid_tool_input"
  );
}

/** The text of every page fetched in this response, to keep instead of fetching it again. */
function fetchedPages(message: Anthropic.Message): string[] {
  const pages: string[] = [];
  for (const block of message.content as unknown as Record<string, unknown>[]) {
    if (block.type !== "web_fetch_tool_result") continue;
    const result = block.content as Record<string, unknown> | undefined;
    const document = result?.content as Record<string, unknown> | undefined;
    const source = document?.source as Record<string, unknown> | undefined;
    if (result?.type === "web_fetch_result" && source?.type === "text" && typeof source.data === "string") {
      pages.push(source.data);
    }
  }
  return pages;
}

/**
 * Every page the model asked for and how it went: a failed fetch otherwise
 * surfaces only as the model's own paraphrase of the error.
 */
function logFetches(feature: Feature, message: Anthropic.Message) {
  for (const block of message.content as unknown as Record<string, unknown>[]) {
    if (block.type === "server_tool_use" && block.name === "web_fetch") {
      console.log(JSON.stringify({ msg: "web_fetch_request", feature, id: block.id, input: block.input }));
    }
    if (block.type === "web_fetch_tool_result") {
      const content = (block.content ?? {}) as Record<string, unknown>;
      console.log(
        JSON.stringify({
          msg: "web_fetch_result",
          feature,
          id: block.tool_use_id,
          type: content.type,
          errorCode: content.error_code,
          url: content.url,
        })
      );
    }
  }
}

/**
 * One request that may use the web fetch tool. A server-tool turn can stop
 * with "pause_turn"; the conversation is sent back as is to let it finish.
 * Usage is summed over every round trip and logged once.
 */
export async function createWithServerTools(
  feature: Feature,
  params: Omit<Anthropic.MessageCreateParamsNonStreaming, "model">,
  hooks?: { onFetched?: (pages: string[]) => void }
): Promise<Anthropic.Message> {
  let messages = [...params.messages];
  const total = { input: 0, output: 0, fetches: 0, cost: 0 };
  let retriedBadFetch = false;
  for (let round = 0; ; round++) {
    const message = await createMessage({ ...params, model: MODEL, messages });
    total.input += message.usage.input_tokens;
    total.output += message.usage.output_tokens;
    total.fetches += message.usage.server_tool_use?.web_fetch_requests ?? 0;
    total.cost += costUsd(MODEL, message.usage);
    pendingSpend += costUsd(MODEL, message.usage);
    logFetches(feature, message);
    hooks?.onFetched?.(fetchedPages(message));
    if (!retriedBadFetch && badFetch(message)) {
      // The model malformed the fetch call ({"params": {"url": ...}}): start over once.
      retriedBadFetch = true;
      messages = [...params.messages];
      continue;
    }
    if (message.stop_reason === "pause_turn" && round < 3) {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    console.log(
      JSON.stringify({
        msg: "llm_usage",
        feature,
        model: message.model,
        inputTokens: total.input,
        outputTokens: total.output,
        webFetches: total.fetches,
        rounds: round + 1,
        costUsd: Number(total.cost.toFixed(6)),
      })
    );
    assertAnswered(message);
    return message;
  }
}

/** The page fetcher the model uses to read a job posting by its URL. */
export const WEB_FETCH_TOOL: Anthropic.WebFetchTool20260318 = {
  type: "web_fetch_20260318",
  name: "web_fetch",
  // One page is the posting; a second fetch measured as doubling the cost for nothing.
  max_uses: 1,
  // A job posting fits; a page past this is noise (cookie walls, footers) and only costs tokens.
  max_content_tokens: 20_000,
};

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/**
 * Turns an uploaded resume into a content block Claude reads. PDF goes in as a
 * document (text and layout); Word has no native block, so its text is
 * extracted here; anything else is read as plain text.
 */
export async function fileBlock(
  base64: string,
  mimeType: string,
  fileName = ""
): Promise<Anthropic.ContentBlockParam> {
  if (mimeType === "application/pdf" || fileName.toLowerCase().endsWith(".pdf")) {
    return { type: "document", source: { type: "base64", media_type: "application/pdf", data: base64 } };
  }
  const buffer = Buffer.from(base64, "base64");
  const text =
    mimeType === DOCX || fileName.toLowerCase().endsWith(".docx")
      ? (await mammoth.extractRawText({ buffer })).value
      : buffer.toString("utf-8");
  if (!text.trim()) throw new Error("the resume file has no readable text");
  return { type: "text", text: `<resume_file>\n${text.slice(0, 60_000)}\n</resume_file>` };
}
