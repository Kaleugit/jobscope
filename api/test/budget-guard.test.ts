import { beforeEach, describe, expect, it, vi } from "vitest";
import { BudgetExhausted, chargeTo, createMessage } from "../src/lib/claude";

// The cap is checked against DynamoDB and the call goes to Anthropic: both faked.
const state = { spent: 0, budget: 1 as number | null, calls: 0 };

vi.mock("../src/lib/access", () => ({
  allowance: vi.fn(async () => ({
    budgetUsd: state.budget,
    spentUsd: state.spent,
    exhausted: state.budget !== null && state.spent >= state.budget,
  })),
  addSpend: vi.fn(async (_workspace: string, usd: number) => {
    state.spent += usd;
  }),
  budgetMessage: (budget: number) => `cap ${budget} reached`,
}));

vi.mock("@anthropic-ai/sdk", () => {
  class Anthropic {
    messages = {
      stream: vi.fn(() => ({
        finalMessage: async () => {
          state.calls++;
          // 1M input tokens at Haiku prices: US$ 0.10 a call.
          return { model: "claude-haiku-5-5", content: [], stop_reason: "end_turn", usage: { input_tokens: 1_000_000, output_tokens: 0 } };
        },
      })),
    };
  }
  return { default: Anthropic };
});

const params = { model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user" as const, content: "hi" }] };

describe("the budget guard", () => {
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = "test";
    Object.assign(state, { spent: 0, budget: 1, calls: 0 });
    chargeTo({ workspace: "ws", username: "tester" });
  });

  it("charges every call the moment it ends", async () => {
    await createMessage(params);
    await createMessage(params);
    expect(state.spent).toBeCloseTo(0.2);
  });

  it("stops a runaway loop at the cap, without calling Claude again", async () => {
    let refused: unknown;
    for (let i = 0; i < 100; i++) {
      try {
        await createMessage(params);
      } catch (error) {
        refused = error;
        break;
      }
    }
    expect(refused).toBeInstanceOf(BudgetExhausted);
    // Stops right at the cap: at most one call past it (US$ 0.10 here), never the loop.
    expect(state.calls).toBeLessThanOrEqual(11);
    expect(state.spent).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(state.spent).toBeLessThan(1.2);
  });

  it("lets an account without a cap through", async () => {
    state.budget = null;
    state.spent = 50;
    await createMessage(params);
    expect(state.calls).toBe(1);
  });
});
