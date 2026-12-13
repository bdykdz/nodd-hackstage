// Pure operations on the editor's project (project in → new project out), as in Razvan's src/timeline: the same
// functions serve buttons, keys, the timeline's drags and Nodd's changes, and every call is one undo step.
// The main track (V1) is magnetic like Nodd's join(): its pieces play one after another, whole frames each.
import type { AudioClip, Item, Layer, Project, Word } from "./types";

export const r3 = (x: number) => Math.round(x * 1000) / 1000;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const snapFrame = (t: number, fps: number) => Math.round(t * fps) / fps;
let seq = 0;
export const uid = (p = "L") => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** How long a piece runs in the film (the server's pieceFrames): whole frames, slowed, plus a held last frame. */
export function itemDur(it: Item, fps: number) {
  const n = Math.round((it.out - it.in) * (it.slow || 1) * fps), hold = Math.round((it.hold || 0) * fps);
  return { play: n / fps, hold: hold / fps, d: (n + hold) / fps };
}
export function itemStarts(p: Project) {
  let t = 0;
  return p.items.map((it) => { const s = t; t += itemDur(it, p.fps).d; return s; });
}
export const total = (p: Project) => p.items.reduce((s, it) => s + itemDur(it, p.fps).d, 0);
/** Which piece plays at film time t, and the second of its clip (a held frame shows the last frame). */
export function pieceAt(p: Project, t: number) {
  const starts = itemStarts(p);
  for (let i = 0; i < p.items.length; i++) {
    const it = p.items[i], { play, d } = itemDur(it, p.fps);
    if (t < starts[i] + d || i === p.items.length - 1) {
      const local = clamp(t - starts[i], 0, Math.max(0, play - 1 / p.fps));
      return { i, it, start: starts[i], src: it.in + local / (it.slow || 1), held: t - starts[i] >= play };
    }
  }
  return null;
}

const withEditor = (p: Project, f: (e: Project["editor"]) => Partial<Project["editor"]>): Project => ({ ...p, editor: { ...p.editor, ...f(p.editor) } });
const mapLayers = (p: Project, f: (l: Layer) => Layer | Layer[] | null) => withEditor(p, (e) => ({ layers: e.layers.flatMap((l) => { const x = f(l); return x == null ? [] : Array.isArray(x) ? x : [x]; }) }));

// ---------- pieces (V1) ----------
export function trimItem(p: Project, i: number, side: "in" | "out", value: number, srcLen: number | null): Project {
  const items = p.items.slice(), it = { ...items[i] }, min = 2 / p.fps;
  if (side === "in") it.in = r3(clamp(value, 0, it.out - min));
  else it.out = r3(clamp(value, it.in + min, srcLen ?? Infinity));
  items[i] = it;
  return { ...p, items };
}
export function splitItem(p: Project, t: number): Project {
  const at = pieceAt(p, t);
  if (!at || at.held) return p;
  const { i, it, src } = at;
  if (src - it.in < 2 / p.fps || it.out - src < 2 / p.fps) return p;
  const s = r3(snapFrame(src - it.in, p.fps) + it.in);
  const a: Item = { ...it, out: s, hold: undefined }, b: Item = { ...it, in: s };
  if (!a.hold) delete a.hold;
  const items = p.items.slice(); items.splice(i, 1, a, b);
  return { ...p, items };
}
export function deleteItem(p: Project, i: number): Project {
  if (p.items.length <= 1) return p; // a film keeps at least one piece
  const items = p.items.slice(); items.splice(i, 1);
  return { ...p, items };
}
export function moveItem(p: Project, from: number, to: number): Project {
  const items = p.items.slice(); const [x] = items.splice(from, 1); items.splice(clamp(to, 0, items.length), 0, x);
  return { ...p, items };
}
export const setItem = (p: Project, i: number, patch: Partial<Item>): Project => ({ ...p, items: p.items.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
export const addItem = (p: Project, it: Item, at = p.items.length): Project => { const items = p.items.slice(); items.splice(at, 0, it); return { ...p, items }; };

// ---------- layers ----------
export const addLayers = (p: Project, ls: Layer[]): Project => withEditor(p, (e) => ({ layers: [...e.layers, ...ls] }));
export const setLayer = (p: Project, id: string, patch: Partial<Layer>): Project => mapLayers(p, (l) => (l.id === id ? { ...l, ...patch } : l));
export const removeLayers = (p: Project, ids: string[]): Project => mapLayers(p, (l) => (ids.includes(l.id) ? null : l));
export function moveLayer(p: Project, id: string, start: number, track: number): Project {
  return mapLayers(p, (l) => { if (l.id !== id) return l; const d = l.end - l.start, s = r3(Math.max(0, start)); return { ...l, start: s, end: r3(s + d), track: Math.max(0, track) }; });
}
export function trimLayer(p: Project, id: string, side: "start" | "end", t: number): Project {
  return mapLayers(p, (l) => {
    if (l.id !== id) return l;
    const min = 2 / p.fps;
    return side === "start" ? { ...l, start: r3(clamp(t, 0, l.end - min)) } : { ...l, end: r3(Math.max(t, l.start + min)) };
  });
}
export function splitLayer(p: Project, id: string, t: number): Project {
  return mapLayers(p, (l) => {
    if (l.id !== id || t <= l.start + 1 / p.fps || t >= l.end - 1 / p.fps) return l;
    const s = r3(snapFrame(t, p.fps));
    const a: Layer = { ...l, end: s, out: { kind: "none", d: 0 } }, b: Layer = { ...l, id: uid(), start: s, in: { kind: "none", d: 0 } };
    if (l.kind === "caption" && l.words) { a.words = l.words.filter((w) => w.s < s); b.words = l.words.filter((w) => w.s >= s); }
    return [a, b];
  });
}

// ---------- sound clips ----------
export const addAudio = (p: Project, c: AudioClip): Project => withEditor(p, (e) => ({ audio: [...e.audio, c] }));
export const setAudio = (p: Project, id: string, patch: Partial<AudioClip>): Project => withEditor(p, (e) => ({ audio: e.audio.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
export const removeAudio = (p: Project, id: string): Project => withEditor(p, (e) => ({ audio: e.audio.filter((c) => c.id !== id) }));
export function splitAudio(p: Project, id: string, t: number): Project {
  return withEditor(p, (e) => ({ audio: e.audio.flatMap((c) => {
    if (c.id !== id || t <= c.at + 0.05 || t >= c.at + (c.out - c.in) - 0.05) return [c];
    const cut = r3(c.in + (t - c.at));
    return [{ ...c, out: cut, fade_out: 0 }, { ...c, id: uid("A"), in: cut, at: r3(t), fade_in: 0 }];
  }) }));
}

// ---------- captions from the transcript ----------
/** Groups the heard words into captions: a new one after a pause, after a sentence ends, or when it holds `per` words. */
export function captionGroups(words: Word[], per: number): Word[][] {
  const out: Word[][] = [];
  let cur: Word[] = [];
  for (const w of words) {
    const prev = cur.at(-1);
    if (cur.length && (cur.length >= per || (prev && w.s - prev.e > 0.6) || (prev && /[.!?…]$/.test(prev.w)))) { out.push(cur); cur = []; }
    cur.push(w);
  }
  if (cur.length) out.push(cur);
  return out;
}
/** The words of the film in film time: each piece's transcript (its source's words) moved through its in/out. */
export function filmWords(p: Project, transcripts: Record<string, { w: string; s: number; e: number }[] | null>): Word[] {
  const starts = itemStarts(p), out: Word[] = [];
  p.items.forEach((it, i) => {
    for (const w of transcripts[`${it.source}:${it.id}`] || []) {
      if (w.s < it.in - 0.02 || w.e > it.out + 0.05) continue;
      const k = it.slow || 1;
      out.push({ w: w.w.trim(), s: r3(starts[i] + (w.s - it.in) * k), e: r3(starts[i] + (Math.min(w.e, it.out) - it.in) * k) });
    }
  });
  return out.filter((w) => w.w);
}
