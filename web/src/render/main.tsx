// The export's render page (served at /app/render.html, opened by server/overlay-render.js in headless Chromium).
// It draws the editor's layers with the same OverlayStage the editor previews with, one frame at a time:
//   __ndLoad(spec) waits for the fonts and pictures; __ndFrame(n) draws frame n and returns its key (null = empty);
//   __ndBoxes() gives each layer's box at its middle (for the safe-area check).
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { OverlayStage, frameKey } from "../editor/OverlayStage";
import type { Layer } from "../editor/types";
import "../editor/fonts.css";

type Spec = { W: number; H: number; fps: number; layers: Layer[] };
declare global { interface Window { __ndReady: boolean; __ndLoad: (s: Spec) => Promise<string[]>; __ndFrame: (n: number) => string | null; __ndBoxes: () => { id: string; kind: string; t: number; box: { x: number; y: number; w: number; h: number } | null }[] } }

const el = document.getElementById("stage")!;
const root = createRoot(el);
let spec: Spec = { W: 720, H: 1280, fps: 24, layers: [] };
const draw = (t: number) => flushSync(() => root.render(<div style={{ position: "relative", width: spec.W, height: spec.H }}><OverlayStage layers={spec.layers} t={t} W={spec.W} H={spec.H} /></div>));

window.__ndLoad = async (s) => {
  spec = s;
  const problems: string[] = [];
  const fonts = new Set<string>();
  for (const l of s.layers) if (l.text) fonts.add(`${l.text.italic ? "italic " : ""}${l.text.weight} 40px "${l.text.font}"`);
  await Promise.all([...fonts].map((f) => document.fonts.load(f).then((r) => { if (!r.length) problems.push(`font not loaded: ${f}`); })));
  const pics = [...new Set(s.layers.filter((l) => l.image).map((l) => `/files/${l.image!.cutout || l.image!.file}`))];
  await Promise.all(pics.map((u) => { const im = new Image(); im.src = u; return im.decode().catch(() => { problems.push(`picture not loaded: ${u}`); }); }));
  draw(-1);
  await document.fonts.ready;
  return problems;
};
window.__ndFrame = (n) => {
  const t = n < 0 ? -1 : n / spec.fps;
  draw(t);
  return n < 0 ? null : frameKey(spec.layers, t, spec.W, spec.H);
};
window.__ndBoxes = () => spec.layers.map((l) => {
  const t = (l.start + l.end) / 2;
  draw(t);
  const node = el.querySelector(`[data-layer="${CSS.escape(l.id)}"]`);
  const r = node?.getBoundingClientRect();
  return { id: l.id, kind: l.kind, t, box: r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null };
});
window.__ndReady = true;
