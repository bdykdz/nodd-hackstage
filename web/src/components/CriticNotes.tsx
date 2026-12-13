// The critic on a video's page (docs/craft/critic.md): its last notes before the card and what changed in each round with
// the director; after the film, its review (what works, what reads as AI, what is off-brief, one proposal and the card it
// prepared, never sent), the lines measured against the mouths, and the owner's ★ / ✗. The notes are the critic's words.
import { useEffect } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowClockwise, CaretDown, CheckCircle, Eye } from "@phosphor-icons/react";
import { Markdown } from "./Markdown";
import { api, type CriticRound, type VideoPage } from "../api";
import { FilmStar } from "./FilmStar";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

// The critic's words, rendered (bold, lists), at a readable width.
const Text = ({ children }: { children: string }) => <div className="body-s max-w-[72ch] text-ink"><Markdown text={children} compact /></div>;
/** The first sentence or so, plain, for a one-line preview. */
const lead = (s: string) => { const p = s.replace(/\*\*|__|^#+\s*/gm, "").trim().split(/\n\s*\n/)[0] || ""; return p.length > 220 ? `${p.slice(0, 217).replace(/\s+\S*$/, "")}…` : p; };

export function CriticNotes({ cid, v }: { cid: string; v: VideoPage }) {
  const { t, te } = useT(), qc = useQueryClient();
  const again = useMutation({ mutationFn: () => api("POST", `/campaigns/${cid}/videos/${v.id}/review`, {}), onSuccess: () => qc.invalidateQueries() });
  const c = v.critic;
  useEffect(() => { // the review runs by itself after the film comes back: look again until it's done
    if (!c?.reviewing) return;
    const id = setInterval(() => qc.invalidateQueries({ queryKey: ["video", cid] }), 4000);
    return () => clearInterval(id);
  }, [c?.reviewing, cid, qc]);
  if (!c || (!c.rounds.length && !v.film)) return null;
  const last = c.rounds.at(-1);
  const rv = c.review;
  return (
    <section className="flex min-w-0 max-w-full flex-col gap-4 border-t border-line pt-5" aria-label={t("cr.title")}>
      {last && (
        <div className="flex flex-col gap-2">
          <Round r={last} title={t("cr.before", { n: c.rounds.length })} card />
          {c.rounds.length > 1 && (
            <details className="body-s"><summary className="cursor-pointer">{t("cr.rounds", { n: c.rounds.length })}</summary>
              <div className="mt-2 flex flex-col gap-3">{c.rounds.map((r) => <Round key={r.round} r={r} />)}</div></details>
          )}
        </div>
      )}
      {v.film && (
        <div className="nd-card flex min-w-0 flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="label">{t("cr.review")}</span>
            <button type="button" className="nd-btn nd-btn--ghost" disabled={again.isPending || c.reviewing} onClick={() => again.mutate()}>{again.isPending || c.reviewing ? <Spinner /> : <ArrowClockwise />}{t("cr.again")}</button>
          </div>
          {c.reviewing && <span className="body-s flex items-center gap-2 text-ink-muted"><Spinner />{t("cr.reviewing")}</span>}
          {!rv && !c.reviewing && <span className="body-s text-ink-muted">{t("cr.noReview")}</span>}
          {rv?.error && <span className="body-s text-changes">{rv.error}</span>}
          {rv?.critic_error && <span className="body-s text-changes">{t("cr.criticFailed", { why: rv.critic_error })}</span>}
          {rv?.critic && (
            <div className="flex min-w-0 flex-col gap-3">
              <div className="nd-alert min-w-0 max-w-full"><span className="nd-alert__text min-w-0 break-words"><strong>{t(`cr.kind.${rv.critic.proposal.kind.replace(" ", "_")}`)}</strong>
                <span className="mt-1 block whitespace-pre-wrap">{rv.critic.proposal.what}</span>
                {rv.critic.proposal.line && <span className="mt-1 block">“{rv.critic.proposal.line}”</span>}
                {rv.prepared && <span className="caption mt-2 block text-ink-muted">{rv.prepared.error ? t("cr.notPrepared", { why: rv.prepared.error }) : rv.prepared.card || rv.prepared.film || rv.prepared.director_conv ? t("cr.prepared") : t("cr.free")}</span>}
              </span></div>
              {([["cr.works", rv.critic.works], ["cr.ai", rv.critic.reads_as_ai], ["cr.offBrief", rv.critic.off_brief]] as const).map(([k, txt]) => (
                <details key={k} className="group border-t border-line pt-3 [&_summary::-webkit-details-marker]:hidden">
                  <summary className="flex cursor-pointer list-none flex-col gap-1">
                    <span className="flex items-center gap-2"><strong className="body-s flex-1">{t(k)}</strong><CaretDown weight="bold" className="text-ink-muted transition-transform group-open:rotate-180" /></span>
                    <span className="body-s max-w-[72ch] text-ink-muted group-open:hidden">{lead(txt || "")}</span>
                  </summary>
                  <div className="mt-2"><Text>{txt || ""}</Text></div>
                </details>
              ))}
            </div>
          )}
          {!!c.onmouth?.length && (
            <details className="body-s"><summary className="cursor-pointer">{t("cr.onmouth")}</summary>
              <div className="mt-2 min-w-0 max-w-full overflow-x-auto"><table className="caption w-full border-collapse text-left">
                <thead><tr className="text-ink-muted"><th className="pr-3">{t("cr.col.line")}</th><th className="pr-3">{t("cr.col.window")}</th><th className="pr-3">{t("cr.col.take")}</th><th className="pr-3">{t("cr.col.at")}</th><th>{t("cr.col.result")}</th></tr></thead>
                <tbody>{c.onmouth.map((l, i) => (
                  <tr key={i} className="border-t border-line align-top"><td className="py-1 pr-3">“{l.part}”</td>
                    <td className="pr-3">{l.window ? `${l.window[0]}–${l.window[1]}` : "—"}</td>
                    <td className="pr-3">{l.take ? `${l.take.seconds}${l.sped_up_percent ? ` ${t("cr.om.faster", { n: l.sped_up_percent })}` : ""}` : "—"}</td>
                    <td className="pr-3">{l.at != null && l.kind !== "not laid" ? `${l.at}–${l.ends}` : "—"}</td>
                    <td className={l.kind === "on the mouth" || l.kind === "voice-over" ? "" : "text-changes"}>{t(`cr.om.${l.kind.replace(/[^a-z]+/g, "_")}`, { s: l.past_mouth_s ?? 0, why: l.why ?? "" })}</td></tr>))}</tbody>
              </table></div>
            </details>
          )}
          {!!rv?.numbers?.lines.length && (
            <details className="body-s"><summary className="cursor-pointer">{t("cr.lines", { s: rv.numbers.step })}</summary>
              <div className="mt-2 min-w-0 max-w-full overflow-x-auto"><table className="caption w-full border-collapse text-left">
                <thead><tr className="text-ink-muted"><th className="pr-3">{t("cr.col.line")}</th><th className="pr-3">{t("cr.col.syll")}</th><th className="pr-3">{t("cr.col.secs")}</th><th className="pr-3">{t("cr.col.rate")}</th><th>{t("cr.col.mouth")}</th></tr></thead>
                <tbody>{rv.numbers.lines.map((l, i) => (
                  <tr key={i} className="border-t border-line align-top"><td className="py-1 pr-3">“{l.line}”</td><td className="pr-3">{l.syllables}</td>
                    <td className="pr-3">{l.from != null ? `${l.from}–${l.to}` : "—"}</td><td className={`pr-3 ${l.syll_per_s != null && l.syll_per_s >= 5 ? "text-changes" : ""}`}>{l.syll_per_s ?? "—"}</td>
                    <td className={l.mouth.verdict === "on the mouth" ? "" : "text-changes"}>{t(`cr.mouth.${l.mouth.verdict.replace(/[^a-z]+/g, "_")}`)}{l.mouth.overhang_s ? ` · ${t("cr.over", { s: l.mouth.overhang_s })}` : ""}</td></tr>))}</tbody>
              </table></div>
            </details>
          )}
          {again.isError && <span className="body-s text-changes" role="alert">{te(again.error)}</span>}
          <FilmStar key={v.film.id} cid={cid} run={v.id} mark={c.mark} />
        </div>
      )}
    </section>
  );
}

function Round({ r, title, card }: { r: CriticRound; title?: string; card?: boolean }) {
  const { t } = useT();
  if (card) { // the latest round: a card with the verdict and the first lines; the full notes open on demand
    const ready = r.status !== "failed" && r.verdict === "ready";
    return (
      <details className="nd-card group flex flex-col p-5 [&_summary::-webkit-details-marker]:hidden">
        <summary className="flex cursor-pointer list-none flex-col gap-2">
          <span className="flex flex-wrap items-center gap-3">
            <Eye weight="bold" className="text-ink-muted" />
            <span className="label flex-1">{title}</span>
            <span className={`nd-status ${r.status === "failed" ? "nd-status--changes" : ready ? "nd-status--approved" : "nd-status--waiting"}`}>{ready && <CheckCircle weight="fill" />}{r.status === "failed" ? t("cr.notRead") : t(ready ? "cr.ready" : "cr.another")}</span>
            <CaretDown weight="bold" className="text-ink-muted transition-transform group-open:rotate-180" />
          </span>
          {r.status === "failed" ? <span className="body-s text-changes">{r.error}</span>
            : <span className="body-s max-w-[72ch] text-ink-muted group-open:hidden">{lead(r.notes || "")}</span>}
        </summary>
        {r.status !== "failed" && <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <Text>{r.notes || ""}</Text>
          {r.changes && <span className="caption text-ink-muted">{t("cr.changed")}: {r.changes.map((x) => `“${x.name}” ${t(`cr.what.${x.what.replace(" ", "_")}`)}${x.what === "changed" ? ` (${x.words_before} → ${x.words_after})` : ""}`).join("; ")}</span>}
          {r.director_said && <details><summary className="cursor-pointer caption">{t("cr.director")}</summary><Text>{r.director_said}</Text></details>}
        </div>}
      </details>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <span className="caption text-ink-muted">{t("cr.round", { n: r.round })} · {r.status === "failed" ? t("cr.notRead") : t(r.verdict === "ready" ? "cr.ready" : "cr.another")}</span>
      {r.status === "failed" ? <span className="body-s text-changes">{r.error}</span>
        : <details><summary className="cursor-pointer caption">{t("cr.notes")}</summary><Text>{r.notes || ""}</Text></details>}
      {r.changes && <span className="caption">{t("cr.changed")}: {r.changes.map((x) => `“${x.name}” ${t(`cr.what.${x.what.replace(" ", "_")}`)}${x.what === "changed" ? ` (${x.words_before} → ${x.words_after})` : ""}`).join("; ")}</span>}
      {r.director_said && <details><summary className="cursor-pointer caption">{t("cr.director")}</summary><Text>{r.director_said}</Text></details>}
    </div>
  );
}
