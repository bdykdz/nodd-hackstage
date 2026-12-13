// "Redo the voices" on a finished video (server/revoice.js): the same film, no video bought; the lines heard again
// (ElevenLabs speech to text), every line read again (the creator's own voice; a character who isn't a creator in the
// library voice Nodd picked for them), laid on the mouths, then a new version. What it can spend is shown before the
// click: characters from the voice allowance, about what the speech to text costs. One click, one run.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Microphone, Waveform, X } from "@phosphor-icons/react";
import { api, type RedoQuote, type VideoPage } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

export function RedoVoices({ cid, v, onStarted }: { cid: string; v: VideoPage; onStarted: (run: string) => void }) {
  const { t, te, loc } = useT();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const quote = useQuery({ queryKey: ["redo-voices", cid, v.id], enabled: open, queryFn: () => api<RedoQuote>("GET", `/campaigns/${cid}/videos/${v.id}/redo-voices`) });
  const go = useMutation({
    mutationFn: (code: string) => api<VideoPage & { started: string }>("POST", `/campaigns/${cid}/videos/${v.id}/redo-voices`, { code }),
    onSuccess: (r) => { setOpen(false); qc.invalidateQueries(); onStarted(r.started); },
  });
  if (!v.canRedoVoices) return null;
  const n = (x: number) => x.toLocaleString(loc);
  const q = quote.data;
  if (!open) return (
    <button type="button" className="nd-btn nd-btn--outline" onClick={() => setOpen(true)}><Waveform />{t("rv.open")}</button>
  );
  return (
    <section className="nd-card flex w-full min-w-0 flex-col gap-4 p-5" aria-label={t("rv.title")}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="label">{t("rv.title")}</span>
          <span className="body-s max-w-[60ch] text-ink-muted">{t("rv.what")}</span>
        </div>
        <button type="button" className="nd-btn nd-btn--ghost" aria-label={t("rv.close")} onClick={() => setOpen(false)}><X /></button>
      </div>
      {quote.isPending && <span className="body-s flex items-center gap-2 text-ink-muted"><Spinner />{t("rv.reading")}</span>}
      {quote.isError && <span className="body-s text-changes" role="alert">{te(quote.error)}</span>}
      {q && (
        <>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {q.lines.map((l, i) => (
              <li key={i} className="body-s flex items-start gap-2">
                <Microphone className="mt-0.5 flex-none text-ink-muted" />
                <span className="min-w-0">“{l.line}”
                  <span className="caption block text-ink-muted">{l.problem ? <span className="text-changes">{t("rv.notRead", { why: l.problem })}</span>
                    : l.kind === "talent" ? t("rv.talentVoice", { who: l.who, voice: l.voice || "" })
                    : l.to_pick ? t("rv.toPick", { who: l.who }) : t("rv.characterVoice", { who: l.who, voice: l.voice || "" })}
                    {!l.problem && q.mode === "real" ? ` · ${t("rv.chars", { n: l.max_chars, nf: n(l.max_chars) })}` : ""}</span>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1 border-t border-line pt-3">
            {q.mode === "test" ? <span className="body-s">{t("rv.testSpend")}</span> : (
              <>
                <span className="body-s"><strong>{t("rv.spendChars", { n: q.chars_max, nf: n(q.chars_max), readings: q.readings })}</strong></span>
                {q.allowance && <span className={`caption ${q.allowance.over ? "text-changes" : "text-ink-muted"}`}>{q.allowance.allowance == null ? t("rv.noAllowance")
                  : t("rv.allowance", { used: n(q.allowance.used), after: n(q.allowance.after), allowance: n(q.allowance.allowance) })}</span>}
                <span className="caption text-ink-muted">{t("rv.spendStt", { usd: `$${q.stt.usd_max.toFixed(4)}`, s: Math.round(q.stt.film_s) })}{q.to_pick.length ? ` ${t("rv.spendPick", { usd: `$${q.claude_usd_about.toFixed(2)}` })}` : ""}</span>
                <span className="caption text-ink-muted">{t("rv.noVideo")}</span>
              </>
            )}
          </div>
          {q.busy && <span className="body-s text-changes">{t("rv.busy")}</span>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="nd-btn nd-btn--primary" disabled={go.isPending || !!q.busy || !!q.allowance?.over} onClick={() => go.mutate(q.code)}>
              {go.isPending ? <Spinner /> : <Waveform />}{q.mode === "test" ? t("rv.goTest") : t("rv.go", { n: q.chars_max, nf: n(q.chars_max) })}</button>
            <span className="caption text-ink-muted">{t("rv.once")}</span>
          </div>
          {go.isError && <span className="body-s text-changes" role="alert">{te(go.error)}</span>}
        </>
      )}
    </section>
  );
}
