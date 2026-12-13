// C1.16 Her twin being made (twin stage): her front photo comes into colour as the steps finish; a percent, a rough time
// left and four steps from the server's real state: her face (Claude reads her photo and writes the sheet prompt), her
// voice (the ElevenLabs instant clone), the twin's sheet (Codex draws two; n of 2), ready. A step that failed says so.
// When the twin is ready the app opens the reveal (C1.17). She can leave: it goes on without her.
// The same screen follows "Edit my twin" (edit): her twin redrawn from her new photos, then her other looks (n of m), and her
// new voice; done → My twin.
import { useEffect } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { capi, type Progress, type Setup, type TwinEdit } from "../capi";
import { useT } from "../../i18n";
import { useCMe } from "../App";

export function ProgressPanel({ p, compact = false }: { p: Progress & { looks?: { done: number; of: number; failed: number } | null }; compact?: boolean }) {
  const { t } = useT();
  const steps: [string, Progress["face"], number][] = [["c.pr.face", p.face, 0.45], ["c.pr.voice", p.voice, 0.45], ["c.pr.sheet", p.sheet, Math.max(0.15, p.drawn / p.of)], ["c.pr.ready", p.ready ? "done" : "waiting", 1]];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <span className={compact ? "display-m" : "display-xl"} style={{ color: "#fff" }}>{p.percent}%</span>
        <span className="body-s pb-1.5" style={{ color: "#B9BAC2" }}>{p.ready ? t("c.pr.done") : p.minutesLeft > 0 ? t("c.pr.left", { n: p.minutesLeft }) : t("c.pr.almost")}</span>
      </div>
      <div className="grid grid-cols-4 gap-1.5">
        {steps.map(([k, s, part]) => (
          <div key={k} className="flex flex-col gap-2">
            <span className="h-1.5 overflow-hidden rounded-full" style={{ background: "#2A2C31" }}>
              <span className={`block h-full rounded-full ${s === "working" ? "c-pulse" : ""}`} style={{ width: s === "done" ? "100%" : s === "working" ? `${part * 100}%` : s === "failed" ? "100%" : "0%", background: s === "failed" ? "var(--expired)" : "#fff", transition: "width 600ms" }} />
            </span>
            <span className="caption" style={{ color: s === "waiting" ? "#8B8D96" : s === "failed" ? "#FF8A80" : "#fff" }}>
              {t(k)}{k === "c.pr.sheet" && s === "working" ? ` · ${t("c.pr.nOf", { n: p.drawn, of: p.of })}` : ""}
            </span>
          </div>
        ))}
      </div>
      {(p.face === "failed" || p.sheet === "failed" || p.twinWhy) && <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t(p.twinWhy === "not_started" ? "c.pr.twinNotStarted" : "c.pr.twinFailed")}</p>}
      {p.voice === "failed" && <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t("c.pr.voiceFailed")}</p>}
      {!!p.looks?.of && <p className="body-s m-0" style={{ color: p.looks.failed ? "#FF8A80" : "#B9BAC2" }} data-looks-redrawn={p.looks.done}>{t("c.ed.looksProgress", { n: p.looks.done, of: p.looks.of })}{p.looks.failed ? ` · ${t("c.ed.looksFailed", { n: p.looks.failed })}` : ""}</p>}
    </div>
  );
}

export function Preparing({ edit = false }: { edit?: boolean }) {
  const { t } = useT(), nav = useNavigate(), qc = useQueryClient(), me = useCMe();
  const q = useQuery({ queryKey: edit ? ["twinEdit"] : ["setup"], queryFn: () => capi<Setup & Partial<TwinEdit>>("GET", edit ? "/twin/edit" : "/setup"), refetchInterval: edit ? 4000 : 8000 });
  const p = q.data?.progress;
  const twinDone = edit && !!p && (!p.changed?.photos || ["done", "failed"].includes(p.sheet)) && p.looks?.done === p.looks?.of && p.voice !== "working";
  useEffect(() => { if (p?.ready && !edit) { qc.invalidateQueries({ queryKey: ["cme"] }).then(() => nav("/setup/meet", { replace: true })); } }, [p?.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (twinDone && p?.sheet !== "failed" && p?.voice !== "failed") qc.invalidateQueries({ queryKey: ["twin"] }).then(() => nav("/twin", { replace: true })); }, [twinDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const front = q.data?.face.front?.url, thumbs = [q.data?.face.front, q.data?.face.left, q.data?.face.right].filter(Boolean);
  const colour = p ? p.percent / 100 : 0;
  return (
    <div className="nd c-app flex min-h-dvh flex-col" style={{ background: "#E4E3DF" }}>
      <div className="relative flex min-h-[380px] flex-1 flex-col overflow-hidden">
        {front && <img src={front} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: "50% 20%", filter: `grayscale(${1 - colour}) contrast(${0.85 + 0.15 * colour}) opacity(${0.55 + 0.45 * colour})`, transition: "filter 900ms" }} />}
        <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(228,227,223,0.95) 0%, rgba(228,227,223,0) 30%)" }} />
        {!p?.ready && <span className="c-scan pointer-events-none absolute right-10 left-10 h-[2px]" style={{ background: "var(--accent)", boxShadow: "0 0 12px var(--accent)" }} />}
        <div className="c-pad relative flex items-start justify-between" style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}>
          <div><span className="overline text-ink-muted">{t(edit ? "c.ed.prOver" : "c.pr.over")}</span><h1 className="display-m m-0 mt-1">{t(edit ? "c.ed.prTitle" : "c.pr.title")}</h1></div>
          <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />
        </div>
      </div>
      <div className="c-stage-panel relative z-10 -mt-8 flex flex-col gap-6 px-6 pt-7" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}>
        {p ? <ProgressPanel p={p} /> : <div className="h-28" aria-busy="true" />}
        <div className="flex items-center gap-3">
          <span className="flex flex-none">{thumbs.map((x, i) => <img key={x!.id} src={x!.url} alt="" className="h-10 w-10 rounded-full object-cover" style={{ marginLeft: i ? -10 : 0, boxShadow: "0 0 0 2px #0B0C0E" }} />)}</span>
          <span className="body-s" style={{ color: "#B9BAC2" }}>{t(edit ? "c.ed.prNote" : "c.pr.note")}</span>
        </div>
        {edit ? <Link to="/twin" className="nd-btn nd-btn--block c-btn no-underline" style={{ background: "#1C1D21", color: "#fff" }}>{t("c.lk.back")}</Link>
          : me.data && !me.data.setupDone
          ? <Link to="/setup/rules" className="nd-btn nd-btn--block c-btn no-underline" style={{ background: "#1C1D21", color: "#fff" }}>{t("c.pr.rulesMeanwhile")}</Link>
          : <Link to="/twin" className="nd-btn nd-btn--block c-btn no-underline" style={{ background: "#1C1D21", color: "#fff" }}>{t("c.pr.toTwin")}</Link>}
      </div>
    </div>
  );
}
