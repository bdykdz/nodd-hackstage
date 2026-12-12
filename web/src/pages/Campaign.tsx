// 4.01 (the creator, picked) · 4.03 scripts being written · 4.04 script review · 4.08 all answered.
// Approve here, or open the editor for changes. No editing on this page.
import { Navigate, Link, useParams, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, Check, CheckCircle, Clock, NotePencil, PencilSimple, Sparkle, Warning } from "@phosphor-icons/react";
import { api, type CampaignPage as Data, type Review, type Script } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { ScriptText } from "../components/ScriptText";
import { Steps, BriefCard, ScriptCard } from "../components/Bits";
import { useT } from "../i18n";

export const first = (n?: string | null) => (n || "").split(" ")[0];

export function Campaign() {
  const { id = "" } = useParams(), qc = useQueryClient(), { t, te, dayShort } = useT();
  const [params, setParams] = useSearchParams();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({
    queryKey: ["campaign", id], queryFn: () => api<Data>("GET", `/campaigns/${id}`),
    refetchInterval: (x) => { const d = x.state.data; return d && (d.scripts?.status === "running" || ["pending", "running"].includes(d.check?.status || "") || d.scripts?.scripts.some((s) => s.status === "running" || s.latest?.card?.status === "running")) ? 2000 : false; },
  });
  const write = useMutation({ mutationFn: () => api("POST", `/campaigns/${id}/scripts`), onSuccess: () => qc.invalidateQueries() });
  const approve = useMutation({ mutationFn: (s: Script) => api("POST", `/campaigns/${id}/scripts/${s.conversation}/approve`, { treatment_id: s.latest!.id }), onSuccess: () => qc.invalidateQueries() });
  const d = q.data;
  if (d && !d.creator) return <Navigate to={`/campaigns/${id}/match`} replace />;
  const who = first(d?.creator?.name), brand = d?.campaign.brand || "";
  const sc = d?.scripts, ready = sc?.status === "ready" ? sc.scripts : [];
  const sel = ready.find((s) => s.key === params.get("script")) || ready.find((s) => !s.approved) || ready[0];
  const title = d ? (d.campaign.name.includes(" · ") ? d.campaign.name.split(" · ").slice(1).join(" · ") : d.campaign.name) : "";

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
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
                  <span className="caption text-ink-muted">{t("camp.usually")}</span>
                  {!!sc.scripts.length && (
                    <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
                      {sc.scripts.map((s) => (
                        <motion.div key={s.key} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="nd-card flex flex-col gap-1.5 p-4">
                          <span className="label">{t("camp.concept", { key: s.key })}</span><span className="body-s text-ink-muted">{s.differs}</span>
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
                        <span className="body-s truncate text-ink-muted">“{s.latest?.title}{s.latest?.line ? ` · ${s.latest.line}` : ""}”</span></span>
                      <ScriptStatus s={s} />
                    </button>
                  ))}
                  <div className="flex flex-wrap items-center justify-between gap-3 px-3 pt-3">
                    <span className="body-s max-w-[360px] text-ink-muted">{sc.answered === ready.length ? t("camp.allAnswered") : t("camp.answerAll", { n: ready.length })}</span>
                  </div>
                </>
              )}
            </Block>

            <Block label={t("camp.videos").toUpperCase()}>
              <div className="body-s px-3 py-2 text-ink-muted">{t("camp.videosNext")}</div>
            </Block>
          </section>

          <section className={`flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8 ${sel ? "border-l border-line bg-surface" : ""}`}>
            {sel && sel.latest ? (
              <AnimatePresence mode="wait">
                <motion.div key={sel.key + sel.latest.id} className="flex flex-1 flex-col gap-5" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="display-m m-0">{t("camp.script", { key: sel.key })}</h2>
                    <span className="caption text-ink-muted">v{sel.latest.n} · {sel.latest.source === "you" ? t("camp.editedByYou") : t("camp.writtenBy", { name: who })}</span>
                  </div>
                  {sel.differs && <p className="body-s m-0 text-ink-muted"><Sparkle weight="fill" className="mr-1.5 inline text-accent" />{sel.differs}</p>}
                  <ScriptCard card={sel.latest.card} part="top" />
                  <div className="flex flex-wrap gap-6">
                    {d.creator?.photo && <div className="flex flex-[0_0_160px] flex-col gap-2">
                      <img src={d.creator.photo} alt="" className="block h-[213px] w-[160px] object-cover" style={{ objectPosition: "center 30%", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" }} />
                      <span className="caption text-ink-muted">{t("camp.twin", { name: d.creator.name })}</span></div>}
                    <div className="max-h-[56vh] min-w-0 flex-[1_1_280px] overflow-y-auto pr-2"><ScriptText text={sel.latest.text} /></div>
                  </div>
                  <ScriptCard card={sel.latest.card} part="bottom" />
                  <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-line pt-5">
                    <span className="body-s flex-[1_1_220px] text-ink-muted">{t("camp.inEditor")}</span>
                    <Link className="nd-btn nd-btn--outline" to={`/campaigns/${id}/scripts/${sel.conversation}`}><PencilSimple />{t("camp.openEditor")}</Link>
                    {sel.approved?.id === sel.latest.id ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("camp.approvedV", { n: sel.approved.n })}</span> : (
                      <button className="nd-btn nd-btn--primary" disabled={approve.isPending || sel.status === "running"} onClick={() => approve.mutate(sel)}>{approve.isPending ? <Spinner /> : <Check />}{sel.approved ? t("camp.approveV", { n: sel.latest.n }) : t("camp.approve")}</button>
                    )}
                  </div>
                  {approve.isError && <span className="body-s text-changes" role="alert">{te(approve.error)}</span>}
                </motion.div>
              </AnimatePresence>
            ) : d.brief && <BriefCard brief={d.brief} />}
          </section>
        </div>
      )}
    </div>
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

export function ScriptStatus({ s }: { s: Script }) {
  const { t } = useT();
  if (s.status === "running") return <span className="nd-status nd-status--waiting"><Spinner />{t("camp.working")}</span>;
  if (s.approved && s.latest && s.approved.id === s.latest.id) return <span className="nd-status nd-status--approved"><Check weight="bold" />{t("camp.approved")}</span>;
  if (s.approved) return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("camp.toReviewV", { n: s.latest?.n })}</span>;
  return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("status.review")}</span>;
}
