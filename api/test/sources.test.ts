import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { NormalizedJob } from "../src/discovery/model";
import { parseAshby, parseGreenhouse, parseLever } from "../src/discovery/sources/ats";
import { parseHimalayas } from "../src/discovery/sources/himalayas";
import { parseRemoteOk } from "../src/discovery/sources/remoteok";
import { parseRemotive } from "../src/discovery/sources/remotive";
import { parseFourDayWeek } from "../src/discovery/sources/fourdayweek";
import { parseRebase } from "../src/discovery/sources/rebase";
import { expandCountryCodes, markdownToText, normalizeYc, readPageData, relativeAgeMs, selectPostings, type YcPosting } from "../src/discovery/sources/ycombinator";
import { evaluateRules } from "../src/discovery/rules";

// Fixtures are real responses captured on 2026-11-20, trimmed to a few items
// with descriptions cut short (this repo is public; jobs are not republished).
const fixture = (name: string) => readFileSync(join(__dirname, "fixtures", name), "utf-8");
const json = (name: string) => JSON.parse(fixture(name));

function expectWellFormed(jobs: NormalizedJob[]) {
  expect(jobs.length).toBeGreaterThan(0);
  for (const job of jobs) {
    expect(job.externalId).toBeTruthy();
    expect(job.url).toMatch(/^https?:\/\//);
    expect(job.company).toBeTruthy();
    expect(job.title).toBeTruthy();
    // Clean text: no tags, no escaped tags left behind.
    expect(job.description).not.toMatch(/<\/?[a-z][^>]*>/i);
    expect(job.description).not.toMatch(/&lt;|&gt;|&amp;/);
    if (job.publishedAt) expect(Number.isNaN(Date.parse(job.publishedAt))).toBe(false);
  }
}

describe("himalayas", () => {
  const jobs = parseHimalayas(json("himalayas.json"));

  it("normalizes every job", () => expectWellFormed(jobs));

  it("treats no location restriction as worldwide", () => {
    const open = jobs.filter((j) => j.hints.includes("location:Worldwide"));
    expect(open.length).toBeGreaterThan(0);
    for (const job of open) expect(job.locationRaw).toBe("Worldwide");
  });

  it("keeps country restrictions, seniority and timezones as hints", () => {
    const brazil = jobs.find((j) => j.hints.includes("location:Brazil"));
    expect(brazil).toBeDefined();
    expect(jobs.some((j) => j.hints.some((h) => h.startsWith("seniority:")))).toBe(true);
  });

  it("converts the epoch-seconds pubDate", () => {
    expect(jobs[0].publishedAt?.startsWith("2026-")).toBe(true);
  });
});

describe("remotive", () => {
  const jobs = parseRemotive(json("remotive.json"));

  it("normalizes every job", () => expectWellFormed(jobs));

  it("reads the zoneless publication date as UTC", () => {
    const raw = json("remotive.json").jobs[0].publication_date as string;
    expect(jobs[0].publishedAt).toBe(new Date(`${raw}Z`).toISOString());
  });

  it("splits candidate_required_location into hints", () => {
    const multi = jobs.find((j) => j.locationRaw.includes(","));
    expect(multi).toBeDefined();
    expect(multi!.hints.filter((h) => h.startsWith("location:")).length).toBeGreaterThan(1);
  });
});

describe("remote ok", () => {
  const raw = json("remoteok.json");
  const jobs = parseRemoteOk(raw);

  it("skips the legal notice in the first element", () => {
    expect(raw[0].legal).toBeDefined();
    expect(jobs).toHaveLength(raw.length - 1);
  });

  it("normalizes every job", () => expectWellFormed(jobs));
});

describe("greenhouse", () => {
  const jobs = parseGreenhouse(json("greenhouse.json"), "Coderoad", "greenhouse:coderoad");

  it("normalizes every job, unescaping the double-escaped content", () => expectWellFormed(jobs));

  it("uses the board's location name", () => {
    expect(jobs[0].locationRaw).toBe("Latin America");
    expect(jobs[0].source).toBe("greenhouse:coderoad");
  });
});

describe("lever", () => {
  const jobs = parseLever(json("lever.json"), "JetBridge", "lever:JetBridge");

  it("normalizes every posting", () => expectWellFormed(jobs));

  it("keeps workplace type and country, so hybrid postings can be dropped", () => {
    expect(jobs.some((j) => j.hints.includes("workplace:hybrid"))).toBe(true);
    expect(jobs.some((j) => j.hints.includes("country:BR"))).toBe(true);
  });
});

describe("ashby", () => {
  const jobs = parseAshby(json("ashby.json"), "Connectly", "ashby:connectly");

  it("normalizes every listed job", () => expectWellFormed(jobs));

  it("keeps the location string", () => {
    expect(jobs.map((j) => j.locationRaw)).toContain("Remote/Brazil");
  });
});

// Captured on 2026-11-24, trimmed the same way.
describe("rebase", () => {
  const jobs = parseRebase(json("rebase.json"));

  it("normalizes every job", () => expectWellFormed(jobs));

  it("links straight to the company's ATS, not the catalog page", () => {
    for (const job of jobs) expect(job.url).not.toContain("rebasedev.com.br");
  });

  it("turns the catalog's Brazil verdict into a confirmed LATAM", () => {
    for (const job of jobs) {
      expect(job.hints).toContain("country:brazil");
      expect(job.hints).toContain("workplace:remote");
    }
    const multi = jobs.find((j) => j.locationRaw.includes(","));
    expect(multi?.hints.filter((h) => h.startsWith("location:")).length).toBeGreaterThan(1);
  });

  it("drops closed jobs", () => {
    const raw = json("rebase.json");
    raw.data[0].closed_at = "2026-11-24T00:00:00Z";
    expect(parseRebase(raw)).toHaveLength(jobs.length - 1);
  });
});

describe("4dayweek", () => {
  const jobs = parseFourDayWeek(json("4dayweek.json"));

  it("normalizes every job", () => expectWellFormed(jobs));

  it("keeps countries as location hints, so Brazil reads as LATAM", () => {
    for (const job of jobs) expect(job.hints).toContain("location:Brazil");
    const outcome = evaluateRules(jobs[0], jobs[0].description, 3);
    expect(outcome.latam.bucket).not.toBe("discarded");
  });

  it("converts salaries from cents", () => {
    const raw = json("4dayweek.json");
    raw.data[0] = { ...raw.data[0], salary_min: 8_000_000, salary_max: 12_000_000, salary_currency: "USD", salary_period: "year" };
    expect(parseFourDayWeek(raw)[0].salary).toBe("USD 80000–120000 /year");
  });
});

describe("y combinator", () => {
  // Listing entries and one job page captured on 2026-12-08, description cut short.
  const { listing, jobPage } = json("ycombinator.json") as { listing: YcPosting[]; jobPage: YcPosting };
  const NOW = new Date("2026-12-08T12:00:00.000Z");

  it("reads the Inertia page object from the data-page attribute", () => {
    const html = `<div id="app" data-page="{&quot;component&quot;:&quot;WaasJobListingsPage&quot;,&quot;props&quot;:{&quot;jobPostings&quot;:[{&quot;id&quot;:1}]}}"></div>`;
    expect(readPageData(html)?.props?.jobPostings).toEqual([{ id: 1 }]);
    expect(readPageData("<html></html>")).toBeUndefined();
  });

  it("drops jobs that need US work authorization, unless they name Brazil", () => {
    const kept = selectPostings(listing);
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(listing.length);
    for (const p of kept) {
      if (/US citizen/.test(p.visa ?? "")) expect(p.location).toContain("BR");
    }
  });

  it("normalizes the job page", () => {
    const jobs = [normalizeYc(jobPage, NOW), ...selectPostings(listing).map((p) => normalizeYc({ ...p, description: "Build things." }, NOW))];
    expectWellFormed(jobs);
    expect(jobs[0].url).toMatch(/^https:\/\/www\.ycombinator\.com\/companies\//);
  });

  it("reads a LATAM location list as Brazil", () => {
    const latam = listing.find((p) => p.location?.includes("BR"));
    const job = normalizeYc(latam!, NOW);
    expect(job.hints).toContain("country:brazil");
    expect(evaluateRules(job, job.description, 3).latam.bucket).not.toBe("discarded");
  });

  it("spells out country codes so the rules can read them", () => {
    const job = normalizeYc({ ...jobPage, location: "IN / Remote (IN)" }, NOW);
    expect(job.locationRaw).toBe("India / Remote (India)");
    expect(expandCountryCodes("San Francisco, CA, US / Remote (US; CA)")).toBe(
      "San Francisco, CA, United States / Remote (United States; Canada)"
    );
    expect(evaluateRules(job, "", 3).latam.bucket).toBe("discarded");
  });

  it("turns relative ages into dates", () => {
    expect(relativeAgeMs("22 days")).toBe(22 * 86_400_000);
    expect(relativeAgeMs("about 1 month")).toBe(30 * 86_400_000);
    expect(relativeAgeMs("over 1 year")).toBe(365 * 86_400_000);
    expect(relativeAgeMs("an hour")).toBe(3_600_000);
    expect(normalizeYc({ ...jobPage, createdAt: "3 days" }, NOW).publishedAt).toBe("2026-12-05T12:00:00.000Z");
  });

  it("flattens markdown to text", () => {
    expect(markdownToText("## Role\n\n**Own** the [API](https://x.y).\n- one\n* two")).toBe("Role\n\nOwn the API.\n• one\n• two");
  });
});
