import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  api,
  type AtsCompany,
  type DiscoveredJob,
  type DiscoveryRun,
  type DiscoverySettings,
  type JobsPage,
} from "../api";
import { Dots, PageIntro, SkeletonList } from "../common";
import { confirmCost } from "../cost";

// The Owner Area: remote international jobs open to Brazil, filtered by rules
// and scored by Work Nature. Collected only when the owner presses "run": jobs
// pile up with their age, and the age filter picks the slice to look at.

type Tab = "jobs" | "review" | "runs" | "settings";
// Settings sits next to run (the admin side); these three filter what is listed.
const TABS: Tab[] = ["jobs", "review", "runs"];

type Age = "all" | "12h" | "24h" | "48h" | "7d";
const AGES: { id: Age; label: string; hours: number }[] = [
  { id: "12h", label: "last 12h", hours: 12 },
  { id: "24h", label: "last 24h", hours: 24 },
  { id: "48h", label: "last 48h", hours: 48 },
  { id: "7d", label: "last 7 days", hours: 7 * 24 },
  { id: "all", label: "any age", hours: Infinity },
];
const withinAge = (job: DiscoveredJob, age: Age) =>
  Date.now() - new Date(job.publishedAt).getTime() <= (AGES.find((a) => a.id === age)?.hours ?? Infinity) * 3_600_000;

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 60) return `${minutes}min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

const sourceName = (source: string) => source.split(":")[0];

const CONTRACT_LABEL: Record<string, string> = {
  contractor: "contractor",
  eor: "eor",
  full_time_local: "local employee",
  unknown: "contract ?",
};

export function Discovery({ isOwner, onPromoted }: { isOwner: boolean; onPromoted: () => void }) {
  const [tab, setTab] = useState<Tab>("jobs");
  const [age, setAge] = useState<Age>("48h");
  const [page, setPage] = useState<JobsPage | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [runs, setRuns] = useState<DiscoveryRun[] | null>(null);
  const [running, setRunning] = useState(false);

  const load = useCallback(async () => {
    try {
      setPage(await api.discovery.jobs("all"));
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const loadRuns = useCallback(async () => {
    try {
      setRuns(await api.discovery.runs());
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    void loadRuns();
  }, [load, loadRuns]);

  // After pressing run, poll until a run newer than the press shows up finished.
  const [pressedAt, setPressedAt] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(async () => {
      const list = await api.discovery.runs().catch(() => null);
      if (!list) return;
      setRuns(list);
      const last = list[0];
      if (last?.finishedAt && new Date(last.startedAt).getTime() >= pressedAt - 60_000) {
        setRunning(false);
        void load();
      }
    }, 10_000);
    return () => clearInterval(id);
  }, [running, pressedAt, load]);

  async function runNow() {
    if (!confirmCost("discovery-run")) return;
    setError("");
    try {
      await api.discovery.run();
      setPressedAt(Date.now());
      setRunning(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function act(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await action();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const promote = (job: DiscoveredJob) => {
    if (!confirmCost("promote-job")) return;
    void act(job.jobKey, async () => {
      await api.discovery.promote(job.jobKey);
      onPromoted();
    });
  };
  // Discarded is gone: deleted for good, nothing to restore.
  const discard = (job: DiscoveredJob) => {
    if (!confirm(`Discard "${job.title}" at ${job.company}? It is deleted for good.`)) return;
    void act(job.jobKey, () => api.discovery.discard(job.jobKey));
  };

  return (
    <>
      <PageIntro page="discovery">
        {"press run to collect remote tech jobs (software, data, ai) open to brazil. each one is scored against your resume from //dashboard, or against the profile you write in "}
        <button type="button" className="link-btn" onClick={() => setTab("settings")}>
          settings
        </button>
        {". send the good ones to your wishlist."}
      </PageIntro>

      <section className="block">
        <div className="disc-window disc-run-bar">
          <button type="button" className="boxed-btn" onClick={runNow} disabled={running}>
            {running ? (
              <>
                running
                <Dots />
              </>
            ) : (
              "run"
            )}
          </button>
          <button
            type="button"
            className={`boxed-btn${tab === "settings" ? " active" : ""}`}
            aria-pressed={tab === "settings"}
            onClick={() => setTab(tab === "settings" ? "jobs" : "settings")}
          >
            settings
          </button>
          <span className="block-note disc-counts">
            {running
              ? "running. takes a few minutes."
              : runs?.[0]
                ? `last run ${ago(runs[0].startedAt)} ago, ${runs[0].newJobs} new jobs.`
                : "no runs yet."}
          </span>
        </div>
        <div className="toggle disc-tabs" role="tablist" aria-label="Discovery sections">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === tab}
              className={`toggle-option${t === tab ? " active" : ""}`}
              onClick={() => setTab(t)}
            >
              {t}
              {page && t === "review" && page.counts.review > 0 && ` (${page.counts.review})`}
            </button>
          ))}
        </div>
        {(tab === "jobs" || tab === "review") && page && (
          <div className="disc-window">
            <span className="block-note disc-counts">
              {page.counts.main} scored · {page.counts.review} to review
              {page.counts.pending + page.counts.unseen > 0 &&
                ` · ${page.counts.pending + page.counts.unseen} not scored yet: press run`}
            </span>
          </div>
        )}
      </section>

      {error && (
        <div className="error" role="alert">
          [error] {error}
        </div>
      )}

      {tab === "jobs" && (
        <JobsTab page={page} age={age} onAgeChange={setAge} busy={busy} onPromote={promote} onDiscard={discard} />
      )}
      {tab === "review" && <ReviewTab page={page} busy={busy} onPromote={promote} onDiscard={discard} />}
      {tab === "runs" && <RunsTab runs={runs} />}
      {tab === "settings" && <SettingsTab isOwner={isOwner} />}
    </>
  );
}

// ── jobs ─────────────────────────────────────────────────────────────────

type Market = "all" | "international" | "local";
type Bucket = "all" | "confirmed" | "likely";
type TriageFilter = "all" | "new" | "promoted";

function JobsTab({
  page,
  age,
  onAgeChange,
  busy,
  onPromote,
  onDiscard,
}: {
  page: JobsPage | null;
  age: Age;
  onAgeChange: (age: Age) => void;
  busy: string | null;
  onPromote: (job: DiscoveredJob) => void;
  onDiscard: (job: DiscoveredJob) => void;
}) {
  const [bucket, setBucket] = useState<Bucket>("all");
  const [market, setMarket] = useState<Market>("all");
  const [source, setSource] = useState("all");
  const [triage, setTriage] = useState<TriageFilter>("all");

  const visible = useMemo(() => {
    const jobs = (page?.jobs ?? []).filter((j) => j.llmStatus !== "review");
    return jobs
      .filter((j) => withinAge(j, age))
      .filter((j) => bucket === "all" || j.latam?.bucket === bucket)
      .filter((j) => market === "all" || (market === "local" ? j.localMarket : !j.localMarket))
      .filter((j) => source === "all" || j.sources.some((s) => sourceName(s.source) === source))
      .filter((j) => triage === "all" || j.triage === triage)
      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.publishedAt.localeCompare(a.publishedAt));
  }, [page, age, bucket, market, source, triage]);

  const sources = useMemo(
    () => [...new Set((page?.jobs ?? []).flatMap((j) => j.sources.map((s) => sourceName(s.source))))].sort(),
    [page]
  );

  return (
    <section className="block">
      <div className="disc-filters">
        <label className="field">
          <span>published</span>
          <select value={age} onChange={(e) => onAgeChange(e.target.value as Age)}>
            {AGES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>latam</span>
          <select value={bucket} onChange={(e) => setBucket(e.target.value as Bucket)}>
            <option value="all">confirmed + likely</option>
            <option value="confirmed">confirmed</option>
            <option value="likely">likely</option>
          </select>
        </label>
        <label className="field">
          <span>market</span>
          <select value={market} onChange={(e) => setMarket(e.target.value as Market)}>
            <option value="all">all</option>
            <option value="international">international</option>
            <option value="local">local (brl)</option>
          </select>
        </label>
        <label className="field">
          <span>source</span>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="all">all</option>
            {sources.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>status</span>
          <select value={triage} onChange={(e) => setTriage(e.target.value as TriageFilter)}>
            <option value="all">all</option>
            <option value="new">not decided</option>
            <option value="promoted">in wishlist</option>
          </select>
        </label>
      </div>

      {page === null && <SkeletonList />}
      {page !== null && visible.length === 0 && (
        <p className="empty">no jobs with these filters. widen "published", or press run to collect.</p>
      )}
      {visible.length > 0 && (
        <ul className="apps">
          {visible.map((job) => (
            <JobRow key={job.jobKey} job={job} busy={busy === job.jobKey} onPromote={onPromote} onDiscard={onDiscard} />
          ))}
        </ul>
      )}
    </section>
  );
}

function JobRow({
  job,
  busy,
  onPromote,
  onDiscard,
  note,
}: {
  job: DiscoveredJob;
  busy: boolean;
  onPromote?: (job: DiscoveredJob) => void;
  onDiscard?: (job: DiscoveredJob) => void;
  note?: string;
}) {
  const scored = typeof job.score === "number";
  return (
    <li className="app-row disc-row">
      <div className={`disc-score${scored && job.score! >= 80 ? " high" : ""}`} aria-label={scored ? `score ${job.score}` : "not scored yet"}>
        {scored ? job.score : "··"}
      </div>
      <div className="app-main">
        <span className="app-title">
          <span className="app-role">{job.title}</span>
          <span className="app-company">
            {" //"}
            {job.company}
          </span>
          {job.sources.map((s) => (
            <a key={`${s.source}#${s.externalId}`} className="app-link" href={s.url} target="_blank" rel="noreferrer">
              [{sourceName(s.source)}]
            </a>
          ))}
        </span>
        <span className="tags">
          <span className={`tag disc-latam ${job.latam?.bucket ?? "unknown"}`}>
            [latam {job.latam?.bucket ?? "?"}
            {job.latam?.decidedBy === "llm" ? " · llm" : ""}]
          </span>
          {job.locationRaw && <span className="tag">[{job.locationRaw.length > 60 ? `${job.locationRaw.slice(0, 57)}…` : job.locationRaw}]</span>}
          {job.contractType && <span className="tag">[{CONTRACT_LABEL[job.contractType]}]</span>}
          {job.timezoneRequirement && <span className="tag">[tz {job.timezoneRequirement}]</span>}
          {job.salary && <span className="tag">[{job.salary}]</span>}
          {job.agency && <span className="tag">[agency]</span>}
          {job.localMarket && <span className="tag">[local market]</span>}
          <span className="tag">[{ago(job.publishedAt)} ago]</span>
          {job.alertedAt && <span className="tag">[e-mailed]</span>}
        </span>
        {job.scoreReason && <span className="disc-reason">{job.scoreReason}</span>}
        {!scored && job.llmStatus === "pending" && !note && <span className="tags pending">waiting for the llm score...</span>}
        {job.latam?.evidence && <span className="disc-evidence">“{job.latam.evidence}”</span>}
        {note && <span className="disc-note">{note}</span>}
      </div>
      <div className="app-actions disc-actions">
        {busy && <Dots />}
        {!busy && job.triage === "promoted" && (
          <a className="app-link" href="#/applications">
            [{job.applicationStatus ?? "application"}]
          </a>
        )}
        {!busy && job.triage !== "promoted" && onPromote && (
          <button
            type="button"
            className="ghost-btn disc-promote"
            onClick={() => onPromote(job)}
            title="Goes to //applications as wishlist (I want to apply). Mark it applied there once you do."
          >
            [wishlist]
          </button>
        )}
        {!busy && job.triage === "new" && onDiscard && (
          <button type="button" className="ghost-btn" onClick={() => onDiscard(job)} title="Deleted for good">
            [discard]
          </button>
        )}
      </div>
    </li>
  );
}

// ── review and discarded ─────────────────────────────────────────────────

function ReviewTab({
  page,
  busy,
  onPromote,
  onDiscard,
}: {
  page: JobsPage | null;
  busy: string | null;
  onPromote: (job: DiscoveredJob) => void;
  onDiscard: (job: DiscoveredJob) => void;
}) {
  const jobs = (page?.jobs ?? []).filter((j) => j.llmStatus === "review");
  return (
    <section className="block">
      <p className="block-note">
        jobs whose llm answer failed the deterministic checks (invalid output, or a latam quote not found in the posting). open the posting and decide.
      </p>
      {page === null && <SkeletonList />}
      {page !== null && jobs.length === 0 && <p className="empty">nothing to review.</p>}
      {jobs.length > 0 && (
        <ul className="apps">
          {jobs.map((job) => (
            <JobRow key={job.jobKey} job={job} busy={busy === job.jobKey} onPromote={onPromote} onDiscard={onDiscard} note={job.reviewReason} />
          ))}
        </ul>
      )}
    </section>
  );
}

// ── runs ─────────────────────────────────────────────────────────────────

function RunsTab({ runs }: { runs: DiscoveryRun[] | null }) {
  const last = runs?.[0];
  return (
    <section className="block">
      {runs === null && <SkeletonList />}
      {runs !== null && runs.length === 0 && <p className="empty">no runs yet.</p>}
      {last && (
        <div className="disc-run">
          <h3 className="block-label">
            {"//last run "}
            {new Date(last.startedAt).toLocaleString("pt-BR")} ({last.trigger})
          </h3>
          <div className="stats">
            <Stat value={last.newJobs} label="new jobs" />
            {typeof last.costUsd === "number" && <Stat value={`$${last.costUsd.toFixed(3)}`} label="cost" />}
            <Stat value={last.evaluation?.scored ?? 0} label="scored" />
            <Stat value={last.llmCalls} label="llm calls" />
            <Stat value={last.evaluation?.pending ?? 0} label="still pending" />
            <Stat value={last.alertsSent} label="e-mailed" />
          </div>
          {last.evaluation?.llmStoppedBy && (
            <p className="status-failed">
              {last.evaluation.llmStoppedBy === "budget"
                ? "stopped: your ai budget is used up. contact the developer for more."
                : `llm stopped by ${last.evaluation.llmStoppedBy === "quota" ? "the api (rate limit or credit)" : "the per-run cap"}; the rest is scored next run.`}
            </p>
          )}
          {last.reusedCollectionAt && (
            <p className="block-note">
              used the collection from {new Date(last.reusedCollectionAt).toLocaleTimeString("pt-BR")}: someone collected minutes before.
            </p>
          )}
          {last.evaluation?.alertSkipped && <p className="block-note">alert: {last.evaluation.alertSkipped}</p>}
          {last.evaluation?.llmErrors?.map((e) => (
            <p key={e} className="status-failed">llm: {e}</p>
          ))}
          <table className="disc-table">
            <thead>
              <tr>
                <th>source</th>
                <th>jobs</th>
                <th>errors</th>
                <th>time</th>
              </tr>
            </thead>
            <tbody>
              {last.sources.map((s) => (
                <tr key={s.source} className={s.errors ? "has-error" : undefined}>
                  <td>{s.source}</td>
                  <td>{s.fetched}</td>
                  <td title={s.errorMessages?.join("\n")}>{s.errors || ""}</td>
                  <td>{(s.durationMs / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {runs && runs.length > 1 && (
        <ul className="plan-list disc-history">
          {runs.slice(1).map((r) => (
            <li key={r.sk}>
              {new Date(r.startedAt).toLocaleString("pt-BR")} · {r.trigger} · {r.newJobs} new · {r.llmCalls} llm calls · {r.alertsSent} e-mailed
              {r.sources.some((s) => s.errors) && " · source errors"}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

// ── settings ─────────────────────────────────────────────────────────────

function SettingsTab({ isOwner }: { isOwner: boolean }) {
  const [settings, setSettings] = useState<DiscoverySettings | null>(null);
  const [companies, setCompanies] = useState<AtsCompany[] | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      // The ATS company list is shared and only the owner manages it.
      const [s, c] = await Promise.all([api.discovery.settings(), isOwner ? api.discovery.companies() : Promise.resolve([])]);
      setSettings(s);
      setCompanies(c.sort((a, b) => b.latamJobsSeen - a.latamJobsSeen || a.name.localeCompare(b.name)));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [isOwner]);
  useEffect(() => {
    void load();
  }, [load]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const saved = await api.discovery.saveSettings({
        ...(isOwner
          ? { alertEmail: String(data.get("alertEmail") ?? ""), alertThreshold: Number(data.get("alertThreshold")) }
          : {}),
        minScore: Number(data.get("minScore")),
        ownerYears: Number(data.get("ownerYears")),
        adherenceProfile: String(data.get("adherenceProfile") ?? ""),
      });
      setSettings(saved);
      setMessage(
        saved.alertEmailStatus === "pending"
          ? "saved. the next run asks aws to mail a confirmation link to the new address; alerts start once you click it."
          : "saved."
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function addCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setError("");
    setMessage("");
    try {
      const added = await api.discovery.addCompany({
        ats: String(data.get("ats")),
        token: String(data.get("token") ?? "").trim(),
        name: String(data.get("name") ?? "").trim(),
      });
      form.reset();
      setMessage(`${added.name} added: the board answered with ${added.openJobs} open jobs.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function toggle(company: AtsCompany) {
    await api.discovery.setCompanyActive(company.ats, company.token, !company.active);
    await load();
  }

  if (!settings) return <section className="block">{error ? <p className="status-failed">{error}</p> : <SkeletonList />}</section>;

  return (
    <>
      <section className="block">
        <h2 className="block-label">{isOwner ? "//alert and filters" : "//filters"}</h2>
        <form className="form" onSubmit={save}>
          <div className="form-row">
            {isOwner && (
              <>
                <div className="field">
                  <label htmlFor="alertEmail">alert e-mail</label>
                  <input id="alertEmail" name="alertEmail" type="email" defaultValue={settings.alertEmail ?? ""} autoComplete="email" />
                </div>
                <div className="field">
                  <label htmlFor="alertThreshold">alert from score</label>
                  <input id="alertThreshold" name="alertThreshold" type="number" min={0} max={100} defaultValue={settings.alertThreshold} />
                </div>
              </>
            )}
            <div className="field">
              <label htmlFor="minScore">show from score</label>
              <input id="minScore" name="minScore" type="number" min={0} max={100} defaultValue={settings.minScore} />
            </div>
            <div className="field">
              <label htmlFor="ownerYears">my years</label>
              <input id="ownerYears" name="ownerYears" type="number" min={0} max={40} defaultValue={settings.ownerYears} />
            </div>
          </div>
          {isOwner && (
          <p className="block-note disc-inline-note">
            {"alert e-mail: "}
            {settings.alertEmail
              ? settings.alertEmailStatus === "verified"
                ? "verified"
                : `waiting for the aws confirmation link${settings.verifiedAlertEmail ? `; alerts still go to ${settings.verifiedAlertEmail}` : ""}`
              : "none, no alerts"}
          </p>
          )}
          <div className="field">
            <label htmlFor="adherenceProfile">
              profile the jobs are scored against (no contact data). empty: a summary of your resume is used.
            </label>
            <textarea id="adherenceProfile" name="adherenceProfile" rows={12} defaultValue={settings.adherenceProfile} />
          </div>
          <div>
            <button type="submit" className="boxed-btn" disabled={saving}>
              {saving ? (
                <>
                  saving
                  <Dots />
                </>
              ) : (
                "save"
              )}
            </button>
          </div>
          {message && <p className="status-done">{message}</p>}
          {error && <p className="status-failed">{error}</p>}
        </form>
      </section>

      {isOwner && (
      <section className="block">
        <h2 className="block-label">{"//ats companies"}</h2>
        <p className="block-note">latam = jobs seen open to brazil. over time this shows which companies really hire here.</p>
        <table className="disc-table">
          <thead>
            <tr>
              <th>company</th>
              <th>ats</th>
              <th>latam / seen</th>
              <th>last latam job</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(companies ?? []).map((c) => (
              <tr key={`${c.ats}#${c.token}`} className={c.active ? undefined : "inactive"}>
                <td>{c.name}</td>
                <td>
                  {c.ats}:{c.token}
                </td>
                <td>
                  {c.latamJobsSeen} / {c.totalJobsSeen}
                </td>
                <td>{c.lastLatamJobAt ? new Date(c.lastLatamJobAt).toLocaleDateString("pt-BR") : "-"}</td>
                <td>
                  <button type="button" className="ghost-btn" onClick={() => toggle(c)}>
                    {c.active ? "[pause]" : "[resume]"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="form disc-add" onSubmit={addCompany}>
          <div className="form-row">
            <div className="field">
              <label htmlFor="ats">ats</label>
              <select id="ats" name="ats" defaultValue="greenhouse">
                <option value="greenhouse">greenhouse</option>
                <option value="lever">lever</option>
                <option value="ashby">ashby</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="token">board token</label>
              <input id="token" name="token" required placeholder="e.g. coderoad" autoComplete="off" />
            </div>
            <div className="field">
              <label htmlFor="name">name</label>
              <input id="name" name="name" placeholder="Company" autoComplete="off" />
            </div>
          </div>
          <div>
            <button type="submit" className="boxed-btn">
              add company
            </button>
          </div>
        </form>
      </section>
      )}
    </>
  );
}
