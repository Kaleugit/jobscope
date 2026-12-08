import type { AiStatus, Session } from "./api";
import { useEffect, useRef, useState } from "react";
import { DEV_ROUTE, type Route } from "./useRoute";

// Header order: discovery right after the dashboard, where jobs come from.
const NAV: { route: Route; label: string }[] = [
  { route: "home", label: "dashboard" },
  { route: "discovery", label: "discovery" },
  { route: "applications", label: "applications" },
  { route: "cv-maker", label: "cv-maker" },
];

export function Header({
  route,
  session,
  onSignOut,
  onHelp,
  ai,
}: {
  route: Route;
  session: Session;
  onSignOut: () => void;
  onHelp: () => void;
  ai: AiStatus | null;
}) {
  return (
    <header className="site-header">
      <a className="brand" href="#/home">
        <img className="brand-mark" src="/mark.jpg" alt="" width={48} height={46} />
        jobscope
      </a>

      <nav className="site-nav" aria-label="Main">
        {NAV.map(({ route: r, label }) => (
          <a
            key={r}
            href={`#/${r}`}
            className={`nav-link${r === route ? " active" : ""}`}
            aria-current={r === route ? "page" : undefined}
          >
            <span className="nav-slash">{"//"}</span>
            {label}
          </a>
        ))}
      </nav>

      <div className="header-meta">
        <UserMenu route={route} session={session} onSignOut={onSignOut} onHelp={onHelp} ai={ai} />
      </div>
    </header>
  );
}

/**
 * The person's name opens a small menu: how to use (the tour), accounts (the
 * owner only: only their session carries isMaster) and sign out.
 */
function UserMenu({
  route,
  session,
  onSignOut,
  onHelp,
  ai,
}: {
  route: Route;
  session: Session;
  onSignOut: () => void;
  onHelp: () => void;
  ai: AiStatus | null;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Closes on a click outside, on Escape, and when the page changes.
  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  useEffect(() => setOpen(false), [route]);

  return (
    <div className="user-menu" ref={ref}>
      <button
        type="button"
        className="ghost-btn user-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {session.username}
        <span className="user-menu-caret" aria-hidden="true">
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open && (
        <div className="user-menu-list" role="menu">
          {/* What this account has spent on the AI; the demo never spends. */}
          {ai && !ai.demo && (
            <p className="user-menu-spend">
              ai spent so far: <span className="lime">US$ {ai.spentUsd.toFixed(2)}</span>
              {ai.budgetUsd === null ? "" : ` of ${ai.budgetUsd.toFixed(2)}`}
            </p>
          )}
          {session.isMaster === true && (
            <a
              role="menuitem"
              href={`#/${DEV_ROUTE}`}
              className={route === DEV_ROUTE ? "active" : undefined}
              aria-current={route === DEV_ROUTE ? "page" : undefined}
            >
              [accounts]
            </a>
          )}
          <button
            type="button"
            role="menuitem"
            className="ghost-btn"
            onClick={() => {
              setOpen(false);
              onHelp();
            }}
          >
            [?] how to use
          </button>
          <button type="button" role="menuitem" className="ghost-btn" onClick={onSignOut}>
            [sign out]
          </button>
        </div>
      )}
    </div>
  );
}
