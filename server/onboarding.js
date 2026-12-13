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
import { autoVoice, autoVoiceOf, voiceOf } from "./voice.js";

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
const MAX_LOOKS = 6, MIN_VOICE_S = 30, MAX_VOICE_S = 200;
const AUDIO_DIR = path.join(DATA, "media", "audio");
fs.mkdirSync(AUDIO_DIR, { recursive: true });
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

const live = (tid) => all("SELECT * FROM creator_uploads WHERE talent_id=? AND removed_at IS NULL ORDER BY created_at", tid);
async function readRaw(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw E(413, "c.err.tooBig", {}, "That file is too big."); chunks.push(c); }
  return Buffer.concat(chunks);
}
const ff = (args) => new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-y", ...args], { timeout: 120000 }, (e, _o, err) => (e ? rej(new Error(String(err || e.message).slice(-300))) : res())));
const probeSeconds = (p) => new Promise((res) => execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", p], { timeout: 30000 }, (e, out) => res(e ? null : Number(String(out).trim()) || null)));

/** Her photos and recording as the creator app shows them (her own media routes). */
export function setupView(t) {
  const ups = live(t.id);
  const photo = (u) => (u ? { id: u.id, image: u.image_id, url: `/api/creator/media/${u.image_id}`, name: u.name || null } : null);
  const rec = ups.find((u) => u.slot === "voice");
  const a = rec && one("SELECT id, probe FROM audio_refs WHERE id=?", rec.audio_id);
  return {
    face: Object.fromEntries(FACE.map((s) => [s.slice(5), photo(ups.find((u) => u.slot === s))])),
    looks: ups.filter((u) => u.slot === "look").map(photo),
    voice: a ? { id: rec.id, url: "/api/creator/recording", seconds: JSON.parse(a.probe || "{}").seconds ?? null } : null,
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
  if (!hold && p.startsWith("/setup")) throw E(403, "c.err.consentFirst", {}, "Give your consent first.");
  if (p === "/setup/photo" && M === "POST") { // raw bytes (JPEG made on her phone), one slot
    if (t.photos_done_at) throw E(409, "c.err.setupDone", {}, "Your twin is already being made from your photos.");
    const slot = String(url.searchParams.get("slot") || "");
    if (![...FACE, "look"].includes(slot)) throw E(400, "c.err.slot", {}, "No such photo.");
    if (slot === "look" && live(t.id).filter((u) => u.slot === "look").length >= MAX_LOOKS) throw E(409, "c.err.looksMax", { n: MAX_LOOKS }, `At most ${MAX_LOOKS} outfits.`);
    const buf = await readRaw(req, 25 * 1024 * 1024);
    let img;
    try { img = storeImage(buf, { talent_id: t.id, source: "upload", tool: "upload", kind: "upload", note: `${t.name}'s ${slot === "look" ? "outfit" : slot.replace("face_", "") + " face"} photo, from the creator app` }); }
    catch { throw E(400, "c.err.notPhoto", {}, "That isn't a photo we can use (PNG, JPEG or WebP)."); }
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
  if (p === "/setup/voice" && M === "POST") { // raw bytes from MediaRecorder (audio/mp4 on iPhone, audio/webm elsewhere), kept as mp3
    if (t.photos_done_at) throw E(409, "c.err.setupDone", {}, "Your twin is already being made from your photos.");
    const buf = await readRaw(req, 40 * 1024 * 1024);
    if (buf.length < 1000) throw E(400, "c.err.notAudio", {}, "That recording is empty. Record again.");
    const tmpIn = path.join(AUDIO_DIR, `.in-${newId("t")}`), tmpOut = path.join(AUDIO_DIR, `.out-${newId("t")}.mp3`);
    fs.writeFileSync(tmpIn, buf);
    try { await ff(["-i", tmpIn, "-vn", "-ac", "1", "-ar", "44100", "-b:a", "192k", tmpOut]); }
    catch { fs.rmSync(tmpIn, { force: true }); fs.rmSync(tmpOut, { force: true }); throw E(400, "c.err.notAudio", {}, "That recording doesn't play. Record again."); }
    fs.rmSync(tmpIn, { force: true });
    const seconds = await probeSeconds(tmpOut);
    if (!(seconds >= MIN_VOICE_S)) { fs.rmSync(tmpOut, { force: true }); throw E(400, "c.err.voiceShort", { s: MIN_VOICE_S }, `Record at least ${MIN_VOICE_S} seconds.`); }
    if (seconds > MAX_VOICE_S) { fs.rmSync(tmpOut, { force: true }); throw E(400, "c.err.voiceLong", {}, "That recording is too long. Keep it to about 2 minutes."); }
    const out = fs.readFileSync(tmpOut), sha = sha256(out), file = `${sha}.mp3`, dest = path.join(AUDIO_DIR, file);
    if (!fs.existsSync(dest)) fs.renameSync(tmpOut, dest); else fs.rmSync(tmpOut, { force: true });
    fs.chmodSync(dest, 0o444);
    const aud = insert("audio_refs", { id: newId("aud"), name: `${t.name.replace(/[^\p{L}\p{N}]+/gu, "-")}-voice-recording.mp3`, file, sha256: sha, bytes: out.length,
      probe: JSON.stringify({ seconds: Math.round(seconds * 1000) / 1000, codec: "mp3", sample_rate: 44100, channels: 1 }), created_at: now() });
    db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot='voice' AND removed_at IS NULL").run(now(), t.id);
    insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot: "voice", audio_id: aud.id, created_at: now() });
    logEvent(t.id, "voice.recorded", { audio: aud.id, seconds, by: "creator", mime: String(req.headers["content-type"] || "") });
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
  if (p === "/setup/notify" && M === "POST") { // C1.13–C1.15: what the phone answered (push sending isn't wired yet)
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
  return {
    photos: ups.filter((u) => u.image_id).map((u) => ({ slot: u.slot, name: u.name, url: `/media/${u.image_id}` })),
    recording: a ? { url: `/audio/${a.id}`, seconds: JSON.parse(a.probe || "{}").seconds ?? null } : null,
    done: t.photos_done_at || null, voice: autoVoiceOf(t.id), progress: progressOf(t), providers: hold?.providers || [],
  };
}
