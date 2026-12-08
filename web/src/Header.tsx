import type { Session } from "./api";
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
}: {
  route: Route;
  session: Session;
  onSignOut: () => void;
  onHelp: () => void;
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
            {"//"}
            {label}
          </a>
        ))}
      </nav>

      <div className="header-meta">
        <a
          href="https://github.com/Kaleugit/jobscope"
          target="_blank"
          rel="noreferrer"
        >
          github
        </a>
        <button
          type="button"
          className="ghost-btn help-btn"
          onClick={onHelp}
          title="How to use Jobscope"
          aria-label="How to use Jobscope"
        >
          [?]
        </button>
        <span className="session-user">{session.username}</span>
        {/* Account management: only the owner's session carries isMaster. */}
        {session.isMaster === true && (
          <a
            href={`#/${DEV_ROUTE}`}
            className={route === DEV_ROUTE ? "active" : undefined}
            aria-current={route === DEV_ROUTE ? "page" : undefined}
          >
            [accounts]
          </a>
        )}
        <button type="button" className="ghost-btn" onClick={onSignOut}>
          [sign out]
        </button>
      </div>
    </header>
  );
}
