const API_URL = import.meta.env.VITE_API_URL ?? "";

export type ApplicationStatus =
  | "wishlist"
  | "applied"
  | "interview"
  | "offer"
  | "rejected";

export interface Application {
  id: string;
  company: string;
  role: string;
  url?: string;
  status: ApplicationStatus;
  skills?: string[];
  analysisStatus?: "pending" | "done" | "failed";
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Profile {
  fileName: string;
  /** The resume summary the AI reads (no name, no contact data). */
  adherence?: string;
  name?: string;
  title?: string;
  location?: string;
  skills?: string[];
  analysisStatus: "pending" | "done" | "failed";
  uploadedAt: string;
}

export interface SkillMatch {
  id: string;
  company: string;
  role: string;
  required: number;
  owned: number;
  score: number;
}

export interface SkillsSummary {
  totalApplications: number;
  analyzedApplications: number;
  byStatus: Record<ApplicationStatus, number>;
  skills: { name: string; count: number; owned: boolean }[];
  hasProfile: boolean;
  missingSkills: { name: string; count: number }[];
  unusedSkills: string[];
  matches: SkillMatch[];
  averageMatch: number;
}

export const MARKETS = ["latam", "fin"] as const;
export type Market = (typeof MARKETS)[number];

export const MARKET_LABELS: Record<Market, string> = {
  latam: "latam / remote",
  fin: "finland",
};

/** What the person wrote about themselves; the AI reads it with the resume. */
export interface AboutYou {
  content: string;
  fileName?: string;
  updatedAt: string;
}

export interface GeneratedDocs {
  applicationId: string;
  company: string;
  role: string;
  market?: Market;
  lang?: string;
  recipient?: string;
  resumeHtml?: string;
  /** False when only the resume was asked for. Absent on older entries: a letter. */
  withLetter?: boolean;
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
}

/** Whether the Claude key still works, and what this account may still spend. */
export interface AiStatus {
  expired: boolean;
  demo: boolean;
  /** null: no limit. */
  budgetUsd: number | null;
  spentUsd: number;
}

export type ExtraKind = "linkedin-short" | "linkedin-medium" | "email" | "answer";

/** A short text for one application: LinkedIn message, e-mail or form answer. */
export interface Extra {
  id: string;
  applicationId: string;
  kind: ExtraKind;
  market: Market;
  question?: string;
  text?: string;
  status: "pending" | "done" | "failed";
  error?: string;
  createdAt: string;
}

// ── Discovery (Owner Area, master account only) ─────────────────────────

export type LatamBucket = "confirmed" | "likely" | "discarded";
export type Triage = "new" | "promoted";
export type LlmStatus = "not_needed" | "pending" | "done" | "review";
export type JobWindow = "today" | "12h" | "24h" | "48h" | "7d" | "all";

export interface DiscoveredJob {
  jobKey: string;
  company: string;
  title: string;
  locationRaw: string;
  tags: string[];
  salary?: string;
  publishedAt: string;
  firstSeenAt: string;
  lastSeenAt: string;
  sources: { source: string; externalId: string; url: string }[];
  latam?: { bucket: LatamBucket; decidedBy: "rule" | "llm"; evidence?: string; negativeTerm?: string };
  experienceBarrier?: { blocked: boolean; reason?: string };
  localMarket?: boolean;
  agency?: boolean;
  contractType?: "contractor" | "eor" | "full_time_local" | "unknown";
  timezoneRequirement?: string | null;
  score?: number;
  scoreReason?: string;
  llmStatus: LlmStatus;
  reviewReason?: string;
  discardReason?: string;
  triage: Triage;
  triageHistory: { triage: Triage; at: string }[];
  applicationId?: string;
  applicationStatus?: ApplicationStatus;
}

export interface JobsPage {
  window: JobWindow;
  since: string;
  /** unseen: jobs collected that this person's next run will score. */
  counts: { main: number; pending: number; review: number; unseen: number };
  jobs: DiscoveredJob[];
}

export interface DiscoveryRun {
  sk: string;
  trigger: "schedule" | "manual";
  /** What this run's Claude calls cost, charged to this account. */
  costUsd?: number;
  /** This run reused a collection someone made minutes before. */
  reusedCollectionAt?: string;
  startedAt: string;
  finishedAt?: string;
  sources: { source: string; fetched: number; errors: number; errorMessages?: string[]; durationMs: number }[];
  newJobs: number;
  llmCalls: number;
  evaluation?: {
    evaluated: number;
    discardedByRules: number;
    scored: number;
    review: number;
    discardedByLlm: number;
    belowMinimum?: number;
    pending: number;
    llmStoppedBy?: "cap" | "quota" | "budget";
    llmErrors?: string[];
  };
}

export interface DiscoverySettings {
  minScore: number;
  ownerYears: number;
  updatedAt: string;
}

export interface AtsCompany {
  ats: "greenhouse" | "lever" | "ashby";
  token: string;
  name: string;
  active: boolean;
  totalJobsSeen: number;
  latamJobsSeen: number;
  lastLatamJobAt?: string;
}

export type Role = "tester" | "demo" | "dev" | "user";

export interface Session {
  token: string;
  username: string;
  role: Role;
  isMaster?: boolean;
  /** Read-only sample account: no AI, no writes. */
  isDemo?: boolean;
}

const TOKEN_KEY = "jobscope.session";

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: Session | null) {
  if (session) localStorage.setItem(TOKEN_KEY, JSON.stringify(session));
  else localStorage.removeItem(TOKEN_KEY);
}

/** Thrown when the token is missing or expired, so the UI can show the login. */
export class Unauthorized extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const session = loadSession();
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    saveSession(null);
    throw new Unauthorized("sign in to continue");
  }
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`API ${res.status}: ${body}`);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export interface AccountSummary {
  username: string;
  role: Role;
  demo: boolean;
  /** null: no limit (the owner) or never spends (the demo). */
  budgetUsd: number | null;
  spentUsd: number;
  note?: string;
  createdAt: string;
  lastLoginAt?: string;
}

export const api = {
  login: (username: string, password: string) =>
    request<Session>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  accounts: () => request<AccountSummary[]>("/auth/accounts"),

  createAccount: (data: {
    username: string;
    password: string;
    role?: "tester" | "demo";
    budgetUsd?: number;
    note?: string;
  }) =>
    request<AccountSummary>("/auth/accounts", {
      method: "POST",
      body: JSON.stringify(data),
    }),

  setAccountBudget: (username: string, budgetUsd: number) =>
    request<{ username: string; budgetUsd: number }>(`/auth/accounts/${username}`, {
      method: "PATCH",
      body: JSON.stringify({ budgetUsd }),
    }),

  deleteAccount: (username: string) =>
    request<void>(`/auth/accounts/${username}`, { method: "DELETE" }),

  list: () => request<Application[]>("/applications"),
  create: (data: { url: string; status?: ApplicationStatus }) =>
    request<Application>("/applications", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  update: (id: string, data: Partial<Application>) =>
    request<Application>(`/applications/${id}`, {
      method: "PATCH",
      body: JSON.stringify(data),
    }),
  /** Reads a posting again after a failed read. */
  reanalyze: (id: string) => request<Application>(`/applications/${id}/analyze`, { method: "POST" }),

  remove: (id: string) =>
    request<void>(`/applications/${id}`, { method: "DELETE" }),
  skillsSummary: () => request<SkillsSummary>("/skills/summary"),

  profile: () => request<Profile | null>("/profile"),

  about: () => request<AboutYou | null>("/profile/about"),

  /** Saving it empty deletes it. */
  saveAbout: (content: string, fileName?: string) =>
    request<AboutYou | null>("/profile/about", {
      method: "PUT",
      body: JSON.stringify({ content, fileName }),
    }),

  docs: () => request<GeneratedDocs[]>("/docs"),

  generateDocs: (applicationId: string, market: Market, withLetter: boolean, lang?: string) =>
    request<GeneratedDocs>("/docs", {
      method: "POST",
      body: JSON.stringify({ applicationId, market, withLetter, lang }),
    }),

  deleteDocs: (applicationId: string) =>
    request<void>(`/docs/${applicationId}`, { method: "DELETE" }),

  extras: () => request<Extra[]>("/extras"),

  aiStatus: () => request<AiStatus>("/ai/status"),

  requestExtra: (data: { applicationId: string; kind: ExtraKind; market: Market; question?: string }) =>
    request<Extra>("/extras", { method: "POST", body: JSON.stringify(data) }),

  deleteExtra: (id: string) => request<void>(`/extras/${id}`, { method: "DELETE" }),

  deleteProfile: () => request<void>("/profile", { method: "DELETE" }),

  discovery: {
    jobs: (window: JobWindow) => request<JobsPage>(`/discovery/jobs?window=${window}`),
    job: (key: string) => request<DiscoveredJob & { description: string }>(`/discovery/jobs/${key}`),
    discard: (key: string) => request<{ discarded: boolean }>(`/discovery/jobs/${key}`, { method: "DELETE" }),
    promote: (key: string) => request<Application>(`/discovery/jobs/${key}/promote`, { method: "POST" }),
    run: () => request<{ started: boolean }>("/discovery/run", { method: "POST" }),
    runs: () => request<DiscoveryRun[]>("/discovery/runs"),
    settings: () => request<DiscoverySettings>("/discovery/settings"),
    saveSettings: (data: Partial<DiscoverySettings>) =>
      request<DiscoverySettings>("/discovery/settings", { method: "PUT", body: JSON.stringify(data) }),
    companies: () => request<AtsCompany[]>("/discovery/companies"),
    addCompany: (data: { ats: string; token: string; name: string }) =>
      request<AtsCompany & { openJobs: number }>("/discovery/companies", { method: "POST", body: JSON.stringify(data) }),
    setCompanyActive: (ats: string, token: string, active: boolean) =>
      request<AtsCompany>(`/discovery/companies/${ats}/${encodeURIComponent(token)}`, {
        method: "PATCH",
        body: JSON.stringify({ active }),
      }),
  },

  // Presigned PUT keeps the file off API Gateway's payload path.
  uploadResume: async (file: File): Promise<Profile> => {
    const { uploadUrl, key } = await request<{
      uploadUrl: string;
      key: string;
    }>("/profile/upload-url", {
      method: "POST",
      body: JSON.stringify({ fileName: file.name, contentType: file.type }),
    });

    const put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": file.type },
      body: file,
    });
    if (!put.ok) throw new Error(`upload failed: HTTP ${put.status}`);

    return request<Profile>("/profile/analyze", {
      method: "POST",
      body: JSON.stringify({
        key,
        fileName: file.name,
        contentType: file.type,
      }),
    });
  },
};
