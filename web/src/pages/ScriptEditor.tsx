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
import { first } from "./Campaign";

const when = (s: string) => {
  const d = new Date(s), today = new Date().toDateString() === d.toDateString();
  return `${today ? "today" : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
};

export function ScriptEditor() {
  const { id = "", conv = "" } = useParams(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const camp = useQuery({ queryKey: ["campaign", id], queryFn: () => api<CampaignPage>("GET", `/campaigns/${id}`) });
  const q = useQuery({ queryKey: ["script", id, conv], queryFn: () => api<ScriptEdit>("GET", `/campaigns/${id}/scripts/${conv}`),
    refetchInterval: (x) => (x.state.data?.status === "running" ? 2000 : false) });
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
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{(q.error as Error).message}</p></main> : d && v && (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_620px] flex-col gap-5 p-8">
            <div className="body-s flex items-center gap-1 text-ink-muted">
              <Link to={`/campaigns/${id}?script=${d.key}`} className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />Campaigns</Link> / {camp.data?.campaign.name} / Script {d.key}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="display-l m-0">Script {d.key}</h1>
              {d.approved ? <span className="nd-status nd-status--approved"><Check weight="bold" />Approved v{d.approved.n}</span> : <span className="nd-status nd-status--waiting">Your review</span>}
              <span className="caption ml-auto text-ink-muted">Editor</span>
            </div>
            <div className="flex flex-col gap-2">
              <span className="overline text-ink-muted">VERSIONS</span>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Versions">
                {d.versions.map((x) => (
                  <button key={x.id} role="tab" aria-selected={x.id === v.id} onClick={() => { setPick(x.id); setEditing(null); }}
                    className="flex flex-col items-start gap-0.5 rounded-m px-3.5 py-2 text-left transition-colors"
                    style={{ background: x.id === v.id ? "var(--surface)" : "transparent", boxShadow: x.id === v.id ? "inset 0 0 0 2px var(--ink)" : "inset 0 0 0 1.5px var(--line-control)" }}>
                    <span className="label">v{x.n}</span>
                    <span className="caption text-ink-muted">{d.approved?.id === x.id ? "Approved by you" : x.id === latest?.id && d.versions.length > 1 && x.source === "nodd" && d.chat.length ? "Draft · your request" : `${x.source === "you" ? "You" : "Nodd"} · ${when(x.at)}`}</span>
                  </button>
                ))}
                {working && <span className="caption flex items-center gap-2 px-3 text-ink-muted"><Spinner />Nodd is writing a new version…</span>}
              </div>
            </div>
            <AnimatePresence mode="wait">
              <motion.div key={v.id + (editing != null ? "e" : "")} className="nd-card min-h-[300px] flex-1 p-6" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }}>
                <div className="overline pb-3 text-ink-muted">V{v.n} · {who ? `${who.toUpperCase()}'S TWIN` : "THE SCRIPT"}</div>
                {editing != null ? (
                  <textarea className="nd-input w-full" style={{ minHeight: 420, font: "400 16px/1.55 var(--font-sans)", padding: 16 }} value={editing} onChange={(e) => setEditing(e.target.value)} aria-label={`Edit v${v.n}`} autoFocus />
                ) : <ScriptText text={v.text} />}
              </motion.div>
            </AnimatePresence>
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
              {editing != null ? (
                <>
                  <span className="body-s flex-[1_1_220px] text-ink-muted">Saving makes your text v{(latest?.n || 0) + 1}. v{v.n} stays in the history.</span>
                  {edit.isError && <span className="body-s w-full text-changes" role="alert">{(edit.error as Error).message}</span>}
                  <button className="nd-btn nd-btn--ghost" onClick={() => setEditing(null)}><X />Cancel</button>
                  <button className="nd-btn nd-btn--primary" disabled={edit.isPending || editing === v.text} onClick={() => edit.mutate(editing)}>{edit.isPending ? <Spinner /> : <Check />}Save as v{(latest?.n || 0) + 1}</button>
                </>
              ) : (
                <>
                  <span className="body-s flex-[1_1_220px] text-ink-muted">{isApproved ? `v${v.n} is approved. Earlier versions stay in the history.` : `Approving v${v.n} makes it this script's answer. ${d.approved ? `v${d.approved.n} stays in the history.` : ""}`}</span>
                  {approve.isError && <span className="body-s w-full text-changes" role="alert">{(approve.error as Error).message}</span>}
                  <button className="nd-btn nd-btn--outline" onClick={() => setEditing(v.text)} disabled={working}><PencilSimple />Edit text</button>
                  {isApproved ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />Approved</span>
                    : <button className="nd-btn nd-btn--primary" disabled={approve.isPending || working} onClick={() => approve.mutate()}>{approve.isPending ? <Spinner /> : <Check />}Approve v{v.n}</button>}
                </>
              )}
            </div>
          </section>

          <aside className="sticky top-0 flex max-h-[calc(100vh-64px)] min-w-0 flex-[1_1_380px] flex-col self-start border-l border-line bg-surface" style={{ height: "calc(100vh - 64px)" }} aria-label="Changes with Nodd">
            <div className="label border-b border-line px-6 py-4">Changes with Nodd</div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
              {!d.chat.length && !working && <p className="body-s m-0 text-ink-muted">Tell Nodd what to change in v{v.n}. It writes a new version and says what it changed. If a change would break {brand ? `${brand}'s` : "the brand's"} rules or {who ? `${who}'s` : "the creator's"}, it says so and writes the closest version it can.</p>}
              {d.chat.map((m, i) => (
                <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className={m.who === "you" ? "flex flex-col gap-1 self-end" : "flex flex-col gap-1"}>
                  <span className="overline text-ink-muted">{m.who === "you" ? `YOU ASKED FOR CHANGES${m.on ? ` TO V${m.on}` : ""} · ${when(m.at).toUpperCase()}` : "NODD"}</span>
                  {m.text && <div className={`body max-w-[460px] whitespace-pre-wrap rounded-m px-4 py-3 ${m.who === "you" ? "bg-surface-dark text-ink-inverse" : "bg-surface-sunk"}`}>{m.text}</div>}
                  {m.questions && <div className="body max-w-[460px] whitespace-pre-wrap rounded-m bg-accent-soft px-4 py-3"><strong>Nodd asks:</strong> {m.questions}</div>}
                  {m.version && <button className="nd-btn nd-btn--soft self-start" onClick={() => { const x = d.versions.find((y) => y.n === m.version); if (x) setPick(x.id); }}>See v{m.version}</button>}
                </motion.div>
              ))}
              {working && <div className="body-s flex items-center gap-2 text-ink-muted"><Spinner />{d.live ? `Nodd: ${d.live}` : "Nodd is working…"}</div>}
              <div ref={chatEnd} />
            </div>
            <form className="flex items-end gap-2 border-t border-line p-4" onSubmit={(e) => { e.preventDefault(); if (msg.trim()) change.mutate(msg); }}>
              <label className="sr-only" htmlFor="ask">Tell Nodd what to change</label>
              <textarea id="ask" rows={2} className="nd-input flex-1 resize-none" placeholder={d.status === "questions" ? "Answer Nodd" : "Tell Nodd what to change"} value={msg} disabled={working}
                onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (msg.trim()) change.mutate(msg); } }} />
              <button type="submit" className="nd-btn nd-btn--primary nd-btn--icon" aria-label="Send" disabled={!msg.trim() || working || change.isPending}>{change.isPending ? <Spinner /> : <ArrowUp weight="bold" />}</button>
            </form>
            {change.isError && <p className="body-s m-0 px-4 pb-3 text-changes" role="alert">{(change.error as Error).message}</p>}
          </aside>
        </div>
      )}
    </div>
  );
}
