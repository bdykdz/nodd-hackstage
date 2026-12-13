// C3.07 My consent: when and how it was given, the three promises, what Nodd keeps (counts of photos and recordings).
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Check } from "@phosphor-icons/react";
import { capi, type MyConsent as C } from "../capi";
import { useT } from "../../i18n";
import { Screen, TabBar } from "../bits";
import { PROMISES } from "./Consent";

export function MyConsent() {
  const { t, dayMonthYear, time } = useT();
  const q = useQuery({ queryKey: ["consent"], queryFn: () => capi<C>("GET", "/consent") });
  const c = q.data?.consent;
  return (
    <Screen bottom={<TabBar />}>
      <div className="c-pad flex flex-col gap-5 pt-6 pb-4">
        <Link to="/twin" className="body-s inline-flex items-center gap-2 font-semibold no-underline"><ArrowLeft size={18} />{t("c.tw.title")}</Link>
        <h1 className="display-l m-0">{t("c.mc.title")}</h1>
        {c ? <div className="nd-card flex items-center gap-3 p-4">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-surface-dark text-accent-soft"><Check weight="bold" /></span>
          <span className="body-s"><strong className="block">{t("c.mc.given", { date: dayMonthYear(c.at) })}</strong><span className="text-ink-muted">{t("c.mc.how", { time: time(c.at) })}</span></span>
        </div> : q.data && <p className="body m-0 text-ink-muted">{t("c.mc.none")}</p>}
        <span className="overline text-ink-muted">{t("c.mc.promises")}</span>
        {PROMISES.map(([h, d]) => (
          <section key={h} className="flex flex-col gap-1"><h2 className="label m-0">{t(h)}</h2><p className="body-s m-0 text-ink-muted">{t(d)}</p></section>
        ))}
        <span className="overline text-ink-muted">{t("c.mc.keeps")}</span>
        <div className="nd-card flex flex-col p-0">
          <div className="flex justify-between px-4 py-3"><span className="body-s">{t("c.mc.photos")}</span><strong className="body-s">{q.data?.photos ?? "—"}</strong></div>
          <div className="flex justify-between border-t border-line px-4 py-3"><span className="body-s">{t("c.mc.recordings")}</span><strong className="body-s">{q.data?.recordings ?? "—"}</strong></div>
        </div>
        <p className="caption m-0 text-ink-muted">{t("c.mc.private")}</p>
      </div>
    </Screen>
  );
}
