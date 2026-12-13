// Editing, built to docs/craft/editing.md. The video model makes the film whole; editing doesn't remake it. It:
//  1. lays the exact words on (text drawn by Pillow as transparent PNGs, laid over by FFmpeg, with the doc's 0.2 s fades);
//  2. repairs words the model wrote wrong inside a nearly still shot (server/relabel.py: the doc's relabel());
//  3. puts repaired sound back under the untouched picture (the picture stream is copied; its md5 must not change);
//  4. adds "Generat cu AI" to every export from the first frame, and "Aprobat de [name]" once the talent's approver approves.
// Every result is a new file; the model's clip is never changed. Joining follows the doc's join(): one frame rate and size,
// whole frames, each clip's own sound with 10 ms edges; a clip whose shape differs from the film's waits for your choice,
// crop or bars. Wording, font, size, place and times live in edit.json (one per version, one beside every export).
// Each export is checked (size, length, frames, sound and silence, black, loudness, the label, the required words) and
// gives stills of each text moment and of the label.
// Then the talent's approval: the approver named in the talent's rules opens a link (a phone page), sees the film, the
// treatment and what of the DNA was used, and approves or asks for changes in their own words (a new version of the edit).
// An approval writes a line in the rights register. Nothing is published from the app.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { CACHE, DATA, PUBLIC_URL, ROOT } from "./env.js";
import { all, db, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError } from "./media.js";
import { clipFile } from "./clips.js";
import { askJSON } from "./claude.js";
import { OLD_SECTIONS, PROVIDERS, SECTIONS, loadTalent, sectionLabel, talentContext } from "./talents.js";
import { latestBrief, talentsOf } from "./activations.js";
import { today } from "./dates.js";
import { musicOf, musicRecord } from "./music.js";
import { cleanEditor, heardAudio, shownLayers } from "./editor-spec.js";
import { renderOverlayFrames } from "./overlay-render.js";

export const VIDEO_DIR = path.join(DATA, "videos");
const EXPORT_DIR = path.join(DATA, "exports");
const EDIT_DIR = path.join(DATA, "edits");
const STILL_TMP = path.join(CACHE, "stills");
for (const d of [VIDEO_DIR, EXPORT_DIR, EDIT_DIR, STILL_TMP]) fs.mkdirSync(d, { recursive: true });
const PY = path.join(ROOT, ".cache/py");
const LIB = "/usr/share/fonts/truetype/liberation";
/** Fonts that have every Romanian letter (checked again, glyph by glyph, every time text is drawn). */
export const FONTS = {
  "source-sans-3-bold": { label: "Source Sans 3 Bold", file: path.join(ROOT, "assets/fonts/SourceSans3-Bold.ttf") },
  "source-sans-3-semibold": { label: "Source Sans 3 Semibold", file: path.join(ROOT, "assets/fonts/SourceSans3-Semibold.ttf") },
  "source-sans-3-regular": { label: "Source Sans 3 Regular", file: path.join(ROOT, "assets/fonts/SourceSans3-Regular.ttf") },
  "liberation-sans-bold": { label: "Liberation Sans Bold", file: `${LIB}/LiberationSans-Bold.ttf` },
  "liberation-sans": { label: "Liberation Sans", file: `${LIB}/LiberationSans-Regular.ttf` },
  "liberation-sans-narrow-bold": { label: "Liberation Sans Narrow Bold", file: `${LIB}/LiberationSansNarrow-Bold.ttf` },
  "liberation-serif-bold": { label: "Liberation Serif Bold", file: `${LIB}/LiberationSerif-Bold.ttf` },
  "liberation-serif": { label: "Liberation Serif", file: `${LIB}/LiberationSerif-Regular.ttf` },
};
export const TEXT_FONT = "source-sans-3-bold"; // the doc: Source Sans 3, Bold for short lines
const LABEL_FONT = "source-sans-3-bold";
export const AI_LABEL = "Generat cu AI";
export const SIZES = { "720x1280": "9:16 · 720×1280", "1080x1920": "9:16 · 1080×1920", "1080x1350": "4:5 · 1080×1350", "1080x1080": "1:1 · 1080×1080", "1280x720": "16:9 · 1280×720", "1920x1080": "16:9 · 1920×1080" };
export const DEFAULT_SIZE = "720x1280"; // the doc's join(): w=720, h=1280
export const FRAME_RATES = [24, 25, 30];
const DEFAULT_FPS = 24;          // the doc's join(): fps=24
/** Where text may go. Vertical films: out of the bottom 20% and the right 10% (TikTok/Reels buttons and caption) and the top 7%;
 *  5% on the left. Other shapes: 5% on every side. The AI label keeps its own place (top left, 5%). */
export function safeFor(size) {
  const [W, H] = String(size).split("x").map(Number);
  return H > W ? { l: 0.05, t: 0.07, r: 0.10, b: 0.20 } : { l: 0.05, t: 0.05, r: 0.05, b: 0.05 };
}
const SOFTEN = "unsharp=7:7:-0.45:7:7:-0.25,eq=saturation=0.92:contrast=0.97:gamma=1.02"; // the doc's gentle softening
const UPLOAD_LIMIT = 1024 * 1024 * 1024;
const VIDEO_EXT = [".mp4", ".mov", ".m4v", ".webm", ".mkv"];
const AUDIO_EXT = [".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg"];
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const live = (table, id, what) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, `No such ${what}.`); return r; };

// ---------- files: hashed once, refused if changed ----------
const verified = new Map();
export function hashFile(p) { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"); }
function checked(p, sha, what) {
  let st;
  try { st = fs.statSync(p); } catch { throw httpError(409, `${what}: the file is missing.`); }
  const c = verified.get(p);
  if (c && c.m === st.mtimeMs && c.s === st.size) return p;
  if (hashFile(p) !== sha) throw httpError(409, `${what}: the file changed since it was stored (hash mismatch) — refused.`);
  verified.set(p, { m: st.mtimeMs, s: st.size });
  return p;
}
export function storeOnce(tmp, final) { // never overwrite: link fails if the name exists
  fs.linkSync(tmp, final);
  fs.unlinkSync(tmp);
  fs.chmodSync(final, 0o444);
}
function writeOnce(file, text) { fs.writeFileSync(file, text, { flag: "wx", mode: 0o444 }); return crypto.createHash("sha256").update(text).digest("hex"); }

export function runFile(cmd, args, timeout = 10 * 60 * 1000) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout, maxBuffer: 64 * 1024 * 1024 }, (err, out, errOut) => {
    if (err) reject(Object.assign(new Error(`${path.basename(cmd)}: ${String(errOut || err.message).trim().slice(-800)}`), { out, errOut }));
    else resolve({ out, err: errOut });
  }));
}
/** A Python helper that prints JSON; a refusal it explains ({"error"}) comes back as a plain message. */
export async function py(script, job, timeout) {
  const file = path.join(STILL_TMP, `${newId("job")}.json`);
  fs.writeFileSync(file, JSON.stringify(job));
  try {
    const { out } = await runFile("python3", ["-I", path.join(ROOT, "server", script), PY, file], timeout);
    return JSON.parse(out);
  } catch (e) {
    let msg = e.message;
    try { msg = JSON.parse(e.out).error || msg; } catch { /* not JSON */ }
    throw httpError(400, msg);
  } finally { fs.rmSync(file, { force: true }); }
}

/** What a file is (ffprobe): seconds, the size it plays at (rotation applied), frame rate, whether it has sound. */
export function probe(p) {
  return new Promise((resolve) => execFile("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,width,height,r_frame_rate:stream_side_data=rotation:stream_tags=rotate:format=duration", "-of", "json", p], { timeout: 60000 }, (err, out) => {
    if (err) return resolve({ error: `ffprobe: ${String(err.message).slice(0, 300)}` });
    try {
      const j = JSON.parse(out);
      const v = j.streams.find((s) => s.codec_type === "video");
      const sound = j.streams.some((s) => s.codec_type === "audio");
      if (!v) return resolve(sound ? { kind: "audio", seconds: r2(j.format?.duration), sound } : { error: "no picture or sound in this file" });
      const rot = Number(v.side_data_list?.find((d) => d.rotation != null)?.rotation ?? v.tags?.rotate ?? 0);
      const turn = Math.abs(rot) % 180 === 90;
      const [n, d] = String(v.r_frame_rate || "0/1").split("/").map(Number);
      resolve({ kind: "video", seconds: r2(j.format?.duration), width: turn ? v.height : v.width, height: turn ? v.width : v.height,
        fps: d ? Math.round((n / d) * 100) / 100 : null, fps_r: v.r_frame_rate, sound });
    } catch (e) { resolve({ error: `ffprobe: ${e.message}` }); }
  }));
}

// ---------- uploads (raw body, streamed to disk): clips, and sound to put back under a picture ----------
export async function uploadVideo(req, activationId, rawName, origin = "upload") {
  live("activations", activationId, "activation");
  const name = String(rawName || "clip.mp4").replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "clip.mp4";
  const ext = path.extname(name).toLowerCase();
  const audio = AUDIO_EXT.includes(ext);
  if (!VIDEO_EXT.includes(ext) && !audio) throw httpError(400, `I take clips (${VIDEO_EXT.join(", ")}) and sound (${AUDIO_EXT.join(", ")}); ${ext || "this file"} isn't one of them.`);
  const id = newId("vid");
  const tmp = path.join(VIDEO_DIR, `.up-${id}`);
  const hash = crypto.createHash("sha256");
  let size = 0;
  try {
    await pipeline(req, async function* (src) {
      for await (const c of src) {
        size += c.length;
        if (size > UPLOAD_LIMIT) throw httpError(413, "That file is over 1 GB.");
        hash.update(c);
        yield c;
      }
    }, fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }));
    if (!size) throw httpError(400, "The file was empty.");
    const pr = await probe(tmp);
    if (pr.error || !(pr.seconds > 0)) throw httpError(400, `That doesn't play (${pr.error || "no length"}).`);
    if (origin === "song" && !pr.sound) throw httpError(400, "That file has no sound.");
    if (!audio && origin !== "song" && pr.kind !== "video") throw httpError(400, "That file has no picture.");
    const file = `${id}${ext}`;
    storeOnce(tmp, path.join(VIDEO_DIR, file));
    return insert("videos", { id, activation_id: activationId, name, file, sha256: hash.digest("hex"), bytes: size, probe: JSON.stringify(pr),
      kind: audio || origin === "song" ? "audio" : "video", origin, created_at: now() });
  } finally { fs.rmSync(tmp, { force: true }); }
}
on("DELETE", "/api/videos/:id", ({ params }) => { // hidden from the list; the file stays (an export may use it)
  update("videos", live("videos", params.id, "clip").id, { deleted_at: now() });
  return { ok: true };
});

// ---------- sources ----------
function clipSource(c) {
  return { source: "clip", id: c.id, label: `${c.shot_name ? `“${c.shot_name}”` : "clip"}${c.take > 1 ? ` take ${c.take}` : ""} · ${c.model}${c.mode === "test" ? " · TEST" : ""}`,
    mode: c.mode, film_id: c.film_id, probe: c.probe ? JSON.parse(c.probe) : null, url: `/clips/${c.id}`, created_at: c.created_at, talent_ids: JSON.parse(c.talent_ids || "[]") };
}
function videoSource(v) {
  return { source: "video", id: v.id, label: v.name, file: v.file, sha256: v.sha256, probe: JSON.parse(v.probe || "null"), url: `/videos/${v.id}`, created_at: v.created_at, deleted: !!v.deleted_at,
    kind: v.kind || "video", origin: v.origin || "upload", parent: v.parent ? JSON.parse(v.parent) : null, params: v.params ? JSON.parse(v.params) : null,
    report: v.report ? JSON.parse(v.report) : null, check: v.check_file ? `/videos/${v.id}/check` : null };
}
function sourcesOf(aid) {
  const films = new Set(all("SELECT id FROM films WHERE activation_id=?", aid).map((f) => f.id));
  const vids = all("SELECT * FROM videos WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at DESC", aid).map(videoSource);
  return {
    clips: all("SELECT * FROM clips WHERE status='completed' AND file IS NOT NULL ORDER BY created_at DESC").map(clipSource).map((c) => ({ ...c, here: films.has(c.film_id) })),
    videos: vids.filter((v) => v.kind !== "audio"),
    sounds: vids.filter((v) => v.kind === "audio"),
  };
}
export function sourceRow(item, aid) {
  if (item.source === "clip") {
    const c = one("SELECT * FROM clips WHERE id=?", item.id);
    if (!c || c.status !== "completed" || !c.file) throw httpError(400, `Clip ${item.id} isn't a finished film.`);
    return clipSource(c);
  }
  if (item.source === "video") {
    const v = one("SELECT * FROM videos WHERE id=? AND activation_id=?", item.id, aid);
    if (!v) throw httpError(400, `No uploaded clip ${item.id} on this activation.`);
    return videoSource(v);
  }
  throw httpError(400, "A piece is a generated clip or an uploaded one.");
}
export function sourcePath(item) {
  if (item.source === "clip") return clipFile(item.id).path; // hash-checked there
  const v = one("SELECT * FROM videos WHERE id=?", item.id);
  return checked(path.join(VIDEO_DIR, v.file), v.sha256, `Clip “${v.name}”`);
}

// ---------- the edit (edit.json) ----------
const shapeDiffers = (p, W, H) => p?.width && p?.height && Math.abs(p.width / p.height - W / H) / (W / H) > 0.01;
const CEDILLA = { "ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț" };
/** Checks and tidies an edit. Returns the spec and what was changed in your words (cedillas turned into commas). */
export function cleanSpec(aid, s = {}) {
  const notices = [];
  const size = SIZES[s.size] ? s.size : DEFAULT_SIZE;
  const [W, H] = size.split("x").map(Number);
  const fps = FRAME_RATES.includes(Number(s.fps)) ? Number(s.fps) : DEFAULT_FPS;
  const items = (Array.isArray(s.items) ? s.items : []).slice(0, 80).map((it, i) => {
    const src = sourceRow(it, aid);
    if (src.kind === "audio") throw httpError(400, `Piece ${i + 1} is a sound file, not a clip.`);
    const len = src.probe?.seconds;
    const a = r2(Math.max(0, Number(it.in) || 0));
    const b = r2(it.out == null || it.out === "" ? len : Number(it.out));
    if (!Number.isFinite(b) || b <= a) throw httpError(400, `Piece ${i + 1}: the out point must come after the in point.`);
    if (len && b > len + 0.05) throw httpError(400, `Piece ${i + 1}: out at ${b} s, but the clip is ${len} s long.`);
    const out = { source: src.source, id: src.id, in: a, out: b, fit: ["crop", "bars"].includes(it.fit) ? it.fit : null };
    if (it.crop && [it.crop.w, it.crop.h].every((v) => Number(v) > 0)) { // crop for a reaction, in the clip's own pixels
      const c = Object.fromEntries(["x", "y", "w", "h"].map((k) => [k, Math.max(0, Math.round(Number(it.crop[k]) || 0))]));
      if (src.probe?.width && (c.x + c.w > src.probe.width || c.y + c.h > src.probe.height)) throw httpError(400, `Piece ${i + 1}: the crop goes outside the clip (${src.probe.width}×${src.probe.height}).`);
      c.w -= c.w % 2; c.h -= c.h % 2;
      out.crop = c;
    }
    const hold = r2(Number(it.hold) || 0);
    if (hold < 0 || hold > 10) throw httpError(400, `Piece ${i + 1}: hold the last frame for 0 to 10 s.`);
    if (hold) out.hold = hold;
    const slow = Math.round((Number(it.slow) || 1) * 100) / 100;
    if (slow < 1 || slow > 2) throw httpError(400, `Piece ${i + 1}: slow by 1 to 2 times (never stretch speech).`);
    if (slow !== 1) out.slow = slow;
    if (it.soften) out.soften = true;
    const gain = r2(Number(it.gain) || 0); // the piece's own sound, in dB (the video editor)
    if (gain < -60 || gain > 12) throw httpError(400, `Piece ${i + 1}: its sound level is −60 to +12 dB.`);
    if (gain) out.gain = gain;
    return out;
  });
  const texts = (Array.isArray(s.texts) ? s.texts : []).slice(0, 60).map((t, i) => {
    let text = String(t.text ?? "").normalize("NFC").replace(/\r/g, "").trim().slice(0, 500);
    if (/[şţŞŢ]/.test(text)) {
      const found = [...new Set(text.match(/[şţŞŢ]/g))];
      text = text.replace(/[şţŞŢ]/g, (c) => CEDILLA[c]);
      notices.push(`Text ${i + 1}: ${found.join(" ")} (cedilla) turned into ${found.map((c) => CEDILLA[c]).join(" ")} (comma below).`);
    }
    if (!text) throw httpError(400, `Text ${i + 1} is empty.`);
    const start = r2(Math.max(0, Number(t.start) || 0));
    const end = r2(Number(t.end));
    if (!Number.isFinite(end) || end <= start) throw httpError(400, `Text ${i + 1}: it must end after it starts.`);
    const size = Number(t.size) || 4.5;
    if (size < 1.5 || size > 15) throw httpError(400, `Text ${i + 1}: size is a share of the film's height, from 1.5 to 15 (%).`);
    const fade = t.fade == null || t.fade === "" ? 0.2 : r2(Number(t.fade)); // the doc's fade=.2
    if (!(fade >= 0) || fade > (end - start) / 2) throw httpError(400, `Text ${i + 1}: the fade must fit twice in its time on screen.`);
    const position = ["top", "middle", "bottom", "custom", "corners"].includes(t.position) ? t.position : "bottom";
    const out = { text, start, end, position, font: FONTS[t.font] ? t.font : TEXT_FONT, size, color: /^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color.toLowerCase() : "#ffffff",
      box: t.box === true ? "shade" : ["shade", "solid"].includes(t.box) ? t.box : "none", fade };
    if (out.box === "solid") out.box_color = /^#[0-9a-f]{6}$/i.test(t.box_color || "") ? t.box_color.toLowerCase() : "#000000";
    if (position === "custom") {
      out.x = r2(Number(t.x)); out.y = r2(Number(t.y));
      if (![out.x, out.y].every((v) => v >= 0 && v <= 100)) throw httpError(400, `Text ${i + 1}: its place is a point in the frame, 0–100% across and down.`);
    }
    if (position === "corners") {
      const c = Array.isArray(t.corners) ? t.corners.map((p) => [Math.round(Number(p?.[0])), Math.round(Number(p?.[1]))]) : [];
      if (c.length !== 4 || c.flat().some((v) => !Number.isFinite(v) || v < -W || v > 2 * W)) throw httpError(400, `Text ${i + 1}: give its four corners (top left, top right, bottom right, bottom left) in film pixels.`);
      out.corners = c;
    }
    return out;
  });
  // the music track: a fragment of a sound file, placed in the film, at a level, lowered under speech, with fades
  let music = null;
  if (s.music && s.music.id) {
    const v = one("SELECT * FROM videos WHERE id=? AND activation_id=? AND deleted_at IS NULL", String(s.music.id), aid);
    const pr = v ? JSON.parse(v.probe || "{}") : null;
    if (!v || !pr.sound) throw httpError(400, "The music track must be a sound file uploaded on this activation.");
    const from = r2(Math.max(0, Number(s.music.from) || 0)), to = r2(s.music.to == null || s.music.to === "" ? pr.seconds : Number(s.music.to));
    if (!(to > from) || to > pr.seconds + 0.05) throw httpError(400, `Music: the fragment must end after it starts, inside the file (${pr.seconds} s).`);
    const at = r2(Number(s.music.at) || 0), level = r2(s.music.level == null || s.music.level === "" ? -10 : Number(s.music.level));
    if (!(at >= 0)) throw httpError(400, "Music: it starts at 0 s or later in the film.");
    if (!(level >= -40 && level <= 6)) throw httpError(400, "Music: the level is −40 to +6 dB.");
    const fade = (k, d) => { const x = s.music[k] == null || s.music[k] === "" ? d : r2(Number(s.music[k])); if (!(x >= 0 && x <= 10)) throw httpError(400, "Music: fades are 0 to 10 s."); return x; };
    music = { id: v.id, name: v.name, from, to, at, level, duck: s.music.duck !== false, fade_in: fade("fade_in", 0.5), fade_out: fade("fade_out", 1.5) };
  }
  const music_in_film = musicOf(aid).kind === "scene"; // made by the video model with the voices; it can't be taken out
  let treatment_id = s.treatment_id || null;
  if (treatment_id && !one("SELECT 1 FROM treatments WHERE id=? AND activation_id=?", treatment_id, aid)) throw httpError(400, "That treatment isn't on this activation.");
  const editor = s.editor ? cleanEditor(aid, s.editor, null, sourceRow, notices) : null; // the video editor's layers and sound (server/editor-spec.js)
  return { spec: { size, fps, items, texts, music, music_in_film, treatment_id, ...(editor ? { editor } : {}) }, notices };
}
/** How long a piece runs in the film: whole frames (the doc's join), slowed, plus any held frame. */
export function pieceFrames(it, fps) {
  const n = Math.round((it.out - it.in) * (it.slow || 1) * fps);
  return { n, hold: Math.round((it.hold || 0) * fps), d: (n + Math.round((it.hold || 0) * fps)) / fps };
}
export const total = (spec) => spec.items.reduce((s, it) => s + pieceFrames(it, spec.fps || DEFAULT_FPS).d, 0);
/** What stops an export (said plainly; nothing is chosen for you). */
export function exportProblems(spec, aid) {
  const P = [];
  if (!spec.items.length) P.push("Add at least one clip.");
  const [W, H] = spec.size.split("x").map(Number);
  spec.items.forEach((it, i) => {
    let src;
    try { src = sourceRow(it, aid); } catch (e) { return P.push(`Piece ${i + 1}: ${e.message}`); }
    const p = it.crop ? { width: it.crop.w, height: it.crop.h } : src.probe;
    if (!it.fit && shapeDiffers(p, W, H)) P.push(`Piece ${i + 1} (${src.label}) is ${p.width}×${p.height}, a different shape from the film (${W}×${H}): choose crop or bars.`);
  });
  const T = total(spec);
  spec.texts.forEach((t, i) => { if (t.start >= T) P.push(`Text ${i + 1} starts at ${t.start} s, after the film ends (${r2(T)} s).`); });
  return P;
}
/** edit.json: what the words are, in which font and size, where and when. The words can change without filming again. */
function editJSON(e, v, extra = {}) {
  const spec = JSON.parse(v.spec);
  return JSON.stringify({ edit: e.name, edit_id: e.id, version: v.version, ...extra, size: spec.size, fps: spec.fps || DEFAULT_FPS, treatment_id: spec.treatment_id,
    pieces: spec.items, texts: spec.texts.map((t) => ({ ...t, font_file: path.basename(FONTS[t.font || TEXT_FONT].file) })), safe_area: safeFor(spec.size),
    music: spec.music || null, music_in_film: !!spec.music_in_film, ...(spec.editor ? { editor: spec.editor } : {}) }, null, 2);
}
export function newVersion(e, spec, fields) {
  const v = (one("SELECT MAX(version) n FROM edit_versions WHERE edit_id=?", e.id).n || 0) + 1;
  const row = insert("edit_versions", { id: newId("ev"), edit_id: e.id, version: v, spec: JSON.stringify(spec), created_at: now(), source: "you", ...fields });
  fs.mkdirSync(path.join(EDIT_DIR, e.id), { recursive: true });
  writeOnce(path.join(EDIT_DIR, e.id, `v${v}.edit.json`), editJSON(e, row));
  return row;
}

export function versionView(v) { return { ...v, spec: JSON.parse(v.spec), notices: JSON.parse(v.notices || "[]"), summary: v.summary ? JSON.parse(v.summary) : null }; }
on("POST", "/api/activations/:id/edits", ({ params, body }) => {
  const a = live("activations", params.id, "activation");
  const n = one("SELECT COUNT(*) n FROM edits WHERE activation_id=?", a.id).n;
  const e = insert("edits", { id: newId("edit"), activation_id: a.id, name: String(body.name || "").trim().slice(0, 120) || `Edit ${n + 1}`, created_at: now(), updated_at: now() });
  const tr = one("SELECT id FROM treatments WHERE activation_id=? ORDER BY version DESC LIMIT 1", a.id);
  newVersion(e, cleanSpec(a.id, { treatment_id: tr?.id }).spec, { note: null });
  return e;
});
on("POST", "/api/edits/:id/versions", ({ params, body }) => {
  const e = live("edits", params.id, "edit");
  const { spec, notices } = cleanSpec(e.activation_id, body.spec);
  const row = newVersion(e, spec, { note: body.note ? String(body.note).slice(0, 2000) : null, notices: JSON.stringify(notices) });
  update("edits", e.id, { updated_at: now(), ...(body.name ? { name: String(body.name).trim().slice(0, 120) } : {}) });
  return versionView(row);
});
on("GET", "/api/edit-versions/:id/edit.json", ({ params }) => { // as stored beside the version
  const v = live("edit_versions", params.id, "version");
  return JSON.parse(fs.readFileSync(path.join(EDIT_DIR, v.edit_id, `v${v.version}.edit.json`), "utf8"));
});

// ---------- texts as pictures ----------
function textJob(spec, labels, dir) {
  const [W, H] = spec.size.split("x").map(Number);
  return {
    W, H, safe: safeFor(spec.size),
    texts: spec.texts.map((t, j) => ({ ...t, font_file: FONTS[t.font || TEXT_FONT].file, size_px: Math.max(8, Math.round((H * t.size) / 100)), file: path.join(dir, `text-${j}.png`) })),
    labels: labels ? { texts: labels, font_file: FONTS[LABEL_FONT].file, file: path.join(dir, "labels.png") } : null,
  };
}
/** Where the film is at second t: which piece, and which second of its clip. */
function pieceAt(spec, t) {
  const fps = spec.fps || DEFAULT_FPS;
  let start = 0;
  for (const [i, it] of spec.items.entries()) {
    const pf = pieceFrames(it, fps);
    if (t < start + pf.d || i === spec.items.length - 1) {
      const local = Math.min(Math.max(0, t - start), (pf.n - 1) / fps); // in a held frame: the last frame
      return { i, it, src: r2(it.in + local / (it.slow || 1)) };
    }
    start += pf.d;
  }
  return null;
}
/** The picture chain of one piece, without the time parts (also used for stills). */
function pictureChain(it, W, H) {
  const parts = [];
  if (it.crop) parts.push(`crop=${it.crop.w}:${it.crop.h}:${it.crop.x}:${it.crop.y}`); // the doc's crop for a reaction
  if (it.soften) parts.push(SOFTEN);
  parts.push(it.fit === "bars"
    ? `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
    : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`);
  parts.push("setsar=1");
  return parts.join(",");
}
/** A still of the film at second t, as it will look: the piece, the texts on screen then, and the label. */
async function stillAt(aid, spec, t, labels, out, hide = new Set()) {
  const at = pieceAt(spec, t);
  if (!at) throw httpError(400, "The edit has no clips yet.");
  const [W, H] = spec.size.split("x").map(Number);
  const dir = fs.mkdtempSync(path.join(STILL_TMP, "s-"));
  try {
    const frame = path.join(dir, "frame.png");
    await runFile("ffmpeg", ["-v", "error", "-y", "-ss", String(at.src), "-i", sourcePath(at.it), "-frames:v", "1", "-vf", pictureChain(at.it, W, H), frame], 120000);
    const job = textJob(spec, labels, dir);
    job.still = { frame, out, show: spec.texts.map((x, j) => (t >= x.start && t <= x.end && !hide.has(j) ? j : -1)).filter((j) => j >= 0) };
    return await py("letters.py", job, 120000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
on("POST", "/api/activations/:id/still", async ({ params, body }) => { // for the editor: what a moment will look like, and where its texts sit
  const a = live("activations", params.id, "activation");
  // a text waiting for its four corners (or still empty) isn't drawn yet; the others are
  const pending = new Set();
  const raw = { ...(body.spec || {}), texts: (body.spec?.texts || []).map((t, j) => {
    if ((t.position === "corners" && !(Array.isArray(t.corners) && t.corners.length === 4)) || !String(t.text ?? "").trim()) { pending.add(j); return { ...t, position: "middle", text: "·" }; }
    return t;
  }) };
  const { spec, notices } = cleanSpec(a.id, raw);
  const t = Math.max(0, Number(body.t) || 0);
  const out = path.join(STILL_TMP, `${newId("still")}.png`);
  try {
    const report = await stillAt(a.id, spec, t, [AI_LABEL], out, pending);
    const texts = report.texts.map((r, j) => (pending.has(j) ? { edge: "not placed yet", inside_safe: true, pending: true } : r));
    return { t, png: `data:image/png;base64,${fs.readFileSync(out).toString("base64")}`, texts, notices, size: spec.size };
  } finally { fs.rmSync(out, { force: true }); }
});
on("POST", "/api/activations/:id/source-frame", async ({ params, body }) => { // a clip's own frame, in its own pixels (to mark a box or a crop)
  const a = live("activations", params.id, "activation");
  const src = sourceRow(body, a.id);
  const out = path.join(STILL_TMP, `${newId("frame")}.png`);
  try {
    await runFile("ffmpeg", ["-v", "error", "-y", "-ss", String(Math.max(0, Number(body.t) || 0)), "-i", sourcePath(body), "-frames:v", "1", out], 120000);
    return { png: `data:image/png;base64,${fs.readFileSync(out).toString("base64")}`, width: src.probe?.width, height: src.probe?.height };
  } finally { fs.rmSync(out, { force: true }); }
});

// ---------- export ----------
export function newExport(v, e, extraLabels = [], approvedFrom = null) {
  const labels = [AI_LABEL, ...extraLabels]; // the AI label is part of every export; no route can leave it out
  const id = newId("exp");
  const ej = `${id}.edit.json`;
  const sha = writeOnce(path.join(EXPORT_DIR, ej), editJSON(e, v, { export: id, labels }));
  const music = musicRecord(e.activation_id, JSON.parse(v.spec).music);
  insert("exports", { id, edit_id: e.id, version_id: v.id, activation_id: e.activation_id, spec: v.spec, labels: JSON.stringify(labels), music: JSON.stringify(music),
    approved_from: approvedFrom, status: "queued", edit_json: ej, edit_json_sha256: sha, created_at: now() });
  enqueue("export_render", null, { exportId: id }, e.activation_id);
  return one("SELECT * FROM exports WHERE id=?", id);
}
on("POST", "/api/edit-versions/:id/export", ({ params }) => {
  const v = live("edit_versions", params.id, "version");
  const e = live("edits", v.edit_id, "edit");
  const P = exportProblems(JSON.parse(v.spec), e.activation_id);
  if (P.length) throw httpError(400, P.join(" "));
  return newExport(v, e);
});
on("POST", "/api/exports/:id/again", ({ params }) => { // a failed render: run the same export again (nothing was written)
  const x = live("exports", params.id, "export");
  if (x.status !== "failed") throw httpError(400, "Only a failed export can be rendered again.");
  update("exports", x.id, { status: "queued", error: null });
  enqueue("export_render", null, { exportId: x.id }, x.activation_id);
  return { ok: true };
});

/** The ffmpeg arguments for a spec: the doc's join(), then its overlay() for each text, then the label (no fade, no end). */
export function ffmpegArgs(spec, inputs, overlays, labelsPng, out, music = null, cleanAudio = null, extra = {}) {
  const [W, H] = spec.size.split("x").map(Number);
  const fps = spec.fps || DEFAULT_FPS;
  const T = total(spec);
  const args = ["-y", "-v", "error"];
  const f = [];
  let aoutName = "aout";
  const renameAout = (n) => { aoutName = n; };
  spec.items.forEach((it, i) => {
    const { n, hold, d } = pieceFrames(it, fps);
    const k = it.slow || 1;
    args.push("-i", inputs[i].path);
    const v = [`trim=${it.in}:${it.out + 1}`, "setpts=PTS-STARTPTS"];
    if (k !== 1) v.push(`setpts=${k}*PTS`);                                    // the doc's slow a silent moment
    v.push(`fps=${fps}`, "tpad=stop_mode=clone:stop_duration=1", `trim=end_frame=${n}`); // whole frames, so sound and picture agree
    if (hold) v.push(`tpad=stop_mode=clone:stop=${hold}`);                     // the doc's hold a frame longer
    f.push(`[${i}:v:0]${v.join(",")},${pictureChain(it, W, H)},format=yuv420p[v${i}]`);
    const tail = `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,apad,atrim=0:${d},afade=in:d=0.01,afade=out:st=${Math.max(0, d - 0.01)}:d=0.01[a${i}]`;
    f.push(inputs[i].probe.sound
      ? `[${i}:a:0]atrim=${it.in}:${it.out},asetpts=PTS-STARTPTS,aresample=48000,${k !== 1 ? `atempo=${Math.round((1 / k) * 10000) / 10000},` : ""}${it.gain ? `volume=${it.gain}dB,` : ""}${tail}`
      : `anullsrc=r=48000:cl=stereo,${tail}`);
  });
  const N = spec.items.length;
  f.push(`${spec.items.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${N}:v=1:a=1[vc][aout]`);
  let prev = "vc", k = N;
  overlays.forEach((o, j) => {
    const end = Math.min(o.end, T), dur = r2(end - o.start);
    if (dur <= 0) return;
    args.push("-loop", "1", "-framerate", String(fps), "-t", String(dur), "-i", o.file);
    const fade = o.fade > 0 ? `,fade=in:d=${o.fade}:alpha=1,fade=out:st=${r2(dur - o.fade)}:d=${o.fade}:alpha=1` : "";
    f.push(`[${k}:v]format=rgba${fade},setpts=PTS+${o.start}/TB[t${j}]`);
    f.push(`[${prev}][t${j}]overlay=x=${o.x}:y=${o.y}:enable='between(t,${o.start},${end})':eof_action=pass[o${j}]`);
    prev = `o${j}`; k++;
  });
  if (extra.overlaySeq) { // the video editor's layers, drawn frame by frame by Chromium (server/overlay-render.js), transparent PNGs
    args.push("-framerate", String(fps), "-start_number", "0", "-i", extra.overlaySeq);
    f.push(`[${k}:v]format=rgba,setpts=N/(${fps}*TB)[ovl]`, `[${prev}][ovl]overlay=0:0:eof_action=pass:format=auto[ovo]`);
    prev = "ovo"; k++;
  }
  args.push("-loop", "1", "-framerate", String(fps), "-t", String(T), "-i", labelsPng);
  f.push(`[${prev}][${k}:v]overlay=0:0,format=yuv420p[vout]`); // the AI label: no fade, no enable — from the first frame to the last
  k++;
  // the video editor's sound: the film's own sound level, then extra sound clips (each with its level and fades, at its time)
  const ed = spec.editor;
  if (ed && (ed.film?.muted || ed.film?.gain)) { f.push(`[aout]volume=${ed.film.muted ? 0 : `${ed.film.gain}dB`}[afg]`); renameAout("afg"); }
  const clips = (extra.audio || []);
  if (clips.length) {
    const labels = [];
    clips.forEach((c, j) => {
      const len = r2(Math.min(c.out - c.in, Math.max(0.05, T - c.at)));
      if (len <= 0 || c.at >= T) return;
      args.push("-i", c.path);
      const fi = Math.min(c.fade_in || 0, len / 2), fo = Math.min(c.fade_out || 0, len / 2);
      f.push(`[${k}:a:0]atrim=${c.in}:${r2(c.in + len)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${c.gain || 0}dB`
        + `${fi ? `,afade=in:d=${fi}` : ""}${fo ? `,afade=out:st=${r2(len - fo)}:d=${fo}` : ""},adelay=${Math.round(c.at * 1000)}:all=1,apad,atrim=0:${T}[ex${j}]`);
      labels.push(`[ex${j}]`); k++;
    });
    if (labels.length) { f.push(`[${aoutName}]${labels.join("")}amix=inputs=${labels.length + 1}:duration=first:normalize=0[aed]`); renameAout("aed"); }
  }
  // the music track (added in editing): its fragment, level and fades, placed at its time, lowered under the film's own sound
  let amap = `[${aoutName}]`;
  if (spec.music && music) {
    const m = spec.music, len = r2(Math.min(m.to - m.from, Math.max(0.1, T - m.at)));
    args.push("-i", music.path);
    f.push(`[${aoutName}]asplit=3[afilm][akey][aclean]`);
    f.push(`[${k}:a:0]atrim=${m.from}:${r2(m.from + len)},asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,volume=${m.level}dB`
      + `${m.fade_in ? `,afade=in:d=${Math.min(m.fade_in, len / 2)}` : ""}${m.fade_out ? `,afade=out:st=${r2(Math.max(0, len - Math.min(m.fade_out, len / 2)))}:d=${Math.min(m.fade_out, len / 2)}` : ""}`
      + `,adelay=${Math.round(m.at * 1000)}:all=1,apad,atrim=0:${T}[mus]`);
    if (m.duck) f.push(`[akey]highpass=f=250,lowpass=f=3500[kspeech]`, `[mus][kspeech]sidechaincompress=threshold=0.015:ratio=12:attack=20:release=400[mduck]`); // keyed on the speech band
    else f.push(`[akey]anullsink;[mus]anull[mduck]`);
    f.push(`[afilm][mduck]amix=inputs=2:duration=first:normalize=0[amix]`);
    amap = "[amix]";
  } else if (cleanAudio) f.push(`[${aoutName}]asplit=2[amain][aclean]`), (amap = "[amain]");
  args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-map", amap,
    "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-r", String(fps),
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-t", String(T), out);
  if (cleanAudio) args.push("-map", "[aclean]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-t", String(T), cleanAudio); // the film's own sound, without the music added here
  return args;
}

// ---------- checking an export (what a program can check; the rest is shown to you as stills) ----------
async function checkExport(file, spec, expected, labelsPng, required, report, work) {
  const [W, H] = spec.size.split("x").map(Number);
  const fps = spec.fps || DEFAULT_FPS;
  const pr = await probe(file);
  const frames = Number((await runFile("ffprobe", ["-v", "error", "-select_streams", "v:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file])).out.trim());
  const vol = (await runFile("ffmpeg", ["-hide_banner", "-i", file, "-af", "volumedetect", "-f", "null", "-"])).err;
  const mean = Number(/mean_volume: (-?[\d.]+|-inf) dB/.exec(vol)?.[1] ?? NaN), max = Number(/max_volume: (-?[\d.]+|-inf) dB/.exec(vol)?.[1] ?? NaN);
  const blk = (await runFile("ffmpeg", ["-hide_banner", "-i", file, "-vf", "blackdetect=d=0.1:pix_th=0.10", "-an", "-f", "null", "-"])).err;
  const black = [...blk.matchAll(/black_start:([\d.]+) black_end:([\d.]+)/g)].map((m) => ({ start: Number(m[1]), end: Number(m[2]) }));
  const ln = (await runFile("ffmpeg", ["-hide_banner", "-i", file, "-vn", "-af", "loudnorm=I=-15:TP=-1.5:print_format=json", "-f", "null", "-"])).err;
  let loud = null;
  try { const j = JSON.parse(ln.slice(ln.lastIndexOf("{"), ln.lastIndexOf("}") + 1)); loud = { i: Number(j.input_i), tp: Number(j.input_tp), lra: Number(j.input_lra) }; } catch { /* no reading */ }
  // the label in the very first frame: where it is drawn solid white, frame 0 is white
  const f0 = path.join(work, "frame0.png");
  await runFile("ffmpeg", ["-v", "error", "-y", "-i", file, "-frames:v", "1", f0]);
  const lab = JSON.parse((await runFile("python3", ["-I", "-c", `import sys, json; sys.path.insert(0, sys.argv[1])
from PIL import Image
lab = Image.open(sys.argv[2]).convert("RGBA"); fr = Image.open(sys.argv[3]).convert("L")
bb = lab.getbbox(); pts = [(x, y) for x in range(bb[0], bb[2]) for y in range(bb[1], bb[3]) if lab.getpixel((x, y)) == (255, 255, 255, 255)]
print(json.dumps({"pixels": len(pts), "lum": sum(fr.getpixel(p) for p in pts) / max(1, len(pts))}))`, PY, labelsPng, f0])).out);
  const shown = [...spec.texts.map((t) => t.text), ...shownLayers(spec.editor).filter((l) => l.text).map((l) => l.kind === "caption" && l.words?.length ? l.words.map((w) => w.w).join(" ") : l.text.value)];
  const onScreen = (line) => { const l = line.normalize("NFC"); const j = shown.findIndex((t) => t.replace(/\s+/g, " ").includes(l.replace(/\s+/g, " "))); return j < 0 ? null : j + 1; };
  return {
    size: { got: `${pr.width}×${pr.height}`, ok: pr.width === W && pr.height === H },
    seconds: { got: pr.seconds, expected: r2(expected), ok: Math.abs(pr.seconds - expected) < 1.5 / fps + 0.05 },
    frames: { got: frames, expected: Math.round(expected * fps), ok: Math.abs(frames - Math.round(expected * fps)) <= 1 },
    sound: { present: !!pr.sound, mean_db: mean, max_db: max, silent: !(max > -50), ok: !!pr.sound && max > -50 },
    black, loudness: loud && { ...loud, target: "-15 LUFS, -1.5 dBTP (a working default, not a delivery spec)" },
    label: { first_frame: lab.pixels > 20 && lab.lum > 170, lum: Math.round(lab.lum) },
    required: required.map((line) => ({ line, on_screen: onScreen(line) })),
    texts: report.texts.map((r, j) => ({ n: j + 1, edge: r.edge, inside_safe: r.inside_safe })),
  };
}
/** Other modules hear when an export is done (the video editor makes its export the video's film). */
const doneHooks = [];
export const onExportDone = (fn) => doneHooks.push(fn);
registerHandler("export_render", async ({ exportId }, job) => {
  const x = live("exports", exportId, "export");
  if (x.status === "done") return { done: true };
  update("exports", x.id, { status: "rendering", error: null });
  const spec = JSON.parse(x.spec), labels = JSON.parse(x.labels);
  spec.fps ||= DEFAULT_FPS;
  if (labels[0] !== AI_LABEL) throw new Error("An export without the AI label is refused.");
  const [W, H] = spec.size.split("x").map(Number);
  const work = path.join(EXPORT_DIR, `.work-${x.id}`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work);
  try {
    setLive(job.id, "checking the clips");
    const inputs = [];
    for (const it of spec.items) {
      const p = sourcePath(it);
      const pr = await probe(p);
      if (pr.error || pr.kind !== "video") throw new Error(`${it.id}: ${pr.error || "no picture"}`);
      inputs.push({ path: p, probe: pr });
    }
    setLive(job.id, "drawing the text");
    const tj = textJob(spec, labels, work);
    const report = await py("letters.py", tj, 120000);
    const overlays = spec.texts.map((t, j) => ({ ...t, file: tj.texts[j].file, x: report.texts[j].x, y: report.texts[j].y }));
    setLive(job.id, `joining at ${W}×${H}, ${spec.fps} fps`);
    const tmpOut = path.join(work, "out.mp4");
    const inFilm = spec.music_in_film || musicOf(x.activation_id).kind === "scene";
    const music = spec.music ? { path: sourcePath({ source: "video", id: spec.music.id }) } : null;
    const cleanAudio = inFilm ? null : path.join(work, "clean.m4a");
    // the video editor's layers: drawn by Chromium from the same React component as the editor's preview, frame by frame
    const layers = shownLayers(spec.editor);
    let ovr = null;
    if (layers.length) {
      setLive(job.id, "drawing the layers, frame by frame");
      ovr = await renderOverlayFrames({ W, H, fps: spec.fps, frames: Math.round(total(spec) * spec.fps), layers, safe: safeFor(spec.size) }, path.join(work, "layers"), (n, of) => setLive(job.id, `drawing the layers, frame ${n} of ${of}`));
    }
    const audio = heardAudio(spec.editor).map((c) => ({ ...c, path: sourcePath({ source: c.source, id: c.src }) }));
    setLive(job.id, `joining at ${W}×${H}, ${spec.fps} fps`);
    await runFile("ffmpeg", ffmpegArgs(spec, inputs, overlays, tj.labels.file, tmpOut, music, cleanAudio, { overlaySeq: ovr?.pattern, audio }), 60 * 60 * 1000);
    // the clean file, for posting where a platform sound is added: the same picture (copied), the film's sound without the music added in editing
    let clean = null;
    if (cleanAudio) {
      setLive(job.id, "the clean version (without the music added in editing)");
      const tmpClean = path.join(work, "clean.mp4");
      await runFile("ffmpeg", ["-v", "error", "-y", "-i", tmpOut, "-i", cleanAudio, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-movflags", "+faststart", tmpClean]);
      const same = (await md5Picture(tmpOut)) === (await md5Picture(tmpClean));
      if (!same) throw new Error("The clean version's picture differs from the complete one; nothing was kept.");
      clean = { tmp: tmpClean, sha: hashFile(tmpClean), bytes: fs.statSync(tmpClean).size, probe: await probe(tmpClean) };
    }
    setLive(job.id, "checking the export");
    const b = latestBrief(x.activation_id);
    const checks = await checkExport(tmpOut, spec, total(spec), tj.labels.file, b ? JSON.parse(b.required) : [], report, work);
    if (ovr) checks.layers = ovr.boxes; // each layer: where it sits at its middle, inside the safe area or not
    if (spec.editor) checks.editor = { layers: layers.length, frames_drawn: ovr?.drawn ?? 0, sound_clips: audio.length, film_gain: spec.editor.film };
    checks.music = JSON.parse(x.music || "null");
    checks.clean = clean ? { made: true, picture_same: true, seconds: clean.probe.seconds, ok: Math.abs(clean.probe.seconds - checks.seconds.got) < 0.1, without: spec.music ? `without “${spec.music.name}”` : "no music was added in editing, so it sounds the same as the complete one" }
      : { made: false, why: "Music is in the scene: the video model made it with the voices and it can't be taken out, so there is no clean version." };
    setLive(job.id, "stills of each text moment and the label");
    const stills = [{ what: "the label, first frame", t: 0 }, ...spec.texts.map((t, j) => ({ what: `text ${j + 1}`, t: r2(Math.min(total(spec) - 0.05, (t.start + t.end) / 2)) })),
      ...layers.filter((l) => l.kind !== "caption").slice(0, 12).map((l) => ({ what: `layer ${l.name || l.text?.value?.slice(0, 40) || l.image?.name || l.kind}`, t: r2(Math.min(total(spec) - 0.05, (l.start + l.end) / 2)) }))];
    checks.stills = [];
    for (const [n, s] of stills.entries()) {
      const tmp = path.join(work, `still-${n}.png`);
      await runFile("ffmpeg", ["-v", "error", "-y", "-ss", String(s.t), "-i", tmpOut, "-frames:v", "1", tmp]);
      storeOnce(tmp, path.join(EXPORT_DIR, `${x.id}.still-${n}.png`));
      checks.stills.push({ ...s, url: `/exports/${x.id}/stills/${n}` });
    }
    const sha = hashFile(tmpOut), bytes = fs.statSync(tmpOut).size;
    const pr = await probe(tmpOut);
    const file = `${x.id}.mp4`;
    storeOnce(tmpOut, path.join(EXPORT_DIR, file));
    const cleanFile = clean ? `${x.id}.clean.mp4` : null;
    if (clean) storeOnce(clean.tmp, path.join(EXPORT_DIR, cleanFile));
    update("exports", x.id, { status: "done", file, sha256: sha, bytes, probe: JSON.stringify(pr), report: JSON.stringify(report), checks: JSON.stringify(checks), finished_at: now(),
      clean_file: cleanFile, clean_sha256: clean?.sha || null, clean_bytes: clean?.bytes || null, clean_note: clean ? checks.clean.without : checks.clean.why });
    for (const fn of doneHooks) { try { fn(x.id); } catch (e) { console.error("export done hook:", e.message); } }
    return { file, seconds: pr.seconds };
  } catch (e) {
    update("exports", x.id, { status: "failed", error: e.message, finished_at: now() });
    throw e;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
export function exportFile(id, clean = false) {
  const x = one("SELECT * FROM exports WHERE id=?", id);
  if (!x?.file) throw httpError(404, "No such film.");
  if (clean) {
    if (!x.clean_file) throw httpError(404, x.clean_note || "This export has no clean version.");
    return { path: checked(path.join(EXPORT_DIR, x.clean_file), x.clean_sha256, "Exported film (clean)"), mime: "video/mp4" };
  }
  return { path: checked(path.join(EXPORT_DIR, x.file), x.sha256, "Exported film"), mime: "video/mp4" };
}
/** The export's edit.json and its stills (stills are made with the export, read-only). */
export function exportExtra(id, what, n) {
  const x = one("SELECT * FROM exports WHERE id=?", id);
  if (!x) throw httpError(404, "No such export.");
  if (what === "edit.json") return { path: checked(path.join(EXPORT_DIR, x.edit_json), x.edit_json_sha256, "edit.json"), mime: "application/json; charset=utf-8" };
  const p = path.join(EXPORT_DIR, `${x.id}.still-${Number(n)}.png`);
  if (!fs.existsSync(p)) throw httpError(404, "No such still.");
  return { path: p, mime: "image/png" };
}
export function videoFile(id, what) {
  const v = one("SELECT * FROM videos WHERE id=?", id);
  if (!v) throw httpError(404, "No such clip.");
  if (what === "check") { if (!v.check_file) throw httpError(404, "No check picture."); return { path: path.join(VIDEO_DIR, v.check_file), mime: "image/png" }; }
  const ext = path.extname(v.file);
  const mime = { ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".ogg": "audio/ogg" }[ext] || "video/mp4";
  return { path: checked(path.join(VIDEO_DIR, v.file), v.sha256, `Clip “${v.name}”`), mime };
}

// ---------- repairing words the model wrote wrong (a new clip; the source is never changed) ----------
on("POST", "/api/activations/:id/repairs", async ({ params, body }) => {
  const a = live("activations", params.id, "activation");
  const src = sourceRow(body, a.id);
  const p = src.probe;
  if (!p?.width || !p.fps) throw httpError(400, "That clip hasn't been measured (size, frame rate).");
  const num = (k) => { const v = Number(body[k]); if (!Number.isFinite(v)) throw httpError(400, `Missing ${k}.`); return r2(v); };
  const from = num("from"), to = num("to"), clean = num("clean"), lastT = body.last === "" || body.last == null ? to : num("last");
  if (!(from >= 0 && from <= clean && clean < lastT && lastT <= to && to <= p.seconds + 0.05)) throw httpError(400, "The times must go: shot start ≤ clean frame < last frame ≤ shot end, inside the clip.");
  if (to - from > 30) throw httpError(400, "One shot at a time: at most 30 s.");
  const box = (body.box || []).map((v) => Math.round(Number(v)));
  if (box.length !== 4 || !(box[0] >= 0 && box[1] >= 0 && box[2] <= p.width && box[3] <= p.height && box[2] - box[0] >= 8 && box[3] - box[1] >= 8)) throw httpError(400, "Mark the box around the wrong words, inside the picture.");
  const rows = (body.still_rows || []).map((v) => Math.round(Number(v)));
  if (rows.length !== 2 || !(rows[0] >= 0 && rows[1] <= p.height && rows[1] - rows[0] >= 8)) throw httpError(400, "Mark a still band elsewhere in the picture (rows), to follow camera drift.");
  let words = String(body.words || "").normalize("NFC").trim().slice(0, 200);
  const notices = [];
  if (/[şţŞŢ]/.test(words)) { words = words.replace(/[şţŞŢ]/g, (c) => CEDILLA[c]); notices.push("ş/ţ (cedilla) turned into ș/ț (comma below)."); }
  if (!words) throw httpError(400, "Write the right words.");
  const font = FONTS[body.font] ? body.font : "liberation-sans-bold";
  const params_ = { source: { source: src.source, id: src.id, label: src.label }, from, to, clean, last: lastT, box, still_rows: rows, words, font, notices };
  return { job: jobView(enqueue("relabel", null, { activationId: a.id, ...params_ }, a.id)), notices };
});
registerHandler("relabel", (P, job) => repairWords(P, job.id, job.id));
/** The doc's relabel() on one shot: a new clip in the uploaded list (origin "repair"), with a before/after sheet. `key` makes it run once. */
export async function repairWords(P, key, liveJob) {
  const done = one("SELECT id FROM videos WHERE json_extract(params,'$.job')=?", key);
  if (done) return { video: done.id, ...JSON.parse(one("SELECT report FROM videos WHERE id=?", done.id).report || "{}") };
  const srcPath = sourcePath(P.source);
  const pr = await probe(srcPath);
  const [n, d] = String(pr.fps_r || "24/1").split("/").map(Number);
  const fpsN = n / (d || 1);
  const id = newId("vid");
  const tmp = path.join(VIDEO_DIR, `.rl-${id}.mp4`), sheet = path.join(VIDEO_DIR, `.rl-${id}.png`);
  try {
    setLive(liveJob, "repairing the words, frame by frame");
    const fi = (t) => Math.round(t * fpsN);
    const report = await py("relabel.py", { src: srcPath, out: tmp, sheet, w: pr.width, h: pr.height, fps: pr.fps_r || "24/1", fps_n: fpsN,
      shot: [fi(P.from), Math.max(fi(P.from), fi(P.to) - 1)], clean_i: fi(P.clean), last_i: Math.min(fi(P.last), fi(P.to) - 1), box: P.box, words: P.words,
      font_file: FONTS[P.font].file, still_rows: P.still_rows }, 30 * 60 * 1000);
    report.check = `/videos/${id}/check`;
    const file = `${id}.mp4`, check = `${id}.check.png`;
    const sha = hashFile(tmp), bytes = fs.statSync(tmp).size, outProbe = await probe(tmp);
    storeOnce(tmp, path.join(VIDEO_DIR, file));
    storeOnce(sheet, path.join(VIDEO_DIR, check));
    insert("videos", { id, activation_id: P.activationId, name: `${P.source.label} · words repaired: ${P.words}`, file, sha256: sha, bytes, probe: JSON.stringify(outProbe),
      kind: "video", origin: "repair", parent: JSON.stringify(P.source), params: JSON.stringify({ ...P, job: key }), report: JSON.stringify(report), check_file: check, created_at: now() });
    return { video: id, ...report };
  } finally { fs.rmSync(tmp, { force: true }); fs.rmSync(sheet, { force: true }); }
}

// ---------- putting sound back under the untouched picture ----------
export const md5Picture = async (p) => (await runFile("ffmpeg", ["-v", "error", "-i", p, "-map", "0:v", "-c", "copy", "-f", "md5", "-"])).out.trim();
on("POST", "/api/activations/:id/sound-swaps", ({ params, body }) => {
  const a = live("activations", params.id, "activation");
  const pic = sourceRow(body.picture || {}, a.id);
  if (pic.kind === "audio") throw httpError(400, "The picture must be a clip.");
  const snd = sourceRow(body.sound || {}, a.id);
  if (!snd.probe?.sound) throw httpError(400, "That file has no sound.");
  const offset = r2(Math.max(0, Number(body.offset) || 0));
  const P = { activationId: a.id, picture: { source: pic.source, id: pic.id, label: pic.label }, sound: { source: snd.source, id: snd.id, label: snd.label }, offset };
  return { job: jobView(enqueue("sound_swap", null, P, a.id)) };
});
registerHandler("sound_swap", async (P, job) => {
  const done = one("SELECT id FROM videos WHERE json_extract(params,'$.job')=?", job.id);
  if (done) return { video: done.id };
  const picPath = sourcePath(P.picture), sndPath = sourcePath(P.sound);
  const pp = await probe(picPath);
  const id = newId("vid");
  const tmp = path.join(VIDEO_DIR, `.ss-${id}.mp4`);
  try {
    setLive(job.id, "laying the sound under the picture");
    await runFile("ffmpeg", ["-v", "error", "-y", "-i", picPath, "-i", sndPath, "-filter_complex",
      `[1:a:0]aresample=48000,aformat=channel_layouts=stereo,adelay=${Math.round(P.offset * 1000)}:all=1,apad[a]`,
      "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-t", String(pp.seconds), "-movflags", "+faststart", tmp]);
    const before = await md5Picture(picPath), after = await md5Picture(tmp);
    if (before !== after) throw new Error(`The picture changed while the sound was put back (md5 ${before} → ${after}); nothing was kept.`);
    const sha = hashFile(tmp), bytes = fs.statSync(tmp).size, outProbe = await probe(tmp);
    const file = `${id}.mp4`;
    storeOnce(tmp, path.join(VIDEO_DIR, file));
    insert("videos", { id, activation_id: P.activationId, name: `${P.picture.label} · sound: ${P.sound.label}`, file, sha256: sha, bytes, probe: JSON.stringify(outProbe),
      kind: "video", origin: "sound", parent: JSON.stringify(P.picture), params: JSON.stringify({ ...P, job: job.id }),
      report: JSON.stringify({ picture_md5_before: before, picture_md5_after: after, same: true }), created_at: now() });
    return { video: id, picture_unchanged: true };
  } finally { fs.rmSync(tmp, { force: true }); }
});

/** Whose voice the talent speaks with, for the rights register (the latest talent_voices row). */
function voiceLine(t) {
  const v = one("SELECT * FROM talent_voices WHERE talent_id=? ORDER BY version DESC LIMIT 1", t.id);
  if (!v || v.how === "none") return "no voice of their own";
  return `${v.voice_name} (ElevenLabs ${v.voice_id}): ${v.real_person ? `${v.owner}'s voice, consent from ${v.consent_by} until ${v.consent_until}` : v.owner}`;
}
// ---------- approval ----------
const DNA_SCHEMA = { type: "object", additionalProperties: false, required: ["used"], properties: { used: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["id", "where"], properties: { id: { type: "string" }, where: { type: "string" } } } } } };
/** The material the approver judges: the treatment, the prompts its clips were made from, the text on screen. */
function filmMaterial(x) {
  const spec = JSON.parse(x.spec);
  const tr = one("SELECT * FROM treatments WHERE id=?", spec.treatment_id);
  const prompts = [...new Set(spec.items.filter((it) => it.source === "clip").map((it) => JSON.parse(one("SELECT request FROM clips WHERE id=?", it.id)?.request || "{}").prompt).filter(Boolean))];
  return { spec, tr, prompts };
}
registerHandler("dna_used", async ({ approvalId }, job) => {
  const ap = live("approvals", approvalId, "approval");
  if (ap.status !== "reading") return { skipped: ap.status };
  const t = loadTalent(ap.talent_id);
  const x = live("exports", ap.export_id, "export");
  const { spec, tr, prompts } = filmMaterial(x);
  const lines = all("SELECT id, section, text FROM dna WHERE talent_id=? AND status='confirmed' AND deleted_at IS NULL ORDER BY created_at", t.id);
  try {
    let used = [];
    if (lines.length) {
      const text = [
        `THE TREATMENT (version ${tr.version})\n\n${tr.text}`,
        prompts.length ? `THE PROMPTS THE VIDEO MODEL WAS GIVEN FOR THE CLIPS IN THIS FILM\n\n${prompts.map((p, i) => `${i + 1}.\n${p}`).join("\n\n")}` : "No generated clips in this film (only uploaded ones).",
        spec.texts.length ? `TEXT ON SCREEN\n\n${spec.texts.map((s) => `- ${s.text}`).join("\n")}` : "No text on screen.",
        `THE TALENT\n\n${talentContext(t, { withDna: false })}`,
        `THEIR CONFIRMED DNA (id: section: line)\n\n${lines.filter((l) => SECTIONS[l.section]).map((l) => `${l.id}: ${sectionLabel(l.section)}: ${l.text}`).join("\n")}`,
      ].join("\n\n---\n\n");
      const r = await askJSON({
        system: "You read what a finished short film was made from (its treatment, the prompts its clips were generated from and its text on screen) and say which of the talent's confirmed DNA lines it actually uses. List only lines that really show in it; for each, say in a few words where. The person who approves for the talent will read this to see what of them went into the film.",
        content: [{ type: "text", text }], schema: DNA_SCHEMA, purpose: "approval: DNA used", talentId: t.id, jobId: job.id, activationId: ap.activation_id, effort: "medium",
      });
      const byId = new Map(lines.map((l) => [l.id, l]));
      used = r.data.used.filter((u) => byId.has(u.id)).map((u) => ({ ...byId.get(u.id), where: String(u.where).slice(0, 400) }));
    }
    update("approvals", ap.id, { dna_used: JSON.stringify(used), dna_error: null, status: "waiting" });
    return { used: used.length };
  } catch (e) {
    update("approvals", ap.id, { dna_error: e.message });
    throw e;
  }
});
on("POST", "/api/exports/:id/approvals", ({ params }) => {
  const x = live("exports", params.id, "export");
  if (x.status !== "done") throw httpError(400, "The film isn't rendered yet.");
  if (x.approved_from) throw httpError(400, "This is already the approved copy.");
  if (one("SELECT 1 FROM approvals WHERE export_id=?", x.id)) throw httpError(409, "This film was already sent for approval.");
  const spec = JSON.parse(x.spec);
  if (!spec.treatment_id) throw httpError(400, "Choose the treatment this film comes from (in the edit), so the approver can read it.");
  const ts = talentsOf(x.activation_id);
  const missing = ts.filter((t) => !t.approver);
  if (missing.length) throw httpError(400, `No approver is named in the rules of ${missing.map((t) => t.name || "a talent").join(", ")}.`);
  const out = ts.map((t) => {
    const ap = insert("approvals", { id: newId("apr"), export_id: x.id, activation_id: x.activation_id, talent_id: t.id, approver: t.approver,
      token: crypto.randomBytes(24).toString("hex"), treatment_id: spec.treatment_id, status: "reading", created_at: now() });
    enqueue("dna_used", t.id, { approvalId: ap.id }, x.activation_id);
    logEvent(t.id, "approval.sent", { approval: ap.id, export: x.id, approver: t.approver });
    return ap.id;
  });
  return { approvals: out };
});
on("POST", "/api/approvals/:id/read-again", ({ params }) => {
  const ap = live("approvals", params.id, "approval");
  if (ap.status !== "reading") throw httpError(400, "Already read.");
  update("approvals", ap.id, { dna_error: null });
  enqueue("dna_used", ap.talent_id, { approvalId: ap.id }, ap.activation_id);
  return { ok: true };
});

/** Which providers have seen this talent's pictures, from Nodd's own records. Written into the register line. */
export const PROVIDERS_METHOD = "From Nodd's records up to the approval, over every picture of the talent: Anthropic if a stored conversation message carried one, or a finished job that sends one to Claude ran (face prompt with references, sheet fill, DNA proposal with an avatar set, an automatic edit that read frames of the film); OpenAI or Google if Codex or Nano Banana (agy) drew one; OpenRouter or Higgsfield if a real video request was sent with one. Test clips never leave the machine; uploads alone reach no provider.";
export function providersFor(t) {
  const imgs = all("SELECT id, tool FROM images WHERE talent_id=?", t.id);
  const ids = new Set(imgs.map((i) => i.id));
  const out = [];
  const convs = new Set();
  for (const m of all("SELECT conversation_id, content FROM messages WHERE content LIKE '%nodd_ref%'")) {
    if (JSON.parse(m.content).some((b) => b.type === "nodd_ref" && (b.talent === t.id || ids.has(b.image)))) convs.add(m.conversation_id);
  }
  const jobs = all("SELECT kind, payload FROM jobs WHERE talent_id=? AND status='done' AND kind IN ('face_prompt','sheet_fill','propose_dna')", t.id)
    .filter((j) => j.kind !== "face_prompt" || (JSON.parse(j.payload).refs || []).length)
    .filter((j) => j.kind !== "propose_dna" || !JSON.parse(j.payload).noPicture);
  if (convs.size || jobs.length) out.push({ provider: "anthropic", evidence: [convs.size ? `${convs.size} conversation(s) with their picture` : null, jobs.length ? `${jobs.length} picture-reading job(s)` : null].filter(Boolean).join("; ") });
  const codex = imgs.filter((i) => i.tool === "codex").length, agy = imgs.filter((i) => i.tool === "agy").length;
  if (codex) out.push({ provider: "openai", evidence: `${codex} picture(s) drawn by Codex` });
  if (agy) out.push({ provider: "google", evidence: `${agy} picture(s) drawn by Nano Banana` });
  const reads = all("SELECT payload, result FROM jobs WHERE kind='auto_edit' AND status='done'").filter((j) => (JSON.parse(j.payload).talentIds || []).includes(t.id) && JSON.parse(j.result || "{}").frames > 0).length;
  if (reads) { const a = out.find((p) => p.provider === "anthropic"); const ev = `${reads} automatic edit(s) that read frames of the film`; if (a) a.evidence += `; ${ev}`; else out.push({ provider: "anthropic", evidence: ev }); }
  for (const pv of ["openrouter", "higgsfield"]) {
    const sent = all("SELECT talent_ids, provider FROM clips WHERE mode='real' AND sent IS NOT NULL").filter((c) => (c.provider || "openrouter") === pv && JSON.parse(c.talent_ids || "[]").includes(t.id)).length;
    if (sent) out.push({ provider: pv, evidence: `${sent} video request(s) sent with their picture` });
  }
  return out.map((p) => ({ ...p, name: PROVIDERS[p.provider] }));
}

const byToken = (token) => {
  const ap = /^[a-f0-9]{48}$/.test(token || "") ? one("SELECT * FROM approvals WHERE token=?", token) : null;
  if (!ap) throw httpError(404, "This approval link isn't valid.");
  return ap;
};
function approvalPage(ap) {
  const x = one("SELECT * FROM exports WHERE id=?", ap.export_id);
  const e = one("SELECT * FROM edits WHERE id=?", x.edit_id);
  const v = one("SELECT version FROM edit_versions WHERE id=?", x.version_id);
  const t = loadTalent(ap.talent_id);
  const a = one("SELECT * FROM activations WHERE id=?", ap.activation_id);
  const brand = one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name;
  const tr = one("SELECT version, text FROM treatments WHERE id=?", ap.treatment_id);
  const copy = one("SELECT id, status FROM exports WHERE approved_from=? ORDER BY created_at DESC LIMIT 1", x.id);
  return { talent: t.name, approver: ap.approver, brand, film: `${e.name} v${v.version}`, seconds: JSON.parse(x.probe || "{}").seconds,
    status: ap.status, words: ap.words, decided_at: ap.decided_at, filmUrl: `/a/${ap.token}/film`, treatment: tr, music: JSON.parse(x.music || "null"),
    dna: ap.dna_used ? JSON.parse(ap.dna_used) : null, sections: Object.fromEntries(Object.keys({ ...SECTIONS, ...OLD_SECTIONS }).map((k) => [k, sectionLabel(k)])),
    approvedCopy: copy?.status === "done" ? `/a/${ap.token}/approved` : copy ? "rendering" : null, today: today() };
}
on("GET", "/api/approve/:token", ({ params }) => approvalPage(byToken(params.token)));
on("POST", "/api/approve/:token", ({ params, body }) => {
  const ap0 = byToken(params.token);
  const words = String(body.words || "").trim().slice(0, 4000);
  if (!["approve", "changes"].includes(body.decision)) throw httpError(400, "Approve, or ask for changes.");
  if (body.decision === "changes" && !words) throw httpError(400, "Say what should change, in your own words.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const ap = one("SELECT * FROM approvals WHERE id=?", ap0.id);
    if (ap.status !== "waiting") throw httpError(409, ap.status === "reading" ? "The page isn't ready yet." : "This film was already decided.");
    const x = one("SELECT * FROM exports WHERE id=?", ap.export_id);
    const e = one("SELECT * FROM edits WHERE id=?", x.edit_id);
    const v = one("SELECT * FROM edit_versions WHERE id=?", x.version_id);
    const t = loadTalent(ap.talent_id);
    if (body.decision === "changes") {
      const nv = newVersion(e, JSON.parse(v.spec), { source: "approver", approval_id: ap.id, note: `${ap.approver} asked for changes on v${v.version} (${today()}): ${words}` });
      const n = nv.version;
      update("approvals", ap.id, { status: "changes", words, decided_at: now(), new_version_id: nv.id });
      update("edits", e.id, { updated_at: now() });
      logEvent(t.id, "approval.changes", { approval: ap.id, export: x.id, version: n });
    } else {
      const a = one("SELECT * FROM activations WHERE id=?", ap.activation_id);
      update("approvals", ap.id, { status: "approved", words: words || null, decided_at: now() });
      insert("rights_register", { id: newId("reg"), at: now(), approval_id: ap.id, talent_id: t.id, talent_name: t.name, activation_id: a.id,
        brand: one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name || null, film: `${e.name} v${v.version}`, export_id: x.id, export_sha256: x.sha256,
        date: today(), approver: ap.approver, providers: JSON.stringify(providersFor(t)), method: PROVIDERS_METHOD, music: x.music || JSON.stringify({ kind: "unknown", text: "Not recorded (an export made before music was recorded)." }), voice: voiceLine(t) });
      logEvent(t.id, "approval.approved", { approval: ap.id, export: x.id, approver: ap.approver });
      const aps = all("SELECT * FROM approvals WHERE export_id=? ORDER BY created_at", x.id);
      if (aps.every((p) => p.status === "approved") && !one("SELECT 1 FROM exports WHERE approved_from=?", x.id)) {
        newExport(v, e, [...new Set(aps.map((p) => p.approver))].map((n) => `Aprobat de ${n}`), x.id);
      }
    }
    db.exec("COMMIT");
  } catch (err) { db.exec("ROLLBACK"); throw err; }
  return approvalPage(one("SELECT * FROM approvals WHERE id=?", ap0.id));
});
/** The approver's page serves only its own film (and its approved copy). */
export function approvalFile(token, which) {
  const ap = byToken(token);
  if (which === "film") return exportFile(ap.export_id);
  const copy = one("SELECT id FROM exports WHERE approved_from=? AND status='done' ORDER BY created_at DESC LIMIT 1", ap.export_id);
  if (!copy) throw httpError(404, "The approved copy isn't ready.");
  return exportFile(copy.id);
}

// ---------- the activation's editing data ----------
on("GET", "/api/activations/:id/edits", ({ params }) => {
  const a = live("activations", params.id, "activation");
  const edits = all("SELECT * FROM edits WHERE activation_id=? ORDER BY created_at DESC", a.id).map((e) => ({
    ...e, versions: all("SELECT * FROM edit_versions WHERE edit_id=? ORDER BY version DESC", e.id).map(versionView) }));
  const exports = all("SELECT * FROM exports WHERE activation_id=? ORDER BY created_at DESC", a.id).map((x) => ({
    ...x, spec: JSON.parse(x.spec), labels: JSON.parse(x.labels), probe: x.probe ? JSON.parse(x.probe) : null,
    checks: x.checks ? JSON.parse(x.checks) : null, report: x.report ? JSON.parse(x.report) : null, music: x.music ? JSON.parse(x.music) : null,
    version: one("SELECT version FROM edit_versions WHERE id=?", x.version_id)?.version,
    summary: JSON.parse(one("SELECT summary FROM edit_versions WHERE id=?", x.version_id)?.summary || "null"),
    approvals: all("SELECT * FROM approvals WHERE export_id=? ORDER BY created_at", x.id).map((ap) => ({
      ...ap, token: undefined, link: `${PUBLIC_URL}/a/${ap.token}`, dna_used: ap.dna_used ? JSON.parse(ap.dna_used) : null,
      talent: one("SELECT name FROM talents WHERE id=?", ap.talent_id)?.name })) }));
  return {
    sizes: SIZES, defaultSize: DEFAULT_SIZE, frameRates: FRAME_RATES, fonts: Object.fromEntries(Object.entries(FONTS).map(([k, f]) => [k, f.label])), textFont: TEXT_FONT,
    safeAreas: { vertical: safeFor("720x1280"), other: safeFor("1280x720") }, aiLabel: AI_LABEL, edits, exports, ...sourcesOf(a.id),
    register: all("SELECT * FROM rights_register WHERE activation_id=? ORDER BY at DESC", a.id).map((r) => ({ ...r, providers: JSON.parse(r.providers), music: JSON.parse(r.music || "null") })),
    rightsNotes: all(`SELECT * FROM rights_notes WHERE talent_id IN (SELECT talent_id FROM activation_talents WHERE activation_id=?) ORDER BY at DESC`, a.id),
    jobs: all("SELECT * FROM jobs WHERE activation_id=? AND kind IN ('export_render','dna_used','relabel','sound_swap','auto_edit','line_fix','voice_send') ORDER BY created_at DESC LIMIT 30", a.id).map(jobView),
  };
});
on("GET", "/api/register", () => ({ lines: all("SELECT * FROM rights_register ORDER BY at DESC").map((r) => ({ ...r, providers: JSON.parse(r.providers), music: JSON.parse(r.music || "null") })),
  notes: all("SELECT * FROM rights_notes ORDER BY at DESC") }));
