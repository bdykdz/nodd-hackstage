// C1.17 Unlocking (a dark screen, the ring fills) → C1.18 Meet your twin: her twin's sheet on the stage, "Tap to hear your
// voice", two reassurances, her outfits (her looks), "Set my rules". Seen once (met_at), then her rules (C1.20) or My twin.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CaretRight, LockSimple, Power, ShieldCheck } from "@phosphor-icons/react";
import { useReducedMotion } from "motion/react";
import { capi, type Twin } from "../capi";
import { useT } from "../../i18n";
import { useCMe } from "../App";
import { Stage } from "../Stage";

export function Meet() {
  const { t } = useT(), nav = useNavigate(), qc = useQueryClient(), me = useCMe(), reduce = useReducedMotion();
  const q = useQuery({ queryKey: ["twin"], queryFn: () => capi<Twin>("GET", "/twin"), refetchInterval: (x) => (x.state.data?.voice?.state === "making" || x.state.data?.sample?.state === "making" || (!!x.state.data?.sheet && !x.state.data.frames) ? 10000 : false) });
  const [unlocked, setUnlocked] = useState(false);
  useEffect(() => { const id = setTimeout(() => setUnlocked(true), reduce ? 300 : 1800); return () => clearTimeout(id); }, [reduce]);
  const go = async () => {
    await capi("POST", "/setup/met", {}).catch(() => {});
    await qc.invalidateQueries({ queryKey: ["cme"] });
    nav(me.data?.setupDone ? "/twin" : "/setup/rules", { replace: true });
  };
  const d = q.data;
  if (!unlocked || !d?.sheet) {
    const r = 46, c = 2 * Math.PI * r;
    return (
      <div className="nd c-app c-dark flex min-h-dvh flex-col items-center justify-center gap-6" style={{ background: "#0B0C0E", color: "#fff" }}>
        <svg width="104" height="104" viewBox="0 0 104 104" aria-hidden="true">
          <circle cx="52" cy="52" r={r} fill="none" stroke="#2A2C31" strokeWidth="4" />
          <circle cx="52" cy="52" r={r} fill="none" stroke="#C9CDFB" strokeWidth="4" strokeLinecap="round" strokeDasharray={c} transform="rotate(-90 52 52)"
            style={{ ["--c" as string]: c, strokeDashoffset: 0, animation: reduce ? undefined : "c-unlock 1.6s ease-in-out" } as React.CSSProperties} />
          <foreignObject x="36" y="36" width="32" height="32"><LockSimple size={32} color="#fff" /></foreignObject>
        </svg>
        <span className="body-s font-semibold" style={{ color: "#B9BAC2" }} role="status">{t("c.mt.unlocking")}</span>
        <span className="caption absolute bottom-12" style={{ color: "#8B8D96" }}>{t("c.mt.sound")}</span>
      </div>
    );
  }
  return (
    <div className="nd c-app c-dark flex min-h-dvh flex-col" style={{ background: "#0B0C0E" }}>
      <Stage frames={d.frames} sheet={d.sheet} alt={t("c.tw.alt", { name: d.name })} recording={d.recording?.url} sample={d.sample?.url}>
        <div className="c-pad pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between" style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}>
          <div><span className="overline" style={{ color: "#3A3B40" }}>{t("c.mt.over")}</span><h1 className="display-m m-0 mt-1" style={{ color: "#111214" }}>{t("c.mt.title")}</h1></div>
          <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />
        </div>
      </Stage>
      <div className="c-stage-panel relative z-10 -mt-8 flex flex-col gap-4 px-6 pt-7" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}>
        <p className="body m-0 flex items-start gap-3 text-white"><ShieldCheck size={20} className="mt-0.5 flex-none" color="#C9CDFB" />{t("c.mt.only")}</p>
        <p className="body m-0 flex items-start gap-3 text-white"><Power size={20} className="mt-0.5 flex-none" color="#C9CDFB" />{t("c.mt.off")}</p>
        {d.voice?.state === "failed" && <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t("c.pr.voiceFailed")}</p>}
        {d.voice?.state === "making" && <p className="body-s m-0" style={{ color: "#B9BAC2" }}>{t("c.tw.voiceMaking")}</p>}
        {!!d.looks.length && <>
          <span className="caption" style={{ color: "#B9BAC2" }}>{t("c.mt.looks", { n: d.looks.length })}</span>
          <div className="flex gap-3">{d.looks.map((l, i) => l.thumb /* the front of that look's sheet, never her own outfit photo */
            ? <img key={l.id} src={l.thumb} alt={l.name || ""} title={l.name || ""} className="h-14 w-14 rounded-full object-cover" style={{ objectPosition: "50% 22%", background: "#D7D6D2", boxShadow: i === 0 ? "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" : undefined }} />
            : <span key={l.id} title={l.name || ""} className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "#2A2C31", boxShadow: i === 0 ? "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" : undefined }}><span className="c-spin h-5 w-5 rounded-full" style={{ border: "2px solid #5A5C63", borderTopColor: "#C9CDFB" }} /></span>)}</div>
        </>}
        <button className="nd-btn nd-btn--block c-btn mt-2" style={{ background: "#F4F3EF", color: "#111214" }} onClick={go}>{t(me.data?.setupDone ? "c.mt.toTwin" : "c.mt.rules")}<CaretRight weight="bold" /></button>
      </div>
    </div>
  );
}
