// The person's profile as the AI reads it: the resume plus "about you".
// Joined at the moment of use, never merged by a model, so it is never stale
// and nothing the person wrote gets rewritten.

import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ABOUT_SK, ddb, TABLE_NAME, type AboutYou } from "./db";

export async function getAbout(pk: string): Promise<AboutYou | undefined> {
  const result = await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk, sk: ABOUT_SK } }));
  const item = result.Item as AboutYou | undefined;
  return item?.content.trim() ? item : undefined;
}

/** Discovery scores against this: the resume summary, then what the person wrote. */
export function scoringProfile(resumeSummary: string | undefined, about: string | undefined): string {
  const parts: string[] = [];
  if (resumeSummary?.trim()) parts.push(`FROM THE RESUME:\n${resumeSummary.trim()}`);
  if (about?.trim()) {
    parts.push(`WRITTEN BY THE PERSON (wins where it disagrees with the resume):\n${about.trim().slice(0, 8_000)}`);
  }
  return parts.join("\n\n");
}
