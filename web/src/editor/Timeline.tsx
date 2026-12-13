// The multi-track timeline: layer tracks (named by what is on them), captions, the film's pieces (magnetic like Nodd's
// join; thumbnails), the pieces' own sound (the line-fixed dialogue and the film's sound, read as it is; waveform), extra
// sound tracks and the music. Drag to move, drag an edge to trim, S splits at the playhead, Delete removes; snapping to
// the playhead and other edges (toggle); zoom with the toolbar or Ctrl + wheel; click or drag the ruler to scrub.
// Each drag is one undo step. After Razvan's components/timeline (Timeline.tsx, TimelineClip.tsx), rebuilt on Nodd's model.
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ClosedCaptioning, Eye, EyeSlash, FilmStrip, ImageSquare, Lock, LockOpen, Magnet, MagnifyingGlassMinus, MagnifyingGlassPlus, MusicNotes, Scissors, SpeakerHigh, SpeakerSlash, TextT, Trash, Waveform, ArrowsInLineHorizontal, Code } from "@phosphor-icons/react";
import { api } from "../api";
import { useT } from "../i18n";
import { beginGesture, endGesture, useProject, useUi } from "./store";
import { clamp, deleteItem, itemDur, itemStarts, moveItem, r3, removeAudio, removeLayers, setAudio, setLayer, snapFrame, splitAudio, splitItem, splitLayer, total, trimItem, trimLayer } from "./timeline";
import { IconBtn } from "./ui";
import type { EditorData, Layer, Project, TrackState } from "./types";

const HEAD = 200, ROW = 34, VROW = 50;
type Kind = "layers" | "captions" | "video" | "film" | "audio" | "music";
type Row = { key: string; label: string; kind: Kind; track?: number; h: number; tone: string; icon: React.ReactNode };
export const fmtTime = (s: number, fps = 24) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${String(Math.floor((s % 1) * fps + 1e-6)).padStart(2, "0")}`;
const fmtRuler = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const stem = (n?: string) => (n || "").replace(/\.[a-z0-9]+$/i, "");

function rowsOf(p: Project, t: (k: string, v?: Record<string, unknown>) => string): Row[] {
  const lt = p.editor.layers.filter((l) => l.kind !== "caption").map((l) => l.track);
  const maxT = lt.length ? Math.max(...lt) : -1;
  const rows: Row[] = [];
  for (let i = maxT + 1; i >= 0; i--) {
    const on = p.editor.layers.filter((l) => l.kind !== "caption" && l.track === i);
    const kinds = new Set(on.map((l) => l.kind));
    const label = !on.length ? t("vx.track.empty") : kinds.size === 1 && kinds.has("image") ? (on.length === 1 ? stem(on[0].image?.name) : t("vx.track.pictures")) : kinds.size === 1 && kinds.has("text") ? t("vx.track.text") : kinds.size === 1 && kinds.has("html") ? t("vx.track.graphics") : t("vx.track.layers", { n: i + 1 });
    const k = on[0]?.kind || "text";
    rows.push({ key: `T${i}`, label, kind: "layers", track: i, h: ROW, tone: !on.length ? "film" : k, icon: k === "image" ? <ImageSquare /> : k === "html" ? <Code /> : <TextT /> });
  }
  rows.push({ key: "CC", label: t("vx.track.captions"), kind: "captions", h: ROW, tone: "caption", icon: <ClosedCaptioning /> });
  rows.push({ key: "V1", label: t("vx.track.video"), kind: "video", h: VROW, tone: "video", icon: <FilmStrip /> });
  rows.push({ key: "A0", label: t("vx.track.film"), kind: "film", h: ROW, tone: "film", icon: <Waveform /> });
  const at = p.editor.audio.map((c) => c.track);
  const maxA = at.length ? Math.max(...at) : 0;
  for (let i = 1; i <= maxA + 1; i++) rows.push({ key: `A${i}`, label: t("vx.track.sound", { n: i }), kind: "audio", track: i, h: ROW, tone: "audio", icon: <SpeakerHigh /> });
  if (p.music) rows.push({ key: "M", label: t("vx.track.music"), kind: "music", h: ROW, tone: "music", icon: <MusicNotes /> });
  return rows;
}

function Strip({ cid, rid, source, id, from, len, width, h }: { cid: string; rid: string; source: string; id: string; from: number; len: number; width: number; h: number }) {
  const q = useQuery({ queryKey: ["vx-strip", source, id], staleTime: Infinity, queryFn: () => api<{ url: string; n: number; interval: number; seconds: number; w: number; h: number }>("GET", `/campaigns/${cid}/videos/${rid}/editor/strip/${source}/${id}`) });
  if (!q.data) return null;
  const s = q.data, tw = (h * (s.w || 9)) / (s.h || 16), n = Math.max(1, Math.ceil(width / tw));
  return (
    <div className="pointer-events-none absolute inset-0 flex overflow-hidden">
      {Array.from({ length: n }, (_, i) => {
        const idx = clamp(Math.floor((from + ((i + 0.5) * tw / width) * len) / (s.interval || 1)), 0, s.n - 1);
        return <div key={i} style={{ flex: "none", width: tw, height: h, backgroundImage: `url(${s.url})`, backgroundSize: `${s.n * tw}px ${h}px`, backgroundPosition: `${-idx * tw}px 0`, boxShadow: "inset -1px 0 0 rgba(0,0,0,.35)" }} />;
      })}
    </div>
  );
}
function Wave({ cid, rid, source, id, from, to, width, h }: { cid: string; rid: string; source: string; id: string; from: number; to: number; width: number; h: number }) {
  const q = useQuery({ queryKey: ["vx-peaks", source, id], staleTime: Infinity, queryFn: () => api<{ peaks: number[]; perSecond: number; seconds: number }>("GET", `/campaigns/${cid}/videos/${rid}/editor/peaks/${source}/${id}`) });
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current, d = q.data; if (!c || !d) return;
    const dpr = window.devicePixelRatio || 1, W = Math.max(1, Math.round(width)), x = c.getContext("2d")!;
    c.width = W * dpr; c.height = h * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, W, h);
    x.fillStyle = getComputedStyle(c).color; x.globalAlpha = 0.55;
    for (let i = 0; i < W; i += 2) {
      const t0 = from + ((to - from) * i) / W, t1 = from + ((to - from) * (i + 2)) / W;
      let m = 0; for (let j = Math.floor(t0 * d.perSecond); j <= Math.ceil(t1 * d.perSecond); j++) m = Math.max(m, d.peaks[j] || 0);
      const bh = Math.max(1, Math.sqrt(m) * (h - 4)); x.fillRect(i, (h - bh) / 2, 1.4, bh);
    }
  }, [q.data, from, to, width, h]);
  return <canvas ref={ref} className="pointer-events-none absolute inset-0" style={{ width, height: h }} />;
}

type Drag = { kind: "layer" | "item" | "audio" | "music"; id: string; i?: number; mode: "move" | "l" | "r"; x0: number; snap: number[]; orig: any; dx: number };

export function Timeline({ data, cid, rid }: { data: EditorData; cid: string; rid: string }) {
  const { t: tr } = useT();
  const project = useProject((s) => s.project), apply = useProject((s) => s.apply);
  const { t, sel, pps, snap } = useUi(), setUi = useUi((s) => s.set);
  const rows = useMemo(() => rowsOf(project, tr), [project, tr]);
  const T = total(project), starts = itemStarts(project);
  const scroller = useRef<HTMLDivElement>(null), body = useRef<HTMLDivElement>(null);
  const [vw, setVw] = useState(900);
  const width = Math.max(T * pps + 120, vw - HEAD);
  const [drag, setDrag] = useState<Drag | null>(null);
  const srcLen = (id: string) => data.sources.find((s) => s.id === id)?.seconds ?? null;
  const trackOf = (key: string): TrackState => project.editor.tracks.find((x) => x.key === key) || { key, name: "", hidden: false, muted: false, locked: false };
  const setTrack = (key: string, patch: Partial<TrackState>) => apply((p) => {
    const tracks = p.editor.tracks.some((x) => x.key === key) ? p.editor.tracks.map((x) => (x.key === key ? { ...x, ...patch } : x)) : [...p.editor.tracks, { ...trackOf(key), ...patch }];
    return { ...p, editor: { ...p.editor, tracks } };
  });
  const fit = () => { const el = scroller.current; if (el && T) setUi({ pps: clamp((el.clientWidth - HEAD - 48) / T, 8, 400) }); };

  const fitted = useRef(false);
  useEffect(() => { if (!fitted.current && T && scroller.current) { fitted.current = true; fit(); } }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const ro = new ResizeObserver(() => setVw(el.clientWidth)); ro.observe(el);
    const f = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); const u = useUi.getState(); u.set({ pps: clamp(u.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15), 8, 400) }); };
    el.addEventListener("wheel", f, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", f); };
  }, []);

  const edges = (skip: string) => {
    const e = [0, t, T, ...starts];
    for (const l of project.editor.layers) if (l.id !== skip) e.push(l.start, l.end);
    for (const c of project.editor.audio) if (c.id !== skip) e.push(c.at, c.at + c.out - c.in);
    return e;
  };
  const snapTo = (v: number, cands: number[]) => { if (!snap) return v; const th = 8 / pps; let best = v, bd = th; for (const c of cands) if (Math.abs(c - v) < bd) { bd = Math.abs(c - v); best = c; } return best; };
  const rowAt = (y: number, kind: Kind) => { let acc = 0; for (const r of rows) { if (y >= acc && y < acc + r.h) return r.kind === kind ? r : null; acc += r.h; } return null; };

  const start = (e: React.PointerEvent, d: Omit<Drag, "x0" | "snap" | "dx">) => {
    e.stopPropagation(); e.preventDefault();
    const key = d.kind === "layer" ? (() => { const l = project.editor.layers.find((x) => x.id === d.id); return l?.kind === "caption" ? "CC" : `T${l?.track}`; })() : d.kind === "item" ? "V1" : d.kind === "music" ? "M" : `A${project.editor.audio.find((x) => x.id === d.id)?.track}`;
    setUi({ sel: d.kind === "music" ? null : { type: d.kind === "item" ? "item" : d.kind, id: d.id } as any });
    if (trackOf(key).locked) return;
    beginGesture();
    setDrag({ ...d, x0: e.clientX, snap: edges(d.id), dx: 0 });
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    if (!drag) return;
    const dt = (e.clientX - drag.x0) / pps, o = drag.orig, y = body.current ? e.clientY - body.current.getBoundingClientRect().top : 0;
    if (drag.kind === "layer") {
      const l = o as Layer, len = l.end - l.start;
      if (drag.mode === "move") {
        let s = Math.max(0, l.start + dt); const se = snapTo(s, drag.snap), ee = snapTo(s + len, drag.snap);
        s = se !== s ? se : ee !== s + len ? ee - len : s;
        const track = l.kind !== "caption" ? rowAt(y, "layers")?.track ?? l.track : l.track;
        apply((p) => setLayer(p, l.id, { start: r3(snapFrame(s, p.fps)), end: r3(snapFrame(s, p.fps) + len), track }));
      } else apply((p) => trimLayer(p, l.id, drag.mode === "l" ? "start" : "end", snapFrame(snapTo((drag.mode === "l" ? l.start : l.end) + dt, drag.snap), p.fps)));
    } else if (drag.kind === "item") {
      const it = o, i = drag.i!;
      if (drag.mode === "move") setDrag({ ...drag, dx: e.clientX - drag.x0 });
      else apply((p) => trimItem(p, i, drag.mode === "l" ? "in" : "out", (drag.mode === "l" ? it.in : it.out) + dt / (it.slow || 1), srcLen(it.id)));
    } else if (drag.kind === "audio") {
      const c = o, len = c.out - c.in;
      if (drag.mode === "move") {
        let at = Math.max(0, c.at + dt); const sa = snapTo(at, drag.snap); at = sa !== at ? sa : snapTo(at + len, drag.snap) - len;
        apply((p) => setAudio(p, c.id, { at: r3(Math.max(0, at)), track: rowAt(y, "audio")?.track ?? c.track }));
      } else if (drag.mode === "l") { const d = clamp(dt, -c.in, len - 0.1); apply((p) => setAudio(p, c.id, { in: r3(c.in + d), at: r3(Math.max(0, c.at + d)) })); }
      else { const max = srcLen(c.src) ?? Infinity; apply((p) => setAudio(p, c.id, { out: r3(clamp(c.out + dt, c.in + 0.1, max)) })); }
    } else {
      const m = o;
      if (drag.mode === "move") apply((p) => ({ ...p, music: p.music && { ...p.music, at: r3(Math.max(0, m.at + dt)) } }));
      else if (drag.mode === "l") apply((p) => ({ ...p, music: p.music && { ...p.music, from: r3(clamp(m.from + dt, 0, m.to - 0.2)), at: r3(Math.max(0, m.at + dt)) } }));
      else apply((p) => ({ ...p, music: p.music && { ...p.music, to: r3(Math.max(m.from + 0.2, m.to + dt)) } }));
    }
  };
  const up = () => {
    if (!drag) return;
    if (drag.kind === "item" && drag.mode === "move" && Math.abs(drag.dx) > 4) { // drop: the piece goes where its middle lands
      const i = drag.i!, mid = starts[i] + itemDur(project.items[i], project.fps).d / 2 + drag.dx / pps;
      let to = 0; starts.forEach((s, j) => { if (j !== i && mid > s + itemDur(project.items[j], project.fps).d / 2) to = j >= i ? j : j + 1; });
      apply((p) => moveItem(p, i, to));
    }
    setDrag(null); endGesture();
  };
  const scrub = (e: React.PointerEvent) => {
    const go = (x: number) => { const r = scroller.current!.getBoundingClientRect(); setUi({ t: snapFrame(clamp((x - r.left + scroller.current!.scrollLeft - HEAD) / pps, 0, T), project.fps), playing: false }); };
    go(e.clientX);
    const mv = (ev: PointerEvent) => go(ev.clientX), u = () => { window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", u); };
    window.addEventListener("pointermove", mv); window.addEventListener("pointerup", u);
  };
  const split = () => { if (sel?.type === "layer") apply((x) => splitLayer(x, sel.id, t)); else if (sel?.type === "audio") apply((x) => splitAudio(x, sel.id, t)); else apply((x) => splitItem(x, t)); };
  const del = () => { if (!sel) return; if (sel.type === "layer") apply((x) => removeLayers(x, [sel.id])); else if (sel.type === "audio") apply((x) => removeAudio(x, sel.id)); else if (project.items.length > 1) apply((x) => deleteItem(x, Number(sel.id))); setUi({ sel: null }); };

  const major = pps > 140 ? 0.5 : pps > 60 ? 1 : pps > 25 ? 2 : 5, minor = major / (pps * major > 80 ? 4 : 2);
  const isSel = (type: string, id: string) => sel?.type === type && sel.id === id;
  const edge = (side: "l" | "r", on: (e: React.PointerEvent) => void) => <span className="vx-edge" onPointerDown={on} style={{ [side === "l" ? "left" : "right"]: 0 } as React.CSSProperties} />;
  const label = (w: number, text: string) => (w > 54 ? <span className="vx-clip-label">{text}</span> : null);

  return (
    <div className="vx-tl flex min-h-0 flex-1 flex-col border-t border-line">
      <div className="flex items-center gap-3 border-b border-line px-3 py-1.5">
        <div className="vx-toolbar">
          <IconBtn label={tr("vx.splitShort")} kbd="S" onClick={split}><Scissors /></IconBtn>
          <IconBtn label={tr("vx.deleteShort")} kbd="Del" disabled={!sel} onClick={del}><Trash /></IconBtn>
          <span className="vx-sep" />
          <IconBtn label={tr("vx.snap")} pressed={snap} onClick={() => setUi({ snap: !snap })}><Magnet /></IconBtn>
        </div>
        <span className="vx-label hidden xl:inline">{tr("vx.tlHint")}</span>
        <div className="vx-toolbar ml-auto">
          <IconBtn label={tr("vx.zoomOut")} onClick={() => setUi({ pps: clamp(pps / 1.4, 8, 400) })}><MagnifyingGlassMinus /></IconBtn>
          <span className="vx-slider w-28"><input type="range" min={8} max={400} value={pps} aria-label={tr("vx.zoom")} style={{ ["--p" as string]: `${((pps - 8) / 392) * 100}%` }} onChange={(e) => setUi({ pps: Number(e.target.value) })} /></span>
          <IconBtn label={tr("vx.zoomIn")} onClick={() => setUi({ pps: clamp(pps * 1.4, 8, 400) })}><MagnifyingGlassPlus /></IconBtn>
          <IconBtn label={tr("vx.fit")} onClick={fit}><ArrowsInLineHorizontal /></IconBtn>
        </div>
      </div>
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div style={{ width: width + HEAD, position: "relative" }}>
          <div className="sticky top-0 z-[8] flex border-b border-line bg-surface">
            <div className="sticky left-0 z-[9] flex-none border-r border-line bg-surface" style={{ width: HEAD }} />
            <div className="vx-ruler flex-1" onPointerDown={scrub}>
              {Array.from({ length: Math.ceil(width / pps / minor) + 1 }, (_, i) => { const s = i * minor, mj = Math.abs(s / major - Math.round(s / major)) < 1e-6;
                return <span key={i} className={mj ? "major" : ""} style={{ left: s * pps }}>{mj && <i>{fmtRuler(s)}</i>}</span>; })}
              <span className="vx-bubble" style={{ left: t * pps, border: 0, height: "auto", opacity: 1 }}>{fmtTime(t, project.fps)}</span>
            </div>
          </div>
          <div ref={body} className="relative">
            {rows.map((r) => {
              const ts = trackOf(r.key), audioRow = r.kind === "film" || r.kind === "audio" || r.kind === "music";
              return (
                <div key={r.key} className="flex border-b border-line" style={{ height: r.h }}>
                  <div className="vx-track-head sticky left-0 z-[5] flex-none border-r border-line" style={{ width: HEAD }}>
                    <span className={`vx-ticon vx-k-${r.tone}`}>{r.icon}</span>
                    <b title={r.label}>{r.label}</b>
                    {r.kind !== "video" && (audioRow
                      ? <IconBtn cls="vx-icon--sm" label={ts.muted ? tr("vx.unmute") : tr("vx.mute")} pressed={ts.muted} onClick={() => setTrack(r.key, { muted: !ts.muted })}>{ts.muted ? <SpeakerSlash /> : <SpeakerHigh />}</IconBtn>
                      : <IconBtn cls="vx-icon--sm" label={ts.hidden ? tr("vx.show") : tr("vx.hide")} pressed={ts.hidden} onClick={() => setTrack(r.key, { hidden: !ts.hidden })}>{ts.hidden ? <EyeSlash /> : <Eye />}</IconBtn>)}
                    <IconBtn cls="vx-icon--sm" label={ts.locked ? tr("vx.unlock") : tr("vx.lock")} pressed={ts.locked} onClick={() => setTrack(r.key, { locked: !ts.locked })}>{ts.locked ? <Lock /> : <LockOpen />}</IconBtn>
                  </div>
                  <div className="vx-lane" style={{ opacity: ts.hidden || ts.muted ? 0.45 : 1 }}>
                    {(r.kind === "layers" || r.kind === "captions") && project.editor.layers.filter((l) => (r.kind === "captions" ? l.kind === "caption" : l.kind !== "caption" && l.track === r.track)).map((l) => {
                      const w = Math.max(6, (l.end - l.start) * pps);
                      return (
                        <button key={l.id} type="button" className={`vx-clip vx-k-${l.kind}`} aria-selected={isSel("layer", l.id)} onPointerDown={(e) => start(e, { kind: "layer", id: l.id, mode: "move", orig: l })} style={{ left: l.start * pps, width: w }}
                          title={l.kind === "caption" ? l.words?.map((x) => x.w).join(" ") : l.text?.value || l.image?.name || l.html?.name || ""}>
                          {edge("l", (e) => start(e, { kind: "layer", id: l.id, mode: "l", orig: l }))}
                          {label(w, l.kind === "image" ? stem(l.image?.name) : l.kind === "html" ? l.html?.name || "HTML" : l.kind === "caption" ? l.words?.map((x) => x.w).join(" ") || "" : l.text?.value || "")}
                          {edge("r", (e) => start(e, { kind: "layer", id: l.id, mode: "r", orig: l }))}
                        </button>
                      );
                    })}
                    {(r.kind === "video" || r.kind === "film") && project.items.map((it, i) => {
                      const d = itemDur(it, project.fps), w = Math.max(6, d.d * pps), moving = drag?.kind === "item" && drag.i === i && drag.mode === "move";
                      return (
                        <button key={`${i}:${it.id}`} type="button" className={`vx-clip vx-k-${r.kind}`} aria-selected={isSel("item", `${i}`)} onPointerDown={(e) => start(e, { kind: "item", id: `${i}`, i, mode: "move", orig: it })}
                          style={{ left: starts[i] * pps + (moving ? drag!.dx : 0), width: w, zIndex: moving ? 4 : undefined }} title={data.sources.find((s) => s.id === it.id)?.label || it.id}>
                          {r.kind === "video" ? <Strip cid={cid} rid={rid} source={it.source} id={it.id} from={it.in} len={it.out - it.in} width={d.play * pps} h={r.h - 6} />
                            : <Wave cid={cid} rid={rid} source={it.source} id={it.id} from={it.in} to={it.out} width={d.play * pps} h={r.h - 6} />}
                          {d.hold > 0 && <span className="pointer-events-none absolute bottom-0 top-0" style={{ left: d.play * pps, right: 0, background: "repeating-linear-gradient(90deg, rgba(255,255,255,.18) 0 4px, transparent 4px 8px)" }} />}
                          {edge("l", (e) => start(e, { kind: "item", id: `${i}`, i, mode: "l", orig: it }))}
                          {edge("r", (e) => start(e, { kind: "item", id: `${i}`, i, mode: "r", orig: it }))}
                        </button>
                      );
                    })}
                    {r.kind === "audio" && project.editor.audio.filter((c) => c.track === r.track).map((c) => {
                      const w = Math.max(6, (c.out - c.in) * pps);
                      return (
                        <button key={c.id} type="button" className="vx-clip vx-k-audio" aria-selected={isSel("audio", c.id)} onPointerDown={(e) => start(e, { kind: "audio", id: c.id, mode: "move", orig: c })} style={{ left: c.at * pps, width: w, opacity: c.muted ? 0.5 : 1 }} title={c.name}>
                          <Wave cid={cid} rid={rid} source={c.source} id={c.src} from={c.in} to={c.out} width={w} h={r.h - 6} />
                          {edge("l", (e) => start(e, { kind: "audio", id: c.id, mode: "l", orig: c }))}
                          {label(w, c.name)}
                          {edge("r", (e) => start(e, { kind: "audio", id: c.id, mode: "r", orig: c }))}
                        </button>
                      );
                    })}
                    {r.kind === "music" && project.music && (() => { const m = project.music, w = Math.max(6, (m.to - m.from) * pps); return (
                      <button type="button" className="vx-clip vx-k-music" onPointerDown={(e) => start(e, { kind: "music", id: "music", mode: "move", orig: m })} style={{ left: m.at * pps, width: w }} title={m.name}>
                        <Wave cid={cid} rid={rid} source="video" id={m.id} from={m.from} to={m.to} width={w} h={r.h - 6} />
                        {edge("l", (e) => start(e, { kind: "music", id: "music", mode: "l", orig: m }))}
                        {label(w, m.name)}
                        {edge("r", (e) => start(e, { kind: "music", id: "music", mode: "r", orig: m }))}
                      </button>); })()}
                  </div>
                </div>
              );
            })}
            <div className="vx-playhead" style={{ left: HEAD + t * pps }} />
          </div>
          <div className="vx-playhead" style={{ left: HEAD + t * pps, top: 0, height: 26, zIndex: 8 }} />
        </div>
      </div>
    </div>
  );
}
