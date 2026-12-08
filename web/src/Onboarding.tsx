import { useEffect, useState } from "react";

// user1 is the shared demo account: it always gets the tour, since every
// visitor behind it is a first-time user. Everyone else sees it once.
const ALWAYS_ONBOARD = "user1";
const seenKey = (username: string) => `jobscope.onboarded.${username}`;

export function shouldOnboard(username: string): boolean {
  if (username === ALWAYS_ONBOARD) return true;
  try {
    return localStorage.getItem(seenKey(username)) === null;
  } catch {
    return false;
  }
}

export function markOnboarded(username: string) {
  if (username === ALWAYS_ONBOARD) return;
  try {
    localStorage.setItem(seenKey(username), new Date().toISOString());
  } catch {
    // Private mode without storage: the tour simply shows again.
  }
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
    body: "once. it shows which skills your saved jobs ask for and which you lack.",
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

export function Onboarding({
  username,
  onClose,
}: {
  username: string;
  onClose: () => void;
}) {
  const steps = STEPS;
  const [step, setStep] = useState(0);
  const current = steps[step];
  const last = step === steps.length - 1;

  function close() {
    markOnboarded(username);
    onClose();
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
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
          <button type="button" className="ghost-btn" onClick={close}>
            [skip]
          </button>
          <button
            type="button"
            className="boxed-btn"
            onClick={() => (last ? close() : setStep(step + 1))}
          >
            {last ? "start" : "next"}
          </button>
        </div>

        <p className="tour-hint">press ? in the header to see this again</p>
      </div>
    </div>
  );
}
