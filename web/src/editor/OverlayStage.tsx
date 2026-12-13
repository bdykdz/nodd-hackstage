// The layers over the picture at one moment: text, the brand's pictures, HTML overlays and captions. The SAME component
// draws the editor's preview and the export (web/src/render/main.tsx, opened by headless Chromium frame by frame), so
// what is seen while editing is what the film gets. Everything is laid out in the film's own pixels (W×H); the preview
// scales the whole stage with one CSS transform.
// HTML overlays run in a shadow DOM with their CSS animations paused and seeked to the frame's time: Razvan's
// HtmlLayer technique (remotion/HtmlLayer.tsx in "nodd room"), adopted without Remotion.
import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import type { Layer } from "./types";
import { sanitizeOverlayHtml } from "./html/sanitize";
import { cssVars } from "./html/params";
import { applyTextParam } from "./html/split";
import { registerPropertyRules } from "./html/properties";

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const ease = (p: number) => 1 - Math.pow(1 - p, 3);

/** How a layer looks at film time t (its animation in and out): a pure function, also used to tell frames apart. */
export function layerState(l: Layer, t: number, W: number, H: number) {
  if (t < l.start || t >= l.end) return null;
  let opacity = l.opacity, dx = 0, dy = 0, scale = 1, wipe = 1, chars = 1;
  const step = (kind: string, p: number) => {
    const e = ease(p);
    if (kind === "fade") opacity *= p;
    else if (kind === "rise") { dy += (1 - e) * 0.06 * H; opacity *= p; }
    else if (kind === "drop") { dy -= (1 - e) * 0.06 * H; opacity *= p; }
    else if (kind === "pop") { scale *= 0.6 + 0.4 * (p < 1 ? e + Math.sin(p * Math.PI) * 0.12 : 1); opacity *= clamp01(p * 2); }
    else if (kind === "slide-left") { dx += (1 - e) * 0.35 * W; opacity *= clamp01(p * 1.5); }
    else if (kind === "slide-right") { dx -= (1 - e) * 0.35 * W; opacity *= clamp01(p * 1.5); }
    else if (kind === "wipe") wipe = Math.min(wipe, e);
    else if (kind === "typewriter") chars = Math.min(chars, p);
  };
  if (l.in.kind !== "none" && l.in.d > 0 && t < l.start + l.in.d) step(l.in.kind, clamp01((t - l.start) / l.in.d));
  if (l.out.kind !== "none" && l.out.d > 0 && t > l.end - l.out.d) step(l.out.kind, clamp01((l.end - t) / l.out.d));
  let word = -1;
  if (l.kind === "caption" && l.words?.length) word = l.words.findIndex((w) => t >= w.s && t < w.e);
  return { opacity, dx, dy, scale, wipe, chars, word };
}
/** A key per frame: the same key means the same picture (so the render draws it once). HTML layers change every frame. */
export function frameKey(layers: Layer[], t: number, W: number, H: number): string | null {
  const parts: string[] = [];
  for (const l of layers) {
    const s = layerState(l, t, W, H);
    if (!s) continue;
    if (l.kind === "html") return "*";
    parts.push(`${l.id}:${s.opacity.toFixed(3)}:${s.dx.toFixed(1)}:${s.dy.toFixed(1)}:${s.scale.toFixed(3)}:${s.wipe.toFixed(3)}:${s.chars.toFixed(3)}:${s.word}`);
  }
  return parts.length ? parts.join("|") : null;
}

const hexA = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };

function TextBox({ l, H, chars, word }: { l: Layer; H: number; chars: number; word: number }) {
  const tp = l.text!;
  const px = (tp.size / 100) * H;
  const style: CSSProperties = {
    fontFamily: `"${tp.font}", sans-serif`, fontSize: px, fontWeight: tp.weight, fontStyle: tp.italic ? "italic" : "normal", color: tp.color, lineHeight: tp.lineHeight,
    letterSpacing: `${tp.spacing}em`, textAlign: tp.align, textTransform: tp.upper ? "uppercase" : "none", whiteSpace: "pre-wrap", overflowWrap: "break-word",
    WebkitTextStroke: tp.stroke && tp.strokeW ? `${(tp.strokeW / 100) * px * 2}px ${tp.stroke}` : undefined, paintOrder: "stroke fill",
    textShadow: tp.shadow ? `0 ${px * 0.04}px ${px * 0.18}px rgba(0,0,0,0.55), 0 0 ${px * 0.06}px rgba(0,0,0,0.35)` : undefined,
  };
  const words = l.kind === "caption" && l.words?.length ? l.words : null;
  let content: React.ReactNode;
  if (words) content = words.map((w, i) => (
    <span key={i} style={i === word && l.highlight ? { color: l.highlight } : undefined}>{i ? " " : ""}{w.w}</span>));
  else { const v = tp.value; content = chars < 1 ? v.slice(0, Math.round(v.length * chars)) : v; }
  const inner = <span style={tp.bg ? { background: hexA(tp.bg, tp.bgOpacity), padding: `${px * 0.08}px ${px * 0.28}px`, borderRadius: px * 0.18, boxDecorationBreak: "clone", WebkitBoxDecorationBreak: "clone" } : undefined}>{content}</span>;
  return <div style={style}>{inner}</div>;
}

function ImageBox({ l, Wpx }: { l: Layer; Wpx: number }) {
  const im = l.image!, c = im.crop || { x: 0, y: 0, w: 100, h: 100 };
  const Hpx = Wpx / (im.aspect || 1);
  const iw = Wpx / (c.w / 100), ih = Hpx / (c.h / 100);
  const r = (im.radius / 100) * Math.min(Wpx, Hpx);
  return (
    <div style={{ width: Wpx, height: Hpx, overflow: "hidden", borderRadius: r, position: "relative", mixBlendMode: im.blend === "normal" ? undefined : im.blend,
      boxShadow: im.shadow ? "0 10px 30px rgba(0,0,0,0.45)" : undefined }}>
      <img src={`/files/${im.cutout || im.file}`} alt="" draggable={false} style={{ position: "absolute", width: iw, height: ih, left: -(c.x / 100) * iw, top: -(c.y / 100) * ih, maxWidth: "none", userSelect: "none" }} />
    </div>
  );
}

const BASE_CSS = ":host{all:initial;display:block;width:100%;height:100%;contain:layout paint}*{box-sizing:border-box}";
/** Every CSS / SVG animation in root, paused at sec (Razvan's seekAnimations). */
export function seekAnimations(root: ShadowRoot, sec: number) {
  const ms = Math.max(0, sec) * 1000;
  for (const a of root.getAnimations()) { a.pause(); a.currentTime = ms; }
  root.querySelectorAll("svg").forEach((svg) => { if (typeof svg.pauseAnimations === "function") { svg.pauseAnimations(); svg.setCurrentTime(Math.max(0, sec)); } });
}
function HtmlBox({ l, Wpx, localSec }: { l: Layer; Wpx: number; localSec: number }) {
  const h = l.html!, host = useRef<HTMLDivElement>(null);
  const clean = useMemo(() => sanitizeOverlayHtml(h.source), [h.source]);
  useLayoutEffect(() => {
    const el = host.current; if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    registerPropertyRules(el.ownerDocument, clean);
    root.innerHTML = `<style>${BASE_CSS}</style>${clean}`;
  }, [clean]);
  useLayoutEffect(() => {
    const root = host.current?.shadowRoot; if (!root) return;
    for (const [name, p] of Object.entries(h.params)) if (p.type === "text") root.querySelectorAll(`[data-param="${CSS.escape(name)}"]`).forEach((n) => applyTextParam(n, String(p.value)));
  }, [clean, h.params]);
  useLayoutEffect(() => { const root = host.current?.shadowRoot; if (root) seekAnimations(root, localSec * h.speed); });
  const k = Wpx / h.width;
  return (
    <div style={{ width: Wpx, height: h.height * k, position: "relative" }}>
      <div ref={host} style={{ width: h.width, height: h.height, transform: `scale(${k})`, transformOrigin: "0 0", position: "absolute", left: 0, top: 0, ...(cssVars(h.params) as CSSProperties) }} />
    </div>
  );
}

/** The layers at time t, in the film's pixels. Higher tracks draw on top; within a track, later layers on top. */
export function OverlayStage({ layers, t, W, H, onPick, selected }: { layers: Layer[]; t: number; W: number; H: number; onPick?: (id: string, e: React.PointerEvent) => void; selected?: string | null }) {
  const order = useMemo(() => layers.map((l, i) => ({ l, i })).sort((a, b) => (a.l.kind === "caption" ? 50 : a.l.track) - (b.l.kind === "caption" ? 50 : b.l.track) || a.i - b.i).map((x) => x.l), [layers]);
  return (
    <div style={{ position: "absolute", inset: 0, width: W, height: H, overflow: "hidden", pointerEvents: onPick ? "auto" : "none" }}>
      {order.map((l) => {
        const s = layerState(l, t, W, H);
        if (!s) return null;
        const Wpx = (l.w / 100) * W;
        return (
          <div key={l.id} data-layer={l.id} onPointerDown={onPick ? (e) => onPick(l.id, e) : undefined}
            style={{ position: "absolute", left: (l.x / 100) * W, top: (l.y / 100) * H, width: Wpx, opacity: s.opacity, cursor: onPick ? "move" : undefined,
              transform: `translate(-50%, -50%) translate(${s.dx}px, ${s.dy}px) rotate(${l.rot}deg) scale(${s.scale})`,
              clipPath: s.wipe < 1 ? `inset(0 ${(1 - s.wipe) * 100}% 0 0)` : undefined,
              outline: selected === l.id && onPick ? `${Math.max(2, W / 360)}px dashed rgba(111,130,255,0.95)` : undefined, outlineOffset: W / 180 }}>
            {l.kind === "text" || l.kind === "caption" ? <TextBox l={l} H={H} chars={s.chars} word={s.word} />
              : l.kind === "image" ? <ImageBox l={l} Wpx={Wpx} />
              : <HtmlBox l={l} Wpx={Wpx} localSec={t - l.start} />}
          </div>
        );
      })}
    </div>
  );
}
