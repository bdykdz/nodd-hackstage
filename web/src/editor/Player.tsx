// The preview: the film's pieces played one after another (one <video> per piece, the next one waiting at its in point),
// the extra sound clips and the music, the layers (OverlayStage, the same component the export draws with), the AI label
// exactly as the export draws it (the PNG letters.py makes), and the safe-area guide. One clock (the playhead) drives
// everything; sound goes through Web Audio so a level above 0 dB plays as it will in the film.
// Layers can be picked and dragged on the picture, and resized from the corner handle (Razvan's CanvasOverlay idea).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { OverlayStage } from "./OverlayStage";
import { beginGesture, endGesture, useProject, useUi } from "./store";
import { clamp, itemDur, itemStarts, pieceAt, setLayer, total } from "./timeline";
import type { EditorData, Project } from "./types";

const dbLin = (db: number) => Math.pow(10, db / 20);
let ctx: AudioContext | null = null;
const nodes = new WeakMap<HTMLMediaElement, GainNode>();
function gainOf(el: HTMLMediaElement) {
  if (!ctx) return null;
  let g = nodes.get(el);
  if (!g) { const src = ctx.createMediaElementSource(el); g = ctx.createGain(); src.connect(g).connect(ctx.destination); nodes.set(el, g); }
  return g;
}
export function startAudio() { if (!ctx) ctx = new AudioContext(); if (ctx.state === "suspended") void ctx.resume(); }

export function Player({ data, boxH }: { data: EditorData; boxH: number }) {
  const project = useProject((s) => s.project);
  const { t, playing, sel, safe } = useUi();
  const [W, H] = project.size.split("x").map(Number);
  const k = boxH / H;
  const srcUrl = useMemo(() => new Map(data.sources.map((s) => [`${s.source}:${s.id}`, s.url])), [data.sources]);
  const vids = useRef<(HTMLVideoElement | null)[]>([]);
  const auds = useRef<Map<string, HTMLAudioElement>>(new Map());
  const T = total(project);

  // the clock: while playing, the playhead follows the wall clock; the media follow the playhead
  useEffect(() => {
    if (!playing) return;
    startAudio();
    const t0 = useUi.getState().t >= T - 0.02 ? 0 : useUi.getState().t, w0 = performance.now();
    let raf = 0;
    const tick = () => {
      const now = t0 + (performance.now() - w0) / 1000;
      if (now >= T) { // the end: stop there, or (loop) play again from the start
        if (useUi.getState().loop) { useUi.getState().set({ t: 0, playing: false }); requestAnimationFrame(() => useUi.getState().set({ playing: true })); }
        else useUi.getState().set({ t: T, playing: false });
        return;
      }
      useUi.getState().set({ t: now });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, T]);

  useEffect(() => { syncMedia(project, t, playing, vids.current, auds.current); });

  const layers = useMemo(() => {
    const hidden = new Set(project.editor.tracks.filter((x) => x.hidden).map((x) => x.key));
    return project.editor.layers.filter((l) => !(l.kind === "caption" ? hidden.has("CC") : hidden.has(`T${l.track}`)));
  }, [project.editor.layers, project.editor.tracks]);
  const at = pieceAt(project, t);
  const starts = itemStarts(project);

  // picking and dragging a layer on the picture
  const stageRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; x0: number; y0: number; px: number; py: number; mode: "move" | "scale"; w0: number; size0: number; d0: number; cx: number; cy: number } | null>(null);
  const selLayer = sel?.type === "layer" ? project.editor.layers.find((l) => l.id === sel.id) : null;
  const onPick = (id: string, e: React.PointerEvent) => {
    e.stopPropagation();
    const l = project.editor.layers.find((x) => x.id === id);
    if (!l) return;
    useUi.getState().set({ sel: { type: "layer", id } });
    if (project.editor.tracks.find((x) => x.key === (l.kind === "caption" ? "CC" : `T${l.track}`))?.locked) return;
    drag.current = { id, x0: l.x, y0: l.y, px: e.clientX, py: e.clientY, mode: "move", w0: l.w, size0: l.text?.size || 0, d0: 1, cx: 0, cy: 0 };
    beginGesture();
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onScaleDown = (e: React.PointerEvent) => {
    if (!selLayer) return;
    e.stopPropagation();
    const r = stageRef.current!.getBoundingClientRect();
    const cx = r.left + (selLayer.x / 100) * W * k, cy = r.top + (selLayer.y / 100) * H * k;
    drag.current = { id: selLayer.id, x0: selLayer.x, y0: selLayer.y, px: e.clientX, py: e.clientY, mode: "scale", w0: selLayer.w, size0: selLayer.text?.size || 0, d0: Math.hypot(e.clientX - cx, e.clientY - cy) || 1, cx, cy };
    beginGesture();
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const apply = useProject.getState().apply;
    if (d.mode === "move") {
      let x = d.x0 + ((e.clientX - d.px) / k / W) * 100, y = d.y0 + ((e.clientY - d.py) / k / H) * 100;
      if (Math.abs(x - 50) < 1.2) x = 50; // the centre line catches
      apply((p) => setLayer(p, d.id, { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }));
    } else {
      const f = clamp(Math.hypot(e.clientX - d.cx, e.clientY - d.cy) / d.d0, 0.1, 10);
      const l = useProject.getState().project.editor.layers.find((x) => x.id === d.id);
      apply((p) => setLayer(p, d.id, { w: Math.round(clamp(d.w0 * f, 1, 300) * 100) / 100, ...(l?.text ? { text: { ...l.text, size: Math.round(clamp(d.size0 * f, 1, 20) * 100) / 100 } } : {}) }));
    }
  };
  const onUp = () => { if (drag.current) { drag.current = null; endGesture(); } };

  // the selected layer's box on screen, for the corner handle
  const [box, setBox] = useState<DOMRect | null>(null);
  useLayoutEffect(() => {
    const el = selLayer && stageRef.current?.querySelector(`[data-layer="${CSS.escape(selLayer.id)}"]`);
    const r = el ? el.getBoundingClientRect() : null, s = stageRef.current?.getBoundingClientRect();
    setBox(r && s ? new DOMRect(r.left - s.left, r.top - s.top, r.width, r.height) : null);
  }, [selLayer, t, k]);

  return (
    <div className="relative select-none overflow-hidden bg-black" style={{ width: W * k, height: H * k, borderRadius: 14, boxShadow: "0 30px 60px -30px rgba(0,0,0,.8), 0 0 0 1px rgba(255,255,255,.06)" }} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onPointerDown={() => useUi.getState().set({ sel: null })}>
      <div ref={stageRef} style={{ position: "absolute", left: 0, top: 0, width: W, height: H, transform: `scale(${k})`, transformOrigin: "0 0" }}>
        {project.items.map((it, i) => {
          const fit = it.fit === "bars" ? "contain" : "cover";
          const src = srcUrl.get(`${it.source}:${it.id}`);
          const crop = it.crop;
          const style: React.CSSProperties = crop ? (() => { const s = Math.max(W / crop.w, H / crop.h); const sw = data.sources.find((x) => x.id === it.id); return { position: "absolute", width: (sw?.width || W) * s, height: (sw?.height || H) * s, left: -crop.x * s + (W - crop.w * s) / 2, top: -crop.y * s + (H - crop.h * s) / 2, maxWidth: "none" }; })()
            : { position: "absolute", inset: 0, width: W, height: H, objectFit: fit };
          return <video key={`${i}:${it.id}:${it.in}`} ref={(el) => { vids.current[i] = el; }} src={src} preload="auto" playsInline
            style={{ ...style, background: "#000", visibility: at?.i === i ? "visible" : "hidden" }} data-start={starts[i]} />;
        })}
        <OverlayStage layers={layers} t={t} W={W} H={H} onPick={onPick} selected={sel?.type === "layer" ? sel.id : null} />
        <img src={data.label} alt="" style={{ position: "absolute", inset: 0, width: W, height: H, pointerEvents: "none" }} />
        {safe && <div aria-hidden style={{ position: "absolute", left: data.safe.l * W, top: data.safe.t * H, right: data.safe.r * W, bottom: data.safe.b * H, border: `${Math.max(2, W / 300)}px dashed rgba(197,211,255,0.55)`, pointerEvents: "none", borderRadius: 8 }} />}
      </div>
      {project.editor.audio.map((c) => <audio key={c.id} ref={(el) => { if (el) auds.current.set(c.id, el); else auds.current.delete(c.id); }} src={srcUrl.get(`${c.source}:${c.src}`)} preload="auto" />)}
      {project.music && <audio key="music" ref={(el) => { if (el) auds.current.set("__music", el); else auds.current.delete("__music"); }} src={`/videos/${project.music.id}`} preload="auto" />}
      {box && selLayer && (
        <div aria-hidden onPointerDown={onScaleDown} style={{ position: "absolute", left: box.right - 7, top: box.bottom - 7, width: 14, height: 14, borderRadius: 4, background: "var(--accent-bright)", boxShadow: "0 0 0 2px #fff", cursor: "nwse-resize" }} />
      )}
    </div>
  );
}

/** Puts every media element where the playhead says: the piece under it plays (or shows its frame), the others wait. */
function syncMedia(p: Project, t: number, playing: boolean, vids: (HTMLVideoElement | null)[], auds: Map<string, HTMLAudioElement>) {
  const at = pieceAt(p, t);
  const starts = itemStarts(p);
  const film = p.editor.film, filmMuted = film.muted || p.editor.tracks.find((x) => x.key === "A0")?.muted;
  p.items.forEach((it, i) => {
    const v = vids[i]; if (!v) return;
    const g = gainOf(v);
    if (g) g.gain.value = filmMuted ? 0 : dbLin(film.gain + (it.gain || 0));
    if (!at || at.i !== i) {
      if (!v.paused) v.pause();
      if (at && i === at.i + 1 && Math.abs(v.currentTime - it.in) > 0.05 && v.readyState > 0) v.currentTime = it.in; // the next piece waits at its in point
      return;
    }
    v.playbackRate = 1 / (it.slow || 1);
    const want = at.src;
    if (!playing || at.held) {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - want) > 0.5 / p.fps && v.readyState > 0) v.currentTime = want;
    } else {
      if (v.paused) { if (Math.abs(v.currentTime - want) > 0.05) v.currentTime = want; void v.play().catch(() => {}); }
      else if (Math.abs(v.currentTime - want) > 0.15) v.currentTime = want;
    }
    void starts;
  });
  const muted = new Set(p.editor.tracks.filter((x) => x.muted).map((x) => x.key));
  const clips = [...p.editor.audio.map((c) => ({ key: c.id, at: c.at, in: c.in, len: c.out - c.in, gain: c.gain, fi: c.fade_in, fo: c.fade_out, off: c.muted || muted.has(`A${c.track}`) })),
    ...(p.music ? [{ key: "__music", at: p.music.at, in: p.music.from, len: p.music.to - p.music.from, gain: p.music.level, fi: p.music.fade_in, fo: p.music.fade_out, off: muted.has("M") }] : [])];
  for (const c of clips) {
    const a = auds.get(c.key); if (!a) continue;
    const local = t - c.at, inside = local >= 0 && local < c.len;
    const g = gainOf(a);
    if (g) { let f = 1; if (c.fi && local < c.fi) f *= clamp(local / c.fi, 0, 1); if (c.fo && local > c.len - c.fo) f *= clamp((c.len - local) / c.fo, 0, 1); g.gain.value = c.off ? 0 : dbLin(c.gain) * f; }
    if (!playing || !inside) { if (!a.paused) a.pause(); if (inside && Math.abs(a.currentTime - (c.in + local)) > 0.05 && a.readyState > 0) a.currentTime = c.in + local; continue; }
    if (a.paused) { a.currentTime = c.in + local; void a.play().catch(() => {}); }
    else if (Math.abs(a.currentTime - (c.in + local)) > 0.15) a.currentTime = c.in + local;
  }
}
export { itemDur };
