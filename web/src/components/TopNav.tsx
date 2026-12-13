// nd-topnav on every signed-in screen: Campaigns, Review (with its count), Roster. The active tab uses
// surface-dark-raised, not the accent.
import { NavLink, Link } from "react-router-dom";
import { Plus } from "@phosphor-icons/react";
import { useMe } from "../App";
import { useT } from "../i18n";
import { LangPicker } from "./LangPicker";

const TABS = [{ to: "/campaigns", key: "nav.campaigns" }, { to: "/review", key: "nav.review" }, { to: "/roster", key: "nav.roster" }, { to: "/brands", key: "nav.brands" }];

export function TopNav({ review, end }: { review?: number; end?: React.ReactNode }) {
  const me = useMe(), { t } = useT();
  return (
    <nav className="nd-topnav" aria-label={t("nav.main")}>
      <img className="nd-topnav__brand" src="/app/assets/nodd-wordmark-on-dark.svg" alt="nodd" />
      <div className="nd-topnav__links">
        {TABS.map((tab) => (
          <NavLink key={tab.to} to={tab.to} className="nd-topnav__link"
            style={({ isActive }) => (isActive ? { background: "var(--surface-dark-raised)", color: "var(--ink-inverse)" } : undefined)}>
            {t(tab.key)}
            {tab.to === "/review" && !!review && (
              <span className="caption ml-1.5 inline-flex h-[22px] min-w-[22px] items-center justify-center rounded-pill bg-accent-soft px-1.5 font-bold text-ink" aria-label={t("nav.waiting", { n: review })}>{review}</span>
            )}
          </NavLink>
        ))}
      </div>
      <div className="nd-topnav__end">
        {end ?? (
          <>
            <LangPicker dark />
            <Link className="nd-btn nd-btn--soft h-10" to="/campaigns/new"><Plus />{t("nav.newBrief")}</Link>
            <span className="nd-avatar" title={me.data?.email}>{me.data?.initials ?? "AS"}</span>
          </>
        )}
      </div>
    </nav>
  );
}
