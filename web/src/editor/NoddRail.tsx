// "Changes with Nodd" (screen 5.03's rail): what Nodd laid from the director's hand-over when the editor first opened,
// and a box to ask for changes in words. Each answer lands as one undo step; the owner can change or undo anything.
// Claude (claude-opus-5-5) answers on the server; it sees the film's frames only when every talent's consent names Anthropic.
// The request → changes shape follows Razvan's assistant (his tool loop is replaced by one structured answer).
import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ArrowUp, Sparkle, Warning } from "@phosphor-icons/react";
import { api } from "../api";
import { useT } from "../i18n";
import { Spinner } from "../components/Spinner";
import { useProject, useUi } from "./store";
import { addLayers, clamp, r3, setItem } from "./timeline";
import { freeTrack, saveSpec, useJob } from "./Panels";
import type { AskResult, EditorData, JobBrief, Layer, Project, Proposal } from "./types";

type Msg = { who: "you" | "nodd"; text: string; extra?: string[]; error?: boolean };

/** Nodd's layers go on free tracks so nothing it lays covers what is already there. */
function placed(p: Project, ls: Layer[]) {
  let q = p; const out: Layer[] = [];
  for (const l of ls) { const k = freeTrack(q, l.start, l.end); const x = { ...l, track: Math.max(l.track, k) }; out.push(x); q = addLayers(q, [x]); }
  return out;
}

export function NoddRail({ data, cid, rid, onNews }: { data: EditorData; cid: string; rid: string; onNews?: () => void }) {
  const { t, te } = useT(), apply = useProject((s) => s.apply);
  const [propose, setPropose] = useState<JobBrief | null>(data.jobs.propose);
  const [ask, setAsk] = useState<JobBrief | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const pj = useJob(cid, rid, propose), aj = useJob(cid, rid, ask);
  const appliedP = useRef<string | null>(data.jobs.propose?.status === "done" && data.project.editor.layers.length ? data.jobs.propose.id : null) /* an unsaved proposal is laid again (already paid for) */, appliedA = useRef<string | null>(null);

  // first opening of a film without layers: Nodd proposes once (the server never proposes twice by itself)
  const start = useMutation({ mutationFn: (auto: boolean) => api<JobBrief>("POST", `/campaigns/${cid}/videos/${rid}/editor/propose`, { spec: saveSpec(useProject.getState().project), auto }), onSuccess: (j) => setPropose(j) });
  useEffect(() => {
    if (!data.jobs.propose && !data.project.editor.layers.length && data.handover.graphics.length && !start.isPending && !start.data) start.mutate(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const j = pj.data; if (!j || j.status !== "done" || appliedP.current === j.id) return;
    appliedP.current = j.id;
    const r = j.result as Proposal;
    apply((p) => {
      let q = addLayers(p, placed(p, r.layers));
      if (r.hold_last > 0 && q.items.length) q = setItem(q, q.items.length - 1, { hold: r3(clamp(r.hold_last, 0, 10)) });
      return q;
    });
    if (!r.layers.length && !r.not_done.length && !r.dropped.length && !r.note) return; // nothing laid and nothing to say
    setMsgs((m) => [...m, { who: "nodd", text: r.fake || !r.note ? t("vx.n.laid", { n: r.layers.length }) : r.note, extra: [
      ...r.not_done.map((x) => t("vx.n.notDone", { n: x.graphic, why: x.why })), ...r.dropped.map((x) => x.why)] }]);
  }, [pj.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const j = aj.data; if (!j || appliedA.current === j.id) return;
    if (j.status === "failed") { appliedA.current = j.id; setMsgs((m) => [...m, { who: "nodd", text: j.error || "", error: true }]); return; }
    if (j.status !== "done") return;
    appliedA.current = j.id;
    const r = j.result as AskResult;
    apply((p) => {
      let q: Project = { ...p, editor: { ...p.editor, layers: p.editor.layers.filter((l) => !r.remove.includes(l.id)).map((l) => { const c = r.change.find((x) => x.id === l.id); return c ? { ...l, ...c, text: c.text ? { ...l.text, ...c.text } : l.text, image: c.image ? { ...l.image, ...c.image, name: l.image?.name } : l.image, track: l.track, from: l.from === "you" ? "you" : c.from } : l; }) } };
      q = addLayers(q, placed(q, r.add));
      for (const pc of r.pieces) if (q.items[pc.index]) q = setItem(q, pc.index, { in: pc.in, out: pc.out, gain: pc.gain, hold: pc.hold });
      if (r.film_gain != null) q = { ...q, editor: { ...q.editor, film: { ...q.editor.film, gain: r.film_gain } } };
      return q;
    });
    setMsgs((m) => [...m, { who: "nodd", text: r.reply, extra: r.dropped.map((x) => x.why) }]);
  }, [aj.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useMutation({
    mutationFn: (q: string) => { const u = useUi.getState(); return api<JobBrief>("POST", `/campaigns/${cid}/videos/${rid}/editor/ask`, { spec: saveSpec(useProject.getState().project), text: q, playhead: u.t, selected: u.sel ? `${u.sel.type}:${u.sel.id}` : null }); },
    onMutate: (q) => setMsgs((m) => [...m, { who: "you", text: q }]),
    onSuccess: (j) => { setAsk(j); setText(""); },
    onError: (e) => setMsgs((m) => [...m, { who: "nodd", text: te(e), error: true }]),
  });
  const busyP = start.isPending || (pj.data && ["queued", "running"].includes(pj.data.status));
  const busyA = send.isPending || (aj.data && ["queued", "running"].includes(aj.data.status));

  useEffect(() => { if (msgs.length && msgs.at(-1)!.who === "nodd") onNews?.(); }, [msgs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface" aria-label={t("vx.rail")}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-5">
        <p className="vx-label m-0 flex items-start gap-2"><Sparkle weight="fill" className="mt-0.5 flex-none text-accent" />{data.frames.ok ? t("vx.n.frames") : t("vx.n.noFrames")}</p>
        {busyP && <div className="vx-label flex items-center gap-2"><Spinner />{pj.data?.live || t("vx.n.reading")}</div>}
        {pj.data?.status === "failed" && <div className="nd-alert" role="alert"><Warning className="nd-alert__icon" /><span className="nd-alert__text">{t("vx.n.proposeFailed")} {pj.data.error}</span></div>}
        {!busyP && !data.handover.graphics.length && !msgs.length && <p className="vx-label m-0">{t("vx.n.noHandover")}</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`vx-msg ${m.who === "you" ? "vx-msg--you" : ""} ${m.error ? "vx-msg--error" : ""}`} style={{ maxWidth: "94%" }}>
            <span className="vx-overline">{m.who === "you" ? t("vx.n.you") : "Nodd"}</span>
            <span className="whitespace-pre-wrap text-[14px] leading-[1.45]">{m.text}</span>
            {m.extra?.map((x, j) => <span key={j} className="vx-label">· {x}</span>)}
          </div>
        ))}
        {busyA && <div className="vx-label flex items-center gap-2"><Spinner />{aj.data?.live || t("vx.n.thinking")}</div>}
        {!busyP && data.handover.graphics.length > 0 && (pj.data?.status === "done" || pj.data?.status === "failed") && (
          <button className="nd-btn nd-btn--ghost h-9 self-start px-3 text-[13px]" onClick={() => start.mutate(false)}><Sparkle />{t("vx.n.proposeAgain")}</button>
        )}
      </div>
      <form className="flex items-center gap-2 border-t border-line px-4 py-3" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !busyA) send.mutate(text.trim()); }}>
        <textarea className="vx-area flex-1" style={{ minHeight: 44, height: 44 }} rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("vx.n.askPh")} aria-label={t("vx.n.askPh")}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (text.trim() && !busyA) send.mutate(text.trim()); } }} />
        <button className="nd-btn nd-btn--dark nd-btn--icon" style={{ height: 44, width: 44 }} type="submit" disabled={!text.trim() || !!busyA} aria-label={t("vx.n.send")}><ArrowUp weight="bold" /></button>
      </form>
    </div>
  );
}
