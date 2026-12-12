// nd-topnav on every signed-in screen: Campaigns, Review (with its count), Roster. The active tab uses
// surface-dark-raised, not the accent.
import { NavLink, Link } from "react-router-dom";
import { Plus } from "@phosphor-icons/react";
import { useMe } from "../App";

const TABS = [{ to: "/campaigns", label: "Campaigns" }, { to: "/review", label: "Review" }, { to: "/roster", label: "Roster" }];

export function TopNav({ review, end }: { review?: number; end?: React.ReactNode }) {
  const me = useMe();
  return (
    <nav className="nd-topnav" aria-label="Main">
      <img className="nd-topnav__brand" src="/app/assets/nodd-wordmark-on-dark.svg" alt="nodd" />
      <div className="nd-topnav__links">
        {TABS.map((t) => (
          <NavLink key={t.to} to={t.to} className="nd-topnav__link"
            style={({ isActive }) => (isActive ? { background: "var(--surface-dark-raised)", color: "var(--ink-inverse)" } : undefined)}>
            {t.label}
            {t.label === "Review" && !!review && (
              <span className="caption ml-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-pill bg-accent-soft px-1.5 font-bold text-ink" aria-label={`${review} waiting`}>{review}</span>
            )}
          </NavLink>
        ))}
      </div>
      <div className="nd-topnav__end">
        {end ?? (
          <>
            <Link className="nd-btn nd-btn--soft h-10" to="/campaigns/new"><Plus />New brief</Link>
            <span className="nd-avatar" title={me.data?.email}>{me.data?.initials ?? "AS"}</span>
          </>
        )}
      </div>
    </nav>
  );
}
