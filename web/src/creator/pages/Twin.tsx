// C3.01 My twin (twin stage): her twin on the studio colour above the dark panel. Until her looks and clips exist, the twin
// is the character sheet the agency made in the app, shown as a still (no hello clip, no swiping, no kill switch yet).
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "@phosphor-icons/react";
import { capi, type Twin as TwinT } from "../capi";
import { useT } from "../../i18n";
import { LangSwitch, TabBar } from "../bits";

const STUDIO = "#E9DCC8"; // the first look's studio colour (docs/12: twin-stage tokens); one colour while there's one picture
export function Twin() {
  const { t } = useT();
  const q = useQuery({ queryKey: ["twin"], queryFn: () => capi<TwinT>("GET", "/twin") });
  return (
    <div className="nd c-app c-dark flex min-h-dvh flex-col" style={{ background: STUDIO }}>
      <div className="c-pad flex items-start justify-between" style={{ paddingTop: "calc(env(safe-area-inset-top) + 24px)" }}>
        <div><h1 className="display-l m-0">{t("c.tw.title")}</h1>
          <p className="body-s m-0 text-ink-muted">{q.data?.madeThisWeek ? t("c.tw.made", { n: q.data.madeThisWeek }) : t("c.tw.sub")}</p></div>
        <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />
      </div>
      <div className="relative flex min-h-[300px] flex-1 items-end justify-center overflow-hidden">
        {q.data?.sheet ? <img src={q.data.sheet} alt={t("c.tw.alt", { name: q.data.name })} className="relative z-0 max-h-full w-full object-contain" style={{ marginBottom: -24 }} />
          : q.data && <p className="body c-pad m-auto text-center text-ink-muted">{t("c.tw.none")}</p>}
      </div>
      <div className="c-stage-panel relative z-10 flex flex-col gap-4 px-6 pt-6">
        <div>
          <h2 className="display-m m-0 text-white">{t("c.tw.look")}</h2>
          <p className="body-s m-0" style={{ color: "#B9BAC2" }}>{t("c.tw.lookSub")}</p>
        </div>
        <div className="flex items-center gap-3">
          {q.data?.sheet && <img src={q.data.sheet} alt="" className="h-14 w-14 rounded-full object-cover" style={{ boxShadow: "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" }} />}
          <Link to="/twin/consent" className="body-s ml-auto inline-flex items-center gap-2 rounded-pill px-4 py-2.5 font-semibold text-white no-underline" style={{ background: "#1C1D21" }}><ShieldCheck size={18} />{t("c.tw.consent")}</Link>
          <span className="[&_div]:bg-[#1C1D21]"><LangSwitch signedIn /></span>
        </div>
        <TabBar />
      </div>
    </div>
  );
}
