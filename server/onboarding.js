// The creator's own setup after consent (C1.09–C1.19): her photos (face from three angles, one or more outfits, each a
// look), a 2-minute voice recording made in the browser, the notifications ask, the twin being made, and the reveal.
//
// Her photos land as her talent's own pictures (images, source 'upload'), exactly like photos the agency uploads; her
// recording lands as an audio file (audio_refs). When she taps "Make my twin" (photos done), two things start by themselves,
// once per talent and never retried: the twin's character sheet (server/autotwin.js: Claude writes the sheet prompt from
// her front photo, Codex draws two sheets from her photos, the first back becomes talents.avatar_image_id), and her
// ElevenLabs voice (server/voice.js autoVoice: an instant clone of the recording, 0 characters, set as her talent voice,
// which every reading of her lines uses). Each needs her consent record to name the provider.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { DATA } from "./env.js";
import { all, db, insert, logEvent, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { checkImage, storeImage } from "./media.js";
import { consentsOf, readiness } from "./talents.js";
import { autoTwinOf, startAutoTwin } from "./autotwin.js";
import { autoVoice, autoVoiceOf, voiceOf, voiceSampleOf } from "./voice.js";

db.exec(`
CREATE TABLE IF NOT EXISTS creator_uploads( -- what the creator gave in the app: a photo in a slot, or her recording; removed = replaced or taken out
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, slot TEXT NOT NULL, name TEXT, image_id TEXT, audio_id TEXT, created_at TEXT NOT NULL, removed_at TEXT);
`);
const addColumn = (table, col, def) => { if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); };
addColumn("talents", "photos_done_at", "TEXT");  // "Make my twin" (C1.12)
addColumn("talents", "notify_at", "TEXT");       // her answer to the notifications ask (C1.13), on this phone
addColumn("talents", "notify_choice", "TEXT");   // granted | denied | unsupported | later
addColumn("talents", "met_at", "TEXT");          // she saw the reveal (C1.18)

export const FACE = ["face_front", "face_left", "face_right"];
// ElevenLabs' instant voice clone (their docs, read 2026-12-13): each file at least 5 seconds and at least 10 seconds in
// all; 1–2 minutes of good audio recommended; more than 3 minutes adds little and can make the clone less stable. So: at
// least 10 seconds here (her one file), 2 minutes asked for, and anything past 3 minutes cut off (the first 3 minutes kept).
export const MIN_VOICE_S = 10, KEEP_VOICE_S = 180;
const MAX_LOOKS = 6, MAX_RECORDING = 40 * 1024 * 1024, MAX_UPLOAD = 100 * 1024 * 1024; // a recording made here; a file she already has (Cloudflare takes at most 100 MB a request)
const AUDIO_DIR = path.join(DATA, "media", "audio");
fs.mkdirSync(AUDIO_DIR, { recursive: true });
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

const live = (tid) => all("SELECT * FROM creator_uploads WHERE talent_id=? AND removed_at IS NULL ORDER BY created_at", tid);
async function readRaw(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw E(413, "c.err.tooBig", {}, "That file is too big."); chunks.push(c); }
  return Buffer.concat(chunks);
}
/** The request body straight to a file (an uploaded video can be hundreds of MB). */
async function readToFile(req, file, max) {
  const out = fs.createWriteStream(file, { flags: "wx" }); let size = 0;
  try {
    for await (const c of req) {
      size += c.length;
      if (size > max) throw E(413, "c.err.voiceTooBig", { mb: Math.round(max / 1024 / 1024) }, `That file is too big (at most ${Math.round(max / 1024 / 1024)} MB).`);
      if (!out.write(c)) await new Promise((r) => out.once("drain", r));
    }
  } catch (e) { out.destroy(); fs.rmSync(file, { force: true }); throw e; }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  return size;
}
/** Loudness of a sound file (dB): { mean, max }, or null if ffmpeg can't tell. */
const levelOf = (p) => new Promise((res) => execFile("ffmpeg", ["-hide_banner", "-nostats", "-i", p, "-af", "volumedetect", "-f", "null", "-"], { timeout: 120000 }, (e, _o, err) => {
  const s = String(err || ""), num = (k) => { const m = s.match(new RegExp(`${k}:\\s*(-?[\\d.]+|-inf) dB`)); return m ? (m[1] === "-inf" ? -Infinity : Number(m[1])) : null; };
  const mean = num("mean_volume"), max = num("max_volume");
  res(mean == null && max == null ? null : { mean, max });
}));
const ff = (args) => new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-y", ...args], { timeout: 120000 }, (e, _o, err) => (e ? rej(new Error(String(err || e.message).slice(-300))) : res())));
const probeSeconds = (p) => new Promise((res) => execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", p], { timeout: 30000 }, (e, out) => res(e ? null : Number(String(out).trim()) || null)));

const voiceRef = (id, url, pr) => ({ id, url, seconds: pr.seconds ?? null, from: pr.from || "recorded", trimmedFrom: pr.trimmed_from ?? null });
/** Her photos and recording as the creator app shows them (her own media routes). */
export function setupView(t) {
  const ups = live(t.id);
  const photo = (u) => (u ? { id: u.id, image: u.image_id, url: `/api/creator/media/${u.image_id}`, name: u.name || null } : null);
  const rec = ups.find((u) => u.slot === "voice");
  const a = rec && one("SELECT id, probe FROM audio_refs WHERE id=?", rec.audio_id);
  return {
    face: Object.fromEntries(FACE.map((s) => [s.slice(5), photo(ups.find((u) => u.slot === s))])),
    looks: ups.filter((u) => u.slot === "look").map(photo),
    voice: a ? voiceRef(rec.id, "/api/creator/recording", JSON.parse(a.probe || "{}")) : null,
    done: t.photos_done_at || null, notify: t.notify_choice || null,
  };
}

/** The twin being made (C1.16): four steps (face, voice, sheet, ready), a percent and a rough time left. */
export function progressOf(t) {
  const tw = autoTwinOf(t.id), vo = autoVoiceOf(t.id), r = readiness(t);
  const ready = r.avatar.ok;
  const face = ready || ["drawing", "done"].includes(tw?.state) ? "done" : tw?.state === "prompt" ? "working" : tw?.state === "failed" ? "failed" : "waiting";
  const voice = vo?.state === "done" || (!vo && voiceOf(t.id)?.how === "made") ? "done" : vo?.state === "making" ? "working" : vo?.state === "failed" ? "failed" : "waiting";
  const sheet = ready ? "done" : tw?.state === "drawing" ? "working" : tw?.state === "failed" ? "failed" : "waiting";
  const drawn = ready ? tw?.of || 1 : tw?.drawn || 0, of = tw?.of || 2;
  const pct = Math.round((face === "done" ? 25 : face === "working" ? 10 : 0) + (voice === "done" ? 25 : voice === "working" ? 10 : 0)
    + (ready ? 40 : sheet === "working" ? 10 + 30 * drawn / of : 0) + (ready && voice !== "working" ? 10 : 0));
  // a rough time left from how long each step usually takes here (prompt ~1.5 min, sheets ~5 min, voice ~1 min)
  const left = ready ? 0 : (face === "done" ? 0 : 1.5) + (sheet === "done" ? 0 : 5) + (voice === "working" || voice === "waiting" ? 0.5 : 0);
  return { ready, face, voice, sheet, drawn, of, percent: Math.min(100, pct), minutesLeft: Math.ceil(left),
    twinWhy: ready ? null : tw?.state === "failed" ? tw.why || "failed" : !tw && t.photos_done_at ? "not_started" : null, voiceWhy: vo?.state === "failed" ? vo.why : null };
}

/** The step the creator app opens on, in the design's order (C1.08 → C1.09 → C1.13 → C1.16 → C1.18 → C1.20); null = the tabs. */
export function nextStep(t, holdOk) {
  if (!holdOk) return "consent";
  const v = voiceOf(t.id);
  if (!t.photos_done_at && (!t.avatar_image_id || !v || v.how === "none")) return "photos";
  if (t.photos_done_at && !t.notify_at) return "notifications";
  if (t.photos_done_at && !t.met_at && readiness(t).avatar.ok) return "meet";
  if (t.photos_done_at && !t.met_at && !t.setup_done_at && !["failed"].includes(progressOf(t).sheet) && !progressOf(t).twinWhy) return "preparing"; // C1.16; her rules can be set meanwhile
  if (!t.setup_done_at) return "rules";
  return null;
}

/** Her photo from the request (raw bytes: a JPEG made on her phone), stored as her talent's own picture. */
export async function takePhoto(req, t, note) {
  const buf = await readRaw(req, 25 * 1024 * 1024);
  try { return storeImage(buf, { talent_id: t.id, source: "upload", tool: "upload", kind: "upload", note }); }
  catch { throw E(400, "c.err.notPhoto", {}, "That isn't a photo we can use (PNG, JPEG or WebP)."); }
}
/** Her voice from the request (recorded here, or a file she had: `from`), checked and kept as mp3: the audio_refs row. */
export async function takeVoice(req, t, from) {
  const tmpIn = path.join(AUDIO_DIR, `.in-${newId("t")}`), tmpFull = path.join(AUDIO_DIR, `.full-${newId("t")}.mp3`), tmpOut = path.join(AUDIO_DIR, `.out-${newId("t")}.mp3`);
  const clean = () => { for (const f of [tmpIn, tmpFull, tmpOut]) fs.rmSync(f, { force: true }); };
  const size = await readToFile(req, tmpIn, from === "upload" ? MAX_UPLOAD : MAX_RECORDING);
  const bad = () => (from === "upload" ? E(400, "c.err.notAudioFile", {}, "We couldn't find any sound in that file. Try another one.") : E(400, "c.err.notAudio", {}, "That recording doesn't play. Record again."));
  if (size < 1000) { clean(); throw bad(); }
  try { await ff(["-i", tmpIn, "-vn", "-sn", "-dn", "-map", "0:a:0", "-ac", "1", "-ar", "44100", "-b:a", "192k", tmpFull]); }
  catch { clean(); throw bad(); }
  fs.rmSync(tmpIn, { force: true });
  const full = await probeSeconds(tmpFull);
  if (!(full >= MIN_VOICE_S)) { clean(); throw E(400, "c.err.voiceShort", { s: MIN_VOICE_S }, `At least ${MIN_VOICE_S} seconds of your voice, please; about 2 minutes is best.`); }
  let trimmedFrom = null;
  if (full > KEEP_VOICE_S + 0.5) {
    try { await ff(["-i", tmpFull, "-t", String(KEEP_VOICE_S), "-c", "copy", tmpOut]); } catch { clean(); throw bad(); }
    trimmedFrom = Math.round(full * 10) / 10;
  } else fs.renameSync(tmpFull, tmpOut);
  const lv = await levelOf(tmpOut);
  if (!lv || !(lv.max > -40) || !(lv.mean > -55)) { clean(); throw E(400, "c.err.voiceQuiet", {}, "We can barely hear you in that one. Somewhere quiet, phone close to your mouth, and try again."); }
  const seconds = await probeSeconds(tmpOut);
  const out = fs.readFileSync(tmpOut), sha = sha256(out), file = `${sha}.mp3`, dest = path.join(AUDIO_DIR, file);
  if (!fs.existsSync(dest)) fs.renameSync(tmpOut, dest);
  clean();
  fs.chmodSync(dest, 0o444);
  const aud = insert("audio_refs", { id: newId("aud"), name: `${t.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-voice-${from === "upload" ? "upload" : "recording"}.mp3`, file, sha256: sha, bytes: out.length,
    probe: JSON.stringify({ seconds: Math.round(seconds * 1000) / 1000, codec: "mp3", sample_rate: 44100, channels: 1, from, trimmed_from: trimmedFrom, level: lv }), created_at: now() });
  return { aud, seconds, trimmedFrom };
}

/** /api/creator/setup… for her own session. Undefined when not these. `hold`: her active consent held in the app. */
export async function setupApi(req, t, M, p, body, url, hold) {
  if (p === "/setup" && M === "GET") return { ...setupView(t), progress: progressOf(t) };
  if (p === "/recording" && M === "GET") {
    const rec = live(t.id).find((u) => u.slot === "voice");
    const a = rec && one("SELECT * FROM audio_refs WHERE id=?", rec.audio_id);
    if (!a) throw E(404, "c.err.noFile", {}, "Not yours.");
    const f = path.join(AUDIO_DIR, a.file);
    if (sha256(fs.readFileSync(f)) !== a.sha256) throw E(409, "c.err.noFile", {}, "That recording changed since it was stored.");
    return { __file: { path: f, mime: "audio/mpeg" } };
  }
  if (p === "/voice-sample" && M === "GET") { // the short line made in her new voice (voice.js autoSample)
    const a = one("SELECT * FROM audio_refs WHERE id=?", voiceSampleOf(t.id) || "");
    if (!a) throw E(404, "c.err.noFile", {}, "Not made yet.");
    return { __file: { path: path.join(AUDIO_DIR, a.file), mime: "audio/mpeg" } };
  }
  if (!hold && p.startsWith("/setup")) throw E(403, "c.err.consentFirst", {}, "Give your consent first.");
  if (p === "/setup/photo" && M === "POST") { // raw bytes (JPEG made on her phone), one slot
    if (t.photos_done_at) throw E(409, "c.err.setupDone", {}, "Your twin is already being made from your photos.");
    const slot = String(url.searchParams.get("slot") || "");
    if (![...FACE, "look"].includes(slot)) throw E(400, "c.err.slot", {}, "No such photo.");
    if (slot === "look" && live(t.id).filter((u) => u.slot === "look").length >= MAX_LOOKS) throw E(409, "c.err.looksMax", { n: MAX_LOOKS }, `At most ${MAX_LOOKS} outfits.`);
    const img = await takePhoto(req, t, `${t.name}'s ${slot === "look" ? "outfit" : slot.replace("face_", "") + " face"} photo, from the creator app`);
    const name = slot === "look" ? String(url.searchParams.get("name") || "").trim().slice(0, 40) || null : null;
    if (slot !== "look") db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot=? AND removed_at IS NULL").run(now(), t.id, slot);
    insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot, name, image_id: img.id, created_at: now() });
    if (slot === "face_front") update("talents", t.id, { profile_image_id: img.id, updated_at: now() }); // her face in lists: her own front photo
    logEvent(t.id, "image.uploaded", { image: img.id, sha256: img.sha256, by: "creator", slot });
    return setupView(one("SELECT * FROM talents WHERE id=?", t.id));
  }
  let m = p.match(/^\/setup\/photo\/(cup_[a-f0-9]+)$/);
  if (m && M === "DELETE") {
    if (t.photos_done_at) throw E(409, "c.err.setupDone", {}, "Your twin is already being made from your photos.");
    const u = one("SELECT * FROM creator_uploads WHERE id=? AND talent_id=? AND removed_at IS NULL", m[1], t.id);
    if (!u) throw E(404, "c.err.noFile", {}, "Not yours.");
    update("creator_uploads", u.id, { removed_at: now() });
    return setupView(t);
  }
  if (p === "/setup/voice" && M === "POST") {
    // her voice: either recorded here (MediaRecorder: audio/mp4 on iPhone, audio/webm elsewhere) or a file she already had
    // (?from=upload: m4a, mp3, wav, aac, ogg, webm, or a video with sound, mp4/mov: the sound is taken out). Kept as mp3,
    // mono 44.1 kHz; the same checks either way: it plays, at least MIN_VOICE_S, not silent; past 3 minutes only the
    // first 3 minutes are kept (and she's told).
    if (t.photos_done_at) throw E(409, "c.err.setupDone", {}, "Your twin is already being made from your photos.");
    const from = url.searchParams.get("from") === "upload" ? "upload" : "recorded";
    const { aud, seconds, trimmedFrom } = await takeVoice(req, t, from);
    db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot='voice' AND removed_at IS NULL").run(now(), t.id);
    insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot: "voice", audio_id: aud.id, created_at: now() });
    logEvent(t.id, "voice.recorded", { audio: aud.id, seconds, from, trimmed_from: trimmedFrom, by: "creator", mime: String(req.headers["content-type"] || "") });
    return setupView(t);
  }
  if (p === "/setup/done" && M === "POST") { // C1.12 "Make my twin": her twin and her voice start by themselves, now
    const v = setupView(t);
    const missing = [...FACE.filter((s) => !v.face[s.slice(5)]).map((s) => s.slice(5)), ...(v.looks.length ? [] : ["look"]), ...(v.voice ? [] : ["voice"])];
    if (missing.length) throw E(400, "c.err.missing", { what: missing.join(",") }, `Still needed: ${missing.join(", ")}.`);
    if (!t.photos_done_at) {
      update("talents", t.id, { photos_done_at: now(), updated_at: now() });
      logEvent(t.id, "creator.photos_done", { looks: v.looks.length });
    }
    const ups = live(t.id);
    const ids = [...FACE.map((s) => ups.find((u) => u.slot === s)?.image_id), ...ups.filter((u) => u.slot === "look").map((u) => u.image_id)].filter(Boolean)
      .filter((id) => checkImage(one("SELECT * FROM images WHERE id=?", id)).ok);
    const twin = startAutoTwin(t.id, { face: ups.find((u) => u.slot === "face_front").image_id, refs: ids.slice(0, 4), why: "Made by itself once the creator gave her photos in the app." });
    const rec = ups.find((u) => u.slot === "voice");
    const voice = await autoVoice(one("SELECT * FROM talents WHERE id=?", t.id), rec.audio_id, hold);
    return { ok: true, twin: twin || "started", voice: voice || "started", progress: progressOf(one("SELECT * FROM talents WHERE id=?", t.id)) };
  }
  if (p === "/setup/notify" && M === "POST") { // C1.13–C1.15: what the phone answered (the push subscription itself: /push/subscribe, server/push.js)
    const choice = ["granted", "denied", "unsupported", "later"].includes(body?.choice) ? body.choice : "later";
    update("talents", t.id, { notify_at: now(), notify_choice: choice, updated_at: now() });
    return { ok: true, choice };
  }
  if (p === "/setup/met" && M === "POST") { // C1.18 seen
    if (!t.met_at) update("talents", t.id, { met_at: now(), updated_at: now() });
    return { ok: true };
  }
  return undefined;
}

/** May she see this picture of hers? Her twin, her face photo, or a photo she gave in the app. */
export const isHerUpload = (tid, imageId) => !!one("SELECT 1 FROM creator_uploads WHERE talent_id=? AND image_id=?", tid, imageId);

/** For the agency's creator page: what she gave in the app, and where her twin and voice are. */
export function onboardingOf(t) {
  const ups = live(t.id);
  if (!ups.length && !t.photos_done_at) return null;
  const rec = ups.find((u) => u.slot === "voice");
  const a = rec && one("SELECT id, probe FROM audio_refs WHERE id=?", rec.audio_id);
  const hold = consentsOf(t.id).filter((c) => c.method === "hold" && c.active).at(-1);
  const vo = autoVoiceOf(t.id);
  return {
    sample: vo?.sample ? { state: vo.sample.state, why: vo.sample.why, url: vo.sample.audio ? `/audio/${vo.sample.audio}` : null, seconds: vo.sample.seconds ?? null, card: vo.sample.card || null } : null,
    photos: ups.filter((u) => u.image_id && !u.slot.startsWith("edit_")).map((u) => ({ slot: u.slot, name: u.name, url: `/media/${u.image_id}` })), // not her unconfirmed "Edit my twin" photos
    recording: a ? { url: `/audio/${a.id}`, ...(({ seconds, from, trimmed_from }) => ({ seconds: seconds ?? null, from: from || "recorded", trimmedFrom: trimmed_from ?? null }))(JSON.parse(a.probe || "{}")) } : null,
    done: t.photos_done_at || null, voice: vo, progress: progressOf(t), providers: hold?.providers || [],
  };
}
