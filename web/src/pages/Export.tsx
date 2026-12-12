// 5.08 pick the approved videos the brand will use and download them · 5.09 exported, with the audit log.
// The files are the exports themselves (write-once, hashed); Nodd doesn't post anywhere.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, DownloadSimple, ShieldCheck, Sparkle } from "@phosphor-icons/react";
import { api, type CampaignPage, type ExportPage, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { useT } from "../i18n";
import { first } from "./Campaign";

const shape = { borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" };

function download(ids: string[]) { // one file after another, as the browser allows
  ids.forEach((x, i) => setTimeout(() => { const a = document.createElement("a"); a.href = `/exports/${x}?download`; a.download = ""; document.body.appendChild(a); a.click(); a.remove(); }, i * 700));
}

export function Export() {
  const { id = "" } = useParams(), qc = useQueryClient(), { t, tc, te, time, dayMonth, dayShort, isToday } = useT();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const c = useQuery({ queryKey: ["campaign", id], queryFn: () => api<CampaignPage>("GET", `/campaigns/${id}`) });
  const q = useQuery({ queryKey: ["export", id], queryFn: () => api<ExportPage>("GET", `/campaigns/${id}/export`) });
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const x = q.data, d = c.data, who = first(d?.creator?.name), brand = d?.campaign.brand || "";
  useEffect(() => { if (x && !picked) setPicked(new Set(x.done ? x.done.exports : x.videos.map((v) => v.film.id))); }, [x, picked]);
  const go = useMutation({
    mutationFn: (ids: string[]) => api<ExportPage>("POST", `/campaigns/${id}/export`, { exports: ids }),
    onSuccess: (r, ids) => { qc.setQueryData(["export", id], r); qc.invalidateQueries(); download(ids); },
  });
  const when = (iso: string) => (isToday(iso) ? t("x.todayAt", { time: time(iso) }) : t("x.onDay", { day: dayMonth(iso) }));
  const title = d ? (d.campaign.name.includes(" · ") ? d.campaign.name.split(" · ").slice(1).join(" · ") : d.campaign.name) : "";
  const ids = x ? x.videos.filter((v) => picked?.has(v.film.id)).map((v) => v.film.id) : [];
  const done = x?.done;

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      {q.isPending || c.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : x && d && (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
            <div className="flex flex-col gap-2">
              <div className="body-s flex items-center gap-1 text-ink-muted"><Link to="/campaigns" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.campaigns")}</Link> / <Link to={`/campaigns/${id}`} className="text-ink-muted">{brand} · {title}</Link></div>
              <h1 className="display-l m-0">{done ? t("x.exported") : t("x.title")}</h1>
              <p className="body-s m-0 text-ink-muted">{done ? t("x.doneSub", { n: done.exports.length, when: when(done.at), brand }) : x.videos.length ? t("x.sub", { n: x.videos.length, brand }) : t("x.none")}</p>
            </div>
            <div className="flex flex-col gap-4" role="group" aria-label={t("x.title")}>
              {x.videos.map((v) => {
                const on = !!picked?.has(v.film.id), out = done?.exports.includes(v.film.id);
                return (
                  <label key={v.run} className="nd-card flex cursor-pointer items-center gap-4 p-4" style={{ boxShadow: on && !done ? "inset 0 0 0 2px var(--ink)" : undefined }}>
                    {!done && <input type="checkbox" className="h-5 w-5 flex-none accent-[var(--ink)]" checked={on} onChange={() => setPicked((p) => { const s = new Set(p); if (s.has(v.film.id)) s.delete(v.film.id); else s.add(v.film.id); return s; })} />}
                    <span className="relative block h-[160px] w-[90px] flex-none overflow-hidden bg-ink" style={shape}>{v.film.stills[0] && <img src={v.film.stills[0]} alt="" className="block h-full w-full object-cover" />}</span>
                    <span className="flex min-w-0 flex-1 flex-col gap-2">
                      <span className="title-s">{t("v.title", { key: v.key })}</span>
                      <span className="body-s text-ink-muted">{[v.n > 1 && `v${v.n}`, v.film.seconds && `${Math.round(v.film.seconds)} s · 9:16`, v.test && t("v.test"), done && !out && t("x.notExported")].filter(Boolean).join(" · ")}</span>
                      <span className="flex flex-wrap gap-2"><span className="nd-ai-label"><Sparkle weight="fill" />{t("v.madeWith", { name: who })}</span></span>
                    </span>
                    {out && <a className="nd-status nd-status--approved no-underline" href={`/exports/${v.film.id}?download`} onClick={(e) => e.stopPropagation()}><Check weight="bold" />{t("x.downloaded")}</a>}
                  </label>
                );
              })}
            </div>
            {done && !!x.log.length && (
              <div className="flex flex-col gap-3">
                <span className="title-s">{t("x.audit")}</span>
                <ol className="m-0 flex list-none flex-col gap-2 p-0">{[...x.log].reverse().map((l, i) => (
                  <li key={i} className="body-s grid gap-4" style={{ gridTemplateColumns: "120px 1fr" }}><span className="text-ink-muted">{isToday(l.at) ? time(l.at) : dayShort(l.at.slice(0, 10))}</span><span>{tc(l)}</span></li>))}</ol>
              </div>
            )}
          </section>
          <section className="flex min-w-0 flex-[1_1_480px] flex-col gap-6 border-l border-line bg-surface p-8">
            <span className="overline text-ink-muted">{t("x.carries")}</span>
            <dl className="body-s m-0 grid gap-x-8 gap-y-3" style={{ gridTemplateColumns: "max-content 1fr" }}>
              <dt className="text-ink-muted">{t("x.creator")}</dt><dd className="m-0">{t("x.creatorV", { name: d.creator?.name })}</dd>
              <dt className="text-ink-muted">{t("x.approvedBy")}</dt><dd className="m-0">{t("x.approvedByV")}</dd>
              {d.brief?.placement && <><dt className="text-ink-muted">{t("x.placement")}</dt><dd className="m-0">{d.brief.placement}</dd></>}
              <dt className="text-ink-muted">{t("x.labels")}</dt><dd className="m-0">{t("x.labelsV")}</dd>
            </dl>
            <div className="nd-alert nd-alert--info"><span className="nd-alert__icon"><ShieldCheck /></span><span className="nd-alert__text">{t("x.note")}</span></div>
            {go.isError && <span className="body-s text-changes" role="alert">{te(go.error)}</span>}
            <div className="mt-auto flex flex-wrap items-center justify-end gap-3">
              {done ? (<>
                <Link className="nd-btn nd-btn--ghost" to={`/campaigns/${id}`}>{t("x.back")}</Link>
                <button className="nd-btn nd-btn--outline" onClick={() => download(done.exports)}><DownloadSimple />{t("x.again")}</button>
                {x.videos.length > done.exports.length && <button className="nd-btn nd-btn--primary" onClick={() => { setPicked(new Set(x.videos.filter((v) => !done.exports.includes(v.film.id)).map((v) => v.film.id))); qc.setQueryData(["export", id], { ...x, done: null }); }}><DownloadSimple />{t("x.more")}</button>}
              </>) : (
                <button className="nd-btn nd-btn--primary nd-btn--block" disabled={!ids.length || go.isPending} onClick={() => go.mutate(ids)}>{go.isPending ? <Spinner /> : <DownloadSimple />}{t("x.download", { n: ids.length })}</button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
