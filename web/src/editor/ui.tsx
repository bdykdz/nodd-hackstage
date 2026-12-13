// The editor's controls, built in Nodd's design language (editor.css on the DS tokens): icon buttons with tooltips,
// sliders with a scrub-able value, compact switches, segmented controls, swatch and menu popovers (Radix, as the DS uses).
import { useRef, useState } from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import * as Popover from "@radix-ui/react-popover";
import { CaretDown, Check } from "@phosphor-icons/react";
import { clamp } from "./timeline";

export function Tip({ label, kbd, children, side = "top" }: { label: string; kbd?: string; children: React.ReactNode; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tooltip.Root delayDuration={350}>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal><Tooltip.Content className="vx-tip" side={side} sideOffset={6}>{label}{kbd && <kbd>{kbd}</kbd>}</Tooltip.Content></Tooltip.Portal>
    </Tooltip.Root>
  );
}
export function IconBtn({ label, kbd, onClick, children, pressed, disabled, cls = "", side }: { label: string; kbd?: string; onClick?: () => void; children: React.ReactNode; pressed?: boolean; disabled?: boolean; cls?: string; side?: "top" | "bottom" | "left" | "right" }) {
  return (
    <Tip label={label} kbd={kbd} side={side}>
      <button type="button" className={`vx-icon ${cls}`} aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>{children}</button>
    </Tip>
  );
}

const decimals = (step: number) => (String(step).split(".")[1] || "").length;
/** A number shown as a value pill: drag sideways to change it (Shift: ten times finer), click to type. */
export function Scrub({ value, min, max, step = 1, unit, onChange, label }: { value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; label: string }) {
  const [edit, setEdit] = useState<string | null>(null);
  const d = useRef<{ x: number; v: number; moved: boolean } | null>(null);
  const fix = (v: number) => Number(clamp(Math.round(v / step) * step, min, max).toFixed(decimals(step)));
  if (edit != null) return (
    <span className="vx-scrub"><input autoFocus aria-label={label} value={edit} onChange={(e) => setEdit(e.target.value)}
      onBlur={() => { const n = Number(edit.replace(",", ".")); if (Number.isFinite(n)) onChange(fix(n)); setEdit(null); }}
      onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); if (e.key === "Escape") setEdit(null); }} />{unit && <small>{unit}</small>}</span>
  );
  return (
    <span role="spinbutton" tabIndex={0} aria-label={label} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} className="vx-scrub"
      onPointerDown={(e) => { d.current = { x: e.clientX, v: value, moved: false }; (e.target as Element).setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { const s = d.current; if (!s) return; const dx = e.clientX - s.x; if (Math.abs(dx) > 2) s.moved = true; if (s.moved) onChange(fix(s.v + dx * step * (e.shiftKey ? 0.1 : 1))); }}
      onPointerUp={() => { const s = d.current; d.current = null; if (s && !s.moved) setEdit(String(value)); }}
      onKeyDown={(e) => { if (e.key === "ArrowUp" || e.key === "ArrowRight") { e.preventDefault(); onChange(fix(value + step)); } if (e.key === "ArrowDown" || e.key === "ArrowLeft") { e.preventDefault(); onChange(fix(value - step)); } if (e.key === "Enter") setEdit(String(value)); }}>
      <span className="vx-value">{value.toFixed(decimals(step))}</span>{unit && <small>{unit}</small>}
    </span>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="vx-row"><span className="vx-label">{label}</span><div className="flex min-w-0 items-center gap-2">{children}</div></div>;
}
export function Section({ title, children, end }: { title: string; children: React.ReactNode; end?: React.ReactNode }) {
  return <section className="vx-section"><div className="flex items-center justify-between"><h3 className="vx-overline m-0">{title}</h3>{end}</div>{children}</section>;
}
/** Slider with the value inline (scrub-able). */
export function Slider({ label, value, min, max, step = 1, unit, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void }) {
  const p = ((value - min) / (max - min || 1)) * 100;
  return (
    <Row label={label}>
      <span className="vx-slider flex-1">
        <input type="range" min={min} max={max} step={step} value={value} aria-label={label} style={{ ["--p" as string]: `${clamp(p, 0, 100)}%` }} onChange={(e) => onChange(Number(e.target.value))} />
        <Scrub label={label} value={value} min={min} max={max} step={step} unit={unit} onChange={onChange} />
      </span>
    </Row>
  );
}
export function Toggle({ label, value, onChange, row = true }: { label: string; value: boolean; onChange: (v: boolean) => void; row?: boolean }) {
  const sw = <button type="button" role="switch" className="vx-switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)} />;
  return row ? <Row label={label}>{sw}</Row> : sw;
}
export function Seg<T extends string>({ value, options, onChange, label, block }: { value: T; options: { v: T; label: string; icon?: React.ReactNode }[]; onChange: (v: T) => void; label: string; block?: boolean }) {
  return (
    <span className={`vx-seg ${block ? "vx-seg--block" : ""}`} role="group" aria-label={label}>
      {options.map((o) => o.icon
        ? <Tip key={o.v} label={o.label}><button type="button" aria-pressed={value === o.v} aria-label={o.label} onClick={() => onChange(o.v)}>{o.icon}</button></Tip>
        : <button key={o.v} type="button" aria-pressed={value === o.v} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </span>
  );
}

const PRESETS = ["#ffffff", "#111214", "#eeede8", "#ffe58a", "#ffb800", "#ff5a1f", "#e0201b", "#b0306b", "#7a4fd6", "#2639d9", "#6f82ff", "#1aa0c8", "#1f6f5c", "#4caf50", "#8a6d00", "#575965"];
/** A colour: the swatch opens presets, a hex field and the brand's own colours when given. Nullable: a "none" choice. */
export function Swatch({ label, value, onChange, nullable, noneLabel, extra = [] }: { label: string; value: string | null; onChange: (v: string | null) => void; nullable?: boolean; noneLabel?: string; extra?: string[] }) {
  const [hex, setHex] = useState<string | null>(null);
  const list = [...new Set([...extra, ...PRESETS].map((x) => x.toLowerCase()))].slice(0, 24);
  return (
    <Row label={label}>
      <Popover.Root onOpenChange={() => setHex(null)}>
        <Popover.Trigger asChild>
          <button type="button" className="vx-swatch" aria-label={label}><span className={`vx-chip-color ${value ? "" : "vx-none"}`} style={value ? { background: value } : undefined} />{value ? value.toUpperCase() : noneLabel}</button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="vx-pop flex flex-col gap-3" side="left" align="start" sideOffset={8}>
            <span className="vx-overline">{label}</span>
            <div className="vx-presets">
              {nullable && <button type="button" className="vx-none" aria-label={noneLabel} aria-pressed={!value} onClick={() => onChange(null)} />}
              {list.map((c) => <button key={c} type="button" aria-label={c} aria-pressed={value?.toLowerCase() === c} style={{ background: c }} onClick={() => onChange(c)} />)}
            </div>
            <input className="vx-hex" aria-label="HEX" value={hex ?? (value || "")} placeholder="#RRGGBB" onChange={(e) => { setHex(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase()); }} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </Row>
  );
}
/** A menu of choices; each option can draw itself (the fonts show their own face). */
export function Menu<T extends string>({ label, value, options, onChange, render }: { label: string; value: T; options: { v: T; label: string }[]; onChange: (v: T) => void; render?: (o: { v: T; label: string }) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const cur = options.find((o) => o.v === value);
  return (
    <Row label={label}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild><button type="button" className="vx-menu-btn" aria-label={label}><span className="truncate">{cur ? (render ? render(cur) : cur.label) : value}</span><CaretDown size={12} /></button></Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className="vx-menu" side="bottom" align="start" sideOffset={4} role="listbox">
            {options.map((o) => (
              <button key={o.v} type="button" role="option" aria-selected={o.v === value} onClick={() => { onChange(o.v); setOpen(false); }}>
                <span>{render ? render(o) : o.label}</span>{o.v === value && <Check size={14} />}</button>
            ))}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </Row>
  );
}
export const TipProvider = Tooltip.Provider;
