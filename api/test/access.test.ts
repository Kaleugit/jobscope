import { describe, expect, it } from "vitest";
import { budgetMessage, budgetOf, DEFAULT_BUDGET_USD, isDemo } from "../src/lib/access";
import { takeSpend, logUsage } from "../src/lib/claude";
import type Anthropic from "@anthropic-ai/sdk";

describe("access", () => {
  it("knows the demo by its role, or by the shared login made before the role existed", () => {
    expect(isDemo({ username: "user1", role: "user" })).toBe(true);
    expect(isDemo({ username: "visitor", role: "demo" })).toBe(true);
    expect(isDemo({ username: "friend", role: "tester" })).toBe(false);
  });

  it("gives testers US$ 3 unless the owner set another budget", () => {
    expect(DEFAULT_BUDGET_USD).toBe(3);
    expect(budgetOf({})).toBe(3);
    expect(budgetOf({ budgetUsd: 10 })).toBe(10);
    expect(budgetOf({ budgetUsd: 0 })).toBe(0);
    expect(budgetMessage(3)).toContain("US$ 3.00");
  });

  it("accumulates what each call cost until the worker takes it", () => {
    takeSpend();
    const message = { model: "claude-haiku-5-5", usage: { input_tokens: 1_000_000, output_tokens: 0 } } as Anthropic.Message;
    logUsage("job-extract", message);
    logUsage("job-extract", message);
    expect(takeSpend()).toBeCloseTo(0.2);
    expect(takeSpend()).toBe(0);
  });
});
