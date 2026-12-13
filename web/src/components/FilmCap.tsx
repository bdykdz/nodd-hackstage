// A film's own cap (the owner, 2026-12-13: "cap per film, editable per film"), and the total limit (all films) in small print.
// Before a video starts, the cap is set next to "Make the video" (kept with the script, so it also applies when an in-app
// creator's approval makes the video). While it's being made or stopped, "$x of this film's $cap" can be changed: never
// below what the film already spent or holds (the server says so). Changing it starts nothing.
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Check, Coins, CurrencyDollar, PencilSimple } from "@phosphor-icons/react";
import { api, type VideoPage } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

export const usd = (n: number) => `$${n.toFixed(2)}`;
const clean = (s: string) => s.replace(/[^\d.,]/g, "").replace(",", ".");

/** The amount field: "$ [15.00]", compact, with Save when it differs from what's kept. */
function Amount({ value, onSave, saving, autoFocus, onCancel }: { value: number; onSave: (n: string) => void; saving: boolean; autoFocus?: boolean; onCancel?: () => void }) {
  const { t } = useT();
  const [text, setText] = useState(value.toFixed(2));
  useEffect(() => setText(value.toFixed(2)), [value]);
  const changed = Number(clean(text)) !== value;
  return (
    <form className="inline-flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (changed) onSave(clean(text)); }}>
      <span className="relative inline-flex items-center">
        <span className="body-s pointer-events-none absolute left-3 text-ink-muted">$</span>
        <input className="nd-input" style={{ width: 112, minHeight: 40, padding: "6px 12px 6px 24px", fontVariantNumeric: "tabular-nums" }} inputMode="decimal"
          aria-label={t("cap.label")} value={text} autoFocus={autoFocus} onChange={(e) => setText(clean(e.target.value))}
          onKeyDown={(e) => { if (e.key === "Escape" && onCancel) onCancel(); }} />
      </span>
      {(changed || onCancel) && <button type="submit" className="nd-btn nd-btn--outline" style={{ minHeight: 40 }} disabled={saving || !changed}>{saving ? <Spinner /> : <Check />}{t("cap.save")}</button>}
      {onCancel && <button type="button" className="nd-btn nd-btn--ghost" style={{ minHeight: 40 }} onClick={onCancel}>{t("cap.cancel")}</button>}
    </form>
  );
}

/** Before the video starts: "This film's cap $[15.00]". `onDraft` gives the typed amount to "Make the video". */
export function FilmCapBefore({ cid, conversation, value, onDraft, waitsOn }: { cid: string; conversation: string; value: number; onDraft?: (n: number) => void; waitsOn?: string }) {
  const { t, te } = useT(), qc = useQueryClient();
  const save = useMutation({ mutationFn: (n: string) => api<{ cap: number }>("PUT", `/campaigns/${cid}/scripts/${conversation}/video/cap`, { usd: n }),
    onSuccess: (r) => { onDraft?.(r.cap); qc.invalidateQueries(); } });
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="label">{t("cap.film")}</span>
        <Amount value={value} onSave={(n) => save.mutate(n)} saving={save.isPending} />
        {save.isSuccess && !save.isPending && <span className="caption flex items-center gap-1 text-approved"><Check weight="bold" />{t("cap.saved")}</span>}
      </div>
      {waitsOn && <span className="caption text-ink-muted">{t("cap.preset", { name: waitsOn })}</span>}
      {save.isError && <span className="body-s text-changes" role="alert">{te(save.error)}</span>}
    </div>
  );
}

/** While it's being made or stopped: "$x of this film's $cap" (Change), Claude beside it, the total in small print. */
export function FilmMoney({ cid, v, editable }: { cid: string; v: VideoPage; editable: boolean }) {
  const { t, te } = useT(), qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const save = useMutation({ mutationFn: (n: string) => api("PUT", `/campaigns/${cid}/videos/${v.id}/cap`, { usd: n }), onSuccess: () => { setOpen(false); qc.invalidateQueries(); } });
  const sp = v.spent;
  if (!sp?.film) return null; // an older server: MakingMedia shows the money
  if (v.test) return (
    <p className="body-s m-0 text-ink-muted"><CurrencyDollar weight="bold" className="mr-1.5 inline align-[-2px]" />{v.test ? t("mk.spentTest", { usd: usd(sp.usd) }) : t("mk.spent", { usd: usd(sp.usd) })}</p>
  );
  const f = sp.film, tot = sp.total, pct = Math.min(100, f.cap > 0 ? (f.spent / f.cap) * 100 : 0);
  return (
    <div className="flex flex-col gap-2" style={{ maxWidth: 460 }}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="body-s flex items-center gap-1.5 font-semibold"><Coins weight="bold" />{t("cap.of", { spent: usd(f.spent), cap: usd(f.cap) })}</span>
        {editable && !open && <button type="button" className="nd-btn nd-btn--ghost" style={{ minHeight: 32, padding: "0 10px" }} onClick={() => { save.reset(); setOpen(true); }}><PencilSimple />{t("cap.edit")}</button>}
      </div>
      <span className="block h-1.5 overflow-hidden rounded-pill bg-surface-sunk" aria-hidden="true">
        <span className={`block h-full rounded-pill ${pct >= 100 ? "bg-changes" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </span>
      {open && <Amount value={f.cap} onSave={(n) => save.mutate(n)} saving={save.isPending} autoFocus onCancel={() => setOpen(false)} />}
      {save.isError && <span className="body-s text-changes" role="alert">{te(save.error)}</span>}
      <span className="caption text-ink-muted">
        {t("cap.counts")}<br />
        {t("cap.claude", { usd: usd(sp.claude) })} {tot?.cap != null ? t("cap.total", { used: usd(tot.used), cap: usd(tot.cap) }) : t("cap.noTotal")}
      </span>
    </div>
  );
}
