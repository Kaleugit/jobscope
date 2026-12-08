import { useEffect, useState, type ReactNode } from "react";
import type { ApplicationStatus } from "./api";

export const STATUSES: ApplicationStatus[] = [
  "wishlist",
  "applied",
  "interview",
  "offer",
  "rejected",
];

export function hostOf(url?: string): string {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

// Dots light up in sequence so a running action never looks frozen.
export function Dots() {
  return (
    <span className="dots" aria-hidden="true">
      <span>.</span>
      <span>.</span>
      <span>.</span>
    </span>
  );
}

export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <time dateTime={now.toISOString()}>
      {now.toLocaleTimeString("en-US", { hour12: true })}
    </time>
  );
}

export function SkeletonList() {
  return (
    <ul className="apps" aria-hidden="true">
      {[0, 1, 2].map((i) => (
        <li key={i} className="app-row">
          <div className="skeleton" style={{ width: "38%" }} />
          <div className="skeleton" style={{ width: "12%" }} />
        </li>
      ))}
    </ul>
  );
}

/**
 * The short "what this page does" line at the top of a page. Collapsible, and
 * the choice sticks per page: someone who closed it once is not shown it again.
 */
export function PageIntro({ page, children }: { page: string; children: ReactNode }) {
  const storageKey = `jobscope.intro.${page}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(storageKey) !== "closed";
    } catch {
      return true;
    }
  });

  return (
    <section className="block page-intro">
      <details
        className="skills-drawer"
        open={open}
        onToggle={(event) => {
          const next = event.currentTarget.open;
          setOpen(next);
          try {
            localStorage.setItem(storageKey, next ? "open" : "closed");
          } catch {
            // No storage: it simply opens again next visit.
          }
        }}
      >
        <summary>
          <span className="drawer-marker" aria-hidden="true" />
          {`//${page}`}
        </summary>
        <p className="about-copy page-intro-copy">{children}</p>
      </details>
    </section>
  );
}
