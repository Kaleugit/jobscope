import { useEffect, useState } from "react";

// user1 is the shared demo account: it always gets the tour, since every
// visitor behind it is a first-time user. Everyone else sees it once.
const ALWAYS_ONBOARD = "user1";
const seenKey = (username: string) => `jobscope.onboarded.${username}`;
const agreedKey = (username: string) => `jobscope.ai-agreed.${username}`;

function stored(key: string): boolean {
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

function store(key: string) {
  try {
    localStorage.setItem(key, new Date().toISOString());
  } catch {
    // Private mode without storage: the tour simply shows again.
  }
}

/** The demo is read-only and never spends: it has nothing to agree to. */
const needsAgreement = (username: string, demo: boolean) => !demo && !stored(agreedKey(username));

/** First visit, or an account that has not agreed to the AI cost yet (older accounts included). */
export function shouldOnboard(username: string, demo = false): boolean {
  if (username === ALWAYS_ONBOARD) return true;
  return !stored(seenKey(username)) || needsAgreement(username, demo);
}

function markOnboarded(username: string) {
  if (username === ALWAYS_ONBOARD) return;
  store(seenKey(username));
}

interface Step {
  label: string;
  title: string;
  body: string;
}

// Same order as the header: the tour starts where the person lands, the dashboard.
const STEPS: Step[] = [
  {
    label: "//dashboard",
    title: "upload your resume",
    body: "once, plus what it does not say in about you. every page reads both.",
  },
  {
    label: "//discovery",
    title: "find jobs",
    body: "press run to collect remote tech jobs open to brazil, scored by how well they fit your resume. send the good ones to your wishlist.",
  },
  {
    label: "//applications",
    title: "paste a job link",
    body: "company, role and skills are filled in. track each job by status.",
  },
  {
    label: "//cv-maker",
    title: "write for one job",
    body: "resume, cover letter, linkedin messages, e-mail and form answers. only when you ask.",
  },
];

/** The one step that cannot be skipped: the AI costs money and each account has a cap. */
const COST_STEP: Step = {
  label: "//ai cost",
  title: "the ai costs money",
  body: "reading a posting, scoring discovery jobs, reading your resume and writing resumes, letters and texts call a paid ai. each account has a spending limit; when it runs out, those buttons stop until the developer raises it. nothing is charged unless you press a button.",
};

export function Onboarding({
  username,
  demo,
  onClose,
}: {
  username: string;
  demo: boolean;
  onClose: () => void;
}) {
  const mustAgree = needsAgreement(username, demo);
  // Someone who saw the tour before this step existed is shown only the step.
  const steps = demo ? STEPS : mustAgree && stored(seenKey(username)) ? [COST_STEP] : [...STEPS, COST_STEP];
  const [step, setStep] = useState(0);
  const current = steps[step];
  const last = step === steps.length - 1;
  const onCost = current === COST_STEP;
  const locked = onCost && mustAgree;

  function close() {
    markOnboarded(username);
    onClose();
  }

  function agree() {
    store(agreedKey(username));
    close();
  }

  // Skipping jumps to the cost step while it is still owed.
  function skip() {
    if (mustAgree) setStep(steps.indexOf(COST_STEP));
    else close();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !locked) skip();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="How to use Jobscope">
      <div className="tour">
        <div className="tour-head">
          <span className="block-label">{current.label}</span>
          <span className="tour-count">
            {step + 1}/{steps.length}
          </span>
        </div>

        <h2 className="tour-title">{current.title}</h2>
        <p className="tour-body">{current.body}</p>

        <div className="tour-actions">
          {!locked && (
            <button type="button" className="ghost-btn" onClick={skip}>
              [skip]
            </button>
          )}
          {locked ? (
            <button type="button" className="boxed-btn" onClick={agree}>
              i understand and agree
            </button>
          ) : (
            <button type="button" className="boxed-btn" onClick={() => (last ? close() : setStep(step + 1))}>
              {last ? "start" : "next"}
            </button>
          )}
        </div>

        {!locked && <p className="tour-hint">open your name in the header, then [?], to see this again</p>}
      </div>
    </div>
  );
}
