// The agency's notifications, in the top bar: the bell (the inbox: what Nodd told you, unread first marked, a missed push
// still here) and the user menu (turn notifications on for this device, pause them, or mute a kind).
import * as Popover from "@radix-ui/react-popover";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, BellSlash, Info } from "@phosphor-icons/react";
import { api } from "../api";
import { useMe } from "../App";
import { useT } from "../i18n";
import { useInbox, usePush } from "../push";

const panel = "nd z-50 w-[380px] rounded-l border border-line bg-surface text-ink shadow-[var(--shadow-float)]";

export function InboxBell() {
  const { t, time, dayShort, isToday } = useT(), nav = useNavigate(), qc = useQueryClient();
  const inbox = useInbox("/app/", api);
  const n = inbox.data?.unread || 0;
  const readAll = async () => { await api("POST", "/push/read", {}).catch(() => {}); qc.invalidateQueries({ queryKey: ["push", "/app/"] }); };
  const open = async (id: string, url: string) => {
    await api("POST", "/push/read", { ids: [id] }).catch(() => {});
    qc.invalidateQueries({ queryKey: ["push", "/app/"] });
    nav(url.startsWith("/app/") ? url.slice(4) : url);
  };
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="relative inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 text-ink-inverse"
          style={{ background: "var(--surface-dark-raised)" }} aria-label={n ? t("nt.bellUnread", { n }) : t("nt.bell")}>
          <Bell size={20} weight={n ? "fill" : "regular"} />
          {n > 0 && <span className="caption absolute -top-1 -right-1 inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-pill bg-accent-soft px-1 font-bold text-ink">{n > 99 ? "99+" : n}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} className={panel}>
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="label m-0">{t("nt.title")}</h2>
            {n > 0 && <button type="button" className="nd-btn nd-btn--ghost h-8 px-3 text-[13px]" onClick={readAll}>{t("nt.readAll")}</button>}
          </div>
          {inbox.data && !inbox.data.items.length && <p className="body-s m-0 px-4 py-6 text-center text-ink-muted">{t("nt.empty")}</p>}
          <ul className="m-0 flex max-h-[440px] list-none flex-col overflow-y-auto p-0">
            {(inbox.data?.items || []).map((x, i) => (
              <li key={x.id} className={i ? "border-t border-line" : ""}>
                <Popover.Close asChild>
                  <button type="button" onClick={() => open(x.id, x.url)} className="flex w-full cursor-pointer items-start gap-3 border-0 bg-transparent px-4 py-3 text-left text-ink hover:bg-surface-sunk">
                    <span className="mt-1.5 h-2 w-2 flex-none rounded-full" style={{ background: x.read ? "transparent" : "var(--accent)" }} />
                    <span className="body-s min-w-0 flex-1">
                      <span className="flex justify-between gap-3"><strong className={x.read ? "font-semibold" : ""}>{x.title}</strong><span className="caption flex-none text-ink-muted">{isToday(x.at) ? time(x.at) : dayShort(x.at)}</span></span>
                      <span className="text-ink-muted">{x.body}</span>
                    </span>
                  </button>
                </Popover.Close>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function UserMenu() {
  const me = useMe(), { t } = useT();
  const p = usePush("/app/", api);
  const v = p.view.data, paused = !!v?.prefs.paused, on = p.device === "on";
  const status = p.device === "on" ? "nt.devOn" : p.device === "denied" ? "nt.devDenied" : p.device === "ios-install" ? "nt.devIos" : p.device === "unsupported" ? "nt.devNone" : "nt.devOff";
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="nd-avatar cursor-pointer border-0" title={me.data?.email} aria-label={t("nt.menu")}>{me.data?.initials ?? "AS"}</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={10} className={panel}>
          <div className="border-b border-line px-4 py-3">
            <span className="caption block text-ink-muted">{t("nt.signedInAs")}</span>
            <strong className="body-s block truncate">{me.data?.email}</strong>
          </div>
          <div className="flex flex-col gap-3 px-4 py-4">
            <span className="overline text-ink-muted">{t("nt.title")}</span>
            <div className="flex items-center gap-3">
              <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-full ${on ? "bg-surface-dark text-accent-soft" : "bg-surface-sunk"}`}>{on ? <Bell size={20} weight="fill" /> : <BellSlash size={20} />}</span>
              <span className="body-s min-w-0 flex-1"><strong className="block">{t("nt.device")}</strong><span className="text-ink-muted">{p.device ? t(status) : "…"}</span></span>
            </div>
            {p.device === "off" && <button type="button" className="nd-btn nd-btn--primary nd-btn--block" disabled={p.busy} onClick={p.on}><Bell />{t("nt.turnOn")}</button>}
            {on && <button type="button" className="nd-btn nd-btn--outline nd-btn--block" disabled={p.busy} onClick={p.off}>{t("nt.turnOff")}</button>}
            {p.device === "denied" && <Note text={t("nt.deniedHelp")} />}
            {p.device === "ios-install" && <Note text={t("nt.iosHelp")} />}
            {p.device === "unsupported" && <Note text={t("nt.noneHelp")} />}
            {p.error && <p className="caption m-0" style={{ color: "var(--changes)" }}>{t("nt.error")}</p>}
          </div>
          <div className="flex flex-col border-t border-line">
            <Row label={t("nt.pause")} hint={t("nt.pauseHint")} checked={paused} onChange={(x) => p.setPrefs({ paused: x })} />
            {(v?.groups || []).map((g) => (
              <Row key={g} label={t(`nt.g.${g}`)} hint={t(`nt.g.${g}.hint`)} checked={!paused && v!.prefs.groups[g] !== false} disabled={paused} onChange={(x) => p.setPrefs({ groups: { [g]: x } })} />
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

const Note = ({ text }: { text: string }) => <div className="body-s flex items-start gap-3 rounded-m bg-surface-sunk p-3"><Info size={18} className="mt-0.5 flex-none" />{text}</div>;
function Row({ label, hint, checked, onChange, disabled = false }: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-center gap-3 border-t border-line px-4 py-3 first:border-t-0" style={disabled ? { opacity: 0.5 } : undefined}>
      <span className="body-s min-w-0 flex-1"><strong className="block">{label}</strong><span className="caption text-ink-muted">{hint}</span></span>
      <button type="button" role="switch" className="nd-switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
    </div>
  );
}
