import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

export const TABLE_NAME = process.env.TABLE_NAME ?? "";

// Single-table design: pk = USER#<workspace>, sk = APP#<applicationId>.
//
// Every visitor gets their own workspace id, generated in the browser and sent
// on each request, so anyone can try the app with a blank slate without seeing
// (or touching) someone else's data. The id is a capability: whoever holds it
// reaches that workspace, which is the trade this project accepts in exchange
// for having no sign-up wall in front of a portfolio piece.
export const userPk = (workspace: string) => `USER#${workspace}`;

const WORKSPACE_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export function isValidWorkspace(value: unknown): value is string {
  return typeof value === "string" && WORKSPACE_PATTERN.test(value);
}

const client = new DynamoDBClient({});

export const ddb = DynamoDBDocumentClient.from(client, {
  marshallOptions: { removeUndefinedValues: true },
});

export type ApplicationStatus =
  | "wishlist"
  | "applied"
  | "interview"
  | "offer"
  | "rejected";

export const PROFILE_SK = "PROFILE";

export interface Profile {
  pk: string;
  sk: string;
  fileName: string;
  s3Key: string;
  name?: string;
  title?: string;
  location?: string;
  skills?: string[];
  /** Screening summary of the resume; discovery scores jobs against it by default. */
  adherence?: string;
  analysisStatus: "pending" | "done" | "failed";
  uploadedAt: string;
  updatedAt: string;
}

/** The market a resume and a cover letter are written for: LATAM is
 *  contractor and timezone oriented, Finland carries the visa, language and
 *  location disclosures that market expects. */
export const MARKETS = ["latam", "fin"] as const;
export type Market = (typeof MARKETS)[number];

/**
 * "About you": what the person writes about themselves next to the resume,
 * typed or uploaded as markdown. One per workspace. Every AI feature reads it
 * together with the resume, and it wins where the two disagree.
 */
export const ABOUT_SK = "ABOUT";
export const MAX_ABOUT = 50_000;

export interface AboutYou {
  pk: string;
  sk: typeof ABOUT_SK;
  content: string;
  /** Set when it came from an uploaded file. */
  fileName?: string;
  updatedAt: string;
}

export interface GeneratedDocsItem {
  pk: string;
  sk: string;
  applicationId: string;
  company: string;
  role: string;
  market?: Market;
  lang?: string;
  recipient?: string;
  resumeHtml?: string;
  coverLetterHtml?: string;
  coverLetterText?: string;
  angle?: string;
  cut?: string[];
  keywordsCovered?: string[];
  gapsHeLacks?: string[];
  gapsNoRoom?: string[];
  warnings?: string[];
  estimatedFill?: number;
  status: "pending" | "done" | "failed";
  error?: string;
  createdAt: string;
  updatedAt: string;
}

/** A short text for one application (LinkedIn message, e-mail, form answer). */
export interface ExtraItem {
  pk: string;
  /** EXTRA#<applicationId>#<kind>, or EXTRA#<applicationId>#answer#<epoch ms>. */
  sk: string;
  applicationId: string;
  kind: "linkedin-short" | "linkedin-medium" | "email" | "answer";
  market: Market;
  question?: string;
  text?: string;
  status: "pending" | "done" | "failed";
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Application {
  pk: string;
  sk: string;
  id: string;
  company: string;
  role: string;
  url?: string;
  status: ApplicationStatus;
  jdText?: string;
  skills?: string[];
  analysisStatus?: "pending" | "done" | "failed";
  notes?: string;
  createdAt: string;
  updatedAt: string;
}
