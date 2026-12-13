// C3.05 Add a look · being prepared (twin stage): her outfit photo comes into colour as the look is made; a percent, a rough
// time left and three steps from the server's real state (photo checked; matching to her twin: Claude writes the sheet
// prompt for that outfit, then Codex draws its sheet; ready). She can leave: it goes on without her. Ready → My twin on the
// new look (C3.06). A look that couldn't be made says so plainly; nothing is retried by itself.
import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "@phosphor-icons/react";
import { capi, type Look } from "../capi";
import { useT } from "../../i18n";
import { LookStage } from "./Twin";

export function LookPreparing() {
  const { t, te } = useT(), nav = useNavigate(), qc = useQueryClient();
  const { lookId = "" } = useParams();
  const q = useQuery({ queryKey: ["look", lookId], queryFn: () => capi<{ look: Look }>("GET", `/looks/${lookId}`), refetchInterval: (x) => (["making", "waiting"].includes(x.state.data?.look.state || "making") ? 8000 : false) });
  const l = q.data?.look;
  useEffect(() => { if (l?.state === "ready") { qc.invalidateQueries({ queryKey: ["twin"] }).then(() => nav(`/twin?look=${l.id}`, { replace: true })); } }, [l?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const name = l?.name || t("c.lk.main");
  const p = l?.progress;
  const steps: [string, string, number][] = p ? [["c.lk.step.photo", p.photo, 1], ["c.lk.step.match", p.match, Math.min(0.9, Math.max(0.2, (p.percent - 12) / 80))], ["c.lk.step.ready", p.ready ? "done" : "waiting", 1]] : [];
  return (
    <div className="nd c-app c-dark flex min-h-dvh flex-col" style={{ background: "#0B0C0E" }}>
      {l ? <LookStage l={l} name={name}>
        <div className="c-pad relative flex flex-col gap-3" style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}>
          <Link to="/twin" className="body-s inline-flex w-max items-center gap-2 font-semibold no-underline" style={{ color: "#111214" }}><ArrowLeft size={18} />{t("c.tw.title")}</Link>
          <h1 className="display-m m-0" style={{ color: "#111214" }}>{t("c.lk.prTitle")}</h1>
        </div>
      </LookStage> : <div className="relative flex min-h-[380px] flex-1" style={{ background: "#E4E3DF" }} />}
      <div className="c-stage-panel relative z-10 -mt-8 flex flex-col gap-6 px-6 pt-7" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}>
        {q.isError && <p className="body-s m-0" style={{ color: "#FF8A80" }} role="alert">{te(q.error)}</p>}
        {l && p && <div className="flex flex-col gap-3">
          <div className="flex items-end justify-between gap-3">
            <span className="display-xl" style={{ color: "#fff" }}>{p.percent}%</span>
            <span className="body-s pb-1.5" style={{ color: "#B9BAC2" }}>{l.state === "failed" ? "" : p.minutesLeft > 0 ? t("c.pr.left", { n: p.minutesLeft }) : t("c.pr.almost")}</span>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {steps.map(([k, s, part]) => (
              <div key={k} className="flex flex-col gap-2">
                <span className="h-1.5 overflow-hidden rounded-full" style={{ background: "#2A2C31" }}>
                  <span className={`block h-full rounded-full ${s === "working" ? "c-pulse" : ""}`} style={{ width: s === "done" || s === "failed" ? "100%" : s === "working" ? `${part * 100}%` : "0%", background: s === "failed" ? "var(--expired)" : "#fff", transition: "width 600ms" }} />
                </span>
                <span className="caption" style={{ color: s === "waiting" ? "#8B8D96" : s === "failed" ? "#FF8A80" : "#fff" }}>{t(k)}</span>
              </div>
            ))}
          </div>
          {l.state === "failed" ? <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t("c.lk.prFailed", { name })} {t("c.lk.failedWhy")}</p>
            : <p className="body-s m-0" style={{ color: "#B9BAC2" }}>{t(l.state === "waiting" ? "c.lk.waitTwin" : "c.lk.leave", { name })}</p>}
        </div>}
        <Link to="/twin" className="nd-btn nd-btn--block c-btn no-underline" style={{ background: "transparent", color: "#fff", boxShadow: "inset 0 0 0 1.5px #5A5C63" }}>{t("c.lk.back")}</Link>
      </div>
    </div>
  );
}
