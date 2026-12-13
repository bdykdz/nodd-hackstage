// Settings · Notifications (from My twin): push on this phone (on / off; blocked or needs the Home Screen on iPhone, said
// plainly), what to tell her about (pause all, or per kind), and the latest notifications, so a missed push is still here.
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Bell, BellSlash, Info } from "@phosphor-icons/react";
import { capi } from "../capi";
import { useT } from "../../i18n";
import { Screen, TabBar } from "../bits";
import { useInbox, usePush } from "../../push";
import { installKind } from "../platform";

export function NotifySettings() {
  const { t, time, dayShort, isToday } = useT(), nav = useNavigate();
  const p = usePush("/c/", capi), inbox = useInbox("/c/", capi);
  const v = p.view.data, paused = !!v?.prefs.paused, on = p.device === "on";
  const status = p.device === "on" ? "c.ns.devOn" : p.device === "denied" ? "c.ns.devDenied" : p.device === "ios-install" ? "c.ns.devIos" : p.device === "unsupported" ? "c.ns.devNone" : "c.ns.devOff";
  const canToggle = p.device === "on" || p.device === "off";
  const open = (id: string, url: string) => { capi("POST", "/push/read", { ids: [id] }).catch(() => {}); nav(url.startsWith("/c/") ? url.slice(2) : url); };
  return (
    <Screen bottom={<TabBar />}>
      <div className="c-pad flex flex-col gap-5 pt-6 pb-4">
        <Link to="/twin" className="body-s inline-flex items-center gap-2 font-semibold no-underline"><ArrowLeft size={18} />{t("c.tw.title")}</Link>
        <h1 className="display-l m-0">{t("c.ns.title")}</h1>

        <div className="nd-card flex flex-col gap-3 p-4">
          <div className="flex items-center gap-3">
            <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-full ${on ? "bg-surface-dark text-accent-soft" : "bg-surface-sunk text-ink"}`}>{on ? <Bell size={20} weight="fill" /> : <BellSlash size={20} />}</span>
            <span className="body-s min-w-0 flex-1"><strong className="block">{t("c.ns.device")}</strong><span className="text-ink-muted">{p.device ? t(status) : "…"}</span></span>
            <button type="button" role="switch" className="nd-switch" aria-checked={on} aria-label={t("c.ns.device")} disabled={!canToggle || p.busy}
              style={!canToggle ? { opacity: 0.45, cursor: "not-allowed" } : undefined} onClick={() => (on ? p.off() : p.on())} />
          </div>
          {p.device === "ios-install" && <div className="body-s flex items-start gap-3 rounded-m bg-surface-sunk p-3"><Info size={18} className="mt-0.5 flex-none" />
            <span>{t("c.ns.iosHelp")} <Link to={`/install?p=${installKind() || "ios"}`} state={{ back: "/settings/notifications" }} className="font-semibold text-ink">{t("c.ns.howInstall")}</Link></span></div>}
          {p.device === "denied" && <div className="body-s flex items-start gap-3 rounded-m bg-surface-sunk p-3"><Info size={18} className="mt-0.5 flex-none" />{t("c.ns.deniedHelp")}</div>}
          {p.error && <p className="caption m-0" style={{ color: "var(--changes)" }}>{t("c.ns.error")}</p>}
        </div>

        <span className="overline text-ink-muted">{t("c.ns.what")}</span>
        <div className="nd-card flex flex-col p-0">
          <Row label={t("c.ns.pause")} hint={t("c.ns.pauseHint")} checked={paused} onChange={(x) => p.setPrefs({ paused: x })} />
          {(v?.groups || []).map((g) => (
            <Row key={g} label={t(`c.ns.g.${g}`)} hint={t(`c.ns.g.${g}.hint`)} checked={!paused && v!.prefs.groups[g] !== false} disabled={paused}
              onChange={(x) => p.setPrefs({ groups: { [g]: x } })} border />
          ))}
        </div>

        <span className="overline text-ink-muted">{t("c.ns.recent")}</span>
        {inbox.data && !inbox.data.items.length && <p className="body-s m-0 text-ink-muted">{t("c.ns.none")}</p>}
        {!!inbox.data?.items.length && <ul className="nd-card m-0 flex list-none flex-col p-0">
          {inbox.data.items.slice(0, 12).map((n, i) => (
            <li key={n.id} className={i ? "border-t border-line" : ""}>
              <button type="button" onClick={() => open(n.id, n.url)} className="flex w-full cursor-pointer items-start gap-3 border-0 bg-transparent px-4 py-3 text-left text-ink">
                <span className="mt-1.5 h-2 w-2 flex-none rounded-full" style={{ background: n.read ? "transparent" : "var(--accent)" }} aria-label={n.read ? undefined : t("c.ns.unread")} />
                <span className="body-s min-w-0 flex-1"><span className="flex justify-between gap-2"><strong className="truncate">{n.title}</strong><span className="caption flex-none text-ink-muted">{isToday(n.at) ? time(n.at) : dayShort(n.at)}</span></span>
                  <span className="text-ink-muted">{n.body}</span></span>
              </button>
            </li>
          ))}
        </ul>}
      </div>
    </Screen>
  );
}

function Row({ label, hint, checked, onChange, disabled = false, border = false }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; border?: boolean }) {
  return (
    <div className={`flex items-center gap-3 px-4 py-3 ${border ? "border-t border-line" : ""}`} style={disabled ? { opacity: 0.5 } : undefined}>
      <span className="body-s min-w-0 flex-1"><strong className="block">{label}</strong><span className="text-ink-muted">{hint}</span></span>
      <button type="button" role="switch" className="nd-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
    </div>
  );
}
