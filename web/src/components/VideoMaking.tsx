// 5.01 while a video is being made: the frame with the current step and its share (as the artboard draws it), and
// under the steps the pictures and shots as they're made and the money spent so far against the cap.
import { motion, AnimatePresence } from "motion/react";
import { CurrencyDollar, FilmStrip, Image as ImageIcon } from "@phosphor-icons/react";
import type { VideoPage } from "../api";
import { useT } from "../i18n";

const shape = { borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" };
const small = { borderRadius: "10px 10px 10px 4px" };

export function MakingCard({ photo, v }: { photo: string | null; v: VideoPage }) {
  const { tc, t } = useT();
  const pic = v.pictures?.at(-1)?.url || photo;
  if (!pic) return null;
  const now = v.steps.find((s) => s.state === "now");
  return (
    <div className="relative flex-[0_0_220px] overflow-hidden bg-surface-sunk" style={{ ...shape, height: 391 }}>
      <AnimatePresence mode="wait">
        <motion.img key={pic} src={pic} alt="" className="block h-full w-full object-cover" style={{ objectPosition: "center 25%" }}
          initial={{ opacity: 0 }} animate={{ opacity: v.stop ? 0.6 : 0.85 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }} />
      </AnimatePresence>
      {now && v.progress && !v.stop && (
        <div className="absolute inset-x-3 bottom-3 flex flex-col gap-2 bg-surface-dark px-3 py-2.5 text-ink-inverse" style={{ borderRadius: "12px 12px 12px 4px" }}>
          <span className="label flex items-baseline gap-2"><span className="min-w-0 flex-1 truncate">{tc(now)}</span><span className="flex-none">{t("eta.pctShort", { pct: v.progress.pct })}</span></span>
          <span className="block h-1.5 overflow-hidden rounded-pill" style={{ background: "var(--surface-dark-raised)" }}>
            <motion.span className="block h-full rounded-pill bg-accent-soft" initial={false} animate={{ width: `${v.progress.pct}%` }} transition={{ duration: 0.6 }} />
          </span>
        </div>
      )}
    </div>
  );
}

export function MakingMedia({ v }: { v: VideoPage }) {
  const { t } = useT();
  const sp = v.spent, money = (n: number) => `$${n.toFixed(2)}`;
  return (
    <div className="flex flex-col gap-4">
      {!!v.pictures?.length && (
        <div className="flex flex-col gap-2">
          <span className="overline flex items-center gap-1.5 text-ink-muted"><ImageIcon weight="bold" />{t("mk.pictures", { n: v.pictures.length }).toUpperCase()}</span>
          <div className="flex flex-wrap gap-2">
            <AnimatePresence initial={false}>{v.pictures.map((p) => (
              <motion.a key={p.url} href={p.url} target="_blank" rel="noreferrer" title={p.name} initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}
                className="block h-[86px] w-[64px] overflow-hidden bg-surface-sunk" style={small}>
                <img src={p.url} alt={p.name} className="block h-full w-full object-cover" />
              </motion.a>))}
            </AnimatePresence>
          </div>
        </div>
      )}
      {!!v.shots?.length && (
        <div className="flex flex-col gap-2">
          <span className="overline flex items-center gap-1.5 text-ink-muted"><FilmStrip weight="bold" />{t("mk.shots", { done: v.shots.filter((s) => s.done).length, n: v.shots.length }).toUpperCase()}</span>
          <div className="flex flex-wrap gap-2">{v.shots.map((s) => (
            <div key={s.name} className="flex w-[96px] flex-col gap-1">
              <div className="relative h-[128px] w-[96px] overflow-hidden bg-surface-sunk" style={small}>
                {s.url ? <video src={`${s.url}#t=0.5`} muted playsInline preload="metadata" className="block h-full w-full object-cover" />
                  : <motion.span className="absolute inset-0" style={{ background: "linear-gradient(100deg, transparent 30%, rgba(255,255,255,0.5) 50%, transparent 70%)" }}
                      animate={{ x: ["-100%", "100%"] }} transition={{ repeat: Infinity, duration: 1.6, ease: "linear" }} />}
              </div>
              <span className="caption truncate" title={s.name}>{s.name}</span>
              <span className="caption text-ink-muted">{t(s.done ? "mk.shotDone" : "mk.shotRendering")}</span>
            </div>))}
          </div>
        </div>
      )}
      {sp && !sp.film && ( // a film's own cap is shown by FilmMoney (FilmCap.tsx)
        <p className="body-s m-0 text-ink-muted">
          <CurrencyDollar weight="bold" className="mr-1.5 inline align-[-2px]" />
          {v.test ? t("mk.spentTest", { usd: money(sp.usd) }) : t("mk.spent", { usd: money(sp.usd) })}{sp.cap != null ? ` · ${t("mk.cap", { used: money(sp.used), cap: money(sp.cap) })}` : ""}
          {sp.held && <span className="caption mt-0.5 block">{t("mk.held")}</span>}
        </p>
      )}
    </div>
  );
}
