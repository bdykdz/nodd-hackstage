// 4.05 your request, draft ready · 4.07 Nodd can't do as asked (it says why in the chat and writes the closest version).
// The item and its versions on the left, the chat with Nodd on the right. Every change is a new version; none is overwritten.
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowUp, Check, CheckCircle, PencilSimple, X } from "@phosphor-icons/react";
import { api, type CampaignPage, type Review, type ScriptEdit } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { ScriptText } from "../components/ScriptText";
import { Markdown } from "../components/Markdown";
import { first } from "./Campaign";
import { ScriptCard } from "../components/Bits";
import { useT } from "../i18n";
import { CreatorScript } from "../components/CreatorScript";

export function ScriptEditor() {
  const { id = "", conv = "" } = useParams(), qc = useQueryClient(), { t, te, time, isToday, dayMonth } = useT();
  const when = (s: string) => `${isToday(s) ? t("ed.today") : dayMonth(s)} ${time(s)}`;
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const camp = useQuery({ queryKey: ["campaign", id], queryFn: () => api<CampaignPage>("GET", `/campaigns/${id}`) });
  const q = useQuery({ queryKey: ["script", id, conv], queryFn: () => api<ScriptEdit>("GET", `/campaigns/${id}/scripts/${conv}`),
    refetchInterval: (x) => (x.state.data?.status === "running" || x.state.data?.versions.some((y) => y.card?.status === "running") ? 2000 : false) });
  const d = q.data;
  const [pick, setPick] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const lastCount = useRef(0);
  useEffect(() => { // a new version arrives: show it
    const n = d?.versions.length || 0;
    if (n > lastCount.current && lastCount.current) setPick(null);
    lastCount.current = n;
  }, [d?.versions.length]);
  const v = d?.versions.find((x) => x.id === pick) || d?.versions.at(-1);
  const done = () => { qc.invalidateQueries({ queryKey: ["script", id, conv] }); qc.invalidateQueries({ queryKey: ["campaign", id] }); qc.invalidateQueries({ queryKey: ["review"] }); };
  const approve = useMutation({ mutationFn: () => api("POST", `/campaigns/${id}/scripts/${conv}/approve`, { treatment_id: v!.id }), onSuccess: done });
  const change = useMutation({ mutationFn: (text: string) => api("POST", `/campaigns/${id}/scripts/${conv}/change`, { treatment_id: v?.id, text }), onSuccess: () => { setMsg(""); done(); } });
  const edit = useMutation({ mutationFn: (text: string) => api("POST", `/campaigns/${id}/scripts/${conv}/edit`, { parent_id: v!.id, text }), onSuccess: () => { setEditing(null); setPick(null); done(); } });
  const chatEnd = useRef<HTMLDivElement>(null);
  useEffect(() => { chatEnd.current?.scrollIntoView({ block: "end" }); }, [d?.chat.length, d?.status]);

  const who = first(camp.data?.creator?.name), brand = camp.data?.campaign.brand || "";
  const working = d?.status === "running";
  const isApproved = d?.approved && v && d.approved.id === v.id;
  const latest = d?.versions.at(-1);
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : d && v && (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_620px] flex-col gap-5 p-8">
            <div className="body-s flex items-center gap-1 text-ink-muted">
              <Link to={`/campaigns/${id}?script=${d.key}`} className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.campaigns")}</Link> / {camp.data?.campaign.name} / {t("camp.script", { key: d.key })}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="display-l m-0">{t("camp.script", { key: d.key })}</h1>
              {d.approved ? <span className="nd-status nd-status--approved"><Check weight="bold" />{t("camp.approvedV", { n: d.approved.n })}</span> : <span className="nd-status nd-status--waiting">{t("status.review")}</span>}
              <span className="caption ml-auto text-ink-muted">{t("ed.editor")}</span>
            </div>
            <CreatorScript id={id} conv={conv} viewing={{ id: v.id, n: v.n }} working={!!working} allApproved={!!camp.data?.scripts?.scripts.filter((x) => x.conversation).every((x) => x.approved)} />
            <div className="flex flex-col gap-2">
              <span className="overline text-ink-muted">{t("ed.versions").toUpperCase()}</span>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label={t("ed.versions")}>
                {d.versions.map((x) => (
                  <button key={x.id} role="tab" aria-selected={x.id === v.id} onClick={() => { setPick(x.id); setEditing(null); }}
                    className="flex flex-col items-start gap-0.5 rounded-m px-3.5 py-2 text-left transition-colors"
                    style={{ background: x.id === v.id ? "var(--surface)" : "transparent", boxShadow: x.id === v.id ? "inset 0 0 0 2px var(--ink)" : "inset 0 0 0 1.5px var(--line-control)" }}>
                    <span className="label">v{x.n}</span>
                    <span className="caption text-ink-muted">{d.approved?.id === x.id ? t("ed.approvedByYou") : x.id === latest?.id && d.versions.length > 1 && x.source === "nodd" && d.chat.length ? t("ed.draft") : `${x.source === "you" ? t("ed.you") : "Nodd"} · ${when(x.at)}`}</span>
                  </button>
                ))}
                {working && <span className="caption flex items-center gap-2 px-3 text-ink-muted"><Spinner />{t("ed.writingNew")}</span>}
              </div>
            </div>
            <AnimatePresence mode="wait">
              <motion.div key={v.id + (editing != null ? "e" : "")} className="nd-card min-h-[300px] flex-1 p-6" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                <div className="overline pb-3 text-ink-muted">V{v.n} · {(who ? t("camp.twin", { name: who }) : t("ed.theScript")).toUpperCase()}</div>
                {editing != null ? (
                  <textarea className="nd-input w-full" style={{ minHeight: 420, font: "400 16px/1.55 var(--font-sans)", padding: 16 }} value={editing} onChange={(e) => setEditing(e.target.value)} aria-label={t("ed.editV", { n: v.n })} autoFocus />
                ) : <div className="flex flex-col gap-5"><ScriptCard card={v.card} part="top" /><ScriptText text={v.text ?? ""} /><ScriptCard card={v.card} part="bottom" /></div>}
              </motion.div>
            </AnimatePresence>
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
              {editing != null ? (
                <>
                  <span className="body-s flex-[1_1_220px] text-ink-muted">{t("ed.saving", { next: (latest?.n || 0) + 1, n: v.n })}</span>
                  {edit.isError && <span className="body-s w-full text-changes" role="alert">{te(edit.error)}</span>}
                  <button className="nd-btn nd-btn--ghost" onClick={() => setEditing(null)}><X />{t("common.cancel")}</button>
                  <button className="nd-btn nd-btn--primary" disabled={edit.isPending || editing === v.text} onClick={() => edit.mutate(editing)}>{edit.isPending ? <Spinner /> : <Check />}{t("ed.saveAs", { n: (latest?.n || 0) + 1 })}</button>
                </>
              ) : (
                <>
                  <span className="body-s flex-[1_1_220px] text-ink-muted">{isApproved ? t("ed.isApproved", { n: v.n }) : `${t("ed.approving", { n: v.n })}${d.approved ? " " + t("ed.stays", { n: d.approved.n }) : ""}`}</span>
                  {approve.isError && <span className="body-s w-full text-changes" role="alert">{te(approve.error)}</span>}
                  <button className="nd-btn nd-btn--outline" onClick={() => setEditing(v.text)} disabled={working}><PencilSimple />{t("ed.editText")}</button>
                  {isApproved ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("camp.approved")}</span>
                    : <button className="nd-btn nd-btn--primary" disabled={approve.isPending || working} onClick={() => approve.mutate()}>{approve.isPending ? <Spinner /> : <Check />}{t("camp.approveV", { n: v.n })}</button>}
                </>
              )}
            </div>
          </section>

          <aside className="sticky top-0 flex max-h-[calc(100vh-64px)] min-w-0 flex-[1_1_380px] flex-col self-start border-l border-line bg-surface" style={{ height: "calc(100vh - 64px)" }} aria-label={t("ed.chat")}>
            <div className="label border-b border-line px-6 py-4">{t("ed.chat")}</div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              {!d.chat.length && !working && <p className="body-s m-0 text-ink-muted">{t("ed.intro", { n: v.n, brand, name: who })}</p>}
              {d.chat.map((m, i) => (
                <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={m.who === "you" ? "flex flex-col gap-1 self-end" : "flex flex-col gap-1"}>
                  <span className="overline text-ink-muted">{m.who === "you" ? `${(m.on ? t("ed.askedOn", { n: m.on }) : t("ed.asked")).toUpperCase()} · ${when(m.at).toUpperCase()}` : "NODD"}</span>
                  {m.text && (m.who === "you" ? <div className="body max-w-[460px] whitespace-pre-wrap rounded-m bg-surface-dark px-4 py-3 text-ink-inverse">{m.text}</div>
                    : <div className="max-w-[460px] rounded-m bg-surface-sunk px-4 py-3"><Markdown text={m.text} compact /></div>)}
                  {m.questions && <div className="flex max-w-[460px] flex-col gap-1.5 rounded-m bg-accent-soft px-4 py-3"><strong className="label">{t("ed.asks")}</strong><Markdown text={m.questions} compact /></div>}
                  {m.version && <button className="nd-btn nd-btn--soft self-start" onClick={() => { const x = d.versions.find((y) => y.n === m.version); if (x) setPick(x.id); }}>{t("ed.see", { n: m.version })}</button>}
                </motion.div>
              ))}
              {working && <div className="body-s flex items-center gap-2 text-ink-muted"><Spinner />{t("ed.working")}</div>}
              <div ref={chatEnd} />
            </div>
            <form className="flex items-end gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) change.mutate(msg); }}>
              <label className="sr-only" htmlFor="ask">{t("ed.tell")}</label>
              <textarea id="ask" rows={2} className="nd-input flex-1 resize-none" placeholder={d.status === "questions" ? t("ed.answer") : t("ed.tell")} value={msg} disabled={working}
                onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (msg.trim()) change.mutate(msg); } }} />
              <button type="submit" className="nd-btn nd-btn--primary nd-btn--icon" aria-label={t("ed.send")} disabled={!msg.trim() || working || change.isPending}>{change.isPending ? <Spinner /> : <ArrowUp weight="bold" />}</button>
            </form>
            {change.isError && <p className="body-s m-0 px-4 pb-3 text-changes" role="alert">{te(change.error)}</p>}
          </aside>
        </div>
      )}
    </div>
  );
}
