// Every button that calls the Claude API asks first. The estimate per action
// is filled in once it is measured: each call logs an "llm_usage" line with its
// tokens and dollars in CloudWatch (api/src/lib/claude.ts).

export type CostAction =
  | "add-application"
  | "promote-job"
  | "resume-upload"
  | "generate-docs"
  | "write-text"
  | "discovery-run";

const ACTIONS: Record<CostAction, { what: string; estimate?: string }> = {
  "add-application": {
    what: "claude reads the posting page and extracts company, role and skills.",
    // Measured 2026-12-08: US$ 0.0032 with two page fetches, before the cap of one.
    estimate: "about US$ 0.003 (measured)",
  },
  "promote-job": {
    what: "the job goes to your wishlist in //applications, and claude extracts company, role and skills from its text.",
  },
  "resume-upload": {
    what: "claude reads your resume and extracts your name, title, location and skills.",
  },
  "generate-docs": {
    what: "claude writes a resume and a cover letter for this job (up to 3 attempts to fit one page).",
  },
  "write-text": {
    what: "claude writes this text (linkedin message, e-mail or form answer) from your resume and the posting.",
  },
  "discovery-run": {
    what: "collects jobs from every source, then claude scores the new ones in batches of 8.",
  },
};

/** Set by the app once it knows who is signed in (GET /ai/status). */
let context: { demo: boolean; budgetUsd: number | null; spentUsd: number } = { demo: false, budgetUsd: null, spentUsd: 0 };
export function setCostContext(next: typeof context) {
  context = next;
}

const DEMO_NOTE = "the demo is read-only. contact the developer for an account to try the ai.";

/** Native dialog on purpose: it blocks the click until answered, on any device. */
export function confirmCost(action: CostAction): boolean {
  if (context.demo) {
    window.alert(DEMO_NOTE);
    return false;
  }
  const { what, estimate } = ACTIONS[action];
  const left = context.budgetUsd === null ? undefined : Math.max(0, context.budgetUsd - context.spentUsd);
  return window.confirm(
    [
      "this uses the claude api and costs money.",
      "",
      what,
      "",
      `estimated cost: ${estimate ?? "not measured yet"}`,
      ...(left === undefined ? [] : [`your budget left: US$ ${left.toFixed(2)} of ${context.budgetUsd!.toFixed(2)}`]),
      "",
      "continue?",
    ].join("\n")
  );
}
