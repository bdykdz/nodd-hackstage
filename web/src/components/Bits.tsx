// Pieces several screens share: the progress steps list (done, now, to do) and the brief card.
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Check } from "@phosphor-icons/react";
import type { Audience, Brief, Card, Progress, Step } from "../api";
import type { Code } from "../i18n";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

/** "Romania · 18–24 · all genders" in the user's language. */
export function useAudience() {
  const { t } = useT();
  const w = (x: string) => { const k = `aud.${x}`, v = t(k); return v === k ? x : v; }; // a preset in words, a free entry as typed
  return (a: Audience | null) => {
    if (!a) return "";
    if (!a.countries) return [w(a.country), w(a.age), t(`aud.list.${a.gender}`)].join(" · ");
    return [a.countries.length ? a.countries.map(w).join(", ") : w("Anywhere"), a.ages?.length ? a.ages.join(", ") : t("aud.allAges"), t(`aud.list.${a.gender}`), ...(a.groups || [])].join(" · ");
  };
}

export function Steps({ steps }: { steps: Step[] }) {
  const { tc } = useT();
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-live="polite">
      {steps.map((s, i) => (
        <motion.li key={i + s.k} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="body flex items-center gap-3">
          <span className="flex flex-none">{s.state === "done" ? (
            <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-ink text-ink-inverse"><Check size={13} weight="bold" /></span>
          ) : s.state === "now" ? (
            <span className="relative flex h-[22px] w-[22px] items-center justify-center rounded-full" style={{ boxShadow: "inset 0 0 0 2px var(--line)" }} aria-hidden="true">
              <span className="absolute inset-0 animate-spin rounded-full" style={{ border: "2px solid transparent", borderTopColor: "var(--ink)", borderRightColor: "var(--ink)", animationDuration: "900ms" }} />
              <motion.span className="h-2 w-2 rounded-full bg-ink" animate={{ opacity: [1, 0.35, 1] }} transition={{ repeat: Infinity, duration: 1.2 }} />
            </span>
          ) : <span className="h-[22px] w-[22px] rounded-full" style={{ boxShadow: "inset 0 0 0 1.5px var(--line-control)" }} />}</span>
          <span className={s.state === "now" ? "font-semibold" : s.state === "todo" ? "text-ink-muted" : ""}>{tc(s)}</span>
        </motion.li>
      ))}
    </ol>
  );
}

/** Seconds since an ISO time, ticking every second while shown. */
export function useSince(iso?: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { if (!iso) return; const h = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(h); }, [iso]);
  return iso ? Math.max(0, Math.round((now - Date.parse(iso)) / 1000)) : 0;
}
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Long work, visibly working: a bar with the share done, about how long is left, the time so far (ticking), and what
 * it is doing right now. The share and the time left are the server's estimate from earlier runs of the same steps. */
export function ProgressLine({ p, live, note }: { p?: Progress | null; live?: Code | null; note?: string }) {
  const { t, tc } = useT(), since = useSince(p?.started_at);
  if (!p) return live ? <LiveLine text={tc(live)} /> : null;
  const left = p.eta_s < 60 ? t("eta.lessMin") : t("eta.min", { n: Math.round(p.eta_s / 60) });
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <div className="h-2 overflow-hidden rounded-pill bg-surface-sunk" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p.pct} aria-label={t("eta.pct", { pct: p.pct })}>
        <motion.div className="relative h-full overflow-hidden rounded-pill bg-accent" initial={false} animate={{ width: `${p.pct}%` }} transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }}>
          <motion.span className="absolute inset-y-0 w-1/3" style={{ background: "linear-gradient(90deg, transparent, rgba(255,255,255,0.45), transparent)" }}
            animate={{ x: ["-100%", "300%"] }} transition={{ repeat: Infinity, duration: 1.8, ease: "linear" }} />
        </motion.div>
      </div>
      <div className="caption flex flex-wrap items-center gap-x-3 gap-y-1 text-ink-muted">
        <span className="font-semibold text-ink">{t("eta.pct", { pct: p.pct })}</span>
        <span>{t("eta.left", { time: left })}</span>
        <span>{t("eta.elapsed", { time: clock(since) })}</span>
        <span>{p.from_past ? t("eta.fromPast", { n: p.from_past }) : t("eta.rough")}</span>
      </div>
      {live && <LiveLine text={tc(live)} />}
      {note && <span className="caption text-ink-muted">{note}</span>}
    </div>
  );
}
export function LiveLine({ text }: { text: string }) {
  if (!text) return null;
  return (
    <span className="body-s flex items-center gap-2">
      <motion.span className="h-2 w-2 flex-none rounded-full bg-accent" animate={{ opacity: [1, 0.25, 1], scale: [1, 0.8, 1] }} transition={{ repeat: Infinity, duration: 1.4 }} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

export function BriefCard({ brief }: { brief: Brief }) {
  const { t, dayLong } = useT(), aud = useAudience();
  const rows = [["product", brief.product], ["goal", brief.goal], ["audience", aud(brief.audience)], ["placement", brief.placement], ["rules", brief.rules.join(" ")], ["deadline", brief.due ? dayLong(brief.due) : ""]]
    .filter(([, v]) => v).map(([k, v]) => [t(`card.${k}`), v]);
  return (
    <div className="nd-card flex flex-col gap-4 p-6">
      <span className="label">{t("card.title")}</span>
      {rows.length ? (
        <dl className="body-s m-0 grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
          {rows.map(([k, v]) => [<dt key={k + "t"} className="text-ink-muted">{k}</dt>, <dd key={k} className="m-0">{v}</dd>])}
        </dl>
      ) : <p className="body-s m-0 whitespace-pre-wrap">{brief.text}</p>}
    </div>
  );
}

/** 4.04: the fields beside a script, read from that version. "top": angle, hook, format, emotion, persona and the look;
 * "bottom": the claims on screen, the product moment, placement and length. Empty fields aren't shown. */
export function ScriptCard({ card, part, noLook = false }: { card?: Card | null; part: "top" | "bottom"; noLook?: boolean }) {
  const { t } = useT();
  if (!card || card.status === "failed") return null;
  if (card.status === "running") return part === "top" ? <span className="caption flex items-center gap-2 text-ink-muted"><Spinner />{t("sc.reading")}</span> : null;
  if (part === "top") {
    const dna = (["angle", "hook", "format", "emotion", "persona"] as const).filter((k) => card[k]);
    return (
      <div className="flex flex-col gap-3">
        {!!dna.length && <ul className="nd-tags m-0 list-none p-0" aria-label={t("sc.dna")}>
          {dna.map((k) => <li key={k} className="nd-tag h-auto min-h-[26px] py-1"><b>{t(`sc.${k}`)}</b>{card[k]}</li>)}
        </ul>}
        {card.look && !noLook && <span className="body-s"><span className="text-ink-muted">{t("sc.look")}</span> {card.look}</span>}
      </div>
    );
  }
  const rows = ([["claims", card.claims?.join(" · ")], ["product", card.product], ["placement", card.placement], ["length", card.length]] as const).filter(([, v]) => v);
  if (!rows.length) return null;
  return (
    <dl className="m-0 flex flex-col">
      {rows.map(([k, v], i) => <div key={k} className={`flex gap-4 py-2.5 ${i ? "border-t border-line" : ""}`}><dt className="body-s w-[140px] flex-none text-ink-muted">{t(`sc.${k}`)}</dt><dd className="body-s m-0">{v}</dd></div>)}
    </dl>
  );
}
