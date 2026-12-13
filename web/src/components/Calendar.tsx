// A month grid in the design system (replaces the browser's own date input): weeks start on Monday, days before `min`
// can't be picked, arrow keys move the focus a day or a week, Enter/Space picks. Dates are YYYY-MM-DD strings.
import { useEffect, useRef, useState } from "react";
import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import { useT } from "../i18n";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const at = (s: string) => new Date(`${s}T12:00:00`);
const addDays = (s: string, n: number) => { const d = at(s); d.setDate(d.getDate() + n); return iso(d); };

export function Calendar({ value, min, onChange, label }: { value: string; min: string; onChange: (v: string) => void; label: string }) {
  const { loc, t } = useT();
  const start = value || min;
  const [view, setView] = useState(() => { const d = at(start); return new Date(d.getFullYear(), d.getMonth(), 1, 12); });
  const [focus, setFocus] = useState(start);
  const grid = useRef<HTMLDivElement>(null);
  useEffect(() => { grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus({ preventScroll: true }); }, [focus, view]);

  const y = view.getFullYear(), m = view.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7, days = new Date(y, m + 1, 0).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => iso(new Date(y, m, i + 1, 12)))];
  while (cells.length % 7) cells.push(null);
  const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(loc, { weekday: "short" }).replace(".", ""));
  const today = iso(new Date());
  const canPrev = iso(new Date(y, m, 0, 12)) >= min;
  const move = (s: string) => { if (s < min) return; setFocus(s); const d = at(s); if (d.getMonth() !== m || d.getFullYear() !== y) setView(new Date(d.getFullYear(), d.getMonth(), 1, 12)); };
  const onKey = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) { e.preventDefault(); e.stopPropagation(); move(addDays(focus, step)); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); if (focus >= min) onChange(focus); }
  };
  return (
    <div className="nd-card flex w-[352px] flex-col gap-3 p-5" role="group" aria-label={label}>
      <div className="flex items-center justify-between">
        <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("cal.prev")} disabled={!canPrev} onClick={() => setView(new Date(y, m - 1, 1, 12))}><CaretLeft /></button>
        <span className="label first-letter:uppercase" aria-live="polite">{view.toLocaleDateString(loc, { month: "long", year: "numeric" })}</span>
        <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("cal.next")} onClick={() => setView(new Date(y, m + 1, 1, 12))}><CaretRight /></button>
      </div>
      <div className="grid grid-cols-7 gap-1" role="grid" ref={grid} onKeyDown={onKey}>
        {names.map((n) => <span key={n} className="caption pb-1 text-center text-ink-muted" role="columnheader">{n}</span>)}
        {cells.map((d, i) => d ? (
          <button key={d} type="button" data-day={d} role="gridcell" disabled={d < min} aria-selected={d === value} tabIndex={d === focus ? 0 : -1}
            onClick={() => { setFocus(d); onChange(d); }}
            className="body-s flex h-10 w-10 items-center justify-center justify-self-center rounded-full transition-colors hover:bg-surface-sunk disabled:pointer-events-none disabled:opacity-35"
            style={d === value ? { background: "var(--ink)", color: "var(--ink-inverse)", fontWeight: 600 } : d === today ? { boxShadow: "inset 0 0 0 1.5px var(--line-control)" } : undefined}>
            {Number(d.slice(8))}
          </button>
        ) : <span key={`x${i}`} />)}
      </div>
    </div>
  );
}
