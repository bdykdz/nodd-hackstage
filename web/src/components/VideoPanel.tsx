// 5.01 a video being made · 5.02 / 5.07 the agency's quality check · the start ("Make the video", which buys it, within the cap).
// The film is the producer's export: the AI label in the first frame, the creator's voice, the edit. "Edit" opens it in the
// video editor (pages/VideoEditor); an export made there becomes the film and comes back to this check.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowClockwise, Check, CheckCircle, Clock, FilmSlate, Flask, PencilSimple, Sparkle, Warning, X } from "@phosphor-icons/react";
import { api, type VideoPage, type VideoRow } from "../api";
import { Steps, ProgressLine } from "./Bits";
import { MakingCard, MakingMedia } from "./VideoMaking";
import { Spinner } from "./Spinner";
import { ScriptText } from "./ScriptText";
import { CriticNotes } from "./CriticNotes";
import { RedoVoices } from "./RedoVoices";
import { Markdown } from "./Markdown";
import { useT } from "../i18n";
import { FilmCapBefore, FilmMoney, usd } from "./FilmCap";

const shape = { borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" };

/** Where a video is, for the row on the campaign page: a short line and the status chip. */
export function useVideoState() {
  const { t, tc } = useT();
  return (v: VideoRow, exported?: Set<string>) => {
    const L = v.latest;
    if (L?.film && exported?.has(L.film.id)) return { line: t("v.row.exported"), chip: "approved" as const, label: t("v.chip.exported") };
    if (v.waiting) return { line: v.waiting.behind ? t("v.row.queued") : t("v.row.starting"), chip: "waiting" as const, label: t("v.chip.making") };
    if (!L) return v.scriptApproved ? { line: t("v.row.none"), chip: null, label: "" } : { line: t("v.row.approveFirst"), chip: null, label: "" };
    if (L.stop?.ended) return { line: tc(L.stop), chip: null, label: "" };
    if (L.stop) return { line: tc(L.stop), chip: "changes" as const, label: t("v.chip.needsYou") };
    if (L.film && L.approved) return { line: t("v.row.approved", { n: L.n }), chip: "approved" as const, label: t("v.chip.approved") };
    if (L.film) return { line: L.n > 1 ? t("v.row.checkV", { n: L.n }) : t("v.row.check"), chip: "waiting" as const, label: t("v.chip.check") };
    const now = L.steps.find((s) => s.state === "now");
    return { line: `${now ? tc(now) : t("v.chip.making")}${L.progress ? ` · ${t("eta.pctShort", { pct: L.progress.pct })}` : ""}`, chip: "waiting" as const, label: t("v.chip.making") };
  };
}

export function VideoPanel({ cid, row, who, photo, cap }: { cid: string; row: VideoRow; who: string; photo: string | null; cap: number | null }) {
  const { t, tc, te, time, dayMonth, isToday } = useT(), qc = useQueryClient();
  const [pick, setPick] = useState<string | null>(null);
  const run = pick || row.latest?.id || null;
  const q = useQuery({
    queryKey: ["video", cid, run], enabled: !!run, queryFn: () => api<VideoPage>("GET", `/campaigns/${cid}/videos/${run}`),
    refetchInterval: (x) => { const v = x.state.data; return v && !v.film && !v.stop ? 5000 : false; },
  });
  const done = () => qc.invalidateQueries();
  const [draftCap, setDraftCap] = useState<number | null>(null); // this film's cap as saved next to the button (server: film.cap_usd or the script's own)
  const filmCap = draftCap ?? row.filmCap ?? null;
  const make = useMutation({ mutationFn: (test: boolean) => api("POST", `/campaigns/${cid}/scripts/${row.conversation}/video`, test || filmCap == null ? { test } : { test, cap_usd: filmCap }), onSuccess: () => { setPick(null); done(); } });
  const act = useMutation({ mutationFn: ({ what, body }: { what: string; body?: unknown }) => api("POST", `/campaigns/${cid}/videos/${run}/${what}`, body ?? {}), onSuccess: done });
  const [answer, setAnswer] = useState("");
  const v = q.data;
  const when = (iso: string) => (isToday(iso) ? time(iso) : dayMonth(iso));

  const total = <span className="caption text-ink-muted">{cap != null ? t("cap.totalOnly", { cap: usd(cap) }) : t("cap.noTotal")}</span>;
  const start = (again: boolean) => row.waitsOnHer ? (
    <div className="flex flex-col gap-3">
      <p className="body-s m-0 flex items-center gap-2 text-ink-muted"><Clock />{t("v.waitsOnHer", { name: who })}</p>
      {filmCap != null && <FilmCapBefore cid={cid} conversation={row.conversation} value={filmCap} onDraft={setDraftCap} waitsOn={who} />}
      {total}
    </div>
  ) : (
    <div className="flex flex-col gap-3">
      {filmCap != null && <FilmCapBefore cid={cid} conversation={row.conversation} value={filmCap} onDraft={setDraftCap} />}
      <div className="flex flex-wrap items-center gap-3">
        <button className={`nd-btn ${again ? "nd-btn--outline" : "nd-btn--primary"}`} disabled={make.isPending} onClick={() => make.mutate(false)}>{make.isPending && make.variables === false ? <Spinner /> : again ? <ArrowClockwise /> : <FilmSlate />}{again ? t("v.makeAgain") : t("v.make")}</button>
        <button className={`nd-btn ${again ? "nd-btn--ghost" : "nd-btn--outline"}`} disabled={make.isPending} onClick={() => make.mutate(true)}>{make.isPending && make.variables === true ? <Spinner /> : <Flask />}{t("v.makeTest")}</button>
      </div>
      <span className="caption text-ink-muted">{filmCap != null ? t("v.buys", { cap: usd(filmCap) }) : t("v.buysNoCap")} {t("v.testSub")}</span>
      {total}
      {make.isError && <span className="body-s text-changes" role="alert">{te(make.error)}</span>}
    </div>
  );

  return (
    <motion.div key={row.key + (run || "")} className="flex flex-1 flex-col gap-5" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.16 }}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="display-m m-0">{t("v.title", { key: row.key })}{v && v.n > 1 ? ` · v${v.n}` : ""}</h2>
        {v?.film ? <span className="caption text-ink-muted">{t("v.checkMeta", { s: Math.round(v.film.seconds || 0) })}{v.test ? ` · ${t("v.test")}` : ""}</span>
          : v ? <span className="nd-status nd-status--waiting"><Clock weight="bold" />{v.stop ? t("v.chip.needsYou") : t("v.chip.making")}</span> : null}
      </div>

      {v && v.versions.length > 1 && (
        <div className="flex flex-col gap-2">
          <span className="overline text-ink-muted">{t("v.versions")}</span>
          <div className="flex flex-wrap gap-2">{v.versions.map((x) => (
            <button key={x.id} type="button" className="nd-chip" aria-pressed={x.id === v.id} onClick={() => setPick(x.id === row.latest?.id ? null : x.id)}>
              v{x.n} · {x.ready ? t("v.verReady") : t("v.verNot")}{x.test ? ` · ${t("v.test")}` : ""}</button>))}</div>
        </div>
      )}

      {!run ? (
        row.waiting ? <div className="body-s flex items-center gap-2 text-ink-muted"><Spinner />{row.waiting.behind ? t("v.row.queued") : t("v.row.starting")}</div>
          : row.scriptApproved ? (<><p className="body m-0 max-w-[520px]">{t("v.intro", { name: who, n: row.scriptApproved.n })}</p>{start(false)}</>)
          : <p className="body-s m-0 text-ink-muted">{t("v.row.approveFirst")}</p>
      ) : !v ? <div aria-busy="true" className="flex-1" /> : v.film ? (
        <div className="flex flex-wrap gap-6">
          <div className="flex flex-[0_0_300px] flex-col gap-2.5" style={{ maxWidth: 300 }}>
            <div className="overflow-hidden bg-ink" style={{ ...shape, aspectRatio: "9 / 16" }}>
              <video key={v.film.id} src={v.film.url} controls playsInline preload="metadata" className="block h-full w-full object-cover" poster={v.film.stills[0]} />
            </div>
            <span className="nd-ai-label self-start"><Sparkle weight="fill" />{t("v.madeWith", { name: who })}</span>
            <Link className="nd-btn nd-btn--outline self-start" to={`/campaigns/${cid}/videos/${v.id}/edit?key=${encodeURIComponent(row.key)}`}><PencilSimple />{t("v.editIt")}</Link>
            {v.film.edited && <span className="caption text-ink-muted">{t("v.editedNote")}</span>}
          </div>
          <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              <Check1 ok={v.film.label} text={t("v.c.label")} />
              {v.film.required.map((r) => <Check1 key={r.line} ok={r.on} text={t("v.c.required", { line: r.line })} />)}
              <Check1 ok={v.film.safe} text={t("v.c.safe")} />
              {v.film.sound != null && <Check1 ok={v.film.sound} text={t("v.c.sound")} />}
            </ul>
            {!!v.lines.length && (
              <div className="flex flex-col gap-2">
                <span className="overline text-ink-muted">{t("v.heard")}</span>
                {v.lines.map((l, i) => (
                  <div key={i} className="body-s flex flex-col gap-0.5">
                    <span>“{l.line}”</span>
                    <span className={`caption ${l.verdict === "as written" ? "text-ink-muted" : "text-changes"}`}>{t(`v.verdict.${l.verdict === "as written" ? "ok" : l.verdict === "not heard" ? "none" : "wrong"}`)}
                      {l.heard && l.verdict !== "as written" ? ` · ${t("v.heardAs", { text: l.heard })}` : ""}{l.reread && !l.character ? ` · ${t("v.reread", { name: who })}` : ""}{l.character && l.voice ? ` · ${t("v.line.character", { voice: l.voice })}` : ""}</span>
                    {l.noMouth ? <span className="caption flex items-center gap-1 text-changes"><Warning weight="fill" />{t("v.line.noMouth")}</span>
                      : l.unheard && (l.laid === "on the mouth" || l.laid === "past the mouth") ? <span className="caption text-ink-muted">{t("v.line.unheardMouth")}</span> : null}
                  </div>
                ))}
              </div>
            )}
            {v.script && <details className="body-s"><summary className="cursor-pointer font-semibold">{t("v.fromScript", { key: row.key })}</summary><div className="mt-2 max-h-[30vh] overflow-y-auto pr-2"><ScriptText text={v.script.text} /></div></details>}
            <p className="body-s m-0 text-ink-muted">{t("v.lookFor")}</p>
            <RedoVoices cid={cid} v={v} onStarted={(id) => setPick(id)} />
            <div className="mt-auto flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
              {v.id === row.latest?.id && start(true)}
              {v.approved ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("v.approvedV", { n: v.n })}</span> : (
                <button className="nd-btn nd-btn--primary" disabled={act.isPending} onClick={() => act.mutate({ what: "approve", body: { export_id: v.film!.id } })}>{act.isPending ? <Spinner /> : <Check />}{v.n > 1 ? t("v.approveV", { n: v.n }) : t("v.approve")}</button>
              )}
            </div>
            <span className="caption text-ink-muted">{t("v.sendLater", { name: who })}</span>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-6">
          <MakingCard photo={photo} v={v} />
          <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
            <Steps steps={v.steps} />
            {v.stop?.ended ? (<><span className="body-s text-ink-muted">{tc(v.stop)}</span>{v.id === row.latest?.id && !row.waiting && start(true)}</>) : v.stop ? (
              <div className="nd-alert" role="alert">
                <span className="nd-alert__icon"><Warning /></span>
                <span className="nd-alert__text"><strong>{tc(v.stop)}</strong>{v.stop.detail ? <Markdown text={v.stop.detail} compact className="mt-1.5" /> : null}{v.stop.more ? <details className="mt-2"><summary className="cursor-pointer">{t("v.more")}</summary><Markdown text={v.stop.more} compact className="mt-1.5" /></details> : null}</span>
              </div>
            ) : <ProgressLine p={v.progress} live={v.live} note={`${v.test ? t("v.testMaking") : t("v.making", { name: who })} ${t("v.since", { when: when(v.at) })}`} />}
            {!v.stop?.ended && <MakingMedia v={v} />}
            {!v.stop?.ended && <FilmMoney cid={cid} v={v} editable={!v.test} />}
            {(v.stop?.k === "v.fail.filmCap" || v.stop?.k === "v.fail.totalCap") && <span className="body-s text-ink-muted">{t(v.stop.k === "v.fail.filmCap" ? "cap.raise" : "cap.raiseTotal")}</span>}
            {v.stop?.answer && (
              <div className="flex flex-col gap-2">
                <textarea className="nd-input min-h-[96px]" value={answer} onChange={(e) => setAnswer(e.target.value)} aria-label={t("v.answer")} placeholder={t("v.answer")} />
                <button className="nd-btn nd-btn--primary self-start" disabled={!answer.trim() || act.isPending} onClick={() => act.mutate({ what: "answer", body: { text: answer } }, { onSuccess: () => setAnswer("") })}>{t("v.send")}</button>
              </div>
            )}
            {v.stop && !v.stop.ended && (
              <div className="flex flex-wrap gap-3">
                {v.stop.retry && <button className="nd-btn nd-btn--outline" disabled={act.isPending} onClick={() => act.mutate({ what: "go-on" })}><ArrowClockwise />{t("v.goOn")}</button>}
                <button className="nd-btn nd-btn--ghost" disabled={act.isPending} onClick={() => act.mutate({ what: "end" })}><X />{t("v.end")}</button>
              </div>
            )}
            {v.stop?.retry && <span className="caption text-ink-muted">{t("v.goOnSub")}</span>}
          </div>
        </div>
      )}
      {v && <CriticNotes cid={cid} v={v} />}
      {act.isError && <span className="body-s text-changes" role="alert">{te(act.error)}</span>}
      {row.conversation && <Link to={`/campaigns/${cid}/scripts/${row.conversation}`} className="body-s inline-flex items-center gap-1.5 self-start text-ink-muted"><PencilSimple />{t("v.openScript", { key: row.key })}</Link>}
    </motion.div>
  );
}

function Check1({ ok, text }: { ok: boolean; text: string }) {
  return (
    <li className="body-s flex items-start gap-2">
      {ok ? <CheckCircle weight="fill" className="mt-0.5 flex-none text-approved" /> : <Warning weight="fill" className="mt-0.5 flex-none text-changes" />}
      <span>{text}</span>
    </li>
  );
}
