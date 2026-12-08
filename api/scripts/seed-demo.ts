// Fills the public demo account with sample data, so a visitor sees every page
// working without spending a token: the demo is read-only (lib/access.ts).
// Everything here is fictional: the candidate, the companies and the links.
//
// Replaces only the demo workspace's own items (applications, resume profile,
// about you, documents, texts, discovery sample jobs, run and settings); nothing else in
// the table is touched. Safe to re-run.
//
// The discovery jobs live in the demo's own partition (DEMOJOB#), not among the
// shared DISC# jobs: no one else sees them and no run ever scores them.
//
//   TABLE_NAME=<table> npx tsx api/scripts/seed-demo.ts            # writes
//   TABLE_NAME=<table> npx tsx api/scripts/seed-demo.ts --dry-run  # only prints

import { BatchWriteCommand, GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { DEMO_USERNAME } from "../src/lib/access";
import { accountPk, ACCOUNT_SK, type Account } from "../src/lib/auth";
import { compose } from "../src/lib/cv-template";
import { ABOUT_SK, ddb, PROFILE_SK, TABLE_NAME, userPk } from "../src/lib/db";
import { USER_SETTINGS_SK, userRunSk, type ContractType, type LatamBucket, type LlmStatus } from "../src/discovery/model";
import { DEMO_JOB_PREFIX } from "../src/discovery/routes";

const DRY_RUN = process.argv.includes("--dry-run");
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const hour = (n: number) => new Date(Date.now() - n * 3_600_000).toISOString();

const APPS = [
  {
    id: "demo-northwind",
    company: "Northwind Labs",
    role: "Full-Stack Engineer (LLM features)",
    status: "interview",
    skills: ["TypeScript", "React", "Node.js", "AWS Lambda", "DynamoDB", "LLM APIs", "Prompt evaluation", "REST APIs"],
    age: 6,
  },
  {
    id: "demo-orbital",
    company: "Orbital Pay",
    role: "Backend Engineer, Payments",
    status: "applied",
    skills: ["Node.js", "PostgreSQL", "Kafka", "Docker", "REST APIs", "AWS", "Idempotency"],
    age: 4,
  },
  {
    id: "demo-tidepool",
    company: "Tidepool Analytics",
    role: "Data Engineer",
    status: "wishlist",
    skills: ["Python", "SQL", "Airflow", "dbt", "AWS", "Power BI"],
    age: 2,
  },
  {
    id: "demo-lumen",
    company: "Lumen Robotics",
    role: "Frontend Engineer",
    status: "rejected",
    skills: ["React", "TypeScript", "Accessibility", "Testing Library", "Design systems"],
    age: 15,
  },
  {
    id: "demo-brightline",
    company: "Brightline Health",
    role: "Software Engineer, Integrations",
    status: "wishlist",
    skills: ["TypeScript", "Node.js", "HL7 FHIR", "AWS", "REST APIs", "Terraform"],
    age: 1,
  },
];

const PROFILE = {
  fileName: "sample-resume.pdf",
  name: "Sam Rivera",
  title: "Full-Stack Developer",
  location: "Curitiba, Brazil",
  skills: ["TypeScript", "React", "Node.js", "AWS Lambda", "DynamoDB", "PostgreSQL", "Python", "SQL", "Docker", "REST APIs", "LLM APIs", "Power BI"],
};

const RESUME = `<h1>Sam Rivera</h1>
<p class="headline">Full-Stack Developer | TypeScript · React · AWS · LLM features</p>
<div class="contact">
  <span>Curitiba, Brazil</span>
  <span>+55 41 90000-0000</span>
  <span><a href="mailto:sam.rivera@example.com">sam.rivera@example.com</a></span><br>
  <span><a href="https://linkedin.com/in/example">linkedin.com/in/example</a></span>
</div>
<h2>Summary</h2>
<p>Full-stack developer with three years building web apps on AWS serverless. I build LLM features with guardrails: the model reads, code decides.</p>
<h2>Skills</h2>
<div class="skills">
  <p><b>Languages:</b> TypeScript, Python, SQL</p>
  <p><b>Back-End:</b> Node.js, AWS Lambda, DynamoDB, PostgreSQL, REST APIs</p>
  <p><b>Front-End:</b> React, accessibility</p>
  <p><b>AI:</b> LLM APIs, structured outputs, prompt evaluation</p>
</div>
<h2>Work Experience</h2>
<div class="job">
  <div class="job-header">
    <span class="job-title">Full-Stack Developer | Example Co. — Remote</span>
    <span class="job-dates">Mar 2023 – Present</span>
  </div>
  <ul>
    <li>Built a job tracker on Lambda, DynamoDB and React that reads postings with an LLM and validates every answer in code.</li>
    <li>Cut a reporting job from 40 minutes to 3 by moving it from a cron server to SQS and Lambda.</li>
    <li>Wrote the evaluation set that caught a prompt regression before release.</li>
  </ul>
</div>
<h2>Education</h2>
<p>B.Sc. Information Systems, Example University, 2022</p>`;

const LETTER = `<div class="letter">
<p class="letter-date">Curitiba, ${new Date().toISOString().slice(0, 10)}</p>
<p class="letter-greeting">Hello Northwind Labs team,</p>
<p>I am Sam Rivera, a full-stack developer in Brazil, and I am applying for the Full-Stack Engineer role on your LLM features team.</p>
<p>Your posting asks for someone who ships LLM features to production and measures them. That is my current job. I built a tracker that reads job postings with a model, and every field it returns is checked in code before it is saved.</p>
<p>Last year a prompt change broke the extraction of salaries. The evaluation set I wrote caught it before release, and we fixed the prompt in a day.</p>
<p>I work as a contractor, invoice in dollars and overlap with US Eastern time until 3pm. I would like to talk about the role.</p>
<p class="letter-signature">Sam Rivera</p>
</div>`;

const LETTER_TEXT = `Hello Northwind Labs team,

I am Sam Rivera, a full-stack developer in Brazil, and I am applying for the Full-Stack Engineer role on your LLM features team.

Your posting asks for someone who ships LLM features to production and measures them. That is my current job. I built a tracker that reads job postings with a model, and every field it returns is checked in code before it is saved.

Last year a prompt change broke the extraction of salaries. The evaluation set I wrote caught it before release, and we fixed the prompt in a day.

I work as a contractor, invoice in dollars and overlap with US Eastern time until 3pm. I would like to talk about the role.

Sam Rivera
sam.rivera@example.com`;

const EXTRAS: { kind: string; text: string; question?: string; at?: number }[] = [
  {
    kind: "linkedin-short",
    text: "Hi, I applied for the Full-Stack Engineer (LLM features) role. I build LLM features on AWS where code checks every model answer, which matches what your team describes. Happy to connect. Sam",
  },
  {
    kind: "linkedin-medium",
    text: `Hi, I am Sam Rivera, a full-stack developer in Brazil. I applied for the Full-Stack Engineer role on the LLM features team.

I build LLM features on AWS serverless. In my current project the model reads job postings and code validates every field before it is saved. An evaluation set I wrote caught a prompt regression before release.

I work as a contractor with overlap until 3pm US Eastern. Could we talk this week?`,
  },
  {
    kind: "email",
    text: `Subject: Full-Stack Engineer (LLM features) - Sam Rivera

Hello Northwind Labs team,

I am applying for the Full-Stack Engineer role on the LLM features team. I build LLM features on AWS serverless, where the model reads and code decides: every answer is validated before it is saved, and an evaluation set catches regressions before release.

My resume and cover letter are attached. I work as a contractor from Brazil, with overlap until 3pm US Eastern.

Thank you,
Sam Rivera
sam.rivera@example.com · +55 41 90000-0000`,
  },
  {
    kind: "answer",
    question: "How many years of experience do you have with React?",
    text: "Three years. I have used React since 2023 in production, on the front end of a job tracker and of internal dashboards.",
    at: 1,
  },
  {
    kind: "answer",
    question: "Are you authorized to work in the United States?",
    text: "No. I live in Brazil and work as an independent contractor, invoicing in US dollars.\n\n[your resume does not say whether you would accept relocation: add it if the form asks]",
    at: 2,
  },
];

// Discovery sample: how scored jobs, the latam verdicts and the review tab look.
interface DemoJob {
  key: string;
  company: string;
  title: string;
  location: string;
  source: string;
  hoursAgo: number;
  bucket: LatamBucket;
  decidedBy: "rule" | "llm";
  evidence?: string;
  contract: ContractType;
  timezone?: string;
  salary?: string;
  score?: number;
  reason?: string;
  llmStatus: LlmStatus;
  reviewReason?: string;
  localMarket?: boolean;
  /** Already sent to the wishlist: the application it became. */
  applicationId?: string;
  tags: string[];
  description: string;
}

const DEMO_JOBS: DemoJob[] = [
  {
    key: "demo-quillstack-fullstack-ai",
    company: "Quillstack",
    title: "Senior Full-Stack Engineer, AI Products",
    location: "Remote, Latin America",
    source: "himalayas",
    hoursAgo: 5,
    bucket: "confirmed",
    decidedBy: "rule",
    evidence: "open to candidates in Latin America",
    contract: "contractor",
    timezone: "overlap 4h with US Eastern",
    salary: "US$ 5,000–6,500/month",
    score: 91,
    reason: "LLM features on TypeScript and AWS serverless, the core of the profile. Asks for evaluation work, which the resume shows.",
    llmStatus: "done",
    tags: ["typescript", "react", "aws", "llm"],
    description: "Quillstack builds writing tools for legal teams. You will ship LLM features end to end: prompt design, evaluation sets and the React screens around them. Stack: TypeScript, Node.js, AWS Lambda, DynamoDB. We hire as contractors and are open to candidates in Latin America.",
  },
  {
    key: "demo-harborline-backend",
    company: "Harborline",
    title: "Backend Engineer (Node.js)",
    location: "Remote — Americas",
    source: "greenhouse:harborline",
    hoursAgo: 20,
    bucket: "confirmed",
    decidedBy: "llm",
    evidence: "we hire across the Americas, including Brazil, through our EOR partner",
    contract: "eor",
    timezone: "UTC-3 to UTC-8",
    score: 84,
    reason: "Node.js APIs on AWS with PostgreSQL match the profile well. Less frontend than the person's usual work.",
    llmStatus: "done",
    tags: ["node.js", "postgresql", "aws"],
    description: "Harborline moves freight documents between ports and carriers. The backend team owns our public API and the event pipeline behind it (Node.js, PostgreSQL, SQS). We hire across the Americas, including Brazil, through our EOR partner.",
  },
  {
    key: "demo-tidepool-data-engineer",
    company: "Tidepool Analytics",
    title: "Data Engineer",
    location: "Remote (LATAM)",
    source: "remotive",
    hoursAgo: 30,
    bucket: "confirmed",
    decidedBy: "rule",
    evidence: "Remote (LATAM)",
    contract: "contractor",
    score: 76,
    reason: "Python and SQL pipelines fit; Airflow and dbt are not on the resume yet.",
    llmStatus: "done",
    applicationId: "demo-tidepool",
    tags: ["python", "sql", "airflow", "dbt"],
    description: "Tidepool Analytics builds dashboards for ocean research groups. You will own ingestion pipelines in Python, model data with dbt and schedule it with Airflow. Remote (LATAM), contractor.",
  },
  {
    key: "demo-mosaic-frontend",
    company: "Mosaic Learning",
    title: "Frontend Engineer, React",
    location: "Worldwide",
    source: "remoteok",
    hoursAgo: 52,
    bucket: "likely",
    decidedBy: "llm",
    evidence: "we are a fully distributed team and hire worldwide",
    contract: "contractor",
    salary: "US$ 60k–80k/year",
    score: 72,
    reason: "React and TypeScript match, but the role is frontend only and the profile leans full-stack.",
    llmStatus: "done",
    tags: ["react", "typescript", "accessibility"],
    description: "Mosaic Learning makes reading apps for schools. We are a fully distributed team and hire worldwide. You will build accessible React components and work with our designers on a new reader.",
  },
  {
    key: "demo-cabral-platform",
    company: "Cabral Seguros",
    title: "Desenvolvedor(a) Full-Stack Pleno",
    location: "Remoto, Brasil",
    source: "ycombinator",
    hoursAgo: 72,
    bucket: "confirmed",
    decidedBy: "rule",
    evidence: "Remoto, Brasil",
    contract: "full_time_local",
    salary: "R$ 12.000/mês",
    score: 68,
    reason: "Full-stack TypeScript with AWS fits; a Brazilian company paying in BRL, so it is local market.",
    llmStatus: "done",
    localMarket: true,
    tags: ["typescript", "react", "aws"],
    description: "A Cabral Seguros digitaliza seguros para pequenas empresas. Procuramos pessoa desenvolvedora full-stack (TypeScript, React, AWS) para o time de cotação. Remoto, Brasil, CLT.",
  },
  {
    key: "demo-vantage-ml-platform",
    company: "Vantage Grid",
    title: "Software Engineer, ML Platform",
    location: "Remote (US, Canada, LATAM)",
    source: "ashby:vantagegrid",
    hoursAgo: 120,
    bucket: "confirmed",
    decidedBy: "rule",
    evidence: "Remote (US, Canada, LATAM)",
    contract: "contractor",
    timezone: "US Pacific mornings",
    score: 64,
    reason: "Platform work in Python and AWS is close, but it centers on model training infrastructure the resume does not show.",
    llmStatus: "done",
    tags: ["python", "aws", "kubernetes", "ml"],
    description: "Vantage Grid forecasts energy demand for utilities. The ML platform team runs training and serving on Kubernetes and AWS. Remote (US, Canada, LATAM).",
  },
  {
    key: "demo-northstar-integrations",
    company: "Northstar Clinics",
    title: "Integrations Engineer",
    location: "Remote",
    source: "4dayweek",
    hoursAgo: 40,
    bucket: "likely",
    decidedBy: "llm",
    contract: "unknown",
    llmStatus: "review",
    reviewReason: "the latam quote the llm gave was not found in the posting. open it and decide.",
    tags: ["node.js", "hl7", "fhir"],
    description: "Northstar Clinics connects scheduling systems across clinics. You will build HL7 and FHIR integrations in Node.js. Four-day week, remote.",
  },
];

const DEMO_SETTINGS = { minScore: 60, ownerYears: 3 };

// "About you": what the resume does not say. Every AI feature reads it with the resume.
const ABOUT = `## Work model
- Remote contractor for international companies, invoicing in US dollars.
- Overlap with US Eastern until 3pm.

## Wants
- Full-stack or backend roles building LLM features.
- No on-call rotations; no relocation.

## Do not claim
- Kubernetes in production: only side projects.
- Team lead experience.`;

const RESUME_SUMMARY =
  "Full-stack developer with three years of experience, all remote. Builds web apps on AWS serverless (Lambda, DynamoDB, SQS) with TypeScript, Node.js and React. Ships LLM features end to end: the model extracts, code validates every field, and an evaluation set guards releases. Owns features from design to production, including performance work (a 40-minute report cut to 3). Mid-level.";

async function demoWorkspace(): Promise<string> {
  const account = (await ddb.send(new GetCommand({ TableName: TABLE_NAME, Key: { pk: accountPk(DEMO_USERNAME), sk: ACCOUNT_SK } })))
    .Item as Account | undefined;
  if (!account) throw new Error(`no account named ${DEMO_USERNAME}`);
  return account.workspace;
}

async function writeAll(items: Record<string, unknown>[], deletes: { pk: string; sk: string }[]) {
  const requests = [
    ...deletes.map((key) => ({ DeleteRequest: { Key: key } })),
    ...items.map((item) => ({ PutRequest: { Item: item } })),
  ];
  for (let i = 0; i < requests.length; i += 25) {
    await ddb.send(new BatchWriteCommand({ RequestItems: { [TABLE_NAME]: requests.slice(i, i + 25) } }));
  }
}

async function main() {
  if (!TABLE_NAME) throw new Error("TABLE_NAME is required");
  const workspace = await demoWorkspace();
  const pk = userPk(workspace);

  // Only the kinds of item this script writes; anything else in the workspace stays.
  const existing = (await ddb.send(new QueryCommand({ TableName: TABLE_NAME, KeyConditionExpression: "pk = :pk", ExpressionAttributeValues: { ":pk": pk } })))
    .Items ?? [];
  const stale = existing
    .filter((i) => /^(APP#|DOCS#|EXTRA#|DEMOJOB#|DRUN#|DSETTINGS$|ABOUT$|PROFILE$)/.test(String(i.sk)))
    .map((i) => ({ pk, sk: String(i.sk) }));

  const items: Record<string, unknown>[] = [];
  items.push({ pk, sk: ABOUT_SK, content: ABOUT, fileName: "about-sam.md", updatedAt: day(20) });
  items.push({ pk, sk: PROFILE_SK, ...PROFILE, adherence: RESUME_SUMMARY, s3Key: "", analysisStatus: "done", uploadedAt: day(20), updatedAt: day(20) });
  for (const app of APPS) {
    items.push({
      pk,
      sk: `APP#${app.id}`,
      id: app.id,
      company: app.company,
      role: app.role,
      url: `https://example.com/jobs/${app.id}`,
      status: app.status,
      skills: app.skills,
      analysisStatus: "done",
      createdAt: day(app.age),
      updatedAt: day(app.age),
    });
  }
  const first = APPS[0];
  items.push({
    pk,
    sk: `DOCS#${first.id}`,
    applicationId: first.id,
    company: first.company,
    role: first.role,
    market: "latam",
    lang: "en",
    resumeHtml: compose({ lang: "en", title: `Resume · ${first.company}`, body: RESUME }),
    coverLetterHtml: compose({ lang: "en", title: `Cover Letter · ${first.company}`, body: LETTER }),
    coverLetterText: LETTER_TEXT,
    angle: "LLM features with code-side validation first, then the serverless experience the posting lists.",
    keywordsCovered: ["TypeScript", "React", "Node.js", "AWS Lambda", "DynamoDB", "LLM APIs", "Prompt evaluation"],
    gapsHeLacks: [],
    gapsNoRoom: ["REST APIs"],
    cut: ["Education details: the posting does not ask for a degree."],
    warnings: [],
    estimatedFill: 78,
    status: "done",
    createdAt: day(5),
    updatedAt: day(5),
  });
  for (const extra of EXTRAS) {
    const sk =
      extra.kind === "answer"
        ? `EXTRA#${first.id}#answer#${Date.parse(day(extra.at ?? 1))}`
        : `EXTRA#${first.id}#${extra.kind}`;
    items.push({
      pk,
      sk,
      applicationId: first.id,
      kind: extra.kind,
      market: "latam",
      question: extra.question,
      text: extra.text,
      status: "done",
      createdAt: day(extra.at ?? 3),
      updatedAt: day(extra.at ?? 3),
    });
  }

  for (const job of DEMO_JOBS) {
    const promoted = job.applicationId !== undefined;
    items.push({
      pk,
      sk: `${DEMO_JOB_PREFIX}${job.key}`,
      jobKey: job.key,
      company: job.company,
      title: job.title,
      locationRaw: job.location,
      tags: job.tags,
      salary: job.salary,
      publishedAt: hour(job.hoursAgo),
      firstSeenAt: hour(job.hoursAgo),
      lastSeenAt: hour(1),
      sources: [{ source: job.source, externalId: job.key, url: `https://example.com/jobs/${job.key}` }],
      hints: [],
      needsEvaluation: false,
      areaOk: true,
      latam: { bucket: job.bucket, decidedBy: job.decidedBy, evidence: job.evidence },
      experienceBarrier: { blocked: false },
      localMarket: job.localMarket,
      contractType: job.contract,
      timezoneRequirement: job.timezone ?? null,
      score: job.score,
      scoreReason: job.reason,
      llmStatus: job.llmStatus,
      reviewReason: job.reviewReason,
      triage: promoted ? "promoted" : "new",
      triageHistory: promoted ? [{ triage: "promoted", at: day(2) }] : [],
      applicationId: job.applicationId,
      description: job.description,
    });
  }
  const runAt = hour(5.2);
  items.push({
    pk,
    sk: userRunSk(runAt),
    trigger: "manual",
    startedAt: runAt,
    finishedAt: hour(5.1),
    sources: [
      { source: "himalayas", fetched: 184, errors: 0, durationMs: 4_200 },
      { source: "remotive", fetched: 96, errors: 0, durationMs: 2_100 },
      { source: "remoteok", fetched: 140, errors: 0, durationMs: 3_300 },
      { source: "rebase", fetched: 38, errors: 0, durationMs: 1_800 },
      { source: "4dayweek", fetched: 22, errors: 0, durationMs: 1_500 },
      { source: "ycombinator", fetched: 61, errors: 1, errorMessages: ["one job page timed out"], durationMs: 9_700 },
      { source: "greenhouse:harborline", fetched: 12, errors: 0, durationMs: 900 },
      { source: "ashby:vantagegrid", fetched: 9, errors: 0, durationMs: 700 },
    ],
    newJobs: DEMO_JOBS.length,
    llmCalls: 1,
    costUsd: 0.003,
    evaluation: { evaluated: 41, discardedByRules: 33, scored: 6, review: 1, discardedByLlm: 1, belowMinimum: 0, pending: 0 },
  });
  items.push({ pk, sk: USER_SETTINGS_SK, ...DEMO_SETTINGS, updatedAt: day(3) });

  console.log(`demo workspace ${workspace}: replacing ${stale.length} items with ${items.length}`);
  if (DRY_RUN) return console.log("dry run: nothing written");
  // Deletes first, in their own batches: a batch cannot hold a put and a delete of the same key.
  await writeAll([], stale);
  await writeAll(items, []);
  console.log("done");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
