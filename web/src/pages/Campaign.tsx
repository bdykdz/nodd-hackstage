// 4.01 (the creator, picked) · 4.03 scripts being written · 4.04 script review · 4.08 all answered.
// Approve here, or open the editor for changes. No editing on this page.
import { Navigate, Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Check, CheckCircle, Clock, DownloadSimple, NotePencil, PaperPlaneTilt, PencilSimple, Sparkle, Warning } from "@phosphor-icons/react";
import { useState } from "react";
import { api, type Asset, type CampaignBrand, type CampaignPage as Data, type ExportPage, type Review, type Role, type Script } from "../api";
import { Lightbox, Thumb, Uploader, fileChips } from "../components/Assets";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { Steps, BriefCard, ProgressLine } from "../components/Bits";
import { ScriptPanel } from "../components/ScriptPanel";
import { Inline, plain } from "../components/Markdown";
import { VideoPanel, useVideoState } from "../components/VideoPanel";
import { CreatorScript, useCreatorStatus, type SentScript } from "../components/CreatorScript";
import { useT } from "../i18n";

export const first = (n?: string | null) => (n || "").split(" ")[0];

export function Campaign() {
  const { id = "" } = useParams(), qc = useQueryClient(), { t, te, dayShort } = useT();
  const [params, setParams] = useSearchParams();
  const vstate = useVideoState();
  const [open, setOpen] = useState<Asset | null>(null);
  const label = useMutation({ mutationFn: ({ a, role }: { a: Asset; role: Role }) => api("PATCH", `/campaigns/${id}/files/${a.id}`, { role }), onSuccess: () => qc.invalidateQueries({ queryKey: ["campaign", id] }) });
  const drop = useMutation({ mutationFn: (a: Asset) => api("DELETE", `/campaigns/${id}/files/${a.id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["campaign", id] }) });
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({
    queryKey: ["campaign", id], queryFn: () => api<Data>("GET", `/campaigns/${id}`),
    refetchInterval: (x) => { const d = x.state.data; return d && (d.scripts?.status === "running" || ["pending", "running"].includes(d.check?.status || "") || d.scripts?.scripts.some((s) => s.status === "running" || s.latest?.card?.status === "running")) ? 2000
      : d?.videos?.some((v) => v.waiting || (v.latest && !v.latest.film && !v.latest.stop)) ? 4000 : false; },
  });
  const write = useMutation({ mutationFn: () => api("POST", `/campaigns/${id}/scripts`), onSuccess: () => qc.invalidateQueries() });
  const reject = useMutation({ mutationFn: (s: Script) => api("POST", `/campaigns/${id}/scripts/${s.conversation}/reject`, {}), onSuccess: () => qc.invalidateQueries() });
  const approve = useMutation({ mutationFn: (s: Script) => api("POST", `/campaigns/${id}/scripts/${s.conversation}/approve`, { treatment_id: s.latest!.id }), onSuccess: () => qc.invalidateQueries() });
  const d = q.data;
  const cst = useCreatorStatus(id); // a creator who uses the app gets the approved scripts in one send (4.08); her approval makes each video
  const unsent = (d?.scripts?.scripts || []).filter((s) => s.conversation && s.approved && cst.data?.scripts.find((x) => x.conversation === s.conversation)?.treatment_id !== s.approved.id).length;
  if (d && !d.creator) return <Navigate to={`/campaigns/${id}/match`} replace />;
  const who = first(d?.creator?.name), brand = d?.campaign.brand || "";
  const sc = d?.scripts, ready = sc?.status === "ready" ? sc.scripts : [];
  const videos = d?.videos || [], exported = new Set(d?.exported || []);
  const vsel = videos.find((v) => v.key === params.get("video"));
  const sel = vsel ? undefined : ready.find((s) => s.key === params.get("script")) || ready.find((s) => !s.approved) || (videos.some((v) => v.latest || v.waiting) ? undefined : ready[0]);
  const vshow = vsel || (!sel ? videos.find((v) => v.latest?.stop || (v.latest?.film && !v.latest.approved)) || videos.find((v) => v.waiting || (v.latest && !v.latest.film)) : undefined);
  const approvedVideos = videos.filter((v) => v.latest?.approved).length;
  const isDone = d?.campaign.stage === "Done";
  const title = d ? (d.campaign.name.includes(" · ") ? d.campaign.name.split(" · ").slice(1).join(" · ") : d.campaign.name) : "";

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <Lightbox a={open} onClose={() => setOpen(null)} onRole={d?.brand && !d.brand.done ? (a, role) => { label.mutate({ a, role }); setOpen({ ...a, role }); } : undefined}
        onRemove={d?.brand && !d.brand.done ? (a) => drop.mutate(a) : undefined} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : d && (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
            <div className="flex flex-col gap-2">
              <div className="body-s flex items-center gap-1 text-ink-muted"><Link to="/campaigns" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.campaigns")}</Link> / {brand}</div>
              <h1 className="display-l m-0">{title}</h1>
              <div className="flex items-center gap-3">
                {d.creator?.photo && <img src={d.creator.photo} alt="" className="h-8 w-8 flex-none rounded-full object-cover" style={{ objectPosition: "center 22%" }} />}
                <span className="body-s text-ink-muted">{[d.creator?.name, d.brief?.due && t("due.on", { date: dayShort(d.brief.due) }), d.brief?.placement].filter(Boolean).join(" · ")}</span>
              </div>
            </div>

            <Block label={t("camp.creator").toUpperCase()}>
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="body-s">{t("camp.pickedBy", { name: d.creator?.name })}</span>
                <span className="nd-status nd-status--approved"><Check weight="bold" />{t("camp.picked")}</span>
              </div>
            </Block>

            {d.brand && <BrandBlock id={id} brand={d.brand} onOpen={setOpen} />}

            <Block label={t("camp.scripts").toUpperCase()} right={ready.length ? t("st.answered", { done: sc!.answered, n: ready.length }) : ""}>
              {!sc ? (
                d.check?.status === "stopped" ? (
                  <div className="nd-alert" role="alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>{t("camp.checkStopped")}</strong> {(d.check.stops || []).map((s) => `${s.rule}: ${s.why}`).join(" ")}</span></div>
                ) : ["pending", "running"].includes(d.check?.status || "") ? (
                  <div className="body-s flex items-center gap-2 px-3 py-2 text-ink-muted"><Spinner />{t("camp.checking", { name: who })}</div>
                ) : d.check?.status === "failed" ? (
                  <div className="nd-alert" role="alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>{t("camp.checkFailed")}</strong></span></div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                    <span className="body-s max-w-[340px] text-ink-muted">{t("camp.writeSub", { name: who })}</span>
                    <button className="nd-btn nd-btn--primary" disabled={write.isPending} onClick={() => write.mutate()}>{write.isPending ? <Spinner /> : <NotePencil />}{t("camp.write")}</button>
                    {write.isError && <span className="body-s w-full text-changes" role="alert">{te(write.error)}</span>}
                  </div>
                )
              ) : sc.status === "running" ? (
                <div className="flex flex-col gap-4 px-3 py-2">
                  <span className="label">{t("camp.writing", { name: who })}</span>
                  <Steps steps={sc.steps} />
                  <ProgressLine p={sc.progress} live={sc.liveCode} />
                  {!!sc.scripts.length && (
                    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
                      {sc.scripts.map((s) => (
                        <motion.div key={s.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="nd-card flex flex-col gap-1.5 p-4">
                          <span className="label">{t("camp.concept", { key: s.key })}</span><span className="body-s text-ink-muted"><Inline text={s.differs} /></span>
                        </motion.div>
                      ))}
                    </div>
                  )}
                </div>
              ) : sc.status === "failed" ? (
                <div className="nd-alert" role="alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>{t("st.scriptsStopped")}.</strong> {sc.error}</span>
                  <span className="nd-alert__actions"><button className="nd-btn nd-btn--outline" disabled={write.isPending} onClick={() => write.mutate()}>{write.isPending ? <Spinner /> : <NotePencil />}{t("camp.writeAgain")}</button></span></div>
              ) : (
                <>
                  {ready.map((s) => (
                    <button key={s.key} type="button" onClick={() => setParams({ script: s.key }, { replace: true })} aria-current={s === sel ? "true" : undefined}
                      className="grid items-center gap-3 p-3 text-left transition-colors hover:bg-surface"
                      style={{ gridTemplateColumns: "40px minmax(0,1fr) auto", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)",
                        background: s === sel ? "var(--surface)" : "transparent", boxShadow: s === sel ? "var(--shadow-hairline)" : "none" }}>
                      {d.creator?.photo ? <img src={d.creator.photo} alt="" className="block h-[52px] w-10 object-cover" style={{ objectPosition: "center 30%", borderRadius: "8px 8px 8px 3px" }} /> : <span />}
                      <span className="flex min-w-0 flex-col gap-0.5"><span className="label">{t("camp.script", { key: s.key })}</span>
                        <span className="body-s truncate text-ink-muted">“{plain(s.latest?.title || "")}{s.latest?.line ? ` · ${plain(s.latest.line)}` : ""}”</span></span>
                      <ScriptStatus s={s} her={cst.data?.app ? cst.data.scripts.find((x) => x.conversation === s.conversation) : undefined} who={cst.data?.name} />
                    </button>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-3 px-3 pt-3">
                    <span className="body-s max-w-[360px] text-ink-muted">{cst.data?.app
                      ? unsent ? t("camp.sendNow", { name: cst.data.name }) : (cst.data.scripts || []).length ? t("camp.sentAll", { name: cst.data.name }) : t("camp.answerThenSend", { name: cst.data.name })
                      : sc.answered === ready.length ? t("camp.allAnswered") : t("camp.answerAll", { n: ready.length })}</span>
                    {cst.data?.app && (unsent > 0 || (cst.data.scripts || []).length > 0) && (
                      <Link className={`nd-btn ${unsent ? "nd-btn--primary" : "nd-btn--outline"} h-10`} to={`/campaigns/${id}/scripts`}><PaperPlaneTilt />{unsent ? t("camp.sendTo", { name: cst.data.name }) : t("camp.seeSent")}</Link>
                    )}
                  </div>
                </>
              )}
            </Block>

            <Block label={t("camp.videos").toUpperCase()} right={approvedVideos ? t("v.nApproved", { n: approvedVideos, of: videos.length }) : ""}>
              {!videos.some((v) => v.scriptApproved || v.latest || v.waiting) ? <div className="body-s px-3 py-2 text-ink-muted">{t("camp.videosNext")}</div> : videos.map((v) => {
                const st = vstate(v, exported), on = v === vshow;
                return (
                  <button key={v.key} type="button" onClick={() => setParams({ video: v.key }, { replace: true })} aria-current={on ? "true" : undefined}
                    className="grid items-center gap-3 p-3 text-left transition-colors hover:bg-surface"
                    style={{ gridTemplateColumns: "40px minmax(0,1fr) auto", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)",
                      background: on ? "var(--surface)" : "transparent", boxShadow: on ? "var(--shadow-hairline)" : "none" }}>
                    {v.latest?.film?.stills[0] || d.creator?.photo ? <img src={v.latest?.film?.stills[0] || d.creator!.photo!} alt="" className={`block h-[71px] w-10 object-cover ${v.latest?.film ? "" : "opacity-60"}`} style={{ objectPosition: "center 30%", borderRadius: "8px 8px 8px 3px" }} /> : <span />}
                    <span className="flex min-w-0 flex-col gap-0.5"><span className="label">{t("v.title", { key: v.key })}</span><span className="body-s truncate text-ink-muted">{cst.data?.app && v.scriptApproved && !v.latest && !v.waiting ? t("camp.videoOnHerYes", { name: cst.data.name }) : st.line}</span></span>
                    {st.chip ? <span className={`nd-status nd-status--${st.chip}`}>{st.chip === "approved" ? <Check weight="bold" /> : st.chip === "changes" ? <Warning weight="bold" /> : <Clock weight="bold" />}{st.label}</span> : <span />}
                  </button>
                );
              })}
            </Block>

            {(approvedVideos > 0 || isDone) && (
              <Block label={t("camp.export").toUpperCase()}>
                <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
                  <span className="body-s">{isDone ? t("v.exportedLine", { n: d.exported?.length || 0, of: approvedVideos }) : t("v.readyToExport", { n: approvedVideos })}</span>
                  {isDone ? <span className="nd-status nd-status--approved"><Check weight="bold" />{t("v.chip.done")}</span>
                    : <Link className="nd-btn nd-btn--primary" to={`/campaigns/${id}/export`}><DownloadSimple />{t("v.toExport")}</Link>}
                </div>
              </Block>
            )}
          </section>

          <section className={`flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8 ${sel || vshow || isDone ? "border-l border-line bg-surface" : ""}`}>
            {vshow ? <VideoPanel key={vshow.key} cid={id} row={vshow} who={who} photo={d.creator?.photo || null} cap={d.cap} />
            : isDone && !sel ? <DonePanel id={id} />
            : sel && sel.latest ? (
              <>{cst.data?.app && !sel.rejected && <CreatorScript id={id} conv={sel.conversation!} viewing={{ id: sel.latest.id, n: sel.latest.n }} working={sel.status === "running"} allApproved={!!sel.approved} />}
              <ScriptPanel key={sel.key + sel.latest.id} cid={id} s={sel} creator={d.creator} decorate={d.brand ? fileChips(d.brand.files, setOpen) : undefined} approving={approve.isPending} onApprove={() => approve.mutate(sel)} rejecting={reject.isPending} onReject={() => reject.mutate(sel)} error={approve.isError ? te(approve.error) : reject.isError ? te(reject.error) : undefined} /></>
            ) : d.brief && <BriefCard brief={d.brief} />}
          </section>
        </div>
      )}
    </div>
  );
}

/** 5.10: the campaign is done (the agency downloaded its videos); sending them to the brand happens outside Nodd. */
function DonePanel({ id }: { id: string }) {
  const { t, time, dayMonth, isToday } = useT();
  const q = useQuery({ queryKey: ["export", id], queryFn: () => api<ExportPage>("GET", `/campaigns/${id}/export`) });
  const x = q.data;
  if (!x?.done) return <div aria-busy="true" />;
  const out = x.videos.filter((v) => x.done!.exports.includes(v.film.id)), at = x.done.at;
  return (
    <div className="flex flex-1 flex-col gap-6">
      <span className="overline text-ink-muted">{t("v.doneOver")}</span>
      <h2 className="display-m m-0">{t("v.doneTitle", { n: x.videos.length, m: out.length })}</h2>
      <div className="flex flex-wrap gap-4">{out.map((v) => (
        <div key={v.run} className="relative h-[267px] w-[150px] overflow-hidden bg-ink" style={{ borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" }}>
          {v.film.stills[0] && <img src={v.film.stills[0]} alt={t("v.title", { key: v.key })} className="block h-full w-full object-cover" />}
          <span className="nd-ai-label absolute left-2.5 top-2.5"><Sparkle weight="fill" />{t("v.aiTwin")}</span>
        </div>))}</div>
      <dl className="body-s m-0 grid gap-x-8 gap-y-2" style={{ gridTemplateColumns: "max-content 1fr" }}>
        <dt className="text-ink-muted">{t("v.exported")}</dt><dd className="m-0">{isToday(at) ? t("v.todayAt", { time: time(at) }) : dayMonth(at)}</dd>
        <dt className="text-ink-muted">{t("v.sentTo")}</dt><dd className="m-0">{t("v.outside")}</dd>
        <dt className="text-ink-muted">{t("v.audit")}</dt><dd className="m-0">{t("v.decisions", { n: x.log.length })}</dd>
      </dl>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3">
        <Link className="nd-btn nd-btn--ghost" to={`/campaigns/${id}/export`}>{t("v.openAudit")}</Link>
        {out.length < x.videos.length && <Link className="nd-btn nd-btn--outline" to={`/campaigns/${id}/export`}><DownloadSimple />{t("v.exportMore")}</Link>}
      </div>
    </div>
  );
}

/** The campaign's brand: its name and logo, every asset as a small picture (opens full size), and adding more. */
function BrandBlock({ id, brand, onOpen }: { id: string; brand: CampaignBrand; onOpen: (a: Asset) => void }) {
  const { t, te } = useT(), qc = useQueryClient();
  const add = useMutation({ mutationFn: async (files: { name: string; dataUrl: string; role: Role }[]) => { for (const f of files) await api("POST", `/campaigns/${id}/assets`, f); },
    onSettled: () => qc.invalidateQueries({ queryKey: ["campaign", id] }) });
  return (
    <Block label={t("camp.brand").toUpperCase()} right={brand.files.length ? t("asset.n", { n: brand.files.length }) : ""}>
      <div className="flex flex-col gap-3 px-3 py-2">
        <div className="flex items-center gap-3">
          {brand.logo ? <img src={brand.logo} alt="" className="h-10 w-10 flex-none rounded-full bg-surface object-contain p-1" style={{ boxShadow: "var(--shadow-hairline)" }} />
            : <span className="nd-avatar flex-none">{brand.name[0]}</span>}
          <span className="label min-w-0 flex-1 truncate">{brand.name}</span>
          <Link to={`/brands/${brand.id}`} className="body-s font-semibold text-ink-muted">{t("camp.brandPage")}</Link>
        </div>
        {brand.files.length ? (
          <div className="flex flex-wrap gap-2.5">
            {brand.files.map((f) => (
              <div key={f.id} className="flex w-14 flex-col items-center gap-1">
                <Thumb a={f} onOpen={onOpen} />
                <span className="caption w-full truncate text-center text-ink-muted">{f.role ? t(`role.short.${f.role}`) : t("asset.unlabelled")}</span>
              </div>
            ))}
          </div>
        ) : <span className="body-s text-ink-muted">{t("camp.noAssets")}</span>}
        {!brand.done && <Uploader compact busy={add.isPending} onAdd={(fs) => add.mutateAsync(fs)} />}
        {add.isError && <span className="body-s text-changes" role="alert">{te(add.error)}</span>}
      </div>
    </Block>
  );
}

function Block({ label, right = "", children }: { label: string; right?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between"><div className="overline text-ink-muted">{label}</div><div className="caption text-ink-muted">{right}</div></div>
      {children}
    </div>
  );
}

export function ScriptStatus({ s, her, who }: { s: Script; her?: SentScript; who?: string }) {
  const { t } = useT();
  if (her && s.approved && her.treatment_id === s.approved.id && !s.rejected) { // sent to a creator who uses the app: her answer is what counts now
    if (!her.answer) return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("camp.waitHer", { name: who })}</span>;
    if (her.answer.answer === "changes") return <span className="nd-status nd-status--changes"><Warning weight="bold" />{t("camp.herChanges", { name: who })}</span>;
    return <span className="nd-status nd-status--approved"><Check weight="bold" />{t("camp.herApproved", { name: who })}</span>;
  }
  if (s.status === "running") return <span className="nd-status nd-status--waiting"><Spinner />{t("camp.working")}</span>;
  if (s.rejected) return <span className="nd-status nd-status--changes"><Warning weight="bold" />{t("camp.rejected")}</span>;
  if (s.approved && s.latest && s.approved.id === s.latest.id) return <span className="nd-status nd-status--approved"><Check weight="bold" />{t("camp.approved")}</span>;
  if (s.approved) return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("camp.toReviewV", { n: s.latest?.n })}</span>;
  return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("status.review")}</span>;
}
