// C1.01 Invite landing: who invited her, Nodd in one line, the three steps, her email. Get started → install (C1.02/C1.03)
// on a phone that can install, else straight to the code (sent to her invited email).
import { useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { capi, type InviteInfo } from "../capi";
import { useT } from "../../i18n";
import { Bottom, LangSwitch, Logo, Screen } from "../bits";

export const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
export const isIosSafari = () => /iP(hone|ad|od)/.test(navigator.userAgent) && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS/.test(navigator.userAgent);
/** Where "Get started" goes: the install step when this phone can install Nodd and it isn't installed yet, else the code. */
export function afterInvite(): "ios" | "android" | null {
  if (isStandalone()) return null;
  if (isIosSafari()) return "ios";
  if (window.__nodd_bip) return "android";
  return null;
}

export function InviteCard({ by, agency }: { by: string; agency: string | null }) {
  const { t } = useT();
  return (
    <div className="nd-card flex items-center gap-4 p-4">
      <span className="nd-avatar h-11 w-11 flex-none">{by}</span>
      <span className="body-s"><strong className="block">{agency ? t("c.inv.byAt", { by, agency }) : t("c.inv.by", { by })}</strong><span className="text-ink-muted">{t("c.inv.toDo")}</span></span>
    </div>
  );
}

export function Invite() {
  const { code = "" } = useParams(), { t } = useT(), nav = useNavigate();
  const q = useQuery({ queryKey: ["invite", code], queryFn: () => capi<InviteInfo>("GET", `/invite/${code}`), retry: false });
  const start = () => {
    const inv = q.data!, next = afterInvite();
    const state = { email: inv.email, invite: { by: inv.by, agency: inv.agency }, autoSend: true };
    if (next) nav(`/install?p=${next}`, { state }); else nav("/sign-in", { state });
  };
  if (q.isError) return (
    <Screen><div className="c-pad flex flex-col gap-4 pt-6"><Logo /><h1 className="display-m m-0">{t("c.inv.gone")}</h1><p className="body m-0 text-ink-muted">{t("c.inv.goneSub")}</p></div></Screen>
  );
  const s = [["1", "c.inv.s1", "c.inv.s1d"], ["2", "c.inv.s2", "c.inv.s2d"], ["3", "c.inv.s3", "c.inv.s3d"]];
  return (
    <Screen bottom={q.data && <Bottom>
      <p className="caption m-0 text-center text-ink-muted">{t("c.inv.signAs")} <strong className="text-ink">{q.data.email}</strong></p>
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={start}>{t("c.inv.start")}</button>
    </Bottom>}>
      <div className="c-pad flex flex-col gap-5 pt-6 pb-4">
        <div className="flex items-center justify-between"><Logo /><LangSwitch /></div>
        {q.data && <>
          <span className="overline text-ink-muted">{t("c.inv.over")}</span>
          <h1 className="display-m m-0 -mt-2">{t("c.inv.title", { name: q.data.name })}</h1>
          <p className="body m-0 text-ink-muted">{t("c.inv.lead")}</p>
          <InviteCard by={q.data.by} agency={q.data.agency} />
          <ol className="m-0 flex list-none flex-col gap-4 p-0">
            {s.map(([n, a, b]) => (
              <li key={n} className="flex gap-3">
                <span className="caption flex h-7 w-7 flex-none items-center justify-center rounded-full bg-surface-sunk font-bold">{n}</span>
                <span className="body-s"><strong className="block">{t(a)}</strong><span className="text-ink-muted">{t(b)}</span></span>
              </li>
            ))}
          </ol>
        </>}
      </div>
    </Screen>
  );
}
