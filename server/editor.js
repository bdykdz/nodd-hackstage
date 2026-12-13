// The video editor (the owner's ask, 2026-12-13: "a mini CapCut inside the app"; screens 5.03–5.06). It opens on a
// finished video (the producer run's export) and works on that film's real material: its pieces (the clips, with the
// line-fixed dialogue already in their sound, read as it is), the film's own sound, other sound files of the campaign,
// and the edit's timeline (server/edits.js). On top: layers (text, the brand's pictures, HTML overlays, captions with
// word times), kept in spec.editor (server/editor-spec.js). Every save is a new version of the edit; "Export" renders
// it (FFmpeg for the picture and sound, Chromium for the layers, server/overlay-render.js) as a new export, and when it
// is done it becomes the video's film: the agency checks it again, then approve / send to the creator / download as before.
//
// Nodd's models help (claude-opus-5-5, askJSON): "Nodd proposes" reads the director's hand-over and lays what it can as
// layers (its exact words only, the brand's pictures); "Ask Nodd" turns a request into changes. Text only, plus the
// film's frames only when every talent's consent names Anthropic. Creative choices are the model's and the owner's:
// nothing here imposes a style or a template.
//
// Parts of the design come from Razvan's "nodd room" (his editor): the layer model, the HTML overlay rules and their
// generator prompt (adapted), the assistant's shape (a request in, changes out as one undo step).
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { CACHE, ROOT } from "./env.js";
import { all, insert, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { askJSON, imageBlock } from "./claude.js";
import { AI_LABEL, FONTS, cleanSpec, exportFile, exportProblems, newExport, newVersion, onExportDone, probe, py, runFile, safeFor, sourcePath, sourceRow, total } from "./edits.js";
import { sameWords } from "./autoedit.js";
import { latestBrief } from "./activations.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import { ANIMS, BLENDS, OVERLAY_FONTS, cleanEditor } from "./editor-spec.js";
import { transcribe } from "./stt.js";

const DIR = path.join(CACHE, "editor");
fs.mkdirSync(DIR, { recursive: true });
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const FAKE = () => process.env.NODD_FAKE_EDITOR_AI === "1"; // the smoke test only: Nodd's answers made up here, nothing sent
// Recording a demo only: a scripted "Ask Nodd" turn with a written reply and real edit operations. Never on a server that can
// call Claude (it needs NODD_NO_CLAUDE too). The recording's AI turn is scripted; the real one is askJSON below.
const DEMO = () => process.env.NODD_DEMO_EDITOR_AI === "1" && !!process.env.NODD_NO_CLAUDE;


const runRow = (a, id) => {
  const r = one("SELECT * FROM producer_runs WHERE id=? AND activation_id=?", id, a.id);
  if (!r) throw E(404, "err.noVideo", {}, "That isn't one of this campaign's videos.");
  return { ...r, state: JSON.parse(r.state || "{}"), options: JSON.parse(r.options || "{}") };
};
/** The film the video shows now (the producer's export, or the latest one made here). */
function filmOf(r) {
  const id = r.state.edit?.export;
  const x = id && one("SELECT * FROM exports WHERE id=?", id);
  if (!x || x.status !== "done") throw E(409, "err.noFilmYet", {}, "This video has no finished film to edit yet.");
  return x;
}
const srcKey = (s) => `${s.source}:${s.id}`;
function srcSha(s) {
  const row = s.source === "clip" ? one("SELECT sha256 FROM clips WHERE id=?", s.id) : one("SELECT sha256 FROM videos WHERE id=?", s.id);
  return row?.sha256 || null;
}

// ---------- the AI label, exactly as the export draws it (letters.py), for the preview ----------
async function labelPng(size) {
  const f = path.join(DIR, `label-${size}.png`);
  if (!fs.existsSync(f)) {
    const [W, H] = size.split("x").map(Number);
    const tmp = path.join(DIR, `.label-${newId("l")}.png`);
    await py("letters.py", { W, H, safe: safeFor(size), texts: [], labels: { texts: [AI_LABEL], font_file: FONTS["source-sans-3-bold"].file, file: tmp } }, 60000);
    fs.renameSync(tmp, f);
  }
  return `data:image/png;base64,${fs.readFileSync(f).toString("base64")}`;
}

// ---------- the timeline from an edit spec ----------
/** Texts drawn by letters.py (the automatic edit's) become text layers; four-corner texts stay as they are (drawn by the export). */
function layersFromTexts(spec) {
  const [W, H] = spec.size.split("x").map(Number);
  const fontOf = (f) => (/liberation-serif/.test(f) ? "Liberation Serif" : /narrow/.test(f) ? "Liberation Sans Narrow" : /liberation/.test(f) ? "Liberation Sans" : "Source Sans 3");
  const weightOf = (f) => (/bold/.test(f) ? 700 : /semibold/.test(f) ? 600 : 400);
  const safe = safeFor(spec.size);
  return spec.texts.filter((t) => t.position !== "corners").map((t, i) => ({
    id: `T${i + 1}`, kind: "text", track: 0, start: t.start, end: t.end, from: "auto", note: "from the automatic edit",
    x: t.position === "custom" ? t.x : 50, y: t.position === "custom" ? t.y : t.position === "top" ? Math.max(12, safe.t * 100 + 3) : t.position === "middle" ? 50 : (H > W ? 74 : 72) ,
    w: 84, rot: 0, opacity: 1, in: { kind: t.fade ? "fade" : "none", d: t.fade || 0 }, out: { kind: t.fade ? "fade" : "none", d: t.fade || 0 },
    text: { value: t.text, font: fontOf(t.font), size: t.size, weight: weightOf(t.font), color: t.color, stroke: null, strokeW: 0, shadow: t.box === "none",
      bg: t.box === "none" ? null : t.box === "solid" ? t.box_color : "#000000", bgOpacity: t.box === "solid" ? 1 : 0.55, align: "center", italic: false, upper: false, lineHeight: 1.15, spacing: 0 },
  }));
}
function projectOf(spec) {
  const editor = spec.editor || { v: 1, layers: layersFromTexts(spec), audio: [], film: { gain: 0, muted: false }, tracks: [], captions: null };
  return { size: spec.size, fps: spec.fps || 24, items: spec.items, music: spec.music || null, music_in_film: !!spec.music_in_film, treatment_id: spec.treatment_id || null,
    fixed_texts: spec.editor ? spec.texts : spec.texts.filter((t) => t.position === "corners"), editor };
}

/** The director's hand-over for this film: its graphics, "after", and the words in it (quoted) plus the brief's required wordings. */
function handover(a, r) {
  const f = r.state.film_id ? one("SELECT * FROM films WHERE id=?", r.state.film_id) : null;
  const film = f ? JSON.parse(f.film || "{}") : {};
  const graphics = (film.graphics || []).map((g) => (typeof g === "string" ? g : JSON.stringify(g)));
  const b = latestBrief(a.id);
  const required = b ? JSON.parse(b.required || "[]") : [];
  const quoted = new Set();
  for (const g of graphics) for (const m of g.matchAll(/(?<![\p{L}\d])'([^'\n]{2,90}?)'(?![\p{L}\d])|"([^"\n]{2,90})"|«([^»\n]{2,90})»|„([^”"\n]{2,90})[”"]/gu)) quoted.add((m[1] || m[2] || m[3] || m[4]).trim());
  return { film_id: f?.id || null, graphics, after: film.after || null, changes: film.changes || [], script: film.script || [], required, words: [...new Set([...required, ...quoted])] };
}

/** May Claude see this film's frames? Only when every talent in the campaign has a consent naming Anthropic. */
function framesAllowed(a) {
  const ids = all("SELECT talent_id FROM activation_talents WHERE activation_id=?", a.id).map((x) => x.talent_id);
  try { for (const id of ids) assertPictureAllowed(loadTalent(id), "anthropic"); return { ok: true }; } catch (e) { return { ok: false, why: e.message }; }
}

function sourcesOf(a, spec) {
  const out = new Map();
  const add = (s, extra = {}) => {
    try {
      const row = sourceRow(s, a.id);
      if (!out.has(srcKey(row))) out.set(srcKey(row), { source: row.source, id: row.id, label: row.label, url: row.url, kind: row.kind || "video", origin: row.origin || "clip",
        seconds: row.probe?.seconds ?? null, sound: !!row.probe?.sound, width: row.probe?.width ?? null, height: row.probe?.height ?? null, ...extra });
    } catch { /* not usable here */ }
  };
  for (const it of spec.items) {
    add(it, { inFilm: true });
    const v = it.source === "video" ? one("SELECT parent, origin FROM videos WHERE id=?", it.id) : null;
    if (v?.parent) add(JSON.parse(v.parent), { parentOf: it.id, role: "film-own-sound" }); // the model's own clip: its own sound, before the lines were laid
  }
  for (const c of spec.editor?.audio || []) add({ source: c.source, id: c.src });
  if (spec.music?.id) add({ source: "video", id: spec.music.id }, { role: "music" });
  const films = new Set(all("SELECT id FROM films WHERE activation_id=?", a.id).map((f) => f.id));
  for (const c of all("SELECT id, film_id FROM clips WHERE status='completed' AND file IS NOT NULL ORDER BY created_at DESC")) if (films.has(c.film_id)) add({ source: "clip", id: c.id });
  for (const v of all("SELECT id FROM videos WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 80", a.id)) add({ source: "video", id: v.id });
  return [...out.values()];
}

/** The film's versions here: the producer's film, then each export made in the editor. */
function versionsOf(r) {
  const rows = all("SELECT e.*, x.status, x.created_at xat, x.error FROM editor_exports e JOIN exports x ON x.id=e.export_id WHERE e.run_id=? ORDER BY e.created_at", r.id);
  const first = rows[0]?.prev_export || r.state.edit?.export;
  const cur = r.state.edit?.export;
  const list = [];
  if (first) list.push({ export: first, by: "nodd", status: "done", at: one("SELECT created_at FROM exports WHERE id=?", first)?.created_at || null });
  for (const x of rows) list.push({ export: x.export_id, by: "editor", status: x.status, at: x.xat, error: x.error || null });
  return list.map((v, i) => ({ ...v, n: i + 1, current: v.export === cur, url: v.status === "done" ? `/exports/${v.export}` : null }));
}

function transcriptsOf(spec) {
  const out = {};
  for (const it of spec.items) {
    const sha = srcSha(it);
    const f = sha && path.join(DIR, `stt-${sha}.json`);
    out[srcKey(it)] = f && fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")).words : null;
  }
  return out;
}
const latestJob = (kind, runId) => { const j = one(`SELECT * FROM jobs WHERE kind=? AND json_extract(payload,'$.runId')=? ORDER BY created_at DESC LIMIT 1`, kind, runId); return j ? jobView(j) : null; };
const jobBrief = (j) => j && { id: j.id, status: j.status, error: j.error, live: j.live, result: j.result, at: j.created_at };

async function editorView(a, r) {
  const x = filmOf(r);
  const spec = JSON.parse(x.spec);
  const v = one("SELECT * FROM edit_versions WHERE id=?", x.version_id);
  const files = all("SELECT id, name, mime, role FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", a.id)
    .filter((f) => /^image\//.test(f.mime)).map((f) => ({ id: f.id, name: f.name, role: f.role || null, url: `/files/${f.id}` }));
  const runs = all("SELECT id FROM producer_runs WHERE activation_id=? AND json_extract(state,'$.treatment_conv')=? ORDER BY created_at", a.id, r.state.treatment_conv || "");
  return {
    video: { id: r.id, n: Math.max(1, runs.findIndex((x2) => x2.id === r.id) + 1), test: !!r.options.test, conversation: r.state.treatment_conv || null },
    film: { export: x.id, url: `/exports/${x.id}`, edit: v.edit_id, version: v.version, version_id: v.id, seconds: r2(total(spec)) },
    project: projectOf(spec), safe: safeFor(spec.size), label: await labelPng(spec.size),
    sources: sourcesOf(a, spec), files, handover: handover(a, r), versions: versionsOf(r),
    transcripts: transcriptsOf(spec), frames: framesAllowed(a),
    jobs: { transcribe: jobBrief(latestJob("editor_transcribe", r.id)), propose: jobBrief(latestJob("editor_propose", r.id)) },
    fonts: OVERLAY_FONTS, anims: ANIMS, blends: BLENDS,
  };
}

// ---------- saving and exporting ----------
function saveVersion(a, r, body) {
  const x = filmOf(r);
  const e = one("SELECT * FROM edits WHERE id=?", x.edit_id);
  const { spec, notices } = cleanSpec(a.id, body?.spec || {});
  if (!spec.editor) throw E(400, "err.editorSpec", {}, "Nothing from the editor in this save.");
  const v = newVersion(e, spec, { note: body?.note ? String(body.note).slice(0, 2000) : "Edited in the video editor.", notices: JSON.stringify(notices), source: "editor" });
  update("edits", e.id, { updated_at: now() });
  return { v, e, spec, notices };
}
function exportVersion(a, r, body) {
  const { v, e, spec, notices } = saveVersion(a, r, body);
  const P = exportProblems(spec, a.id);
  if (P.length) throw E(400, "err.exportProblems", { problems: P.join(" ") }, P.join(" "));
  const x = newExport(v, e);
  insert("editor_exports", { id: newId("edx"), run_id: r.id, activation_id: a.id, export_id: x.id, version_id: v.id, prev_export: r.state.edit?.export || null, created_at: now() });
  return { export: x.id, version: v.version, notices };
}
/** An editor export that is done becomes the video's film (the one before is kept in the list of versions). */
onExportDone((exportId) => {
  const row = one("SELECT * FROM editor_exports WHERE export_id=? AND applied_at IS NULL", exportId);
  if (!row) return;
  const r = one("SELECT * FROM producer_runs WHERE id=?", row.run_id);
  if (!r) return;
  const s = JSON.parse(r.state || "{}");
  s.editor_history = [...(s.editor_history || []), { export: s.edit?.export || null, at: now() }];
  s.edit = { version: row.version_id, export: exportId, problems: null, by: "editor" };
  update("producer_runs", r.id, { state: JSON.stringify(s), updated_at: now() });
  update("editor_exports", row.id, { applied_at: now() });
  insert("producer_steps", { id: newId("pst"), run_id: r.id, at: now(), step: "edit", action: "edited",
    why: "Edited in the video editor: this export is now the video's film. It comes back to the agency's check before it is approved or sent.", detail: JSON.stringify({ export: exportId, before: row.prev_export }) });
});

// ---------- filmstrips and waveforms for the timeline (cached by the file's hash) ----------
async function strip(a, s) {
  const row = sourceRow(s, a.id), sha = srcSha(row);
  const len = row.probe?.seconds || 1, n = Math.min(60, Math.max(1, Math.ceil(len / Math.max(0.5, len / 40)))), interval = len / n;
  const f = path.join(DIR, `strip-${sha}-${n}.jpg`);
  if (!fs.existsSync(f)) {
    const tmp = `${f}.${process.pid}.tmp.jpg`;
    await runFile("ffmpeg", ["-v", "error", "-y", "-i", sourcePath(row), "-vf", `fps=${n / len},scale=-2:72,tile=${n}x1`, "-frames:v", "1", "-q:v", "5", tmp], 120000);
    fs.renameSync(tmp, f);
  }
  return { url: `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`, n, interval: r2(interval * 1000) / 1000, seconds: len, w: row.probe?.width, h: row.probe?.height };
}
async function peaks(a, s) {
  const row = sourceRow(s, a.id), sha = srcSha(row);
  if (!row.probe?.sound) return { peaks: [], perSecond: 50, seconds: row.probe?.seconds || 0 };
  const f = path.join(DIR, `peaks-${sha}.json`);
  if (!fs.existsSync(f)) {
    const pcm = await new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-i", sourcePath(row), "-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"], { encoding: "buffer", maxBuffer: 256 << 20, timeout: 120000 }, (e, out) => (e ? rej(e) : res(out))));
    const n = Math.floor(pcm.length / 2), step = 80, out = []; // 50 a second
    for (let i = 0; i < n; i += step) { let m = 0; for (let j = i; j < Math.min(n, i + step); j++) m = Math.max(m, Math.abs(pcm.readInt16LE(j * 2))); out.push(Math.round((m / 32768) * 1000) / 1000); }
    fs.writeFileSync(f, JSON.stringify({ peaks: out, perSecond: 50, seconds: n / 4000 }));
  }
  return JSON.parse(fs.readFileSync(f, "utf8"));
}

// ---------- captions: the words of each piece's sound, with times ----------
// transcribeFor(source) is the ONE place captions get their words. Owner's decision (2026-12-13): no local
// whisper; the shared cloud speech helper (ElevenLabs Scribe, word timestamps) is being added by another
// branch — at merge, call it here and return [{ w, s, e, p? }] (seconds). Until then: a transcript already
// cached in .cache/editor/stt-<sha>.json is used; NODD_FAKE_EDITOR_STT=1 (tests, the promo) makes up timed
// words from the piece's length; otherwise it says plainly that captions wait for the cloud helper.
async function transcribeFor(source, { language } = {}) {
  if (process.env.NODD_FAKE_EDITOR_STT === "1") {
    const dur = await new Promise((res) => execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", sourcePath(source)], { timeout: 30000 }, (e, o) => res(e ? 4 : Number(o) || 4)));
    const said = String(source.line || "Here are the words of this piece").split(/\s+/).filter(Boolean);
    const step = Math.max(0.12, (dur - 0.4) / Math.max(1, said.length));
    return { words: said.map((w, i) => ({ w, s: +(0.2 + i * step).toFixed(2), e: +(0.2 + (i + 0.9) * step).toFixed(2) })), model: "fake", language: language || "" };
  }
  // the shared cloud helper (server/stt.js: ElevenLabs Scribe, sent once, logged in costs; the click on "Captions" asks for it)
  const out = await transcribe(sourcePath(source), { language: language || "ro", purpose: "editor captions" });
  const words = out.segments.flatMap((sg) => sg.words).map((w) => ({ w: w.word, s: w.start, e: w.end, ...(w.p != null ? { p: w.p } : {}) }));
  return { words, model: out.model, language: out.language || language || "" };
}
registerHandler("editor_transcribe", async ({ sources, language }, job) => {
  const done = {};
  for (const [i, s] of sources.entries()) {
    const sha = srcSha(s);
    const f = path.join(DIR, `stt-${sha}.json`);
    if (!fs.existsSync(f)) {
      setLive(job.id, `listening to piece ${i + 1} of ${sources.length}`);
      const out = await transcribeFor(s, { language });
      fs.writeFileSync(f, JSON.stringify({ words: out.words, model: out.model, language: out.language, at: now() }));
    }
    done[srcKey(s)] = JSON.parse(fs.readFileSync(f, "utf8")).words.length;
  }
  return { words: done };
});

// ---------- Nodd proposes, and Ask Nodd (claude-opus-5-5, structured JSON) ----------
const FLAT_LAYER = {
  type: "object", additionalProperties: false,
  required: ["kind", "start", "end", "x", "y", "w", "rot", "words", "font", "size", "weight", "color", "stroke", "shadow", "box", "align", "upper", "file", "crop_x", "crop_y", "crop_w", "crop_h", "blend", "radius", "html", "html_w", "html_h", "anim_in", "anim_out", "anim_d", "why"],
  properties: {
    kind: { type: "string", enum: ["text", "image", "html"] }, start: { type: "number" }, end: { type: "number" },
    x: { type: "number", description: "centre, % of the frame's width" }, y: { type: "number", description: "centre, % of the frame's height" },
    w: { type: "number", description: "width, % of the frame's width (text: the box its lines wrap in)" }, rot: { type: "number" },
    words: { type: "string", description: "text: the words, exactly; \\n for a line break. Otherwise empty." },
    font: { type: "string", enum: OVERLAY_FONTS }, size: { type: "number", description: "text: letter height, % of the frame's height" },
    weight: { type: "number", enum: [400, 600, 700, 800, 900] }, color: { type: "string", description: "#rrggbb" },
    stroke: { type: "string", description: "outline colour #rrggbb, or empty" }, shadow: { type: "boolean" }, box: { type: "string", description: "box behind the text, #rrggbb, or empty" },
    align: { type: "string", enum: ["left", "center", "right"] }, upper: { type: "boolean" },
    file: { type: "string", description: "image: the file id of one of the brand's pictures. Otherwise empty." },
    crop_x: { type: "number" }, crop_y: { type: "number" }, crop_w: { type: "number" }, crop_h: { type: "number" },
    blend: { type: "string", enum: BLENDS }, radius: { type: "number", description: "rounded corners, % of the shorter side" },
    html: { type: "string", description: "html: the complete overlay (HTML + CSS + inline SVG, rules above). Otherwise empty." }, html_w: { type: "number" }, html_h: { type: "number" },
    anim_in: { type: "string", enum: ANIMS }, anim_out: { type: "string", enum: ANIMS }, anim_d: { type: "number" }, why: { type: "string" },
  },
};
const PROPOSE_SCHEMA = { type: "object", additionalProperties: false, required: ["layers", "hold_last", "not_done", "note"], properties: {
  layers: { type: "array", items: { ...FLAT_LAYER, required: [...FLAT_LAYER.required, "graphic"], properties: { ...FLAT_LAYER.properties, graphic: { type: "number", description: "which graphic of the hand-over (1…), 0 if none" } } } },
  hold_last: { type: "number", description: "seconds to hold the film's last frame longer, to make room (0 = none)" },
  not_done: { type: "array", items: { type: "object", additionalProperties: false, required: ["graphic", "why"], properties: { graphic: { type: "number" }, why: { type: "string" } } } },
  note: { type: "string" } } };
const ASK_SCHEMA = { type: "object", additionalProperties: false, required: ["reply", "add", "change", "remove", "pieces", "film_gain"], properties: {
  reply: { type: "string" }, add: { type: "array", items: FLAT_LAYER },
  change: { type: "array", items: { ...FLAT_LAYER, required: [...FLAT_LAYER.required, "id"], properties: { ...FLAT_LAYER.properties, id: { type: "string" } } } },
  remove: { type: "array", items: { type: "string" } },
  pieces: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "in", "out", "gain", "hold"], properties: { index: { type: "number" }, in: { type: "number" }, out: { type: "number" }, gain: { type: "number" }, hold: { type: "number" } } } },
  film_gain: { type: ["number", "null"] } } };

/** The tool, as the model is told it. Razvan's rules for HTML overlays (frame by frame, no JavaScript, inline only) are kept. */
const TOOL_FACTS = (W, H, safe) => `THE EDITOR. A vertical film of ${W}×${H} px. Over the picture go layers, each with a start and end (seconds), a centre (x, y in % of the frame), a width (% of the frame's width), a rotation, and an animation in and out (${ANIMS.join(", ")}; with a duration).
- text: words in one of these fonts: ${OVERLAY_FONTS.join(", ")} (they have every Romanian letter); letter height in % of the frame's height; weight; colour; an outline; a shadow; a box behind; alignment.
- image: one of the brand's pictures by its file id, cropped to a region of it (crop_x, crop_y, crop_w, crop_h in % of the picture; 0, 0, 100, 100 for all of it), blended normally, by multiply (a light background drops away over a darker picture) or screen, with rounded corners.
- html: an animated graphic drawn by the browser, frame by frame: only HTML + CSS + inline SVG, no JavaScript, no external URLs, fonts or @import (use the fonts above or generic sans-serif), animated only with CSS @keyframes (or SVG <animate>) as a pure function of time, time 0 = when the layer appears; fill-mode forwards/both; transparent background. Give its drawing size (html_w × html_h px); it is scaled to the layer's width.
The AI label "${AI_LABEL}" is always drawn by the export at the top left, from the first frame; keep layers off it. The safe area (TikTok/Reels buttons and caption) is the frame minus ${Math.round(safe.l * 100)}% left, ${Math.round(safe.t * 100)}% top, ${Math.round(safe.r * 100)}% right and ${Math.round(safe.b * 100)}% at the bottom; what must be read belongs inside it.
The editor can't follow a moving object, put a picture onto a surface in the scene, draw a character that moves like an animation, or add footage; it can hold the last frame longer.`;

function timelineText(spec, words) {
  const fps = spec.fps || 24;
  let t = 0;
  const pieces = spec.items.map((it, i) => { const d = Math.round((it.out - it.in) * (it.slow || 1) * fps) / fps + (it.hold || 0); const line = `${i + 1}. ${r2(t)}–${r2(t + d)} s: ${it.source} ${it.id}, from ${it.in} to ${it.out} s of it${it.hold ? `, last frame held ${it.hold} s` : ""}${it.gain ? `, sound ${it.gain} dB` : ""}`; t += d; return line; });
  const L = (spec.editor?.layers || []).map((l) => `- ${l.id} ${l.kind} ${r2(l.start)}–${r2(l.end)} s at (${l.x}%, ${l.y}%) width ${l.w}%: ${l.kind === "image" ? l.image?.name : l.kind === "html" ? l.html?.name : JSON.stringify(l.text?.value || (l.words || []).map((w) => w.w).join(" "))}`);
  return `THE FILM NOW: ${r2(t)} s, ${spec.size} at ${fps} fps.\nPieces:\n${pieces.join("\n")}\nLayers:\n${L.join("\n") || "(none)"}\n${words?.length ? `What is said, with times:\n${words.map((w) => `${r2(w.s)}–${r2(w.e)} ${w.w}`).join("\n")}` : "Nothing heard yet (no transcript)."}`;
}
/** The words on the timeline: each piece's transcript, moved to film time. */
function filmWords(spec) {
  const T_ = transcriptsOf(spec), fps = spec.fps || 24, out = [];
  let t = 0;
  for (const it of spec.items) {
    const d = Math.round((it.out - it.in) * (it.slow || 1) * fps) / fps;
    for (const w of T_[srcKey(it)] || []) if (w.s >= it.in && w.e <= it.out + 0.05) out.push({ w: w.w, s: r2(t + (w.s - it.in) * (it.slow || 1)), e: r2(t + (w.e - it.in) * (it.slow || 1)) });
    t += d + (it.hold || 0);
  }
  return out;
}

async function contentFor(a, r, spec, extra) {
  const [W, H] = spec.size.split("x").map(Number);
  const ho = handover(a, r);
  const files = all("SELECT id, name, mime, role FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", a.id).filter((f) => /^image\//.test(f.mime));
  const fa = framesAllowed(a);
  const content = [{ type: "text", text: TOOL_FACTS(W, H, safeFor(spec.size)) },
    { type: "text", text: `THE DIRECTOR'S HAND-OVER for this film.\nGraphics:\n${ho.graphics.map((g, i) => `${i + 1}. ${g}`).join("\n") || "(none)"}\nAfter: ${ho.after || "(nothing)"}\nChanges: ${(ho.changes || []).join(" | ") || "(none)"}\nThe script: ${ho.script.map((l) => `${l.who}: «${l.line}»`).join(" / ") || "(none)"}\nThe brief's required wordings, exactly: ${ho.required.map((q) => `«${q}»`).join(", ") || "(none)"}` },
    { type: "text", text: timelineText(spec, filmWords(spec)) }];
  // the brand's pictures: by name and size; the pictures themselves when they are a logo or a product, or when Anthropic may see this campaign's pictures
  content.push({ type: "text", text: `THE BRAND'S PICTURES (file id · name · what it is):\n${files.map((f) => `${f.id} · ${f.name} · ${f.role || "not labelled"}`).join("\n") || "(none)"}` });
  const { readVerifiedFile } = await import("./media.js");
  for (const f of files.slice(0, 8)) {
    if (!(fa.ok || ["logo", "product"].includes(f.role))) continue;
    const small = path.join(DIR, `brand-${f.id}.jpg`);
    if (!fs.existsSync(small)) {
      const src = path.join(DIR, `.src-${f.id}`); fs.writeFileSync(src, readVerifiedFile(one("SELECT * FROM files WHERE id=?", f.id)));
      try { await runFile("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "scale='min(640,iw)':-2", "-q:v", "4", small]); } finally { fs.rmSync(src, { force: true }); }
    }
    const pr = await probe(small);
    content.push({ type: "text", text: `${f.id} (${f.name}), shown ${pr.width}×${pr.height}:` }, imageBlock(fs.readFileSync(small), "image/jpeg"));
  }
  if (fa.ok) { // frames of the film as it is now, about one a second
    const x = filmOf(r), fdir = path.join(DIR, `frames-${x.id}`);
    if (!fs.existsSync(fdir)) { fs.mkdirSync(fdir); await runFile("ffmpeg", ["-v", "error", "-y", "-i", exportFile(x.id).path, "-vf", "fps=1,scale=360:-2", "-q:v", "4", path.join(fdir, "%03d.jpg")]).catch(() => {}); }
    const fr = fs.existsSync(fdir) ? fs.readdirSync(fdir).sort() : [];
    if (fr.length) { content.push({ type: "text", text: "THE FILM'S FRAMES, about one a second, each after its time:" }); fr.forEach((n, i) => content.push({ type: "text", text: `${i} s` }, imageBlock(fs.readFileSync(path.join(fdir, n)), "image/jpeg"))); }
  } else content.push({ type: "text", text: `No frames of the film: ${fa.why} Work from the hand-over and the times.` });
  content.push({ type: "text", text: extra });
  return { content, ho, files };
}

/** A flat layer from the model, as an editor layer (checked again by cleanEditor when saved). */
function layerFromFlat(o, i, from) {
  const id = `N${Date.now().toString(36)}${i}`;
  const base = { id, kind: o.kind, track: o.kind === "image" ? 1 : o.kind === "html" ? 2 : 0, start: r2(o.start), end: r2(o.end), x: r2(o.x), y: r2(o.y), w: r2(o.w), rot: r2(o.rot || 0), opacity: 1,
    in: { kind: o.anim_in, d: r2(o.anim_d || 0.3) }, out: { kind: o.anim_out, d: r2(o.anim_d || 0.3) }, from, note: o.why || null };
  if (o.kind === "text") base.text = { value: String(o.words || "").replace(/\\n/g, "\n"), font: o.font, size: o.size, weight: o.weight, color: o.color, stroke: o.stroke || null, strokeW: o.stroke ? 2 : 0, shadow: !!o.shadow, bg: o.box || null, bgOpacity: 0.7, align: o.align, italic: false, upper: !!o.upper, lineHeight: 1.15, spacing: 0 };
  if (o.kind === "image") base.image = { file: o.file, crop: { x: o.crop_x, y: o.crop_y, w: o.crop_w || 100, h: o.crop_h || 100 }, blend: o.blend, radius: o.radius || 0, aspect: 1 };
  if (o.kind === "html") base.html = { source: o.html, params: {}, width: o.html_w || 720, height: o.html_h || 400, speed: 1, name: (o.why || "HTML").slice(0, 40) };
  return base;
}
/** Each layer checked on its own (the bad ones are said and dropped); the picture's aspect is measured here. */
async function checkLayers(a, layers) {
  const ok = [], dropped = [];
  for (const l of layers) {
    try {
      if (l.kind === "image") { const f = one("SELECT * FROM files WHERE id=? AND activation_id=?", l.image.file, a.id); if (f) { const pr = await imageSize(f); if (pr) l.image.aspect = r2(((l.image.crop?.w || 100) / 100 * pr.w) / ((l.image.crop?.h || 100) / 100 * pr.h)); } }
      const c = cleanEditor(a.id, { layers: [l] }, null, sourceRow);
      ok.push({ ...c.layers[0], id: l.id });
    } catch (e) { dropped.push({ layer: l.kind, why: e.message }); }
  }
  return { ok, dropped };
}
async function imageSize(f) {
  const { readVerifiedFile } = await import("./media.js");
  const tmp = path.join(DIR, `.sz-${f.id}`);
  try { fs.writeFileSync(tmp, readVerifiedFile(f)); const pr = await probe(tmp); return pr.width ? { w: pr.width, h: pr.height } : null; }
  catch { return null; } finally { fs.rmSync(tmp, { force: true }); }
}

registerHandler("editor_propose", async ({ activationId, runId, spec, lang }, job) => {
  const a = one("SELECT * FROM activations WHERE id=?", activationId), r = runRow(a, runId);
  const ho = handover(a, r);
  let answer, usd = 0;
  if (FAKE()) { // the smoke test: a made-up answer, nothing sent anywhere
    const logo = all("SELECT * FROM files WHERE activation_id=? AND deleted_at IS NULL AND mime LIKE 'image/%' ORDER BY (name LIKE '%logo%') DESC, created_at", a.id)[0];
    const T_ = Math.max(2, total(spec)), w = ho.words.at(-1) || "Nodd";
    const flat = (o) => ({ x: 50, y: 50, w: 80, rot: 0, words: "", font: "Source Sans 3", size: 5, weight: 800, color: "#ffffff", stroke: "", shadow: true, box: "", align: "center", upper: false, file: "", crop_x: 0, crop_y: 0, crop_w: 100, crop_h: 100, blend: "normal", radius: 0, html: "", html_w: 0, html_h: 0, anim_in: "fade", anim_out: "fade", anim_d: 0.3, graphic: 0, ...o });
    answer = { layers: [flat({ kind: "text", start: r2(T_ - 2), end: r2(T_), y: 40, words: w, why: "" }), ...(logo ? [flat({ kind: "image", start: r2(T_ - 2), end: r2(T_), y: 60, w: 40, file: logo.id, why: "" })] : [])], hold_last: 0, not_done: [], note: "A made-up answer (this server sends nothing to Claude): the last words of the hand-over and the logo, on the last two seconds." };
  } else {
    setLive(job.id, "Nodd reads the hand-over");
    const { content } = await contentFor(a, r, spec, `YOUR TASK. The director left these graphics for editing. Lay as layers what this editor can do, as you judge best for this film: the words exactly as the hand-over or the brief writes them (nothing else in quotes on screen), the brand's pictures (cropped to the part you want, placed, scaled, animated), and HTML graphics where a drawn, animated element serves. Give each layer the graphic it comes from. If the film is too short for a moment the hand-over plans (an end card), you may hold the last frame longer (hold_last). For what can't be done here, say which graphic and why in not_done. Write "why" and "note" in ${lang === "ro" ? "Romanian" : "English"}.`);
    const res = await askJSON({ purpose: "video editor: overlays from the hand-over", effort: "high", schema: PROPOSE_SCHEMA, activationId: a.id, jobId: job.id,
      system: "You are the editor of a short vertical ad film made by Nodd. The director's hand-over says what was left for editing. You decide how it looks; the owner can change anything afterwards.", content });
    answer = res.data; usd = res.usd;
  }
  // exact words only: a text layer must be words of the hand-over's graphics or a required wording
  const graphicsFlat = ho.graphics.map(sameWords).join(" \n ");
  const dropped = [];
  const flats = answer.layers.filter((o) => {
    if (o.kind !== "text") return true;
    const w = sameWords(String(o.words).replace(/\\n|\n/g, " "));
    const ok = graphicsFlat.includes(w) || ho.required.some((q) => sameWords(q) === w);
    if (!ok) dropped.push({ layer: "text", why: `«${o.words}» isn't in the hand-over or the brief exactly, so it wasn't laid.` });
    return ok;
  });
  const { ok, dropped: bad } = await checkLayers(a, flats.map((o, i) => layerFromFlat(o, i, "nodd")));
  return { layers: ok, hold_last: r2(Math.max(0, Math.min(10, answer.hold_last || 0))), not_done: answer.not_done, note: answer.note, dropped: [...dropped, ...bad], usd: r2(usd), fake: FAKE() || undefined };
});

registerHandler("editor_ask", async ({ activationId, runId, spec, text, playhead, selected, lang }, job) => {
  const a = one("SELECT * FROM activations WHERE id=?", activationId), r = runRow(a, runId);
  let answer, usd = 0;
  if (FAKE()) answer = { reply: `(made up by the smoke test) ${text}`, add: [], change: [], remove: [], pieces: [], film_gain: null };
  else if (DEMO()) answer = demoAnswer(spec, String(text || ""));
  else {
    setLive(job.id, "Nodd reads your request");
    const { content } = await contentFor(a, r, spec, `THE REQUEST (the playhead is at ${r2(playhead || 0)} s${selected ? `; selected: ${selected}` : ""}):\n${String(text).slice(0, 4000)}\n\nAnswer with the changes that do it: layers to add, layers to change (give the layer's id and all its fields as they should be), layer ids to remove, pieces to change (index from 1, its in and out in its clip, its sound level in dB, seconds its last frame is held), and the film's own sound level in dB (null to leave it). Change only what the request needs. If it can't be done in this editor, say so in reply and why, and offer the closest thing it can do. Reply in ${lang === "ro" ? "Romanian" : "English"}, in one or two sentences.`);
    const res = await askJSON({ purpose: "video editor: a request", effort: "medium", schema: ASK_SCHEMA, activationId: a.id, jobId: job.id,
      system: "You are the editor of a short vertical ad film made by Nodd, working with the agency in its video editor. Do what they ask, as you judge best for the film.", content });
    answer = res.data; usd = res.usd;
  }
  const add = await checkLayers(a, answer.add.map((o, i) => layerFromFlat(o, i, "nodd")));
  const change = await checkLayers(a, answer.change.map((o, i) => ({ ...layerFromFlat(o, i, "nodd"), id: o.id })));
  return { reply: answer.reply, add: add.ok, change: change.ok, remove: answer.remove, pieces: answer.pieces, film_gain: answer.film_gain, dropped: [...add.dropped, ...change.dropped], usd: r2(usd), fake: FAKE() || undefined };
});

/** A layer as the model writes it (the flat schema), to send a change back the same way the real answer does. */
function flatOf(l) {
  const t = l.text || {}, im = l.image || {}, c = im.crop || { x: 0, y: 0, w: 100, h: 100 };
  return { id: l.id, kind: l.kind, start: l.start, end: l.end, x: l.x, y: l.y, w: l.w, rot: l.rot || 0, words: t.value || "", font: t.font || "Source Sans 3", size: t.size || 4.5, weight: t.weight || 800,
    color: t.color || "#ffffff", stroke: t.stroke || "", shadow: !!t.shadow, box: t.bg || "", align: t.align || "center", upper: !!t.upper, file: im.file || "", crop_x: c.x, crop_y: c.y, crop_w: c.w, crop_h: c.h,
    blend: im.blend || "normal", radius: im.radius || 0, html: l.html?.source || "", html_w: l.html?.width || 0, html_h: l.html?.height || 0, anim_in: l.in?.kind || "none", anim_out: l.out?.kind || "none", anim_d: l.in?.d || 0.3, why: l.note || "" };
}
/** The demo's scripted turn: "bigger" grows the last text, "earlier" brings the last picture in a second sooner. Real operations. */
function demoAnswer(spec, text) {
  const ls = spec.editor?.layers || [], T = total(spec);
  const lastOf = (k) => ls.filter((l) => l.kind === k).sort((a, b) => b.end - a.end)[0];
  const tx = lastOf("text"), im = lastOf("image"), change = [], did = [];
  if (tx && /bigger|larger|mai mare/i.test(text)) { const f = flatOf(tx); f.size = r2(Math.min(20, f.size * 1.35)); f.weight = 900; change.push(f); did.push(`the end line is a third bigger and heavier`); }
  if (im && /earlier|sooner|longer|mai devreme/i.test(text)) { const f = flatOf(im); f.start = r2(Math.max(0, im.start - 1)); f.end = r2(Math.min(T, im.end)); change.push(f); did.push(`the logo now comes in a second earlier, at ${f.start.toFixed(1)} s, so it reads before the cut`); }
  const reply = did.length ? `Done: ${did.join(", and ")}.` : "I couldn't find a text or a picture to change here.";
  return { reply: reply.charAt(0).toUpperCase() + reply.slice(1), add: [], change, remove: [], pieces: [], film_gain: null };
}

// ---------- the routes: /api/agency/campaigns/:id/videos/:run/editor… ----------
export async function editorApi(a, M, rest, body, lang) {
  const m = rest.match(/^\/videos\/([\w-]+)\/editor(?:\/([\w-]+)(?:\/([\w-]+)(?:\/([\w-]+))?)?)?$/);
  if (!m) return undefined;
  const r = runRow(a, m[1]), what = m[2] || "", arg = m[3], arg2 = m[4];
  if (M === "GET" && !what) return editorView(a, r);
  if (M === "PUT" && !what) { const { v, notices } = saveVersion(a, r, body); return { version: v.version, version_id: v.id, notices }; }
  if (M === "POST" && what === "export") return exportVersion(a, r, body);
  if (M === "GET" && what === "exports" && arg) {
    const x = one("SELECT id, status, error, checks, created_at, finished_at FROM exports WHERE id=? AND activation_id=?", arg, a.id);
    if (!x) throw E(404, "err.noFilm", {}, "No such export.");
    const j = one("SELECT * FROM jobs WHERE kind='export_render' AND json_extract(payload,'$.exportId')=? ORDER BY created_at DESC LIMIT 1", x.id);
    const c = x.checks ? JSON.parse(x.checks) : null;
    return { id: x.id, status: x.status, error: x.error, live: j ? jobView(j).live : null, url: x.status === "done" ? `/exports/${x.id}` : null, applied: !!one("SELECT 1 FROM editor_exports WHERE export_id=? AND applied_at IS NOT NULL", x.id),
      checks: c && { seconds: c.seconds?.got, label: !!c.label?.first_frame, sound: c.sound?.ok, layers: c.layers || [], stills: (c.stills || []).map((s) => ({ what: s.what, url: s.url })), required: c.required || [] } };
  }
  if (M === "GET" && (what === "strip" || what === "peaks") && arg && arg2) return what === "strip" ? strip(a, { source: arg, id: arg2 }) : peaks(a, { source: arg, id: arg2 });
  if (M === "GET" && what === "jobs" && arg) {
    const j = one("SELECT * FROM jobs WHERE id=? AND activation_id=? AND kind IN ('editor_transcribe','editor_propose','editor_ask')", arg, a.id);
    if (!j) throw E(404, "err.noJob", {}, "No such job.");
    return jobBrief(jobView(j));
  }
  if (M === "GET" && what === "transcripts") return { transcripts: transcriptsOf(JSON.parse(filmOf(r).spec)) };
  if (M === "POST" && what === "transcribe") {
    const spec = body?.spec ? cleanSpec(a.id, body.spec).spec : JSON.parse(filmOf(r).spec);
    const seen = new Set(), sources = spec.items.filter((it) => !seen.has(srcKey(it)) && seen.add(srcKey(it))).map((it) => ({ source: it.source, id: it.id }));
    const b = latestBrief(a.id), bl = String(b?.text || "");
    const language = /[ăâîșțş]/i.test(bl) ? "ro" : "";
    return jobBrief(jobView(enqueue("editor_transcribe", null, { activationId: a.id, runId: r.id, sources, language }, a.id)));
  }
  if (M === "POST" && what === "propose" && body?.auto) { // opening the editor proposes once per film, never again by itself
    const j = latestJob("editor_propose", r.id);
    if (j) return jobBrief(j);
  }
  if (M === "POST" && (what === "propose" || what === "ask")) {
    const spec = cleanSpec(a.id, body?.spec || JSON.parse(filmOf(r).spec)).spec;
    if (what === "ask" && !String(body?.text || "").trim()) throw E(400, "err.askEmpty", {}, "Tell Nodd what to change.");
    const talent = one("SELECT talent_id FROM activation_talents WHERE activation_id=? ORDER BY position LIMIT 1", a.id)?.talent_id || null;
    const j = enqueue(`editor_${what}`, talent, { activationId: a.id, runId: r.id, spec, text: body?.text || null, playhead: Number(body?.playhead) || 0, selected: body?.selected ? String(body.selected).slice(0, 200) : null, lang: lang || "en" }, a.id);
    return jobBrief(jobView(j));
  }
  return undefined;
}
