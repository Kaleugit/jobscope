// Whether the Claude key still works. There is no end date to configure: the
// first time Claude refuses the key (401/403), the worker records it here, and
// from then on every page shows that the key expired and AI actions are
// refused up front. The record names the key by a short hash, so deploying a
// new key clears the message by itself: its hash no longer matches.

import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE_NAME } from "./db";

export const KEY_EXPIRED_MESSAGE = "the claude api key expired. contact the developer for a new key.";

const RECORD = { pk: "SYSTEM#AI", sk: "KEY_REJECTED" };

/** A short, one-way name for a key: enough to tell keys apart, useless to call the API. */
export const keyId = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

/**
 * The key this Lambda runs with. The API Lambda never calls Claude and gets
 * only ANTHROPIC_KEY_ID; the workers derive it from the key itself.
 */
export function currentKeyId(): string {
  if (process.env.ANTHROPIC_KEY_ID) return process.env.ANTHROPIC_KEY_ID;
  return process.env.ANTHROPIC_API_KEY ? keyId(process.env.ANTHROPIC_API_KEY) : "";
}

/** Claude said the key itself is no good: invalid, revoked or expired. */
export const isKeyRejected = (error: unknown) =>
  error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError;

export async function markKeyRejected(): Promise<void> {
  const id = currentKeyId();
  if (!id) return;
  await ddb.send(new PutCommand({ TableName: TABLE_NAME, Item: { ...RECORD, keyId: id, at: new Date().toISOString() } }));
}

/** True when there is no key, or when the key deployed now is the one Claude refused. */
export async function keyExpired(): Promise<boolean> {
  const id = currentKeyId();
  if (!id) return true;
  const record = (await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: RECORD }))).Item;
  return record?.keyId === id;
}
