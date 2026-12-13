// C1.13 Turn on notifications (before the wait) → C1.14 on / C1.15 off. "Turn on notifications" asks the phone for real
// (Notification.requestPermission); the answer is recorded. Push messages themselves aren't sent yet (no push service is
// wired): the ask is ready for when they are. On iPhone the browser only offers it once Nodd is on the Home Screen.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Bell, BellSlash, Check, EnvelopeSimple, Info, Sparkle } from "@phosphor-icons/react";
import { capi } from "../capi";
import { useT } from "../../i18n";
import { Bottom, Screen } from "../bits";

export function Notify() {
  const { t } = useT(), nav = useNavigate(), qc = useQueryClient();
  const [state, setState] = useState<"ask" | "on" | "off">("ask"), [why, setWhy] = useState<"denied" | "unsupported">("denied"), [busy, setBusy] = useState(false);
  const answer = (choice: string) => capi("POST", "/setup/notify", { choice }).catch(() => {});
  // go first, then refresh: this page's own gate would otherwise follow the new step (rules, when the twin couldn't start)
  const next = () => { nav("/setup/preparing", { replace: true }); qc.invalidateQueries({ queryKey: ["cme"] }); };
  const turnOn = async () => {
    setBusy(true);
    if (!("Notification" in window)) { setWhy("unsupported"); await answer("unsupported"); setState("off"); setBusy(false); return; }
    let p: NotificationPermission = "default";
    try { p = await Notification.requestPermission(); } catch { /* old Safari: callback form only */ }
    await answer(p === "granted" ? "granted" : "denied");
    setWhy("denied"); setState(p === "granted" ? "on" : "off"); setBusy(false);
  };
  const notNow = async () => { await answer("later"); next(); };

  if (state === "on") return (
    <Screen bottom={<Bottom><p className="caption m-0 text-center text-ink-muted">{t("c.no.next")}</p><button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={next}>{t("c.no.continue")}</button></Bottom>}>
      <div className="c-pad flex flex-col gap-3 pt-14">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-accent-soft text-accent"><Check size={22} weight="bold" /></span>
        <h1 className="display-m m-0 mt-3">{t("c.no.onTitle")}</h1>
        <p className="body-s m-0 text-ink-muted">{t("c.no.onSub")}</p>
        <ul className="nd-card m-0 mt-2 flex list-none flex-col p-0">
          {[[Sparkle, "c.no.on1"], [EnvelopeSimple, "c.no.on2"], [Check, "c.no.on3"]].map(([I, k], i) => {
            const Icon = I as typeof Bell;
            return <li key={k as string} className={`body-s flex items-center gap-4 px-4 py-4 ${i ? "border-t border-line" : ""}`}><Icon size={20} />{t(k as string)}</li>;
          })}
        </ul>
        <p className="caption m-0 text-ink-muted">{t("c.no.notWired")}</p>
      </div>
    </Screen>
  );
  if (state === "off") return (
    <Screen bottom={<Bottom><p className="caption m-0 text-center text-ink-muted">{t("c.no.next")}</p><button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={next}>{t("c.no.continue")}</button></Bottom>}>
      <div className="c-pad flex flex-col gap-3 pt-14">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-sunk"><BellSlash size={22} /></span>
        <h1 className="display-m m-0 mt-3">{t("c.no.offTitle")}</h1>
        <p className="body-s m-0 text-ink-muted">{t("c.no.offSub")}</p>
        <div className="body-s mt-2 flex items-start gap-3 rounded-m bg-surface-sunk p-4"><Info size={18} className="mt-0.5 flex-none" />{t(why === "unsupported" ? "c.no.offUnsupported" : "c.no.offLater")}</div>
      </div>
    </Screen>
  );
  return (
    <Screen bottom={<Bottom>
      <p className="caption m-0 text-center text-ink-muted">{t("c.no.without")}</p>
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={turnOn} disabled={busy}><Bell />{t("c.no.turnOn")}</button>
      <button className="nd-btn nd-btn--ghost nd-btn--block c-btn" onClick={notNow} disabled={busy}>{t("c.no.notNow")}</button>
    </Bottom>}>
      <div className="c-pad flex flex-col gap-3 pt-14">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Bell size={22} /></span>
        <h1 className="display-m m-0 mt-3">{t("c.no.title")}</h1>
        <p className="body-s m-0 text-ink-muted">{t("c.no.sub")}</p>
        <Note title="Nodd" when={t("c.no.now")} text={t("c.no.ex1")} />
        <Note title={t("c.no.ex2t")} when={t("c.no.ago")} text={t("c.no.ex2")} />
      </div>
    </Screen>
  );
}

function Note({ title, when, text }: { title: string; when: string; text: string }) {
  return (
    <div className="nd-card flex items-start gap-3 p-4">
      <img src="/c/assets/nodd-symbol.svg" alt="" className="mt-0.5 h-7 w-7 flex-none" />
      <span className="body-s min-w-0 flex-1"><span className="flex justify-between gap-2"><strong>{title}</strong><span className="caption text-ink-muted">{when}</span></span>{text}</span>
    </div>
  );
}
