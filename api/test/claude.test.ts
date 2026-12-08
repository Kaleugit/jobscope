import { afterEach, describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { currentKeyId, isKeyRejected, keyId } from "../src/lib/ai-key";
import { costUsd } from "../src/lib/claude";
import { buildExtraPrompt, cleanExtra, extraSk } from "../src/lib/extras";

describe("refused key", () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it("names a key by a short one-way hash, so a new key reads as a different one", () => {
    expect(keyId("key-a")).toHaveLength(16);
    expect(keyId("key-a")).toBe(keyId("key-a"));
    expect(keyId("key-a")).not.toBe(keyId("key-b"));
    expect(keyId("key-a")).not.toContain("key");
  });

  it("uses the deployed hash in the API Lambda and the key itself in the workers", () => {
    process.env.ANTHROPIC_KEY_ID = "abc";
    expect(currentKeyId()).toBe("abc");
    delete process.env.ANTHROPIC_KEY_ID;
    process.env.ANTHROPIC_API_KEY = "key-a";
    expect(currentKeyId()).toBe(keyId("key-a"));
    delete process.env.ANTHROPIC_API_KEY;
    expect(currentKeyId()).toBe("");
  });

  it("treats 401 and 403 from Claude as a refused key, and nothing else", () => {
    const headers = new Headers();
    expect(isKeyRejected(new Anthropic.AuthenticationError(401, undefined, "invalid x-api-key", headers))).toBe(true);
    expect(isKeyRejected(new Anthropic.PermissionDeniedError(403, undefined, "forbidden", headers))).toBe(true);
    expect(isKeyRejected(new Anthropic.RateLimitError(429, undefined, "slow down", headers))).toBe(false);
    expect(isKeyRejected(new Error("network"))).toBe(false);
  });
});

describe("cost", () => {
  it("prices haiku per million tokens", () => {
    const usage = { input_tokens: 1_000_000, output_tokens: 1_000_000 } as Parameters<typeof costUsd>[1];
    expect(costUsd("claude-haiku-5-5", usage)).toBeCloseTo(0.6);
  });
});

describe("extras", () => {
  it("keys answers apart and messages by kind", () => {
    expect(extraSk("a1", "email")).toBe("EXTRA#a1#email");
    expect(extraSk("a1", "answer", 42)).toBe("EXTRA#a1#answer#42");
  });

  it("drops code fences and keeps dashes for the voice check to find", () => {
    expect(cleanExtra("```\nHi — I build things.\n```")).toBe("Hi — I build things.");
  });

  it("puts the question only in answers and prefers the posting text over the url", () => {
    const base = { company: "Acme", role: "Engineer", skills: ["TypeScript"], jobUrl: "https://x.y/job", jobText: "We need TS." };
    const answer = buildExtraPrompt({ ...base, kind: "answer", question: "Why us?" });
    expect(answer).toContain("QUESTION:\nWhy us?");
    expect(answer).toContain("POSTING TEXT:\nWe need TS.");
    expect(answer).not.toContain("web_fetch");
    expect(buildExtraPrompt({ ...base, kind: "email" })).not.toContain("QUESTION");
  });
});
