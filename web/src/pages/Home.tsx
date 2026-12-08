import { useEffect, useRef, useState, type ChangeEvent, type RefObject } from "react";
import type { AboutYou, Profile, SkillsSummary } from "../api";
import { Dots, PageIntro } from "../common";

function SkillRow({
  skill,
  maxCount,
  hasProfile,
}: {
  skill: { name: string; count: number; owned: boolean };
  maxCount: number;
  hasProfile: boolean;
}) {
  return (
    <li>
      <span className="skill-name">{skill.name}</span>
      <span className="skill-track">
        <span
          className={`skill-bar${hasProfile && !skill.owned ? " missing" : ""}`}
          style={{ width: `${(skill.count / maxCount) * 100}%` }}
        />
      </span>
      <span className="skill-count">{skill.count}</span>
    </li>
  );
}

interface HomeProps {
  profile: Profile | null;
  summary: SkillsSummary | null;
  uploading: boolean;
  fileInputRef: RefObject<HTMLInputElement>;
  onResumeChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onResumeDelete: () => void;
  about: AboutYou | null;
  onSaveAbout: (content: string, fileName?: string) => Promise<boolean>;
}

const MAX_ABOUT = 50_000;

/**
 * "About you": what the resume does not say. Typed here or loaded from a
 * markdown file; every AI feature reads it with the resume.
 */
function AboutBlock({
  about,
  resumeSummary,
  onSave,
}: {
  about: AboutYou | null;
  resumeSummary?: string;
  onSave: (content: string, fileName?: string) => Promise<boolean>;
}) {
  const [text, setText] = useState(about?.content ?? "");
  const [fileName, setFileName] = useState<string | undefined>(about?.fileName);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // The saved text arrives after the first render (and again after a save).
  useEffect(() => {
    setText(about?.content ?? "");
    setFileName(about?.fileName);
  }, [about]);

  const dirty = text.trim() !== (about?.content ?? "").trim();

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setText(await file.text());
    setFileName(file.name);
    setSaved(false);
  }

  async function save() {
    setSaving(true);
    const ok = await onSave(text, text.trim() ? fileName : undefined);
    setSaving(false);
    setSaved(ok);
  }

  // Saving it empty deletes it on the server.
  async function remove() {
    if (!confirm("Delete what you wrote in about you?")) return;
    setSaving(true);
    const ok = await onSave("");
    setSaving(false);
    if (ok) {
      setText("");
      setFileName(undefined);
      setSaved(false);
    }
  }

  const reads = [resumeSummary?.trim() && `from your resume:\n${resumeSummary.trim()}`, about?.content.trim() && `written by you:\n${about.content.trim()}`]
    .filter(Boolean)
    .join("\n\n");

  return (
    <section className="block">
      <details className="skills-drawer section-drawer">
        <summary>
          <span className="drawer-marker" aria-hidden="true" />
          {"//about you"}
          <span className="block-count">{about ? ` (saved${about.fileName ? ` · ${about.fileName}` : ""})` : " (optional)"}</span>
        </summary>
        <div className="about-body">
          <p className="block-note">
            what your resume does not say: contract model, timezone, projects, what not to claim. the ai reads it with
            your resume, and it wins where they disagree.
          </p>
          <input ref={fileRef} type="file" accept=".md,.markdown,.txt" onChange={loadFile} hidden />
          <div className="field">
            <textarea
              aria-label="about you"
              rows={10}
              maxLength={MAX_ABOUT}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSaved(false);
              }}
            />
          </div>
          <div className="about-actions">
            <button type="button" className="boxed-btn" onClick={save} disabled={saving || !dirty}>
              {saving ? (
                <>
                  saving
                  <Dots />
                </>
              ) : (
                "save"
              )}
            </button>
            <button type="button" className="ghost-btn" onClick={() => fileRef.current?.click()}>
              [load .md]
            </button>
            {about && (
              <button type="button" className="ghost-btn" onClick={remove} disabled={saving}>
                [delete]
              </button>
            )}
            {fileName && <span className="block-note about-file">[file] {fileName}</span>}
            {saved && !dirty && <span className="status-done">saved.</span>}
          </div>
          {reads && (
            <details className="skills-drawer about-reads">
              <summary>
                <span className="drawer-marker" aria-hidden="true" />
                what the ai reads about you
              </summary>
              <pre className="extra-text">{reads}</pre>
            </details>
          )}
        </div>
      </details>
    </section>
  );
}

export function Home({
  profile,
  summary,
  uploading,
  fileInputRef,
  onResumeChange,
  onResumeDelete,
  about,
  onSaveAbout,
}: HomeProps) {
  const maxCount = summary?.skills[0]?.count ?? 1;

  return (
    <>
      <PageIntro page="dashboard">
        your resume and about you, read by every page. below, the skills your saved jobs ask for and which ones you
        lack.
      </PageIntro>

      <section className="block">
        <h2 className="block-label">{"//your resume"}</h2>
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          onChange={onResumeChange}
          hidden
        />

        {!profile && (
          <div className="upload-empty">
            <p className="block-note upload-note">
              pdf, docx or txt.
            </p>
            <button
              type="button"
              className="boxed-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
            >
              {uploading ? (
                <>
                  uploading
                  <Dots />
                </>
              ) : (
                "upload resume"
              )}
            </button>
          </div>
        )}

        {profile && (
          <div className="profile-card">
            {profile.analysisStatus === "done" && (
              <p className="profile-meta">
                <span className="profile-identity">
                  {[profile.name, profile.title].filter(Boolean).join(" //")}
                </span>
                {profile.location && ` //${profile.location}`}
              </p>
            )}

            <div className="profile-file">
              <span className="file-name">[file] {profile.fileName}</span>
              <div className="app-actions">
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading}
                >
                  {uploading ? (
                    <>
                      [uploading
                      <Dots />]
                    </>
                  ) : (
                    "[replace]"
                  )}
                </button>
                <button
                  type="button"
                  className="ghost-btn"
                  onClick={onResumeDelete}
                >
                  [delete]
                </button>
              </div>
            </div>

            {profile.analysisStatus === "pending" && (
              <p className="pipeline-status">
                {"> reading your resume"}
                <span className="cursor">█</span>
              </p>
            )}

            {profile.analysisStatus === "failed" && (
              <p className="pipeline-status status-failed">
                {"> could not read this file. try a text-based pdf."}
              </p>
            )}

            {profile.analysisStatus === "done" &&
              (profile.skills?.length ?? 0) > 0 && (
                <details className="skills-drawer">
                  <summary>
                    <span className="drawer-marker" aria-hidden="true" />
                    my skills ({profile.skills!.length})
                  </summary>
                  <div className="tags">
                    {profile.skills!.map((s) => (
                      <span key={s} className="tag">
                        [{s}]
                      </span>
                    ))}
                  </div>
                </details>
              )}
          </div>
        )}
      </section>

      <AboutBlock about={about} resumeSummary={profile?.adherence} onSave={onSaveAbout} />

      {summary && summary.skills.length > 0 && (
        <section className="block">
          <h2 className="block-label">{"//requested skills"}</h2>
          <p className="block-note">
            {summary.analyzedApplications} of {summary.totalApplications}{" "}
            applications analyzed
            {summary.hasProfile && (
              <>
                {" // "}
                <span className="legend">
                  <span className="legend-swatch owned" /> you have
                </span>
                <span className="legend">
                  <span className="legend-swatch missing" /> gap
                </span>
              </>
            )}
          </p>
          <ul className="skills">
            {summary.skills.slice(0, 3).map((skill) => (
              <SkillRow
                key={skill.name}
                skill={skill}
                maxCount={maxCount}
                hasProfile={summary.hasProfile}
              />
            ))}
          </ul>

          {summary.skills.length > 3 && (
            <details className="skills-drawer">
              <summary>
                <span className="drawer-marker" aria-hidden="true" />
                {summary.skills.length - 3} more
              </summary>
              <ul className="skills">
                {summary.skills.slice(3).map((skill) => (
                  <SkillRow
                    key={skill.name}
                    skill={skill}
                    maxCount={maxCount}
                    hasProfile={summary.hasProfile}
                  />
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {summary?.hasProfile && summary.matches.length > 0 && (
        <section className="block">
          <h2 className="block-label">{"//skill gap"}</h2>

          <div className="stats">
            <div className="stat">
              <span className="stat-value">{summary.averageMatch}%</span>
              <span className="stat-label">average match</span>
            </div>
            <div className="stat">
              <span className="stat-value">
                {summary.skills.length - summary.missingSkills.length}/
                {summary.skills.length}
              </span>
              <span className="stat-label">requested skills covered</span>
            </div>
            <div className="stat">
              <span className="stat-value">{summary.missingSkills.length}</span>
              <span className="stat-label">skills to learn</span>
            </div>
          </div>

          {summary.missingSkills.length > 0 && (
            <div className="gap-group">
              <h3 className="gap-title">{"//learn next"}</h3>
              <p className="block-note">
                most requested skills missing from your resume
              </p>
              <div className="tags">
                {summary.missingSkills.slice(0, 12).map((s) => (
                  <span key={s.name} className="tag missing">
                    [{s.name} x{s.count}]
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="gap-group">
            <h3 className="gap-title">{"//match per application"}</h3>
            <ul className="matches">
              {summary.matches.map((m) => (
                <li key={m.id}>
                  <span className="match-role">
                    {m.role}
                    <span className="app-company">
                      {" //"}
                      {m.company}
                    </span>
                  </span>
                  <span className="skill-track">
                    <span
                      className="skill-bar"
                      style={{ width: `${m.score}%` }}
                    />
                  </span>
                  <span className="match-score">
                    {m.score}%
                    <span className="match-detail">
                      {" "}
                      {m.owned}/{m.required}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {summary.unusedSkills.length > 0 && (
            <div className="gap-group">
              <h3 className="gap-title">{"//not requested"}</h3>
              <p className="block-note">
                skills you have that these roles do not ask for
              </p>
              <div className="tags">
                {summary.unusedSkills.slice(0, 12).map((s) => (
                  <span key={s} className="tag">
                    [{s}]
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {summary && summary.totalApplications === 0 && (
        <section className="block">
          <p className="empty">
            no applications yet. add one in <a href="#/applications">{"//applications"}</a> and this shows the
            skills they ask for and your match with each.
          </p>
        </section>
      )}
    </>
  );
}
