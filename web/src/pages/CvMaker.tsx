import { useState } from "react";
import {
  MARKET_LABELS,
  MARKETS,
  type Application,
  type Extra,
  type ExtraKind,
  type GeneratedDocs,
  type Market,
} from "../api";
import { Dots, PageIntro } from "../common";

interface CvMakerProps {
  apps: Application[] | null;
  /** A resume or "about you" exists in //dashboard. */
  hasProfile: boolean;
  market: Market;
  /** Only the owner picks a market; everyone else writes for LATAM / remote. */
  canPickMarket: boolean;
  docs: GeneratedDocs[];
  extras: Extra[];
  focusId: string | null;
  generating: string | null;
  onFocus: (applicationId: string) => void;
  onMarketChange: (market: Market) => void;
  onGenerate: (applicationId: string, withLetter: boolean) => void;
  onDeleteDocs: (applicationId: string) => void;
  onRequestExtra: (applicationId: string, kind: ExtraKind, question?: string) => Promise<boolean>;
  onDeleteExtra: (id: string) => void;
}

const fileSlug = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * PDF through the browser's own print engine, from a hidden frame: the only
 * way here to get the exact frozen layout as real, selectable text (what an
 * ATS reads). The dialog opens with "Save as PDF" and the file name preset.
 */
function downloadPdf(html: string, fileName: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) return frame.remove();
  doc.open();
  // The print dialog proposes the document title as the file name. With no page
  // margin the browser has nowhere to print its own header and footer (date,
  // title, address); the same 18 x 20 mm margin comes back as padding.
  const noBrowserHeader = "<style>@page { margin: 0; } @media print { body { padding: 18mm 20mm; } }</style>";
  doc.write(
    html
      .replace(/<title>[^<]*<\/title>/, `<title>${fileName}</title>`)
      .replace("</head>", `${noBrowserHeader}</head>`)
  );
  doc.close();
  const win = frame.contentWindow!;
  win.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 500));
  // Let fonts settle before printing.
  setTimeout(() => {
    win.focus();
    win.print();
  }, 250);
}

function DownloadRow({ html, label, baseName }: { html: string; label: string; baseName: string }) {
  const [busy, setBusy] = useState(false);

  async function downloadDocx() {
    setBusy(true);
    try {
      const { htmlToDocx } = await import("../docx-export");
      saveBlob(await htmlToDocx(html), `${baseName}.docx`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="profile-file doc-download">
      <span className="file-name">[file] {label}</span>
      <div className="app-actions">
        <button type="button" className="ghost-btn" onClick={() => downloadPdf(html, baseName)}>
          [download pdf]
        </button>
        <button type="button" className="ghost-btn" onClick={downloadDocx} disabled={busy}>
          {busy ? (
            <>
              [building docx
              <Dots />]
            </>
          ) : (
            "[download docx]"
          )}
        </button>
      </div>
    </div>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="ghost-btn"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }}
    >
      {copied ? "[copied]" : label}
    </button>
  );
}

function DocsResult({
  entry,
  market,
  canPickMarket,
  generating,
  onRegenerate,
  onDelete,
}: {
  entry: GeneratedDocs;
  market: Market;
  canPickMarket: boolean;
  generating: string | null;
  onRegenerate: (withLetter: boolean) => void;
  onDelete: () => void;
}) {
  const hasLetter = entry.withLetter !== false;
  return (
    <div className="cv-result">
      <div className="profile-file">
        <span className="file-name">
          <span className="app-role">{entry.role}</span>
          <span className="app-company">
            {" //"}
            {entry.company}
          </span>
          {canPickMarket && entry.market && (
            <span className="match-detail"> {MARKET_LABELS[entry.market]}</span>
          )}
          {entry.lang && <span className="match-detail"> · {entry.lang}</span>}
        </span>
        <div className="app-actions">
          {entry.coverLetterText && (
            <>
              <CopyButton text={entry.coverLetterText} label="[copy letter text]" />
              <button
                type="button"
                className="ghost-btn"
                onClick={() =>
                  saveBlob(
                    new Blob([entry.coverLetterText!], { type: "text/plain;charset=utf-8" }),
                    `${fileSlug(`cover letter ${entry.company} ${entry.role}`)}.txt`
                  )
                }
              >
                [letter .txt]
              </button>
            </>
          )}
          {!hasLetter && entry.status !== "pending" && (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => onRegenerate(true)}
              disabled={generating !== null}
              title="writes the resume again, now with a cover letter"
            >
              [add cover letter]
            </button>
          )}
          <button
            type="button"
            className="ghost-btn"
            onClick={() => onRegenerate(hasLetter)}
            disabled={generating !== null}
          >
            {generating === entry.applicationId ? (
              <>
                [regenerating
                <Dots />]
              </>
            ) : (
              "[regenerate]"
            )}
          </button>
          <button type="button" className="ghost-btn" onClick={onDelete}>
            [delete]
          </button>
        </div>
      </div>

      {entry.status === "pending" && (
        <p className="pipeline-status">
          {"> reading the posting, selecting from your profile, writing. this takes 1 to 3 minutes."}
          <span className="cursor">█</span>
        </p>
      )}

      {entry.status === "failed" && (
        <p className="pipeline-status status-failed">
          {`> generation failed. ${entry.error ?? "try again."}`}
        </p>
      )}

      {entry.status === "done" && (
        <>
          {entry.angle && <p className="block-note doc-angle">{entry.angle}</p>}

          <div className="doc-downloads">
            {entry.resumeHtml && (
              <DownloadRow
                html={entry.resumeHtml}
                label="resume"
                baseName={fileSlug(`resume ${entry.company} ${entry.role}`)}
              />
            )}
            {entry.coverLetterHtml && (
              <DownloadRow
                html={entry.coverLetterHtml}
                label="cover letter"
                baseName={fileSlug(`cover letter ${entry.company} ${entry.role}`)}
              />
            )}
          </div>
          <p className="block-note">
            pdf opens your browser&apos;s save dialog: choose &quot;save as pdf&quot;. docx opens in word or google docs, ready to edit.
            {typeof entry.estimatedFill === "number" && ` · fills about ${entry.estimatedFill}% of one page.`}
          </p>

          <details className="skills-drawer item-drawer">
            <summary>
              <span className="drawer-marker" aria-hidden="true" />
              coverage report
            </summary>
            <div className="report">
              {(entry.keywordsCovered?.length ?? 0) > 0 && (
                <div className="gap-group">
                  <h3 className="gap-title">{"//covered"}</h3>
                  <div className="tags">
                    {entry.keywordsCovered!.map((k) => (
                      <span key={k} className="tag">
                        [{k}]
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {(entry.gapsHeLacks?.length ?? 0) > 0 && (
                <div className="gap-group">
                  <h3 className="gap-title">{"//he does not have"}</h3>
                  <div className="tags">
                    {entry.gapsHeLacks!.map((k) => (
                      <span key={k} className="tag missing">
                        [{k}]
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {(entry.gapsNoRoom?.length ?? 0) > 0 && (
                <div className="gap-group">
                  <h3 className="gap-title">{"//did not fit"}</h3>
                  <div className="tags">
                    {entry.gapsNoRoom!.map((k) => (
                      <span key={k} className="tag">
                        [{k}]
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {(entry.cut?.length ?? 0) > 0 && (
                <div className="gap-group">
                  <h3 className="gap-title">{"//cut"}</h3>
                  <ul className="plan-list">
                    {entry.cut!.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              )}
              {(entry.warnings?.length ?? 0) > 0 && (
                <div className="gap-group">
                  <h3 className="gap-title">{"//voice warnings"}</h3>
                  <ul className="plan-list">
                    {entry.warnings!.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}

const MESSAGES: { kind: Exclude<ExtraKind, "answer">; label: string; note: string; limit?: number }[] = [
  { kind: "linkedin-short", label: "linkedin, short", note: "sent with the connection request, up to 200 characters", limit: 200 },
  { kind: "linkedin-medium", label: "linkedin, medium", note: "sent after they accept; attach your resume pdf" },
  { kind: "email", label: "e-mail", note: "application e-mail with subject line" },
];

function ExtraText({ extra, limit }: { extra: Extra; limit?: number }) {
  if (extra.status === "pending") {
    return (
      <p className="pipeline-status">
        {"> writing"}
        <span className="cursor">█</span>
      </p>
    );
  }
  if (extra.status === "failed") {
    return <p className="pipeline-status status-failed">{`> failed. ${extra.error ?? "try again."}`}</p>;
  }
  const text = extra.text ?? "";
  return (
    <>
      <pre className="extra-text">{text}</pre>
      <div className="extra-actions">
        <CopyButton text={text} label="[copy]" />
        {limit && (
          <span className={`block-note${text.length > limit ? " status-failed" : ""}`}>
            {text.length}/{limit} characters
          </span>
        )}
      </div>
    </>
  );
}

/** What the closed drawer says about a text. */
function extraState(extra: Extra | undefined): string {
  if (!extra) return "not written";
  if (extra.status === "pending") return "writing...";
  if (extra.status === "failed") return "failed";
  return "written";
}

function MessagesBlock({
  app,
  extras,
  onRequest,
}: {
  app: Application;
  extras: Extra[];
  onRequest: (kind: ExtraKind) => void;
}) {
  return (
    <section className="block">
      <h2 className="block-label">{"//messages"}</h2>
      <p className="block-note">
        no reply after 3 business days: one short follow-up, on a weekday, during their working hours.
      </p>
      <div className="extra-list">
        {MESSAGES.map((m) => {
          const extra = extras.find((e) => e.kind === m.kind);
          return (
            <details key={m.kind} className="skills-drawer extra-drawer">
              <summary>
                <span className="drawer-marker" aria-hidden="true" />
                {m.label}
                <span className="match-detail"> · {extraState(extra)}</span>
              </summary>
              <div className="cv-result extra-body">
                <div className="extra-head">
                  <span className="block-note">{m.note}</span>
                  <button
                    type="button"
                    className="ghost-btn"
                    onClick={() => onRequest(m.kind)}
                    disabled={extra?.status === "pending"}
                    aria-label={`write the ${m.label} message for ${app.role} at ${app.company}`}
                  >
                    {extra ? "[rewrite]" : "[write]"}
                  </button>
                </div>
                {extra && <ExtraText extra={extra} limit={m.limit} />}
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

function QuestionsBlock({
  extras,
  onAsk,
  onDelete,
}: {
  extras: Extra[];
  onAsk: (question: string) => Promise<boolean>;
  onDelete: (id: string) => void;
}) {
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const answers = [...extras].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  async function ask() {
    if (!question.trim()) return;
    setSending(true);
    try {
      if (await onAsk(question.trim())) setQuestion("");
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="block">
      <details className="skills-drawer extra-drawer">
        <summary>
          <span className="drawer-marker" aria-hidden="true" />
          form questions
          <span className="match-detail">
            {" · "}
            {answers.length === 0 ? "none yet" : `${answers.length} answered`}
          </span>
        </summary>
        <div className="extra-body">
          <p className="block-note">
            paste a form question. the answer uses only your resume; what is missing comes in [brackets].
          </p>
          <div className="form">
            <div className="field">
              <label htmlFor="form-question">question</label>
              <textarea
                id="form-question"
                rows={3}
                value={question}
                maxLength={2000}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. why do you want to work here? / how many years with react?"
              />
            </div>
            <div>
              <button type="button" className="boxed-btn" onClick={ask} disabled={sending || !question.trim()}>
                {sending ? (
                  <>
                    sending
                    <Dots />
                  </>
                ) : (
                  "answer"
                )}
              </button>
            </div>
          </div>
          {answers.length > 0 && (
            <div className="cv-list">
              {answers.map((a) => (
                <div key={a.id} className="cv-result">
                  <div className="profile-file">
                    <span className="file-name extra-question">{a.question}</span>
                    <div className="app-actions">
                      <button type="button" className="ghost-btn" onClick={() => onDelete(a.id)} aria-label="delete this answer">
                        [x]
                      </button>
                    </div>
                  </div>
                  <ExtraText extra={a} />
                </div>
              ))}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}

export function CvMaker({
  apps,
  hasProfile,
  market,
  canPickMarket,
  docs,
  extras,
  focusId,
  generating,
  onFocus,
  onMarketChange,
  onGenerate,
  onDeleteDocs,
  onRequestExtra,
  onDeleteExtra,
}: CvMakerProps) {
  const analyzed = (apps ?? []).filter(
    (a) => a.analysisStatus === "done" && (a.skills?.length ?? 0) > 0
  );
  const withDocs = new Set(docs.map((d) => d.applicationId));
  const selected =
    analyzed.find((a) => a.id === focusId) ??
    analyzed.find((a) => withDocs.has(a.id)) ??
    analyzed[0];
  const entry = selected ? docs.find((d) => d.applicationId === selected.id) : undefined;
  const appExtras = selected ? extras.filter((e) => e.applicationId === selected.id) : [];
  const ready = hasProfile;

  return (
    <>
      <PageIntro page="cv-maker">
        pick a job and write for it: resume, cover letter, linkedin messages, e-mail and form answers. only when you
        ask, and only from your resume and about you in //dashboard.
      </PageIntro>

      {!hasProfile && (
        <section className="block">
          <p className="pipeline-status build-note status-failed">
            {"> upload your resume or write about you in "}
            <a href="#/home">{"//dashboard"}</a>
            {" first."}
          </p>
        </section>
      )}

      {canPickMarket && (
        <section className="block">
          <h2 className="block-label">{"//market"}</h2>
          <div className="toggle" role="group" aria-label="Target market">
            {MARKETS.map((m) => (
              <button
                key={m}
                type="button"
                className={`toggle-option${m === market ? " active" : ""}`}
                aria-pressed={m === market}
                onClick={() => onMarketChange(m)}
              >
                {MARKET_LABELS[m]}
              </button>
            ))}
          </div>
          <p className="block-note toggle-note">
            {market === "fin"
              ? "finnish rules: work authorization, finnish level and location stated plainly in the closing paragraph, gaps named instead of hidden."
              : "latam and remote rules: contractor terms, invoicing and timezone overlap in the closing paragraph, no visa section."}
          </p>
        </section>
      )}

      <section className="block">
        <h2 className="block-label">{"//job"}</h2>
        {analyzed.length === 0 && (
          <p className="empty">
            no analyzed applications yet. add one in <a href="#/applications">{"//applications"}</a>.
          </p>
        )}
        {selected && (
          <label className="field cv-job-select">
            <span>writing for</span>
            <select value={selected.id} onChange={(e) => onFocus(e.target.value)}>
              {analyzed.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.role} // {a.company}
                  {withDocs.has(a.id) ? "  · documents" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
      </section>

      {selected && ready && (
        <>
          <section className="block">
            <h2 className="block-label">{"//resume and cover letter"}</h2>
            {!entry && (
              <div className="doc-generate">
                {generating === selected.id ? (
                  <p className="pipeline-status">
                    generating
                    <Dots />
                  </p>
                ) : (
                  <>
                    <button
                      type="button"
                      className="boxed-btn"
                      onClick={() => onGenerate(selected.id, false)}
                      disabled={generating !== null}
                    >
                      generate resume
                    </button>
                    <button
                      type="button"
                      className="boxed-btn"
                      onClick={() => onGenerate(selected.id, true)}
                      disabled={generating !== null}
                    >
                      generate resume + cover letter
                    </button>
                  </>
                )}
              </div>
            )}
            {entry && (
              <DocsResult
                entry={entry}
                market={market}
                canPickMarket={canPickMarket}
                generating={generating}
                onRegenerate={(withLetter) => onGenerate(entry.applicationId, withLetter)}
                onDelete={() => onDeleteDocs(entry.applicationId)}
              />
            )}
          </section>

          <MessagesBlock
            app={selected}
            extras={appExtras}
            onRequest={(kind) => void onRequestExtra(selected.id, kind)}
          />

          <QuestionsBlock
            key={selected.id}
            extras={appExtras.filter((e) => e.kind === "answer")}
            onAsk={(question) => onRequestExtra(selected.id, "answer", question)}
            onDelete={onDeleteExtra}
          />
        </>
      )}
    </>
  );
}
