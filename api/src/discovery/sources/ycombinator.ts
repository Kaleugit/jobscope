import { fetchText, sleep } from "../http";
import type { NormalizedJob, Source } from "../model";
import { decodeEntities } from "../text";

// Y Combinator's job board (ycombinator.com/jobs, the public face of Work at a
// Startup). There is no API: each page is server-rendered with its data as
// JSON in the root element's data-page attribute (Inertia.js). robots.txt
// allows /jobs and /companies/<slug>/jobs/<id>.
//
// A listing page holds a fixed slice of about 26 jobs and ignores ?page=, so
// coverage comes from reading several listings (remote and Latin America, for
// engineering and science) and merging them by id. A listing has no
// description: the job page has it, in markdown, and is fetched only for the
// jobs that survive the cheap filters below.
//
// "US citizen/visa only" means US work authorization is required: nobody
// living in Brazil can take it, so those are dropped here, before any fetch.
// Unless the location names Brazil: some LATAM postings carry that visa field
// by mistake ("Remote (AR; MX; BR...)" with "US citizen/visa only").
// The board dates a job relatively ("22 days", "about 1 month"); that is
// turned into an approximate date.

const ORIGIN = "https://www.ycombinator.com";
export const YC_LISTINGS = [
  "/jobs/role/software-engineer/remote",
  "/jobs/role/software-engineer/latin-america",
  "/jobs/role/software-engineer/americas",
  "/jobs/role/software-engineer/sao-paulo",
  "/jobs/role/science/remote",
  "/jobs/role/all/remote",
];
/** Engineering and science; the rest (sales, ops, recruiting) is outside the target. */
const ROLES = new Set(["eng", "science"]);
const US_ONLY = /us citizen\/visa only/i;
/** Most YC postings stay open for months; older than this is not news to the panel. */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
/** Politeness: job pages are fetched one at a time, with a gap, and never more than this per run. */
const MAX_DETAILS = 40;
const DETAIL_GAP_MS = 800;

export interface YcPosting {
  id: number | string;
  title: string;
  url: string;
  location?: string | null;
  type?: string | null;
  role?: string | null;
  roleSpecificType?: string | null;
  salaryRange?: string | null;
  minExperience?: string | null;
  visa?: string | null;
  skills?: unknown[] | null;
  companyName?: string | null;
  companyOneLiner?: string | null;
  createdAt?: string | null;
  description?: string | null;
}

/** Reads the Inertia page object out of a server-rendered page. */
export function readPageData(html: string): { component?: string; props?: Record<string, unknown> } | undefined {
  const match = html.match(/data-page="([^"]*)"/);
  if (!match) return undefined;
  try {
    return JSON.parse(decodeEntities(match[1]));
  } catch {
    return undefined;
  }
}

/** "22 days", "about 1 month", "over 1 year", "3 hours" -> milliseconds ago. */
export function relativeAgeMs(text: string): number | undefined {
  const match = text.toLowerCase().match(/(\d+|an?|one)\s+(minute|hour|day|week|month|year)s?/);
  if (!match) return /less than|just now|today/.test(text.toLowerCase()) ? 0 : undefined;
  const n = /^\d+$/.test(match[1]) ? Number(match[1]) : 1;
  const unit = { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 }[
    match[2] as "minute"
  ];
  return n * unit;
}

/** Markdown to plain text: the description is markdown, the pipeline wants clean text. */
export function markdownToText(markdown: string): string {
  return decodeEntities(markdown)
    .replace(/<[^>]+>/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/`+/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** "Remote (AR; MX; BR)" and "AR / MX / BR" both name countries by ISO code. */
function countryCodes(location: string): string[] {
  const codes = new Set<string>();
  for (const part of location.split(/[/;(),]/)) {
    const code = part.trim();
    if (/^[A-Z]{2}$/.test(code)) codes.add(code);
  }
  return [...codes];
}

/** Listing entries that are worth a job-page fetch. */
export function selectPostings(postings: YcPosting[]): YcPosting[] {
  return postings.filter(
    (p) =>
      ROLES.has(p.role ?? "") && (!US_ONLY.test(p.visa ?? "") || countryCodes(p.location ?? "").includes("BR"))
  );
}

const REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });

function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    const name = REGION_NAMES.of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}

/**
 * "IN / Remote (IN; US)" -> "India / Remote (India; United States)": the rules
 * read country names, not codes. In "San Francisco, CA, US" only the last part
 * is a country; "CA" there is California and stays as it is.
 */
export function expandCountryCodes(location: string): string {
  return location
    .split(" / ")
    .map((segment) => {
      const remote = segment.match(/^(.*\()([^)]*)(\).*)$/);
      if (remote) {
        const list = remote[2].split(/([;,]\s*)/).map(countryName).join("");
        return `${remote[1]}${list}${remote[3]}`;
      }
      const parts = segment.split(", ");
      parts[parts.length - 1] = countryName(parts[parts.length - 1].trim());
      return parts.join(", ");
    })
    .join(" / ");
}

export function normalizeYc(posting: YcPosting, now = new Date()): NormalizedJob {
  const raw = (posting.location ?? "").trim();
  const location = expandCountryCodes(raw);
  const ageMs = posting.createdAt ? relativeAgeMs(posting.createdAt) : undefined;
  const codes = countryCodes(raw);
  // The visa field stays out of the text: it is wrong often enough (see above)
  // that its "US citizen" would trip the LATAM negative list on a Brazil job.
  const header = [
    posting.companyOneLiner ? `About the company: ${posting.companyOneLiner}` : "",
    posting.minExperience ? `Experience: ${posting.minExperience}` : "",
  ].filter(Boolean);
  return {
    source: "ycombinator",
    externalId: String(posting.id),
    url: `${ORIGIN}${posting.url}`,
    company: posting.companyName ?? "",
    title: posting.title,
    description: [...header, markdownToText(posting.description ?? "")].filter(Boolean).join("\n\n"),
    locationRaw: location,
    tags: [posting.roleSpecificType, ...(posting.skills ?? []).map((s) => (typeof s === "string" ? s : ""))].filter(
      (t): t is string => Boolean(t)
    ),
    salary: posting.salaryRange?.trim() || undefined,
    publishedAt: ageMs === undefined ? undefined : new Date(now.getTime() - ageMs).toISOString(),
    hints: [
      ...location.split("/").map((l) => l.trim()).filter(Boolean).map((l) => `location:${l}`),
      ...(codes.includes("BR") ? ["country:brazil"] : []),
      ...(/remote/i.test(location) ? ["workplace:remote"] : []),
      ...(posting.type ? [`type:${posting.type}`] : []),
    ],
  };
}

export function ycombinator(): Source {
  return {
    id: "ycombinator",
    async fetchJobs(ctx) {
      const now = new Date();
      const oldest = Math.min(ctx.since.getTime(), now.getTime() - MAX_AGE_MS);
      const byId = new Map<string, YcPosting>();
      for (const path of YC_LISTINGS) {
        const page = readPageData(await fetchText(`${ORIGIN}${path}`));
        for (const posting of (page?.props?.jobPostings as YcPosting[] | undefined) ?? []) {
          byId.set(String(posting.id), posting);
        }
        await sleep(DETAIL_GAP_MS);
      }

      const fresh = selectPostings([...byId.values()]).filter((p) => {
        const age = p.createdAt ? relativeAgeMs(p.createdAt) : undefined;
        return age !== undefined && now.getTime() - age >= oldest;
      });

      const jobs: NormalizedJob[] = [];
      for (const posting of fresh.slice(0, MAX_DETAILS)) {
        try {
          const page = readPageData(await fetchText(`${ORIGIN}${posting.url}`));
          const job = page?.props?.job as YcPosting | undefined;
          jobs.push(normalizeYc({ ...posting, description: job?.description ?? "" }, now));
        } catch {
          // One job page failing leaves the others; it is picked up next run.
        }
        await sleep(DETAIL_GAP_MS);
      }
      return jobs;
    },
  };
}
