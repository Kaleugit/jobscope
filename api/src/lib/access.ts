// Who may spend Claude tokens, and how much.
//
//   master  the owner: everything; no limit unless he sets one for himself
//           on the accounts page.
//   demo    the public demo account (its password is on the portfolio):
//           read-only. It shows sample data and never calls Claude, so a
//           visitor cannot spend the owner's credits.
//   tester  any other account: every feature, up to a budget in dollars
//           (US$ 3 unless the owner sets another).
//
// Spend is measured, not estimated: every Claude call adds its real cost
// (tokens x price) to the workspace's usage record.

import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { accountPk, ACCOUNT_SK, isMaster, type Account } from "./auth";
import { ddb, TABLE_NAME, userPk } from "./db";

export const DEFAULT_BUDGET_USD = 3;

/** The shared demo login. Its role in the table may be older than the "demo" role. */
export const DEMO_USERNAME = (process.env.DEMO_USERNAME ?? "user1").toLowerCase();

export const isDemo = (session: { username: string; role?: string }) =>
  session.role === "demo" || session.username === DEMO_USERNAME;

export const DEMO_MESSAGE = "the demo is read-only. contact the developer for an account to try the ai.";

const USAGE_SK = "USAGE";

export async function spentUsd(workspace: string): Promise<number> {
  const item = (await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk: userPk(workspace), sk: USAGE_SK } }))).Item;
  return Number(item?.spentUsd ?? 0);
}

/** Atomic add: two workers finishing at once both count. */
export async function addSpend(workspace: string, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { pk: userPk(workspace), sk: USAGE_SK },
      UpdateExpression: "ADD spentUsd :usd, calls :one SET updatedAt = :now",
      ExpressionAttributeValues: { ":usd": usd, ":one": 1, ":now": new Date().toISOString() },
    })
  );
}

export const budgetOf = (account: Pick<Account, "budgetUsd"> | undefined) =>
  typeof account?.budgetUsd === "number" ? account.budgetUsd : DEFAULT_BUDGET_USD;

export interface Allowance {
  /** null: no limit (the owner). */
  budgetUsd: number | null;
  spentUsd: number;
  exhausted: boolean;
}

export async function allowance(session: { username?: string; workspace: string }): Promise<Allowance> {
  const spent = await spentUsd(session.workspace);
  // A queue message from before usernames were sent: the default cap holds.
  if (!session.username) return { budgetUsd: DEFAULT_BUDGET_USD, spentUsd: spent, exhausted: spent >= DEFAULT_BUDGET_USD };
  const account = (
    await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk: accountPk(session.username), sk: ACCOUNT_SK } }))
  ).Item as Account | undefined;
  const budget = isMaster(session.username) ? ownerBudget(account) : budgetOf(account);
  if (budget === null) return { budgetUsd: null, spentUsd: spent, exhausted: false };
  return { budgetUsd: budget, spentUsd: spent, exhausted: spent >= budget };
}

/** The owner has no cap until he sets one. */
export const ownerBudget = (account: Pick<Account, "budgetUsd"> | undefined) =>
  typeof account?.budgetUsd === "number" ? account.budgetUsd : null;

export const budgetMessage = (budget: number) =>
  `your ai budget (US$ ${budget.toFixed(2)}) is used up. contact the developer for more.`;
