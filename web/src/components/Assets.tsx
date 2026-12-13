// A brand's assets wherever they show: a thumbnail row (each opens full size), the label of each file (logo, product
// picture, context/mood, other), an upload button that asks what the file is, and the chip a script shows in place of a
// bare file name ("packshot.png" with its picture).
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "motion/react";
import { FileText, Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import type { Asset, Role } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

export const ROLES: Role[] = ["logo", "product", "context", "other"];
const corner = { borderRadius: "10px 10px 10px 4px" };

/** A file read in the browser as a data URL (the API takes uploads that way). */
export const readFile = (f: File) => new Promise<{ name: string; dataUrl: string }>((res, rej) => {
  const r = new FileReader(); r.onload = () => res({ name: f.name, dataUrl: String(r.result) }); r.onerror = () => rej(r.error); r.readAsDataURL(f);
});

/** Full size, over a scrim; Escape or a click outside closes it. */
export function Lightbox({ a, onClose, onRole, onRemove }: { a: Asset | null; onClose: () => void; onRole?: (a: Asset, r: Role) => void; onRemove?: (a: Asset) => void }) {
  const { t } = useT();
  useEffect(() => { if (!a) return; const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [a, onClose]);
  return createPortal(
    <AnimatePresence>{a && (
      <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-10" style={{ background: "var(--scrim)" }} role="dialog" aria-modal="true" aria-label={a.name}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose}>
        <motion.figure className="nd nd-card m-0 flex max-h-full max-w-[min(1100px,100%)] flex-col gap-3 p-4" initial={{ y: 8 }} animate={{ y: 0 }} onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-4">
            <figcaption className="label min-w-0 max-w-[420px] flex-[1_1_auto] truncate">{a.name}{a.role && !onRole ? <span className="caption ml-2 text-ink-muted">{t(`role.${a.role}`)}</span> : null}</figcaption>
            {onRole && <RoleSelect value={a.role} onChange={(r) => onRole(a, r)} />}
            {onRemove && <button type="button" className="nd-btn nd-btn--ghost h-9" onClick={() => { onRemove(a); onClose(); }}><Trash />{t("asset.removeHere")}</button>}
            <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("common.close")} onClick={onClose} autoFocus><X /></button>
          </div>
          {a.image ? <img src={a.url} alt={a.name} className="block max-h-[78vh] max-w-full object-contain" style={corner} />
            : <a className="nd-btn nd-btn--outline self-start" href={a.url} target="_blank" rel="noreferrer"><FileText />{t("asset.open")}</a>}
        </motion.figure>
      </motion.div>
    )}</AnimatePresence>, document.body);
}

export function Thumb({ a, size = 56, onOpen }: { a: Asset; size?: number; onOpen: (a: Asset) => void }) {
  const { t } = useT();
  return (
    <button type="button" onClick={() => onOpen(a)} title={`${a.name}${a.role ? ` · ${t(`role.${a.role}`)}` : ""}`} aria-label={t("asset.openNamed", { name: a.name })}
      className="relative block flex-none overflow-hidden bg-surface-sunk p-0 transition-shadow hover:shadow-[var(--shadow-lift)]" style={{ ...corner, width: size, height: size, boxShadow: "var(--shadow-hairline)" }}>
      {a.image ? <img src={a.url} alt="" className="block h-full w-full object-contain" style={{ background: "var(--surface)" }} /> : <FileText className="m-auto block h-1/2 w-1/2 text-ink-muted" />}
    </button>
  );
}

/** One labelled asset in a list: thumbnail, name, what it is (a select), remove. */
export function AssetRow({ a, onOpen, onRole, onRemove, busy }: { a: Asset; onOpen: (a: Asset) => void; onRole?: (r: Role) => void; onRemove?: () => void; busy?: boolean }) {
  const { t } = useT();
  return (
    <div className="flex items-center gap-3 py-2">
      <Thumb a={a} size={48} onOpen={onOpen} />
      <span className="body-s min-w-0 flex-1 truncate" title={a.name}>{a.name}</span>
      {onRole ? <RoleSelect value={a.role} onChange={onRole} disabled={busy} /> : a.role && <span className="nd-tag">{t(`role.${a.role}`)}</span>}
      {onRemove && <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("asset.remove", { name: a.name })} disabled={busy} onClick={onRemove}><Trash /></button>}
    </div>
  );
}

export function RoleSelect({ value, onChange, disabled }: { value: Role | null; onChange: (r: Role) => void; disabled?: boolean }) {
  const { t } = useT();
  return (
    <select className="nd-input h-9 py-0 pr-8 pl-3 text-[14px]" style={{ width: "auto", minWidth: 0 }} value={value || ""} disabled={disabled} aria-label={t("asset.what")} onChange={(e) => onChange(e.target.value as Role)}>
      {!value && <option value="" disabled>{t("asset.what")}</option>}
      {ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
    </select>
  );
}

/** Pick files, say what they are, then add them. `onAdd` gets each file with its label. */
export function Uploader({ onAdd, busy, compact = false }: { onAdd: (files: { name: string; dataUrl: string; role: Role }[]) => Promise<unknown> | void; busy?: boolean; compact?: boolean }) {
  const { t } = useT();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<{ name: string; dataUrl: string; role: Role }[]>([]);
  const guess = (n: string): Role => (/logo/i.test(n) ? "logo" : /pack|product|produs|bottle|sticl|trio|range/i.test(n) ? "product" : /mood|context|food|scene|lifestyle/i.test(n) ? "context" : "other");
  const choose = async (fl: FileList | null) => { if (!fl) return; const got = await Promise.all([...fl].map(readFile)); setPicked((p) => [...p, ...got.map((g) => ({ ...g, role: guess(g.name) }))]); if (input.current) input.current.value = ""; };
  return (
    <div className="flex flex-col gap-2">
      <input ref={input} type="file" multiple accept=".png,.jpg,.jpeg,.webp,.pdf,.txt,.md,.csv" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => choose(e.target.files)} />
      {!!picked.length && (
        <div className="flex flex-col gap-1 rounded-m bg-surface px-3 py-1" style={{ boxShadow: "var(--shadow-hairline)" }}>
          {picked.map((p, i) => (
            <div key={p.name + i} className="flex items-center gap-3 py-1.5">
              {/^data:image\//.test(p.dataUrl) ? <img src={p.dataUrl} alt="" className="h-10 w-10 flex-none object-contain" style={{ ...corner, background: "var(--surface-sunk)" }} /> : <FileText className="h-10 w-10 flex-none p-2 text-ink-muted" />}
              <span className="body-s min-w-0 flex-1 truncate">{p.name}</span>
              <RoleSelect value={p.role} onChange={(r) => setPicked((x) => x.map((y, j) => (j === i ? { ...y, role: r } : y)))} />
              <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon" aria-label={t("asset.remove", { name: p.name })} onClick={() => setPicked((x) => x.filter((_, j) => j !== i))}><X /></button>
            </div>
          ))}
          <div className="flex justify-end gap-2 py-2">
            <button type="button" className="nd-btn nd-btn--ghost h-9" onClick={() => setPicked([])}>{t("common.cancel")}</button>
            <button type="button" className="nd-btn nd-btn--primary h-9" disabled={busy} onClick={async () => { await onAdd(picked); setPicked([]); }}>{busy ? <Spinner /> : <Plus />}{t("asset.addN", { n: picked.length })}</button>
          </div>
        </div>
      )}
      <button type="button" className={`nd-btn nd-btn--outline self-start ${compact ? "h-9" : ""}`} onClick={() => input.current?.click()}><UploadSimple />{t("asset.upload")}</button>
    </div>
  );
}

/** Replaces each file name the script mentions (packshot.png…) with a chip showing its picture; a click opens it. */
export function fileChips(files: Asset[], onOpen: (a: Asset) => void) {
  if (!files.length) return undefined;
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  const re = new RegExp(`(${files.map((f) => f.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length).join("|")})`, "gi");
  return (text: string, key: string): ReactNode => {
    const parts = text.split(re);
    if (parts.length === 1) return text;
    return parts.map((p, i) => {
      const f = byName.get(p.toLowerCase());
      if (!f) return <Fragment key={`${key}.${i}`}>{p}</Fragment>;
      return (
        <button key={`${key}.${i}`} type="button" onClick={() => onOpen(f)} className="mx-0.5 inline-flex h-7 items-center gap-1.5 rounded-pill bg-surface-sunk py-0 pr-2.5 pl-0.5 align-middle text-[13px] font-semibold text-ink hover:bg-accent-soft" title={f.name}>
          {f.image ? <img src={f.url} alt="" className="h-6 w-6 rounded-full bg-surface object-cover" /> : <FileText className="ml-1 h-4 w-4" />}{f.name}
        </button>
      );
    });
  };
}
