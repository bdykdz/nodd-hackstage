// The video editor's part of an edit (spec.editor): layers over the picture (text, the brand's pictures, HTML overlays,
// captions with word times), extra sound clips, and the film's own sound level. Checked here, used by edits.js
// (cleanSpec, the export) and server/editor.js. Times are seconds in the film; places are % of the frame.
//
// The layer model follows Razvan's "nodd room" (Clip with transform, fades, text props, an HtmlOverlay with params);
// adapted to Nodd's edits (seconds, a magnetic main track of pieces, the AI label always drawn by the export).
import { all, db, one } from "./db.js";
import { httpError } from "./media.js";

db.exec(`CREATE TABLE IF NOT EXISTS editor_exports(  -- an export made in the video editor (server/editor.js); when done it becomes the video's film
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, activation_id TEXT NOT NULL, export_id TEXT NOT NULL, version_id TEXT NOT NULL,
  prev_export TEXT, created_at TEXT NOT NULL, applied_at TEXT);`);

const r2 = (x) => Math.round(Number(x) * 100) / 100;
const r3 = (x) => Math.round(Number(x) * 1000) / 1000;
const num = (v, d, lo, hi) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toLowerCase() : d);
const str = (v, max) => String(v ?? "").normalize("NFC").replace(/\r/g, "").slice(0, max);
const CEDILLA = { "ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț" };
export const LAYER_KINDS = ["text", "image", "html", "caption"];
export const ANIMS = ["none", "fade", "rise", "drop", "pop", "slide-left", "slide-right", "wipe", "typewriter"];
/** Fonts the overlays can use: served at /fonts/… to the preview and to the render (the same files). */
export const OVERLAY_FONTS = ["Source Sans 3", "Liberation Sans", "Liberation Sans Narrow", "Liberation Serif"];
export const BLENDS = ["normal", "multiply", "screen"];
const MAX_HTML = 60000;

/** What an HTML overlay may not contain (Razvan's validateOverlayHtml, the parts a server can check without a DOM). */
export function htmlProblems(raw) {
  const P = [];
  if ([...raw.matchAll(/<script\b([^>]*)>/gi)].some((m) => !/application\/json/i.test(m[1]))) P.push("contains <script>: JavaScript is not allowed");
  if (/\son[a-z]+\s*=/i.test(raw)) P.push("contains event attributes (onload, onclick…)");
  if (/(?:src|href)\s*=\s*["']?\s*(?:https?:|\/\/|javascript:)/i.test(raw) || /url\(\s*["']?\s*(?:https?:|\/\/)/i.test(raw) || /@import/i.test(raw)) P.push("loads something from outside (everything must be inline)");
  if (/<(iframe|object|embed|form|link|meta\s+http-equiv)\b/i.test(raw)) P.push("contains a frame, object, form or link");
  if (raw.length > MAX_HTML) P.push(`is over ${MAX_HTML / 1000} KB`);
  return P;
}

const anim = (a, d = "fade") => {
  const kind = ANIMS.includes(a?.kind) ? a.kind : d;
  return { kind, d: r2(num(a?.d, kind === "none" ? 0 : 0.3, 0, 3)) };
};

function textProps(t = {}, notices, n) {
  let value = str(t.value, 600).trim();
  if (/[şţŞŢ]/.test(value)) {
    const found = [...new Set(value.match(/[şţŞŢ]/g))];
    value = value.replace(/[şţŞŢ]/g, (c) => CEDILLA[c]);
    notices.push(`Layer ${n}: ${found.join(" ")} (cedilla) turned into ${found.map((c) => CEDILLA[c]).join(" ")} (comma below).`);
  }
  return {
    value, font: OVERLAY_FONTS.includes(t.font) ? t.font : "Source Sans 3", size: r2(num(t.size, 4.5, 1, 20)),
    weight: [400, 600, 700, 800, 900].includes(Number(t.weight)) ? Number(t.weight) : 700, color: hex(t.color, "#ffffff"),
    stroke: t.stroke ? hex(t.stroke, "#000000") : null, strokeW: r2(num(t.strokeW, 0, 0, 12)), shadow: t.shadow !== false,
    bg: t.bg ? hex(t.bg, "#000000") : null, bgOpacity: r2(num(t.bgOpacity, 0.6, 0, 1)), align: ["left", "center", "right"].includes(t.align) ? t.align : "center",
    italic: !!t.italic, upper: !!t.upper, lineHeight: r2(num(t.lineHeight, 1.15, 0.8, 2)), spacing: r2(num(t.spacing, 0, -0.1, 0.5)),
  };
}

/** Checks and tidies spec.editor. Images must be this campaign's own pictures; sound clips this activation's files or finished clips. */
export function cleanEditor(aid, e, T, sourceRow, notices = []) {
  if (!e || typeof e !== "object") return null;
  const files = new Map(all("SELECT id, name, mime FROM files WHERE activation_id=? AND deleted_at IS NULL", aid).map((f) => [f.id, f]));
  const layers = (Array.isArray(e.layers) ? e.layers : []).slice(0, 120).map((l, i) => {
    const n = i + 1;
    const kind = LAYER_KINDS.includes(l.kind) ? l.kind : "text";
    const start = r3(num(l.start, 0, 0, 3600)), end = r3(num(l.end, start + 2, 0, 3600));
    if (!(end > start)) throw httpError(400, `Layer ${n}: it must end after it starts.`);
    const out = {
      id: /^[\w-]{1,40}$/.test(String(l.id || "")) ? String(l.id) : `L${n}`, kind, track: Math.round(num(l.track, 0, 0, 11)), start, end,
      x: r2(num(l.x, 50, -50, 150)), y: r2(num(l.y, 50, -50, 150)), w: r2(num(l.w, kind === "text" || kind === "caption" ? 84 : 40, 1, 300)),
      rot: r2(num(l.rot, 0, -180, 180)), opacity: r2(num(l.opacity, 1, 0, 1)), in: anim(l.in), out: anim(l.out),
      from: ["you", "nodd", "director", "captions", "auto"].includes(l.from) ? l.from : "you", note: l.note ? str(l.note, 300) : null, name: l.name ? str(l.name, 80) : null,
    };
    if (kind === "text" || kind === "caption") {
      out.text = textProps(l.text, notices, n);
      if (kind === "text" && !out.text.value) throw httpError(400, `Layer ${n}: the text is empty.`);
    }
    if (kind === "caption") {
      out.words = (Array.isArray(l.words) ? l.words : []).slice(0, 80).map((w) => ({ w: str(w.w, 60).trim(), s: r3(num(w.s, start, 0, 3600)), e: r3(num(w.e, start, 0, 3600)) })).filter((w) => w.w);
      if (!out.words.length && !out.text.value) throw httpError(400, `Layer ${n}: a caption needs words.`);
      out.highlight = l.highlight ? hex(l.highlight, "#ffe58a") : null;
    }
    if (kind === "image") {
      const f = files.get(String(l.image?.file || ""));
      if (!f || !/^image\//.test(f.mime)) throw httpError(400, `Layer ${n}: the picture must be one of this campaign's files.`);
      const c = l.image?.crop;
      out.image = { file: f.id, name: f.name, radius: r2(num(l.image?.radius, 0, 0, 50)), blend: BLENDS.includes(l.image?.blend) ? l.image.blend : "normal",
        aspect: r3(num(l.image?.aspect, 1, 0.05, 20)), shadow: !!l.image?.shadow,
        crop: c && [c.x, c.y, c.w, c.h].every((v) => Number.isFinite(Number(v))) ? { x: r2(num(c.x, 0, 0, 100)), y: r2(num(c.y, 0, 0, 100)), w: r2(num(c.w, 100, 1, 100)), h: r2(num(c.h, 100, 1, 100)) } : null,
        cutout: l.image?.cutout && files.get(String(l.image.cutout)) ? String(l.image.cutout) : null };
    }
    if (kind === "html") {
      const h = l.html || {};
      const source = String(h.source || "");
      const P = htmlProblems(source);
      if (!source.trim()) P.push("is empty");
      if (P.length) throw httpError(400, `Layer ${n} (HTML): it ${P.join("; ")}.`);
      const params = {};
      for (const [k, p] of Object.entries(h.params || {}).slice(0, 24)) {
        if (!/^[a-zA-Z][\w-]{0,40}$/.test(k) || !["text", "color", "number"].includes(p?.type)) continue;
        params[k] = { label: str(p.label, 60), type: p.type, value: p.type === "number" ? num(p.value, 0, -1e6, 1e6) : p.type === "color" ? hex(p.value, "#ffffff") : str(p.value, 500),
          ...(p.type === "number" ? { min: Number.isFinite(Number(p.min)) ? Number(p.min) : undefined, max: Number.isFinite(Number(p.max)) ? Number(p.max) : undefined } : {}) };
      }
      out.html = { source, params, width: Math.round(num(h.width, 720, 20, 4000)), height: Math.round(num(h.height, 400, 20, 4000)), speed: r2(num(h.speed, 1, 0.1, 4)), name: str(h.name || "HTML", 60) };
    }
    return out;
  });
  const audio = (Array.isArray(e.audio) ? e.audio : []).slice(0, 40).map((c, i) => {
    const n = i + 1;
    const src = sourceRow({ source: c.source, id: c.src }, aid);
    if (!src.probe?.sound) throw httpError(400, `Sound ${n}: that file has no sound.`);
    const len = src.probe.seconds;
    const a = r3(num(c.in, 0, 0, len)), b = r3(num(c.out, len, 0, len + 0.05));
    if (!(b > a)) throw httpError(400, `Sound ${n}: the out point must come after the in point.`);
    return { id: /^[\w-]{1,40}$/.test(String(c.id || "")) ? String(c.id) : `A${n}`, source: src.source, src: src.id, name: str(c.name || src.label, 160), in: a, out: b,
      at: r3(num(c.at, 0, 0, 3600)), gain: r2(num(c.gain, 0, -60, 12)), fade_in: r2(num(c.fade_in, 0, 0, 10)), fade_out: r2(num(c.fade_out, 0, 0, 10)),
      track: Math.round(num(c.track, 1, 1, 8)), muted: !!c.muted };
  });
  const film = { gain: r2(num(e.film?.gain, 0, -60, 12)), muted: !!e.film?.muted };
  const tracks = (Array.isArray(e.tracks) ? e.tracks : []).slice(0, 24).map((t) => ({ key: str(t.key, 20), name: str(t.name, 40), hidden: !!t.hidden, muted: !!t.muted, locked: !!t.locked }));
  void T;
  return { v: 1, layers, audio, film, tracks, captions: e.captions && typeof e.captions === "object" ? { per: Math.round(num(e.captions.per, 4, 1, 12)) } : null };
}

/** The layers that are actually seen (not on a hidden track). */
export function shownLayers(ed) {
  if (!ed) return [];
  const hidden = new Set((ed.tracks || []).filter((t) => t.hidden).map((t) => t.key));
  return ed.layers.filter((l) => !hidden.has(`T${l.track}`) && !(l.kind === "caption" && hidden.has("CC")));
}
/** The sound clips that are heard. */
export function heardAudio(ed) {
  if (!ed) return [];
  const muted = new Set((ed.tracks || []).filter((t) => t.muted).map((t) => t.key));
  return ed.audio.filter((c) => !c.muted && !muted.has(`A${c.track}`));
}
export const sourceFileRow = (id) => one("SELECT * FROM files WHERE id=?", id);
