// AI buttons do not ask before every click: the cost is explained once, in a
// step of the onboarding the person must agree to (Onboarding.tsx). What stays
// here is the demo, which is read-only: its AI buttons say so instead of
// calling the server.

/** Set by the app once it knows who is signed in (GET /ai/status). */
let context: { demo: boolean; budgetUsd: number | null; spentUsd: number } = { demo: false, budgetUsd: null, spentUsd: 0 };
export function setCostContext(next: typeof context) {
  context = next;
}

const DEMO_NOTE = "the demo is read-only. contact the developer for an account to try the ai.";

/** False (with a note) for the demo account; true for everyone else. */
export function allowAi(): boolean {
  if (context.demo) {
    window.alert(DEMO_NOTE);
    return false;
  }
  return true;
}
