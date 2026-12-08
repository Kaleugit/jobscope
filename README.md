# Jobscope

**[Live app](https://www.jobscope.space)** · Job search tool with AI-scored job discovery, skill-gap analytics and a resume writer, built entirely on AWS serverless.

Press run and Jobscope collects remote tech jobs open to Brazil from six job boards and company ATS pages, filters them with deterministic rules and scores each one against your profile. Send the good ones to your wishlist, or paste the link of any posting. Upload your resume once: the dashboard shows which skills your jobs ask for and which you lack, and the CV maker writes a resume and a cover letter aimed at one specific posting.

A read-only demo account with sample data is available on request.

## What it does

| | |
|---|---|
| **Discovery** | One button collects jobs from Himalayas, Remotive, RemoteOK, Rebase, 4 Day Week, Y Combinator and company ATS boards (Greenhouse, Lever, Ashby). Rules decide area, LATAM eligibility and experience; Claude scores the fit from 0 to 100 with a two-line reason. |
| **URL-only intake** | Paste a link. The model fetches the posting itself, so there is no scraper to maintain and no form to fill in. |
| **One profile** | Your resume plus an optional "about you" (what the resume does not say: contract model, timezone, what not to claim). Every AI feature reads both together, and "about you" wins where they disagree. |
| **Skill gap** | Requested skills matched against your resume: what you have, what you are missing, a match score per application, and skills you have that nobody asks for. |
| **CV maker** | A resume and a cover letter written for one posting, checked against ATS rules and a one-page limit. Also LinkedIn messages, an application e-mail and answers to form questions. |
| **Accounts with a budget** | Every account has its own data and discovery scores. Testers get a spending cap in dollars, measured from real token cost; the demo account is read-only. |
| **Everything async** | Postings, resumes, documents and discovery runs work off the request path (SQS and async Lambda), so the UI answers immediately and fills in as results land. |

### How Discovery stays cheap and honest

- **Rules first, model last.** Area, location and experience filters are plain code and cost nothing. Only jobs that pass them reach Claude, eight per call.
- **The model is checked.** A LATAM verdict from the model must quote the posting; a quote that is not in the text sends the job to a review tab instead of the list.
- **Shared jobs, personal scores.** A collection is shared and reused for 30 minutes, but each person's scores, settings and runs are their own and charged to their own budget.

### How the CV maker keeps itself honest

Generation is a loop, not a single call, and two of its rules are gates rather than suggestions:

- **Your profile is the only source of content.** Every claim traces back to the resume or "about you". If the posting asks for something that is not there, the requirement stays out and the gap is reported, named in the letter instead of hidden.
- **No em dash in prose.** It is the most recognizable fingerprint of generated text, so it blocks publication outright and the model is asked to rewrite.
- **One page each, measured rather than estimated.** The Lambda estimates fill and hands the model a percentage to cut when content overflows. The browser then measures the real height by rendering the document off-screen at exact print width, and prints to PDF through the frozen A4 stylesheet, which is why no headless Chromium is needed in Lambda.

## Architecture

```mermaid
graph LR
    U[Browser] --> CF[CloudFront]
    CF --> S3W[S3 static site]
    U -- presigned PUT --> S3R[(S3 resumes)]
    U --> APIGW[API Gateway HTTP API]
    APIGW --> L1[Lambda: API]
    L1 --> DDB[(DynamoDB)]
    L1 --> Q[SQS queue]
    L1 -- async invoke --> L3[Lambda: discovery]
    Q --> L2[Lambda: analyzer + writer]
    L2 --> LLM[Claude]
    L3 --> SRC[Job sources]
    L3 --> LLM
    L3 --> DDB
    L2 --> S3R
    L2 --> DDB
    Q -.retries exhausted.-> DLQ[SQS DLQ]
```

| Concern | Service | Why |
|---|---|---|
| Frontend hosting | S3 + CloudFront (OAC), custom domain with ACM | Private bucket, HTTPS CDN, one canonical address |
| API | API Gateway HTTP API + Lambda (Node 22) | Pay-per-request, zero idle cost |
| Database | DynamoDB (on-demand, single-table) | Applications, profiles, discovery and accounts share one table |
| Resume storage | Private S3 bucket, presigned PUT | The file never passes through API Gateway |
| Async work | SQS + Lambda + DLQ, partial batch failures | Retries without blocking the request path |
| Discovery | Lambda (15 min), DynamoDB leases | One run at a time per person, one collection at a time overall |
| Document rendering | Frozen A4 stylesheet, printed by the viewer's browser | Real PDF output with no headless browser in Lambda |
| LLM | Claude Haiku (web fetch for posting pages, native PDF input for resumes, structured outputs for scoring) | One client module logs tokens and dollars per call; the model is an env var |
| Infrastructure | AWS CDK (TypeScript) | The entire stack is versioned code, one command to deploy |
| CI/CD | GitHub Actions + OIDC | Deploys assume an IAM role, no access keys stored |

## Pages

- **`#/home`**: dashboard. Your resume, "about you", the most requested skills and the skill gap.
- **`#/discovery`**: press run, then filter the scored jobs by age, LATAM verdict, market, source and status. Send one to the wishlist or discard it.
- **`#/applications`**: add a posting by URL, track status (wishlist, applied, interview, offer, rejected), and open any of them in cv-maker.
- **`#/cv-maker`**: per posting, a resume and cover letter (PDF or editable DOCX, letter as text), two LinkedIn messages, an application e-mail and answers to form questions. Nothing is generated until a button is pressed. The AI cost and the account's cap are explained once, in an onboarding step every account has to agree to.

## Project layout

```
infra/   AWS CDK app (the whole infrastructure as TypeScript)
api/     Lambda handlers: CRUD, analytics, async analyzer, discovery
web/     React SPA (Vite), hash-routed, no router dependency
docs/    AWS setup guide, architecture decisions (ADRs), handoff notes
```

## Running it yourself

Prerequisites: Node 20+, an AWS account ([setup guide](docs/SETUP-AWS.md)), and a Claude API key ([console.anthropic.com](https://console.anthropic.com)).

```bash
npm install
cp .env.example .env   # fill in ANTHROPIC_API_KEY and TOKEN_SECRET
cd infra && npx cdk bootstrap   # first time only
cd .. && npm run deploy
```

The deploy outputs `ApiUrl` and `WebUrl`. Put the API URL in `web/.env.production`, then deploy again so the frontend points at it. The custom domain and its certificate are specific to this deployment: remove `domainNames` and `certificate` from the distribution in `infra/lib/jobscope-stack.ts` to use the CloudFront address instead.

No key lives in this repository: locally they come from `.env` (ignored by git), in CI from GitHub Secrets.

## Cost

Everything runs inside the AWS Free Plan and the always-free tier: Lambda, DynamoDB, SQS, CloudFront, S3. The only paid part is Claude, per use, measured rather than guessed: every call logs an `llm_usage` line with its tokens and cost. Reading a posting by URL costs about US$ 0.003, and scoring a batch of eight discovered jobs about the same.

## Notes

Problems worth writing down, since they are the kind that only show up in production:

- **GitHub's OIDC subject claim embeds numeric IDs.** A trust policy scoped to `repo:owner/name:*` never matches; CloudTrail showed the real claim as `repo:owner@54084311/name@1340924790:ref:...`. Scoping to the ID form fixed it.
- **DynamoDB `UpdateItem` creates the item when the key is absent.** An SQS retry landing after a delete resurrected a row with no `createdAt`, which broke the frontend sort. Every update is now guarded with `attribute_exists(pk)`.
- **An async Lambda retry repeats a whole discovery run, tokens included.** Retries are off for that function; the person presses run again instead.

## Roadmap

- [x] CDK stack, CRUD API, async pipeline, React SPA
- [x] CI/CD with GitHub Actions and OIDC
- [x] URL-only intake
- [x] Resume upload and skill-gap dashboard
- [x] CV maker: resume, cover letter and short texts per posting
- [x] Discovery: collection, rules and AI scoring per person
- [x] Accounts with a spending cap, read-only demo
- [x] Custom domain
- [ ] Discovery for areas beyond tech (needs a personal area filter and new sources)
