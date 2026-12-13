// Pieces the creator screens share: the screen frame (header + content + pinned bottom), the floating tab bar,
// press-and-hold, the bottom sheet, the language switch.
import { useEffect, useRef, useState } from "react";
import { NavLink } from "react-router-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChartBar, CheckSquare, Shield, User } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { LANGS, setLang, useT, type Lang } from "../i18n";
import { capi } from "./capi";
import { useCMe } from "./App";

export function Screen({ children, bottom, dark = false, className = "" }: { children: React.ReactNode; bottom?: React.ReactNode; dark?: boolean; className?: string }) {
  return (
    <div className={`nd c-app c-screen ${dark ? "c-dark" : "bg-bg"} ${className}`}>
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {bottom}
    </div>
  );
}
export function Bottom({ children }: { children: React.ReactNode }) {
  return <div className="c-bottom sticky bottom-0 flex flex-col gap-3 bg-bg">{children}</div>;
}

const TABS = [{ to: "/twin", key: "c.tab.twin", Icon: User }, { to: "/approvals", key: "c.tab.approvals", Icon: CheckSquare }, { to: "/rules", key: "c.tab.rules", Icon: Shield }, { to: "/usage", key: "c.tab.usage", Icon: ChartBar }];
export function TabBar() {
  const { t } = useT(), me = useCMe();
  const n = me.data?.waiting || 0;
  return (
    <div className="c-tabbar-wrap">
      <nav className="nd-tabbar" aria-label={t("c.tab.label")}>
        {TABS.map(({ to, key, Icon }) => (
          <NavLink key={to} to={to} className="nd-tab">
            {({ isActive }) => (<>
              <Icon weight={isActive ? "fill" : "regular"} />
              <span className="caption font-semibold">{t(key)}</span>
              {to === "/approvals" && n > 0 && <span className="nd-count" aria-label={t("c.tab.waiting", { n })}>{n}</span>}
            </>)}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

/** Press and hold (duration-moment, 1.2 s): the fill grows while held, letting go reverses it. Space/Enter hold too. */
export function Hold({ label, done, onDone, icon, dark = false, ms = 1200 }: { label: string; done?: string; onDone: () => void; icon: React.ReactNode; dark?: boolean; ms?: number }) {
  const [p, setP] = useState(0), [finished, setFinished] = useState(false);
  const raf = useRef<number | null>(null), start = useRef<number | null>(null), from = useRef(0), holding = useRef(false);
  const reduce = useReducedMotion();
  const tick = () => {
    const el = performance.now() - (start.current ?? 0);
    const v = holding.current ? Math.min(1, from.current + el / ms) : Math.max(0, from.current - el / (ms / 2));
    setP(v);
    if (holding.current && v >= 1) { holding.current = false; setFinished(true); navigator.vibrate?.(20); onDone(); return; }
    if (v > 0 && v < 1) raf.current = requestAnimationFrame(tick);
  };
  const go = (down: boolean) => {
    if (finished || holding.current === down) return;
    holding.current = down; from.current = p; start.current = performance.now();
    if (raf.current) cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);
  return (
    <button type="button" className={`nd-kill select-none ${p > 0.02 ? "nd-kill--holding" : ""}`} aria-label={label} aria-pressed={finished}
      style={{ touchAction: "none", background: dark ? "#1C1D21" : undefined, color: dark ? "#fff" : undefined }}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); go(true); }} onPointerUp={() => go(false)} onPointerCancel={() => go(false)} onPointerLeave={() => go(false)}
      onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); go(true); } }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") go(false); }}
      onContextMenu={(e) => e.preventDefault()}>
      <span className="nd-kill__fill" style={{ width: `${(finished ? 1 : p) * 100}%`, background: "var(--accent)", transition: reduce ? "width 80ms" : undefined }} />
      <span className="nd-kill__knob">{icon}</span>
      <span className="nd-kill__label body font-semibold">{finished && done ? done : label}</span>
    </button>
  );
}

export function Sheet({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  const { t } = useT();
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-40 flex flex-col justify-end" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <button type="button" aria-label={t("c.close")} className="absolute inset-0 border-0 bg-[rgba(17,18,20,0.4)]" onClick={onClose} />
          <motion.div role="dialog" aria-modal="true" aria-label={title} className="nd-sheet relative max-h-[90dvh]" style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 24px)" }}
            initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", stiffness: 420, damping: 40 }}>
            <span className="nd-sheet__grabber" />
            <h2 className="nd-sheet__title">{title}</h2>
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">{children}</div>
            {footer}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Chips({ set, value, onChange }: { set: string; value: string[]; onChange: (v: string[]) => void }) {
  const { t } = useT();
  const keys: Record<string, string[]> = { script: ["never_say", "tone", "salesy", "long", "look", "claim"], video: ["looks_off", "voice_off", "lipsync", "not_how"], decline: ["not_my_brand", "clash", "no_time", "other"] };
  return (
    <div className="nd-chips">
      {keys[set].map((k) => {
        const on = value.includes(k);
        return <button key={k} type="button" className="nd-chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>
          <svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M229.7 77.7l-128 128a8 8 0 0 1-11.4 0l-56-56a8 8 0 0 1 11.4-11.4L96 188.7 218.3 66.3a8 8 0 0 1 11.4 11.4Z" /></svg>{t(`c.reason.${set}.${k}`)}
        </button>;
      })}
    </div>
  );
}

export function LangSwitch({ signedIn = false }: { signedIn?: boolean }) {
  const { lang, t } = useT(), qc = useQueryClient();
  return (
    <div className="inline-flex h-9 items-center gap-0.5 rounded-pill bg-surface-sunk p-0.5" role="group" aria-label={t("lang.label")}>
      {LANGS.map((l) => (
        <button key={l.id} type="button" aria-pressed={lang === l.id} title={l.label} onClick={async () => { setLang(l.id as Lang); if (signedIn) { await capi("PUT", "/me", { lang: l.id }).catch(() => {}); qc.invalidateQueries(); } }}
          className="caption h-8 min-w-9 cursor-pointer rounded-pill border-0 px-2.5 font-bold uppercase" style={lang === l.id ? { background: "var(--surface)", color: "var(--ink)" } : { background: "transparent", color: "var(--ink-muted)" }}>{l.id}</button>
      ))}
    </div>
  );
}

export const Logo = () => <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />;
