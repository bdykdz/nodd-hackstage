// A prompt becomes a video clip: Seedance 2.5 through Higgsfield (server/higgsfield.js: pictures uploaded at send time,
// an Idempotency-Key per card, no price record so the maximum stays held until settled), Omni through OpenRouter's video API
// (POST /api/v1/videos, poll, fetch /content), built to docs/craft/video-api.md.
//
// Money rules (the user's):
//  - A card shows exactly what will be sent and the maximum price. Its approval code is a hash of the address, the
//    model, the exact body, the maximum and the take; one click approves that and nothing else (any change: a new card).
//  - Under one lock the cap is checked and the maximum is written down as SPENT, then the request is sent, at most once,
//    never retried. An unclear answer (timeout, server error, no id) counts as bought and stays held. A restart collects
//    a film that is still running; it never sends again. The same body and take is never bought twice.
//  - The real price comes from OpenRouter's generation record (or usage.cost); without one, the maximum stays held until
//    the record or the user settles it.
//  - Pictures go as references only (input_references, in order), as JPEG quality 96; a talent's only if consent covers
//    OpenRouter. A refused face stops; nothing is worked around.
//  - Test mode returns a local clip through a fake transport and never touches the cap or the ledger.
//  - Audio references (Seedance: a public https URL only) are published at PUBLIC_URL/pub/<long random token>/<name>
//    only while that card's request is pending (submitting, running; an unclear answer for at most an hour), then deleted.
//    The URL is fixed when the card is made, so it is part of the exact body the card shows and its code covers.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { DATA, PUBLIC_URL, ROOT } from "./env.js";
import { all, db, getSetting, insert, logEvent, newId, now, one, run, setSetting, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError, imagePath, readVerified } from "./media.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import { musicLine } from "./music.js";
import * as hf from "./higgsfield.js";

export const OFFERED = ["google/gemini-omni-1.2-flash", "bytedance/seedance-2.5"];
// 2026-12-12 (the user): Seedance goes through Higgsfield (it accepts real faces); OpenRouter keeps only Omni.
const PROVIDER_OF = { "google/gemini-omni-1.2-flash": "openrouter", "bytedance/seedance-2.5": "higgsfield" };
export const providerOf = (modelId) => PROVIDER_OF[modelId] || "openrouter";
const LEDGER = "provider IN ('openrouter','higgsfield')"; // the cap counts both
const ORIGIN = "https://openrouter.ai";
const VIDEO_HOSTS = ["https://openrouter.ai", "https://eu.openrouter.ai", "https://us.openrouter.ai"];
const MARGIN = 1.2; // the maximum on a card: the listed-rate estimate + 20%, rounded up to the cent
const CLIP_DIRS = { real: path.join(DATA, "clips"), test: path.join(DATA, "test-clips") };
for (const d of Object.values(CLIP_DIRS)) fs.mkdirSync(d, { recursive: true });
const TEST_CLIP = path.join(ROOT, "test/fixtures/test-clip.mp4");
const STAND_IN = path.join(ROOT, ".cache/stand-in.mp4");
/** Called when a clip's film has arrived (edits.js builds the edit by itself from it). */
export const onClipCompleted = [];
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const cents = (x) => Math.ceil(x * 100 - 1e-9) / 100;
const live = (id) => { const c = one("SELECT * FROM clips WHERE id=?", id); if (!c) throw httpError(404, "No such clip."); return c; };
const log = (c, line) => update("clips", c.id, { log: `${one("SELECT log FROM clips WHERE id=?", c.id)?.log || ""}${now()} ${line}\n` });

// ---------- the models, their limits and prices (live from OpenRouter, no key needed) ----------
let modelCache = null;
async function models() {
  if (modelCache && Date.now() - modelCache.at < 10 * 60 * 1000) return modelCache.data;
  let all = [], orError = null, hfError = null;
  if (process.env.NODD_VIDEO_MODELS) all = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.env.NODD_VIDEO_MODELS), "utf8")).data; // tests only
  else {
    try {
      const r = await fetch(`${ORIGIN}/api/v1/videos/models`, { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`OpenRouter's model list answered ${r.status}`);
      all = (await r.json()).data || [];
    } catch (e) { orError = e.message; }
  }
  let seedance = null;
  try { seedance = hfModel(await hfRates()); } catch (e) { hfError = e.message; }
  const data = OFFERED.map((id) => (id === "bytedance/seedance-2.5" ? seedance : all.find((m) => m.id === id))).filter(Boolean);
  if (!data.length) throw httpError(502, `Can't price a card: ${[hfError, orError].filter(Boolean).join("; ")}.`);
  modelCache = { at: Date.now(), data };
  return data;
}
// Higgsfield's Seedance 2.5 (reference-to-video): limits from higgsfield.js, rates from its free estimate (rate × seconds).
const HF_TEST_RATES = { "480p": 0.1177, "720p": 0.2647, "1080p": 0.6518 }; // tests only (the rates of 2026-12-12)
async function hfRates() {
  if (process.env.NODD_VIDEO_MODELS) return HF_TEST_RATES;
  const L = hf.SEEDANCE_25;
  const est = await hf.estimate(L.endpoint, hf.seedanceBody({ prompt: "price check", imageUrls: ["https://example.com/price-check.jpg"], duration: L.minS }));
  return Object.fromEntries(L.resolutions.map((r) => [r, hf.priceFromEstimate(est.raw, { resolution: r, duration: 1 }).rate]));
}
function hfModel(rates) {
  const L = hf.SEEDANCE_25;
  return { id: "bytedance/seedance-2.5", name: "ByteDance Seedance 2.5 (through Higgsfield)", provider: "higgsfield", endpoint: L.endpoint,
    supported_resolutions: L.resolutions, supported_aspect_ratios: L.shapes, supported_durations: Array.from({ length: L.maxS - L.minS + 1 }, (_, i) => L.minS + i),
    output_modalities: [{ supported_parameters: { generate_audio: true } }], input_modalities: ["image"], pricing_skus: { usd_per_second: rates }, seed: false };
}
const soundToggle = (m) => !!m.output_modalities?.[0]?.supported_parameters?.generate_audio;
function limits(m) {
  return {
    id: m.id, name: m.name, resolutions: [...(m.supported_resolutions || [])].sort((a, b) => (a.toUpperCase() === "4K" ? 2160 : parseInt(a)) - (b.toUpperCase() === "4K" ? 2160 : parseInt(b))), aspect_ratios: m.supported_aspect_ratios || [],
    durations: (m.supported_durations || []).filter((d) => d > 0), frames: m.supported_frame_images || [],
    sound: soundToggle(m) ? "choice" : m.generate_audio === true ? "always" : "none", skus: m.pricing_skus || {},
    seed: m.seed === true, refLimit: REF_LIMIT[m.id] ?? 0, audio: (m.input_modalities || []).some((x) => x === "audio" || x?.type === "audio"),
    provider: m.provider || "openrouter",
  };
}
/** The pixel size billed for a resolution and shape, from the model's own size list. */
function sizeFor(m, res, ar) {
  const [aw, ah] = ar.split(":").map(Number);
  const target = res.toUpperCase() === "4K" ? 2160 : parseInt(res, 10);
  const cands = (m.supported_sizes || []).map((s) => s.split("x").map(Number)).filter(([w, h]) => Math.abs(w / h - aw / ah) / (aw / ah) < 0.03);
  cands.sort((a, b) => Math.abs(Math.min(...a) - target) - Math.abs(Math.min(...b) - target));
  return cands[0] ? { w: cands[0][0], h: cands[0][1] } : null;
}
/** Estimate from OpenRouter's listed rates (pricing_skus), with the arithmetic written out. */
export function priceOf(m, { resolution, aspect_ratio, duration, sound }) {
  const skus = m.pricing_skus || {};
  if (m.provider === "higgsfield") { // Higgsfield's rate table: price = rate × seconds (pictures only, no video input)
    const rate = skus.usd_per_second?.[resolution];
    if (!rate) throw httpError(400, `No Higgsfield rate for ${resolution}.`);
    const [aw, ah] = aspect_ratio.split(":").map(Number), short = parseInt(resolution, 10), even = (x) => Math.round(x / 2) * 2;
    const size = aw >= ah ? { w: even((short * aw) / ah), h: short } : { w: short, h: even((short * ah) / aw) };
    const usd = rate * duration;
    return { usd, size, basis: `Higgsfield's rate for ${resolution}: $${rate}/s × ${duration} s = $${usd.toFixed(4)}` };
  }
  const size = sizeFor(m, resolution, aspect_ratio);
  if (!size) throw httpError(400, `No ${resolution} ${aspect_ratio} size in ${m.id}'s list.`);
  if (skus.video_tokens) { // tokens = width × height × seconds × 24 / 1024 (OpenRouter's formula for Seedance)
    const key = resolution === "1080p" && skus.video_tokens_1080p ? "video_tokens_1080p" : sound === false && skus.video_tokens_without_audio ? "video_tokens_without_audio" : "video_tokens";
    const tokens = (size.w * size.h * duration * 24) / 1024;
    const usd = tokens * Number(skus[key]);
    return { usd, size, basis: `${size.w}×${size.h} × ${duration} s × 24 / 1024 = ${Math.round(tokens).toLocaleString("en")} video tokens × $${skus[key]} (${key}) = $${usd.toFixed(4)}` };
  }
  const base = Object.keys(skus).find((k) => k.startsWith("duration_seconds") && !/_(\d+p|4k|1k|2k)$/i.test(k));
  if (!base) throw httpError(400, `${m.id} has no price I can read.`);
  const key = skus[`${base}_${resolution.toLowerCase()}`] ? `${base}_${resolution.toLowerCase()}` : base;
  const usd = Number(skus[key]) * duration;
  return { usd, size, basis: `$${skus[key]} per second (${key}) × ${duration} s = $${usd.toFixed(4)}` };
}

// ---------- the cap and the ledger (real money only) ----------
// Money is written down when it is approved: the card's maximum goes into the ledger as SPENT, under the same lock
// that checks the cap. The provider's price (or the user) replaces it later. A test card never writes anything.
export function committed() {
  return one(`SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE ${LEDGER}`).usd;
}
const capOf = () => getSetting("video.cap_usd");
function capLine(maxUsd) {
  const cap = capOf(), used = committed();
  if (cap == null) return { cap: null, used, after: used + maxUsd, over: true, text: "No spending cap set yet. Set one before buying." };
  const after = used + maxUsd;
  return { cap, used, after, over: after > cap + 1e-9, text: after > cap + 1e-9
    ? `This card would go over your cap: $${used.toFixed(2)} already spent or held + at most $${maxUsd.toFixed(2)} = $${after.toFixed(2)}, cap $${cap.toFixed(2)}.`
    : `Cap $${cap.toFixed(2)} · $${used.toFixed(2)} already spent or held · this card at most $${maxUsd.toFixed(2)} → at most $${after.toFixed(2)}.` };
}
on("PUT", "/api/clips/cap", ({ body }) => {
  const usd = Number(body.usd);
  if (!Number.isFinite(usd) || usd < 0) throw httpError(400, "The cap is an amount in US dollars.");
  setSetting("video.cap_usd", Math.round(usd * 100) / 100);
  return { cap: capOf() };
});
/** Replaces the held maximum in the ledger with a price (the provider's, or one the user settles). Real clips only. */
function settle(c, usd, note, by = "openrouter") {
  if (c.mode !== "real") return;
  const purpose = `video clip ${c.id}${note ? ` (${note})` : ""}`;
  if (c.ledger_id) run("UPDATE costs SET usd=?, purpose=? WHERE id=?", usd, purpose, c.ledger_id);
  else { const id = newId("cost"); insert("costs", { id, at: now(), provider: c.provider || "openrouter", model: c.model, purpose, usd }); c.ledger_id = id; }
  update("clips", c.id, { cost_usd: usd, cost_note: note || null, ledger_id: c.ledger_id, settled_by: by });
}
const held = (c, note) => { if (c.mode === "real") update("clips", c.id, { cost_note: note }); };

// ---------- pictures: references only, sent as JPEG quality 96 ----------
export const DEFAULTS = { resolution: "720p", aspect_ratio: "9:16", sound: true }; // the user's defaults; any card or film can change them
// From docs/craft/video-api.md (not in OpenRouter's model list): Omni up to 6 reference pictures, Seedance up to 30.
export const REF_LIMIT = { "google/gemini-omni-1.2-flash": 6, "bytedance/seedance-2.5": 30 };
const SENT_DIR = path.join(DATA, "media", "sent");
fs.mkdirSync(SENT_DIR, { recursive: true });
const PY = path.join(ROOT, ".cache/py");
const TO_JPEG = `import sys
sys.path.insert(0, sys.argv[1])
from PIL import Image
im = Image.open(sys.argv[2])
if im.mode in ("RGBA", "LA", "P"):
    im = im.convert("RGBA"); bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[-1]); im = bg
else:
    im = im.convert("RGB")
im.save(sys.stdout.buffer, "JPEG", quality=96)
sys.stderr.write("%d %d" % im.size)`;
/** The JPEG a picture is sent as: made once from the checked original, stored write-once with its own hash, refused if changed. */
export async function jpegFor(imageId, provider = "openrouter") {
  const { img, t, buf } = pictureFor(imageId, provider);
  let row = one("SELECT * FROM sent_pictures WHERE image_id=? AND image_sha256=?", img.id, img.sha256);
  if (!row) {
    let out, w = null, ht = null;
    if (img.mime === "image/jpeg") out = buf; // already a JPEG: sent as it is
    else {
      const got = await new Promise((res, rej) => execFile("python3", ["-I", "-c", TO_JPEG, PY, imagePath(img)], { env: { PATH: process.env.PATH }, timeout: 60000, encoding: "buffer", maxBuffer: 256 * 1024 * 1024 },
        (e, so, se) => (e ? rej(httpError(500, `Couldn't make the JPEG for ${img.id}: ${se?.toString() || e.message}`)) : res({ out: so, dims: se.toString().trim().split(" ").map(Number) }))));
      out = got.out; [w, ht] = got.dims;
    }
    const sha = sha256(out), file = `${sha}.jpg`, p = path.join(SENT_DIR, file);
    if (!fs.existsSync(p)) fs.writeFileSync(p, out, { flag: "wx", mode: 0o444 });
    run("INSERT OR IGNORE INTO sent_pictures(image_id,image_sha256,file,sha256,bytes,width,height,created_at) VALUES(?,?,?,?,?,?,?,?)", img.id, img.sha256, file, sha, out.length, w, ht, now());
    row = one("SELECT * FROM sent_pictures WHERE image_id=? AND image_sha256=?", img.id, img.sha256);
  }
  const jbuf = fs.readFileSync(path.join(SENT_DIR, row.file));
  if (sha256(jbuf) !== row.sha256) throw httpError(409, `The JPEG made from ${img.id} changed since it was stored (hash mismatch) — refused.`);
  return { img, t, jpeg: row, buf: jbuf };
}

// ---------- audio references: kept once, published only while their request is pending ----------
const AUDIO_DIR = path.join(DATA, "media", "audio");
const PUB_DIR = path.join(DATA, "pub");
fs.mkdirSync(AUDIO_DIR, { recursive: true });
fs.mkdirSync(PUB_DIR, { recursive: true });
const AUDIO_MIME = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4" };
const probeAudio = (p) => new Promise((res) => execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration,format_name:stream=codec_name,sample_rate,channels", "-of", "json", p], { timeout: 30000 },
  (e, out) => { try { const j = JSON.parse(out); const st = (j.streams || [])[0] || {}; res({ seconds: Math.round(Number(j.format.duration) * 1000) / 1000, codec: st.codec_name, sample_rate: Number(st.sample_rate), channels: st.channels }); } catch { res({ error: "not audio" }); } }));
/** An audio file for a card (raw bytes): mp3, wav or m4a, at most 20 MB, kept write-once under its hash. */
export async function uploadAudioRef(req, rawName) {
  const name = String(rawName || "audio.mp3").replace(/[^\w.\-]+/g, "-").slice(0, 80);
  const ext = path.extname(name).toLowerCase();
  if (!AUDIO_MIME[ext]) throw httpError(400, "An audio reference is .mp3, .wav or .m4a (OpenRouter's examples use .mp3).");
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 20 * 1024 * 1024) throw httpError(413, "Over 20 MB."); chunks.push(c); }
  const buf = Buffer.concat(chunks);
  const sha = sha256(buf), file = `${sha}${ext}`, p = path.join(AUDIO_DIR, file);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf, { flag: "wx", mode: 0o444 });
  const pr = await probeAudio(p);
  if (pr.error || !(pr.seconds > 0)) throw httpError(400, "That doesn't play as audio.");
  const id = newId("aud");
  insert("audio_refs", { id, name, file, sha256: sha, bytes: buf.length, probe: JSON.stringify(pr), created_at: now() });
  return { id, name, sha256: sha, bytes: buf.length, probe: pr };
}
/** The stored audio file, to listen to in the app (behind Access, like every other page). */
export function audioRefFile(id) {
  const a = one("SELECT * FROM audio_refs WHERE id=?", id);
  if (!a) throw httpError(404, "No such audio.");
  const p = path.join(AUDIO_DIR, a.file);
  if (sha256(fs.readFileSync(p)) !== a.sha256) throw httpError(409, "That audio file changed since it was stored (hash mismatch).");
  return { path: p, mime: AUDIO_MIME[path.extname(a.file)] };
}
/** A card's own public copy of an audio file, under a long random token. Not served until the card is approved and sent. */
function publishSlot(a) {
  const token = crypto.randomBytes(32).toString("base64url");
  const src = path.join(AUDIO_DIR, a.file);
  const buf = fs.readFileSync(src);
  if (sha256(buf) !== a.sha256) throw httpError(409, `The audio file ${a.name} changed since it was stored (hash mismatch) — refused.`);
  fs.mkdirSync(path.join(PUB_DIR, token));
  fs.writeFileSync(path.join(PUB_DIR, token, a.name), buf, { flag: "wx", mode: 0o444 });
  insert("pub_files", { token, audio_id: a.id, name: a.name, sha256: a.sha256, bytes: a.bytes, mime: AUDIO_MIME[path.extname(a.name).toLowerCase()], status: "waiting", created_at: now() });
  return { audio_id: a.id, name: a.name, sha256: a.sha256, bytes: a.bytes, seconds: JSON.parse(a.probe || "{}").seconds, token, url: `${PUBLIC_URL}/pub/${token}/${encodeURIComponent(a.name)}` };
}
const PENDING = ["submitting", "running"];
const UNCLEAR_OPEN_MS = 60 * 60 * 1000;
const servable = (pf, c) => pf && pf.status === "waiting" && c && (PENDING.includes(c.status) || (c.status === "unknown" && Date.now() - Date.parse(c.submitted_at || c.created_at) < UNCLEAR_OPEN_MS));
/** GET /pub/<token>/<name>: the file, only while its one request is pending; every fetch is written down. */
export function pubFile(token, name, req) {
  const pf = /^[A-Za-z0-9_-]{43}$/.test(token || "") ? one("SELECT * FROM pub_files WHERE token=?", token) : null;
  const c = pf?.clip_id ? one("SELECT id, status, submitted_at, created_at FROM clips WHERE id=?", pf.clip_id) : null;
  const ok = servable(pf, c) && decodeURIComponent(name) === pf.name;
  if (pf) run("UPDATE pub_files SET fetches=? WHERE token=?", JSON.stringify([...JSON.parse(pf.fetches || "[]"), { at: now(), method: req.method, served: !!ok,
    ip: req.headers["cf-connecting-ip"] || req.socket.remoteAddress, ua: String(req.headers["user-agent"] || "").slice(0, 200), range: req.headers.range || null }].slice(-50)), token);
  if (!ok) throw httpError(404, "Not found.");
  const p = path.join(PUB_DIR, pf.token, pf.name);
  if (!fs.existsSync(p) || sha256(fs.readFileSync(p)) !== pf.sha256) throw httpError(404, "Not found.");
  return { path: p, mime: pf.mime };
}
/** Deletes every published copy whose request is no longer pending (or whose card can no longer be sent). */
export function closePublished() {
  for (const pf of all("SELECT * FROM pub_files WHERE status='waiting' AND clip_id IS NOT NULL")) {
    const c = one("SELECT id, status, submitted_at, created_at FROM clips WHERE id=?", pf.clip_id);
    if (c && (c.status === "card" || c.status === "approved" || servable(pf, c))) continue;
    fs.rmSync(path.join(PUB_DIR, pf.token), { recursive: true, force: true });
    run("UPDATE pub_files SET status='closed', closed_at=?, closed_why=? WHERE token=?", now(), c ? `request ${c.status}` : "card gone", pf.token);
  }
}
setInterval(closePublished, 30000).unref();
setTimeout(closePublished, 2000).unref();

// ---------- a request, built exactly ----------
/** What's wrong with a request for this model, as plain sentences (empty when nothing is). */
export function problems(L, spec) {
  const out = [];
  if (!String(spec.prompt ?? "").trim()) out.push("there is no prompt");
  if (spec.duration == null || spec.duration === "") out.push("it has no seconds (they set the price, so I won't guess)");
  else if (!L.durations.includes(Number(spec.duration))) out.push(`${spec.duration} s is outside what ${L.id} makes (${L.durations[0]} to ${L.durations.at(-1)} whole seconds)`);
  if (!L.resolutions.includes(spec.resolution)) out.push(`${spec.resolution} isn't a resolution ${L.id} makes (${L.resolutions.join(", ")})`);
  if (!L.aspect_ratios.includes(spec.aspect_ratio)) out.push(`${spec.aspect_ratio} isn't a shape ${L.id} makes (${L.aspect_ratios.join(", ")})`);
  if (L.sound === "always" && spec.sound === false) out.push(`${L.id} always makes sound; it can't be silent`);
  if (L.sound === "none" && spec.sound === true) out.push(`${L.id} doesn't make sound`);
  if (spec.seed != null && spec.seed !== "" && (!Number.isInteger(Number(spec.seed)) || !L.seed)) out.push(L.seed ? "the seed must be a whole number" : `${L.id} takes no seed`);
  if ((spec.pictures || []).length > L.refLimit) out.push(`${spec.pictures.length} pictures; ${L.id} takes at most ${L.refLimit} reference pictures`);
  if (L.provider === "higgsfield" && Array.isArray(spec.pictures) && !spec.pictures.length) out.push("Higgsfield's Seedance makes a film from pictures: give it at least one (Image 1 is the talent)");
  if ((spec.audios || []).length) {
    if (!L.audio) out.push(`${L.id} takes no audio reference`);
    if (!/^https:\/\//.test(PUBLIC_URL)) out.push("an audio reference needs a public https address (PUBLIC_URL in .env)");
  }
  return out;
}
const ADDRESS = "POST https://openrouter.ai/api/v1/videos";
const addressOf = (model) => (providerOf(model) === "higgsfield" ? `POST ${hf.ORIGIN}/${hf.SEEDANCE_25.endpoint}` : ADDRESS);
const HF_AUD = "nodd-audio:"; // the same for a voice-first dialogue track (WAV; Higgsfield uploads take audio/wav only)
const HF_PIC = "nodd-picture:"; // in the body the code is made from, each picture is its JPEG's sha256; the URL is filled in at send time
/**
 * The exact JSON body, and a record of it with each picture replaced by its name, size and sha256.
 * Pictures go in input_references only, in the order given; never frame_images.
 */
async function buildBody(m, spec) {
  const L = limits(m);
  if (L.provider === "higgsfield") { // pictures go by URL: uploaded at send time, so the code and the send key read each one by its hash
    const pics = [];
    for (const p of spec.pictures || []) {
      const j = await jpegFor(p.image_id, "higgsfield");
      pics.push({ image_id: j.img.id, image_sha256: j.img.sha256, name: p.name || j.img.id, jpeg_sha256: j.jpeg.sha256, bytes: j.jpeg.bytes, talent_id: j.t?.id || null });
    }
    const voice = (spec.hf_audios || []).map((a) => { audioRefFile(a.audio_id); return a; }); // voice first: the talent's dialogue track, hash-checked
    let body;
    try { body = hf.seedanceBody({ prompt: spec.prompt, imageUrls: pics.map((p) => `${HF_PIC}${p.jpeg_sha256}`), audioUrls: voice.map((a) => `${HF_AUD}${a.sha256}`), duration: spec.duration, resolution: spec.resolution, aspect_ratio: spec.aspect_ratio, sound: spec.sound }); }
    catch (e) { throw httpError(400, e.message); }
    const text = JSON.stringify(body);
    const record = { ...body, image_urls: pics.map((p) => `<${p.name} · image/jpeg q96 · ${p.bytes.toLocaleString("en")} bytes · sha256 ${p.jpeg_sha256} · uploaded to Higgsfield at send time>`),
      ...(voice.length ? { audio_urls: voice.map((a) => `<${a.name} · audio/wav · ${a.seconds} s · ${a.bytes.toLocaleString("en")} bytes · sha256 ${a.sha256} · uploaded to Higgsfield at send time>`) } : {}) };
    return { body, text, bodySha: sha256(Buffer.from(text)), keySha: sha256(Buffer.from(text)), record, pics, L };
  }
  const body = { model: m.id, prompt: String(spec.prompt), duration: Number(spec.duration), resolution: spec.resolution, aspect_ratio: spec.aspect_ratio };
  if (L.sound === "choice") body.generate_audio = spec.sound !== false;
  if (spec.seed != null && spec.seed !== "") body.seed = Number(spec.seed);
  const pics = [];
  for (const p of spec.pictures || []) {
    const j = await jpegFor(p.image_id);
    pics.push({ image_id: j.img.id, image_sha256: j.img.sha256, name: p.name || j.img.id, jpeg_sha256: j.jpeg.sha256, bytes: j.jpeg.bytes, talent_id: j.t?.id || null, url: `data:image/jpeg;base64,${j.buf.toString("base64")}` });
  }
  const auds = (spec.audios || []).map((a) => ({ type: "audio_url", audio_url: { url: a.url } })); // after the pictures; the URL as it will be fetched
  if (pics.length || auds.length) body.input_references = [...pics.map((p) => ({ type: "image_url", image_url: { url: p.url } })), ...auds];
  const text = JSON.stringify(body);
  const record = { ...body };
  if (pics.length || auds.length) record.input_references = [...pics.map((p) => ({ type: "image_url", image_url: { url: `<${p.name} · image/jpeg q96 · ${p.bytes.toLocaleString("en")} bytes · sha256 ${p.jpeg_sha256}>` } })), ...auds];
  // the same request twice is the same purchase whatever the token: the key reads each audio by its hash, not its URL
  const keyText = JSON.stringify({ ...body, input_references: body.input_references?.map((r) => (r.type === "audio_url" ? { type: "audio_url", sha256: (spec.audios || []).find((a) => a.url === r.audio_url.url)?.sha256 } : r)) });
  return { body, text, bodySha: sha256(Buffer.from(text)), keySha: sha256(Buffer.from(keyText)), record, pics: pics.map(({ url, ...p }) => p), L };
}
const codeOf = (model, bodySha, max, take) => sha256(JSON.stringify([addressOf(model), model, bodySha, max.toFixed(2), take]));
const BOUGHT = ["approved", "submitting", "running", "unknown", "completed", "collect_failed", "failed"];
const boughtAs = (mode, sendKey, except) => one(`SELECT id, take FROM clips WHERE mode=? AND send_key=? AND id<>? AND status IN (${BOUGHT.map(() => "?").join(",")})`, mode, sendKey, except || "", ...BOUGHT);

/** Prices a request without making anything: for the director's dry build. */
export async function dryBuild(modelId, spec) {
  const m = (await models()).find((x) => x.id === modelId);
  if (!m) return { problems: [`${modelId} isn't offered`] };
  const L = limits(m);
  const probs = problems(L, spec);
  let price = null;
  if (!probs.some((x) => /seconds|resolution|shape/.test(x))) { try { const p = priceOf(m, { ...spec, duration: Number(spec.duration) }); price = { usd: p.usd, max: cents(p.usd * MARGIN), basis: p.basis }; } catch (e) { probs.push(e.message); } }
  return { problems: probs, price };
}

// docs/craft/avatars.md, "For a film made by Seedance": Seedance refused realistic faces drawn by Codex (a close-up crop and a
// whole sheet) and accepted a Seedream face made from text alone, sent exactly as returned. So a picture of a face for Seedance
// (a face, sheet or crop, or the film's avatar) must be a Seedream picture bought here from text only, an unmodified JPEG.
// Pictures with no face (places, objects, the product, backs) can still come from Codex.
const FACE_KINDS = ["face", "sheet", "crop"];
/** The talent's sheet a picture was drawn from (through its references or parent, at any depth), or null. */
export function sheetAncestor(imageId, depth = 0) {
  const img = one("SELECT id, kind, parent_id, refs FROM images WHERE id=?", imageId);
  if (!img || depth > 12) return null;
  const up = [img.parent_id, ...(img.refs ? JSON.parse(img.refs) : [])].filter(Boolean);
  for (const id of up) {
    const r = one("SELECT id, kind FROM images WHERE id=?", id);
    if (!r) continue;
    if (FACE_KINDS.includes(r.kind) || one("SELECT 1 FROM talents WHERE avatar_image_id=?", r.id)) return r.id;
    const deeper = sheetAncestor(r.id, depth + 1);
    if (deeper) return deeper;
  }
  return null;
}
export const REDRAWN_FACE = "Seedance refuses a face redrawn from a picture: the talent goes on their sheet as it is, and their clothes are drawn with no face";
export function faceProblems(modelId, pictures, avatarIds = []) {
  if (!/seedance/i.test(String(modelId || ""))) return [];
  // The rule below was learned on OpenRouter's Seedance. Higgsfield accepted a real person's sheet (2026-12-12), so a real
  // talent's pictures pass there; invented faces keep the rule until a test on Higgsfield says otherwise (HANDOFF.md).
  const hfReal = (img) => providerOf(modelId) === "higgsfield" && img.talent_id && one("SELECT origin FROM talents WHERE id=?", img.talent_id)?.origin === "real";
  const out = [];
  for (const p of pictures || []) {
    const img = one("SELECT id, kind, tool, source, mime, parent_id, refs, talent_id FROM images WHERE id=?", p.image_id);
    if (!img || hfReal(img)) continue;
    const face = FACE_KINDS.includes(img.kind) || avatarIds.includes(img.id);
    if (!face) {
      const sheet = ["codex", "agy"].includes(img.tool) ? sheetAncestor(img.id) : null;
      if (sheet) out.push(`picture “${p.name || img.id}” (${img.id}) was drawn by ${img.tool === "agy" ? "Nano Banana" : "Codex"} from the talent's sheet (${sheet}). ${REDRAWN_FACE}`);
      continue;
    }
    const fromText = !img.parent_id && !(img.refs && JSON.parse(img.refs).length); // 2026-12-12: Seedance refused a Seedream edit of a Seedream sheet
    if (img.tool === "seedream" && img.source === "openrouter" && img.mime === "image/jpeg" && fromText) continue;
    if (img.tool === "seedream") { out.push(`picture “${p.name || img.id}” (${img.id}) is a Seedream edit of another picture; Seedance refused such an edit of Tudor's sheet. Only a Seedream face made from text alone is accepted`); continue; }
    out.push(`picture “${p.name || img.id}” (${img.id}) shows a face and was made by ${img.tool || img.source}; Seedance refuses faces drawn by Codex. A face filmed with Seedance comes from a Seedream picture made from text only (a picture card), sent as returned`);
  }
  return out;
}

/** Makes one card. Nothing is sent; the card's code covers the address, model, exact body, maximum and take. */
export async function makeCard(input) {
  const mode = input.mode === "test" ? "test" : "real";
  const m = (await models()).find((x) => x.id === input.model);
  if (!m) throw httpError(400, `Choose one of: ${OFFERED.join(", ")}.`);
  const L = limits(m);
  const spec = {
    prompt: String(input.prompt ?? ""), duration: input.duration === "" || input.duration == null ? null : Number(input.duration),
    resolution: input.resolution || DEFAULTS.resolution, aspect_ratio: input.aspect_ratio || DEFAULTS.aspect_ratio,
    sound: input.sound === false || input.sound === "false" ? false : L.sound === "none" ? false : true,
    seed: input.seed === "" || input.seed == null ? null : Number(input.seed),
    pictures: (input.pictures || []).map((p) => (typeof p === "string" ? { image_id: p } : { image_id: String(p.image_id), name: p.name ? String(p.name) : null })),
    audios: (input.audios || []).map((id) => { const a = one("SELECT * FROM audio_refs WHERE id=?", String(id?.audio_id || id)); if (!a) throw httpError(400, `No audio reference ${id}.`); return a; }),
  };
  if ((input.pictures || []).some((p) => p.role && p.role !== "reference")) throw httpError(400, "Pictures go as references only, never as a first or last frame.");
  // docs/craft/video-api.md: no voice files go with a film request any more; lines are repaired afterwards with the talent's own readings.
  // Voice first (the owner's lip-sync experiment, 2026-12-13): the talent's own dialogue track, read first and placed with the
  // script's pauses, goes to Higgsfield's Seedance as an audio reference (uploaded to Higgsfield at send time, like the pictures).
  // Only on a Higgsfield card that asks for it in so many words (voice_first: true), only WAV audio files kept here.
  if (input.voice_track?.length) {
    if (input.voice_first !== true || L.provider !== "higgsfield") throw httpError(400, "A dialogue track goes only on a Higgsfield Seedance card made for voice first (voice_first: true).");
    spec.hf_audios = input.voice_track.map((id) => { const a = one("SELECT * FROM audio_refs WHERE id=?", String(id)); if (!a) throw httpError(400, `No audio ${id}.`);
      if (!/\.wav$/i.test(a.file)) throw httpError(400, "Higgsfield takes uploaded audio as WAV only (audio/wav)."); audioRefFile(a.id);
      return { audio_id: a.id, name: a.name, sha256: a.sha256, bytes: a.bytes, seconds: JSON.parse(a.probe || "{}").seconds }; });
    if (spec.hf_audios.length > 10) throw httpError(400, "At most 10 audio references.");
  }
  if (spec.audios.length) throw httpError(400, "No voice files go with a film request: the video model made its own voice anyway. The director writes the lines; they're repaired afterwards with the talent's own v4 readings, line by line.");
  const probs = [...problems(L, spec), ...faceProblems(m.id, spec.pictures, input.avatar_ids || [])];
  if (probs.length) throw httpError(400, `Can't make this card: ${probs.join("; ")}.`);
  const take = Math.max(1, Math.floor(Number(input.take) || 1));
  spec.audios = spec.audios.map((a) => publishSlot(a)); // a fixed public URL per card; nothing is served until the card is approved and sent
  const b = await buildBody(m, spec);
  const price = priceOf(m, spec);
  const max = cents(price.usd * MARGIN);
  const sendKey = sha256(`${mode}|${b.keySha}|${take}`);
  const dup = boughtAs(mode, sendKey);
  if (dup) throw httpError(409, `This exact request, take ${take}, was already bought as ${dup.id}. A second take needs its own number: make the card with take ${take + 1}.`);
  const request = { model: m.id, prompt: spec.prompt, duration: spec.duration, resolution: spec.resolution, aspect_ratio: spec.aspect_ratio, sound: spec.sound,
    ...("generate_audio" in b.body ? { generate_audio: b.body.generate_audio } : {}), ...(spec.seed != null ? { seed: spec.seed } : {}), pictures: b.pics,
    ...(spec.audios.length ? { audios: spec.audios } : {}), ...(spec.hf_audios?.length ? { hf_audios: spec.hf_audios, voice_first: true } : {}) };
  const code = codeOf(m.id, b.bodySha, max, take);
  const card = {
    id: newId("clip"), mode, status: "card", model: m.id, request: JSON.stringify(request), display: JSON.stringify(b.record, null, 2),
    estimate_usd: price.usd, max_usd: max, price_basis: price.basis, rates: JSON.stringify(m.pricing_skus), size: `${price.size.w}x${price.size.h}`,
    scenario: mode === "test" || FAKE_ALL ? (["ok", "timeout", "server_error", "no_id", "face", "job_failed", "job_failed_unpriced", "stand_in"].includes(input.scenario) ? input.scenario : "ok") : null,
    talent_ids: JSON.stringify([...new Set(b.pics.map((p) => p.talent_id).filter(Boolean))]), created_at: now(),
    take, body_sha256: b.bodySha, send_key: sendKey, approval_code: code, card_hash: code,
    provider: L.provider, idempotency_key: L.provider === "higgsfield" ? crypto.randomUUID() : null, // Higgsfield returns the first request for the same key: never a second charge
    film_id: input.film_id || null, shot_name: input.shot_name || null, director_id: input.director_id || null,
    music: input.film_id ? musicLine(one("SELECT activation_id FROM films WHERE id=?", input.film_id)?.activation_id) : null, // the card's line on sound
  };
  insert("clips", card);
  for (const a of spec.audios) run("UPDATE pub_files SET clip_id=? WHERE token=?", card.id, a.token);
  return clipView(one("SELECT * FROM clips WHERE id=?", card.id));
}
on("POST", "/api/clips/cards", ({ body }) => {
  // Every Seedance request is written by the director (POST /api/clips/director, or a film's director), never typed here.
  if (/seedance/i.test(String(body.model || ""))) throw httpError(400, "Seedance requests are written by the director: describe what you want and it writes the request.");
  return makeCard(body);
});

/** A picture for a request: hash-checked, and a talent's picture only if consent covers OpenRouter. */
function pictureFor(imageId, provider = "openrouter") {
  const img = one("SELECT * FROM images WHERE id=?", imageId);
  if (!img) throw httpError(404, "No such picture.");
  const t = img.talent_id ? loadTalent(img.talent_id) : null;
  if (t) assertPictureAllowed(t, provider);
  const { buf } = readVerified(img);
  return { img, t, buf };
}

// ---------- one click, under one lock ----------
on("POST", "/api/clips/:id/approve", async ({ params, body }) => approveClip(params.id, body.code ?? body.card_hash));
/** Approve one card (your click, with the code you were shown): the same checks whoever calls it. */
export async function approveClip(id, code) {
  let c = live(id);
  if (c.status === "withdrawn") throw httpError(409, "This card was withdrawn; it can't be approved. Make a new card.");
  if (c.status !== "card") throw httpError(409, "This card was already approved. To buy again, make a new card.");
  if (!c.approval_code) throw httpError(409, "This card was made before approval codes. Make a new card.");
  if (code !== c.approval_code) throw httpError(409, "That isn't the card you were shown (the code doesn't fit). Look at it again.");
  // The exact body is rebuilt from the stored pictures; if anything about it changed, the code no longer fits.
  const req = JSON.parse(c.request);
  const m = (await models()).find((x) => x.id === c.model);
  if (!m) throw httpError(409, `${c.model} is no longer offered. Nothing was sent.`);
  if (req.audios?.length) throw httpError(409, "This card carries a voice file; no voice files go with film requests any more. Make a new card. Nothing was sent.");
  const fp = faceProblems(c.model, req.pictures);
  if (fp.length) throw httpError(409, `Not sent: ${fp.join("; ")}. Make a new card.`);
  for (const a of req.audios || []) { // the published copy must still be there, unchanged, or nothing is sent
    const pf = one("SELECT * FROM pub_files WHERE token=? AND clip_id=?", a.token, c.id);
    const p = pf && path.join(PUB_DIR, pf.token, pf.name);
    if (!pf || pf.status !== "waiting" || !fs.existsSync(p) || sha256(fs.readFileSync(p)) !== a.sha256) throw httpError(409, `The audio reference “${a.name}” isn't there as it was when the card was made. Make a new card. Nothing was sent.`);
  }
  const b = await buildBody(m, { ...req, pictures: req.pictures.map((p) => ({ image_id: p.image_id, name: p.name })) });
  if (b.bodySha !== c.body_sha256 || codeOf(c.model, b.bodySha, c.max_usd, c.take) !== c.approval_code) throw httpError(409, "Something in this request changed since the card was made. Make a new card. Nothing was sent.");
  if (c.film_id && c.music) { // the prompt was written for the music choice as it stood; a changed choice needs a new card
    const nowLine = musicLine(one("SELECT activation_id FROM films WHERE id=?", c.film_id)?.activation_id);
    if (nowLine !== c.music) throw httpError(409, `The music choice changed since this card was made (card: “${c.music}”, now: “${nowLine}”). Make a new card. Nothing was sent.`);
  }
  const keyName = providerOf(c.model) === "higgsfield" ? "HIGGSFIELD_API_KEY" : "OPENROUTER_API_KEY";
  if (c.mode === "real" && !process.env[keyName]) throw httpError(400, `${keyName} isn't set in .env, so nothing can be bought. Nothing was sent.`);
  db.exec("BEGIN IMMEDIATE");
  try {
    c = live(c.id);
    if (c.status !== "card") throw httpError(409, c.status === "withdrawn" ? "This card was withdrawn." : "This card was already approved.");
    const dup = boughtAs(c.mode, c.send_key, c.id);
    if (dup) throw httpError(409, `This exact request, take ${c.take}, was already bought as ${dup.id}. Nothing was sent. A second take needs its own number.`);
    if (c.mode === "real") {
      const cap = capLine(c.max_usd);
      if (cap.over) throw httpError(409, `${cap.text} Nothing was sent.`);
      const id = newId("cost");
      insert("costs", { id, at: now(), provider: c.provider || "openrouter", model: c.model, purpose: `video clip ${c.id} (held at the card's maximum until the real price is known)`, usd: c.max_usd });
      update("clips", c.id, { ledger_id: id, cost_note: c.provider === "higgsfield" ? HF_HELD : "held at the card's maximum until the real price is known" });
    }
    run("UPDATE clips SET status='approved', approved_at=? WHERE id=? AND status='card'", now(), c.id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  log(c, c.mode === "real" ? `approved by click (code ${c.approval_code.slice(0, 12)}), $${c.max_usd.toFixed(2)} written down as spent until the real price` : "test approved (nothing bought)");
  return { job: jobView(enqueue("clip_submit", null, { clipId: c.id })) };
}

// ---------- withdrawing an unsent card: it stays visible as withdrawn and can never be approved ----------
on("POST", "/api/clips/:id/withdraw", ({ params }) => {
  const c = live(params.id);
  const n = run("UPDATE clips SET status='withdrawn', finished_at=? WHERE id=? AND status='card'", now(), c.id).changes;
  if (!n) throw httpError(409, c.status === "withdrawn" ? "Already withdrawn." : "Only an unsent card can be withdrawn.");
  log(c, "withdrawn (never sent)");
  closePublished(); // its public audio copy, if any, is deleted
  return { ok: true };
});

// ---------- transports: the real OpenRouter, and the fake one for test mode ----------
function checkUrl(u) {
  if (typeof u !== "string" || !VIDEO_HOSTS.some((h) => u.startsWith(`${h}/api/v1/videos/`))) throw new Error(`Unexpected OpenRouter URL: ${u}`);
  return u;
}
const real = {
  async submit(text) { // the exact body text the card's code was made from
    const r = await fetch(`${ORIGIN}/api/v1/videos`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(120000),
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, body: text });
    return { status: r.status, text: await r.text() };
  },
  async poll(c) {
    const r = await fetch(checkUrl(c.polling_url), { redirect: "error", signal: AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
    return { status: r.status, text: await r.text() };
  },
  async content(c) {
    const r = await fetch(checkUrl(c.content_url), { redirect: "error", signal: AbortSignal.timeout(300000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
    return { status: r.status, mime: r.headers.get("content-type") || "video/mp4", buf: r.ok ? Buffer.from(await r.arrayBuffer()) : null, text: r.ok ? "" : await r.text() };
  },
  async record(c) { // the generation record: reading it is free
    const r = await fetch(`${ORIGIN}/api/v1/generation?id=${encodeURIComponent(c.or_id)}`, { redirect: "error", signal: AbortSignal.timeout(30000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
    return { status: r.status, text: await r.text() };
  },
};
const fake = { // never leaves this machine; its job state comes from the clip's times, so it survives a restart too
  async submit(text, c) {
    await new Promise((r) => setTimeout(r, 800));
    const s = c.scenario;
    if (s === "timeout") { const e = new Error("The operation was aborted due to timeout"); e.name = "TimeoutError"; throw e; }
    if (s === "server_error") return { status: 502, text: '{"error":{"code":502,"message":"Bad gateway (test)"}}' };
    if (s === "no_id") return { status: 200, text: '{"status":"pending"}' };
    if (s === "face") return { status: 400, text: `{"error":{"code":400,"message":"The request failed because the input image 'content[1]' may contain real person (test)"}}` };
    const id = `test-vid-${c.id}`;
    return { status: 200, text: JSON.stringify({ id, polling_url: `test://videos/${id}`, status: "pending" }) };
  },
  async poll(c) {
    const t = (Date.now() - Date.parse(c.submitted_at)) / 1000;
    if (c.scenario === "job_failed_unpriced" && t > 4) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "failed", error: "Provider error. (test)" }) };
    if (c.scenario === "job_failed" && t > 4) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "failed", error: "Generated video rejected by content moderation. (test)" }) };
    if (t < 3) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "pending", status_detail: "queued_at_provider" }) };
    if (t < 7) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "in_progress", status_detail: "generating", progress: Math.round(((t - 3) / 4) * 100) }) };
    return { status: 200, text: JSON.stringify({ id: c.or_id, status: "completed", unsigned_urls: [`test://videos/${c.or_id}/content?index=0`], usage: { cost: Number(c.estimate_usd.toFixed(4)) } }) };
  },
  async content(c) { // "stand_in": a made-up 9:16 film (test/make-stand-in.py) instead of the 4 s test pattern
    if (c.scenario === "stand_in") {
      if (!fs.existsSync(STAND_IN)) return { status: 404, text: `No stand-in film yet: run python3 -I test/make-stand-in.py .cache/py ${path.relative(ROOT, STAND_IN)}` };
      return { status: 200, mime: "video/mp4", buf: fs.readFileSync(STAND_IN) };
    }
    return { status: 200, mime: "video/mp4", buf: fs.readFileSync(TEST_CLIP) };
  },
  async record(c) { // a failed test job has no price on record; a finished one is priced at its estimate
    const t = (c.scenario || "ok") === "ok" ? Number(c.estimate_usd.toFixed(6)) : c.scenario === "job_failed" ? 0 : null;
    return { status: 200, text: JSON.stringify({ data: { id: c.or_id, total_cost: t, provider_name: "test" } }) };
  },
};
// Higgsfield, in the same shape as OpenRouter's answers (id, status, unsigned_urls), so one send-and-collect path serves both.
const HF_STATE = { queued: "pending", in_progress: "in_progress", completed: "completed", failed: "failed", nsfw: "failed", canceled: "cancelled" };
const hfReal = {
  async submit(text, c) {
    const r = await hf.submit(hf.SEEDANCE_25.endpoint, text, c.idempotency_key);
    let j = null; try { j = JSON.parse(r.text); } catch {}
    if (r.status >= 200 && r.status < 300 && j?.request_id) return { status: r.status, text: JSON.stringify({ id: j.request_id, status: j.status }) };
    return { status: r.status, text: r.text };
  },
  async poll(c) {
    const s = await hf.status(c.or_id);
    if (s.status !== 200) return { status: s.status, text: s.text };
    const err = s.state === "nsfw" ? "Higgsfield flagged the film as nsfw" : s.error ? (typeof s.error === "string" ? s.error : JSON.stringify(s.error)) : null;
    return { status: 200, text: JSON.stringify({ id: c.or_id, status: HF_STATE[s.state] || s.state, provider_status: s.state, ...(err ? { error: err } : {}), unsigned_urls: s.videoUrl ? [s.videoUrl] : [] }) };
  },
  async content(c) { const d = await hf.download(c.content_url); return { status: 200, mime: d.mime, buf: d.buf, text: "" }; },
  async record() { return { status: 404, text: "" }; }, // Higgsfield has no price record in its API
};
const FAKE_ALL = !!process.env.NODD_FAKE_OPENROUTER && !!process.env.NODD_VIDEO_MODELS; // the smoke test only: real cards go to the fake transport too
const transport = (c) => (c.mode === "test" || FAKE_ALL ? fake : c.provider === "higgsfield" ? hfReal : real);
const isHf = (c) => c.provider === "higgsfield";
const HF_HELD = "held at the card's maximum: Higgsfield gives no price through its API; settle it from Higgsfield's console";
const FACE = /real person|\bfaces?\b|likeness|celebrit/i;
const errText = (t) => { try { const j = JSON.parse(t); return j.error?.message || j.error || t; } catch { return t; } };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UNKNOWN_NOTE = "outcome unknown: held at the card's maximum until the provider's record or you settle it";

// ---------- send at most once ----------
registerHandler("clip_submit", async (P, job) => { try { return await submitClip(P, job); } finally { closePublished(); } });
async function submitClip({ clipId }, job) {
  let c = live(clipId);
  if (c.status === "submitting") { // the server stopped while sending: the answer is unknown, so it counts as bought
    update("clips", c.id, { status: "unknown", error: "The server stopped while sending; I can't tell whether OpenRouter started the film. Counted as bought (held at the card's maximum).", finished_at: now() });
    held(c, UNKNOWN_NOTE);
    log(c, "restart during send: counted as bought");
    return { status: "unknown" };
  }
  if (c.status !== "approved") return { status: c.status, note: "not sent again" };
  // Build the exact body again; it must be byte for byte the one on the card. Failing here sends nothing.
  let built;
  try {
    const req = JSON.parse(c.request);
    const m = (await models()).find((x) => x.id === c.model);
    if (!m) throw new Error(`${c.model} is no longer in OpenRouter's list`);
    built = await buildBody(m, { ...req, pictures: req.pictures.map((p) => ({ image_id: p.image_id, name: p.name })) });
    if (built.bodySha !== c.body_sha256) throw new Error("the request isn't byte for byte the one on the card");
    if (isHf(c) && c.mode === "real" && !FAKE_ALL) { // upload each picture (free), then put its URL where its hash stood
      const urls = {};
      for (const p of built.pics) {
        if (urls[p.jpeg_sha256]) continue;
        const j = await jpegFor(p.image_id, "higgsfield");
        if (j.jpeg.sha256 !== p.jpeg_sha256) throw new Error(`picture ${p.name} changed`);
        setLive(job.id, `uploading ${p.name} to Higgsfield`);
        const u = await hf.uploadFile(j.buf, "image/jpeg");
        if (u.sha256 !== p.jpeg_sha256) throw new Error(`upload of ${p.name} doesn't match its hash`);
        urls[p.jpeg_sha256] = u.url;
      }
      const aurls = {};
      for (const a of JSON.parse(c.request).hf_audios || []) { // voice first: the dialogue track, checked against its hash, uploaded the same way
        const f = audioRefFile(a.audio_id), buf = fs.readFileSync(f.path);
        if (sha256(buf) !== a.sha256) throw new Error(`audio ${a.name} changed`);
        setLive(job.id, `uploading ${a.name} to Higgsfield`);
        const u = await hf.uploadFile(buf, "audio/wav");
        if (u.sha256 !== a.sha256) throw new Error(`upload of ${a.name} doesn't match its hash`);
        aurls[a.sha256] = u.url;
      }
      built.text = JSON.stringify({ ...built.body, image_urls: built.body.image_urls.map((x) => urls[x.slice(HF_PIC.length)]),
        ...(built.body.audio_urls ? { audio_urls: built.body.audio_urls.map((x) => aurls[x.slice(HF_AUD.length)]) } : {}) });
      update("clips", c.id, { uploads: JSON.stringify([...built.pics.map((p) => ({ name: p.name, jpeg_sha256: p.jpeg_sha256, url: urls[p.jpeg_sha256] })),
        ...Object.entries(aurls).map(([sha, url]) => ({ audio: true, sha256: sha, url }))]) });
      log(c, `${Object.keys(urls).length} picture(s) uploaded to Higgsfield (free)`);
    }
  } catch (e) {
    update("clips", c.id, { status: "not_sent", error: `Not sent: ${e.message}`, finished_at: now() });
    settle(c, 0, "not sent");
    return { status: "not_sent" };
  }
  // Keep what is sent, with each picture replaced by its name, size and sha256, next to the clip (write-once).
  const sentFile = path.join(CLIP_DIRS[c.mode], `${c.id}.request.json`);
  const sent = JSON.stringify({ address: addressOf(c.model), body_sha256: built.bodySha, body: built.record }, null, 2);
  if (!fs.existsSync(sentFile)) fs.writeFileSync(sentFile, sent, { flag: "wx", mode: 0o444 });
  update("clips", c.id, { status: "submitting", submitted_at: now(), sent }); // recorded before anything leaves
  c = live(c.id);
  setLive(job.id, "sending (once)");
  log(c, c.mode === "real" ? `sending to ${isHf(c) ? "Higgsfield" : "OpenRouter"} (once)` : "sending to the test transport");
  let res;
  try { res = await transport(c).submit(built.text, c); }
  catch (e) {
    update("clips", c.id, { status: "unknown", error: `No clear answer (${e.name === "TimeoutError" ? "timed out" : e.message}). Counted as bought (held at the card's maximum); not sent again.`, finished_at: now() });
    held(c, UNKNOWN_NOTE);
    return { status: "unknown" };
  }
  let json = null; try { json = JSON.parse(res.text); } catch {}
  if (res.status >= 200 && res.status < 300 && json?.id) {
    update("clips", c.id, { status: "running", or_id: json.id, polling_url: isHf(c) ? null : json.polling_url || `${ORIGIN}/api/v1/videos/${json.id}` });
    log(c, `accepted as ${json.id}`);
    enqueue("clip_poll", null, { clipId: c.id });
    return { status: "running", id: json.id };
  }
  if (res.status >= 400 && res.status < 500) { // refused before a job was created: not billed
    const msg = errText(res.text);
    const face = FACE.test(msg);
    update("clips", c.id, { status: face ? "refused_face" : "refused", error: face ? `The provider refused a face: ${msg}. Stopped; nothing was worked around.` : `Refused (${res.status}): ${msg}`, finished_at: now() });
    settle(c, 0, `refused with ${res.status} before a job was made: not billed`);
    return { status: face ? "refused_face" : "refused" };
  }
  update("clips", c.id, { status: "unknown", error: `No clear answer (HTTP ${res.status}${json && !json.id ? ", no id" : ""}: ${String(errText(res.text)).slice(0, 300)}). Counted as bought (held at the card's maximum); not sent again.`, finished_at: now() });
  held(c, UNKNOWN_NOTE);
  return { status: "unknown" };
}

/** OpenRouter's generation record (free to read): the real price. Returns the number, or null if it has none yet. */
async function readRecord(c) {
  if (!c.or_id) return null;
  let r; try { r = await transport(c).record(c); } catch { return null; }
  if (r.status !== 200) return null;
  let j; try { j = JSON.parse(r.text).data; } catch { return null; }
  update("clips", c.id, { record: JSON.stringify({ total_cost: j?.total_cost ?? null, usage: j?.usage ?? null, provider_name: j?.provider_name ?? null, finish_reason: j?.finish_reason ?? null, billed_duration_ms: j?.billed_duration_ms ?? null, read_at: now() }) });
  const v = j?.total_cost;
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  update("clips", c.id, { record_usd: v });
  return v;
}
/** The price, in this order: the generation record; else the poll's usage.cost; else the maximum stays held. */
async function priceFromRecord(c, pollCost, what) {
  for (let i = 0; i < 3; i++) {
    const v = await readRecord(live(c.id));
    if (v != null) { settle(live(c.id), v, `${what}: OpenRouter's generation record`); return v; }
    await sleep(c.mode === "test" ? 200 : 10000);
  }
  if (pollCost != null) { settle(live(c.id), pollCost, `${what}: usage.cost from the poll (no generation record yet)`); return pollCost; }
  held(c, `${what}: no price from OpenRouter yet; held at the card's maximum until its record or you settle it`);
  return null;
}

// ---------- collect (polling and downloading are only reads; a restart picks them up) ----------
registerHandler("clip_poll", async (P, job) => { try { return await pollClip(P, job); } finally { closePublished(); } });
async function pollClip({ clipId }, job) {
  const deadline = Date.now() + 3 * 3600 * 1000;
  let wait = 15000; // grows by half each time, to at most a minute
  const pause = async (c) => { await sleep(c.mode === "test" ? 1500 : wait); wait = Math.min(60000, Math.round(wait * 1.5)); };
  for (;;) {
    const c = live(clipId);
    if (c.status !== "running" && c.status !== "collect_failed") return { status: c.status };
    if (!c.content_url) {
      let r; try { r = await transport(c).poll(c); } catch (e) { setLive(job.id, `poll failed (${e.message}); trying again`); await pause(c); continue; }
      if (r.status === 429 || r.status >= 500) { await pause(c); continue; }
      let j = null; try { j = JSON.parse(r.text); } catch {}
      if (!j) { await pause(c); continue; }
      setLive(job.id, `${j.status}${j.status_detail ? ` · ${j.status_detail}` : ""}${j.progress != null ? ` · ${Math.round(j.progress)}%` : ""}`);
      if (["failed", "cancelled", "expired"].includes(j.status)) {
        const msg = j.error || j.status;
        const face = FACE.test(msg);
        update("clips", c.id, { status: face ? "refused_face" : "failed", error: face ? `The provider refused a face: ${msg}. Stopped; nothing was worked around.` : `${j.status}: ${msg}`, finished_at: now() });
        if (isHf(c)) { // Higgsfield doesn't charge a failed or nsfw film (the reserved amount is refunded)
          if (j.status === "failed") settle(live(c.id), 0, `${j.provider_status || "failed"}: Higgsfield doesn't charge a failed or nsfw film`);
          else held(c, `${j.status}: ${HF_HELD}`);
          if (c.mode === "real" && !FAKE_ALL) hf.deleteRequest(c.or_id).catch(() => {});
          return { status: j.status };
        }
        const cost = Number(j.usage?.cost);
        await priceFromRecord(c, Number.isFinite(cost) && j.usage?.cost != null ? cost : null, j.status);
        return { status: j.status };
      }
      if (j.status !== "completed") { if (Date.now() > deadline) { setLive(job.id, "still running after 3 h; will keep collecting after a restart"); return { status: "running" }; } await pause(c); continue; }
      const url = j.unsigned_urls?.[0];
      if (!url) { await pause(c); continue; }
      if (c.mode === "real" && !FAKE_ALL && !isHf(c)) checkUrl(url);
      update("clips", c.id, { content_url: url });
      if (isHf(c)) { log(c, "completed"); held(c, `completed: ${HF_HELD}`); continue; }
      const cost = Number(j.usage?.cost);
      log(c, `completed${j.usage?.cost != null ? `, usage.cost $${cost}` : ""}`);
      await priceFromRecord(c, Number.isFinite(cost) && j.usage?.cost != null ? cost : null, "completed");
      continue;
    }
    // download into our own storage, once, write-protected, with its hash
    let d; try { d = await transport(c).content(c); } catch (e) { d = { status: 0, text: e.message }; }
    if (d.buf) {
      const ext = /webm/.test(d.mime) ? "webm" : "mp4";
      const file = `${c.id}.${ext}`;
      const p = path.join(CLIP_DIRS[c.mode], file);
      if (!fs.existsSync(p)) fs.writeFileSync(p, d.buf, { flag: "wx", mode: 0o444 });
      update("clips", c.id, { status: "completed", file, sha256: sha256(fs.readFileSync(p)), mime: /webm/.test(d.mime) ? "video/webm" : "video/mp4", bytes: d.buf.length, finished_at: now(), error: null,
        probe: JSON.stringify(await probe(p)) });
      if (isHf(c) && c.mode === "real" && !FAKE_ALL) { // the person's photos and the film leave Higgsfield now, not in 7 days
        const del = await hf.deleteRequest(c.or_id).catch((e) => ({ ok: false, status: e.message }));
        log(c, del.ok ? "deleted from Higgsfield after download" : `couldn't delete it from Higgsfield (${del.status}); it goes by itself after 7 days`);
      }
      for (const t of JSON.parse(c.talent_ids || "[]")) logEvent(t, c.mode === "real" ? "clip.bought" : "clip.test", { clip: c.id, model: c.model, provider: c.provider || "openrouter" });
      for (const f of onClipCompleted) { try { f(one("SELECT * FROM clips WHERE id=?", c.id)); } catch (e) { console.error("after the clip arrived:", e.message); } }
      return { status: "completed" };
    }
    if (d.status === 410 || Date.now() > deadline) {
      update("clips", c.id, { status: "collect_failed", error: `Bought, but the film couldn't be downloaded (${d.status}: ${String(d.text).slice(0, 200)}). Use "Collect again".` });
      return { status: "collect_failed" };
    }
    setLive(job.id, `download failed (${d.status}); trying again`);
    await sleep(20000);
  }
}
/** What actually arrived (ffprobe): length, pixel size, whether there is sound. */
function probe(p) {
  return new Promise((resolve) => execFile("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", p], { timeout: 30000 }, (err, out) => {
    if (err) return resolve({ error: `ffprobe: ${err.message}` });
    try {
      const j = JSON.parse(out); const v = j.streams.find((s) => s.codec_type === "video");
      resolve({ seconds: Number(Number(j.format?.duration).toFixed(2)), width: v?.width ?? null, height: v?.height ?? null, sound: j.streams.some((s) => s.codec_type === "audio") });
    } catch (e) { resolve({ error: `ffprobe: ${e.message}` }); }
  }));
}
/** Collecting again only reads what was already bought. */
on("POST", "/api/clips/:id/collect", ({ params }) => {
  const c = live(params.id);
  if (!["running", "collect_failed"].includes(c.status)) throw httpError(400, "Nothing to collect for this clip.");
  if (c.status === "collect_failed") update("clips", c.id, { status: "running" });
  return { job: jobView(enqueue("clip_poll", null, { clipId: c.id })) };
});

/** Reads OpenRouter's generation record again (free) and, if it has a price, writes that in place of the held maximum. */
on("POST", "/api/clips/:id/record", async ({ params }) => {
  const c = live(params.id);
  if (c.mode !== "real" && c.mode !== "test") throw httpError(400, "No record.");
  if (isHf(c)) throw httpError(400, "Higgsfield has no price record in its API: read the price in Higgsfield's console and settle it yourself.");
  if (!c.or_id) throw httpError(400, "OpenRouter never gave this clip an id, so it has no record to read. You can settle it yourself.");
  const v = await readRecord(c);
  if (v == null) return { found: false, clip: clipView(live(c.id)) };
  settle(live(c.id), v, `${c.status}: OpenRouter's generation record`);
  return { found: true, usd: v, clip: clipView(live(c.id)) };
});
/** The user settles a held clip by hand (for example after checking OpenRouter's activity page). */
on("POST", "/api/clips/:id/settle", ({ params, body }) => {
  const c = live(params.id);
  if (c.mode !== "real") throw httpError(400, "Test clips are never in the ledger.");
  if (!BOUGHT.includes(c.status) || ["approved", "submitting", "running"].includes(c.status)) throw httpError(409, "Only a finished, unclear or failed clip can be settled.");
  const usd = Number(body.usd);
  if (!Number.isFinite(usd) || usd < 0) throw httpError(400, "The price is an amount in US dollars.");
  settle(c, usd, `settled by you${body.note ? `: ${String(body.note).slice(0, 300)}` : ""}`, "user");
  log(c, `settled by the user at $${usd}`);
  return clipView(live(c.id));
});
/** The key's usage and the account's credits, read from OpenRouter (free). */
on("GET", "/api/clips/account", async () => {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key || process.env.NODD_VIDEO_MODELS) return { error: key ? "Not read in tests." : "OPENROUTER_API_KEY isn't set." };
  const get = async (u) => { const r = await fetch(`${ORIGIN}${u}`, { redirect: "error", signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${key}` } }); if (!r.ok) throw new Error(`${u} answered ${r.status}`); return (await r.json()).data; };
  try {
    const [k, cr] = await Promise.all([get("/api/v1/key"), get("/api/v1/credits")]);
    return { key: { usage: k.usage, limit: k.limit, limit_remaining: k.limit_remaining, usage_daily: k.usage_daily }, credits: { total: cr.total_credits, used: cr.total_usage, left: cr.total_credits - cr.total_usage }, at: now() };
  } catch (e) { return { error: e.message }; }
});

// ---------- the page ----------
export function clipFile(id) {
  const c = one("SELECT * FROM clips WHERE id=?", id);
  if (!c?.file) throw httpError(404, "No film for this clip.");
  const p = path.join(CLIP_DIRS[c.mode], c.file);
  if (!fs.existsSync(p)) throw httpError(409, "The film file is missing.");
  if (sha256(fs.readFileSync(p)) !== c.sha256) throw httpError(409, "The film file changed since it was stored (hash mismatch) — refused.");
  return { path: p, mime: c.mime };
}
// A version made from a film (kept beside it in data/clips/versions, with a .json naming its sha256) chosen as the film's result.
const VERSIONS_DIR = path.join(DATA, "clips", "versions");
function versionFile(c, name) {
  if (!/^[a-z0-9-]+$/.test(String(name || ""))) throw httpError(400, "Name the version, e.g. voice-tudor-v2.");
  const base = path.join(VERSIONS_DIR, `${c.id}.${name}`), mp4 = `${base}.mp4`, meta = `${base}.json`;
  if (!fs.existsSync(mp4) || !fs.existsSync(meta)) throw httpError(404, `No version “${name}” of ${c.id}.`);
  const m = JSON.parse(fs.readFileSync(meta, "utf8"));
  if (m.version_of !== c.id || sha256(fs.readFileSync(mp4)) !== m.sha256) throw httpError(409, `The version “${name}” changed since it was made (hash mismatch) — refused.`);
  return { path: mp4, sha256: m.sha256, meta: m };
}
on("POST", "/api/clips/:id/chosen-version", ({ params, body }) => {
  const c = live(params.id);
  if (c.status !== "completed") throw httpError(409, "Only a finished film has versions.");
  const v = versionFile(c, body.name);
  const chosen = { name: String(body.name), file: path.basename(v.path), sha256: v.sha256, chosen_at: now(), note: body.note ? String(body.note).slice(0, 300) : null, how: v.meta.how || null };
  run("UPDATE clips SET chosen_version=? WHERE id=?", JSON.stringify(chosen), c.id);
  return clipView(one("SELECT * FROM clips WHERE id=?", c.id));
});
export function chosenVersionFile(id) {
  const c = one("SELECT * FROM clips WHERE id=?", id);
  if (!c?.chosen_version) throw httpError(404, "No chosen version.");
  return { path: versionFile(c, JSON.parse(c.chosen_version).name).path, mime: "video/mp4" };
}
function clipView(c) { // eslint-disable-line
  const job = one("SELECT * FROM jobs WHERE kind IN ('clip_submit','clip_poll') AND json_extract(payload,'$.clipId')=? ORDER BY created_at DESC LIMIT 1", c.id);
  return { ...c, request: JSON.parse(c.request), probe: c.probe ? JSON.parse(c.probe) : null, talent_ids: JSON.parse(c.talent_ids || "[]"), cap: c.mode === "real" && c.status === "card" ? capLine(c.max_usd) : null,
    record: c.record ? JSON.parse(c.record) : null, chosen_version: c.chosen_version ? JSON.parse(c.chosen_version) : null, held: c.mode === "real" && BOUGHT.includes(c.status) && c.cost_usd == null,
    code: c.approval_code ? c.approval_code.slice(0, 12) : null, job: job ? jobView(job) : null, address: addressOf(c.model), idempotency_key: undefined, uploads: undefined,
    pub: all("SELECT token, name, status, fetches, closed_at, closed_why FROM pub_files WHERE clip_id=?", c.id).map((p) => ({ ...p, token: undefined, fetches: JSON.parse(p.fetches || "[]") })) };
}
export { clipView, models, limits };
on("GET", "/api/clips", async () => {
  let offered = [], modelError = null;
  try { offered = (await models()).map(limits); } catch (e) { modelError = e.message; }
  const talents = all("SELECT id, name, origin FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map((t) => ({
    ...t, images: all("SELECT id, kind, created_at FROM images WHERE talent_id=? AND kind IS NOT 'frame' ORDER BY created_at DESC", t.id) }));
  return {
    offered, modelError, keySet: !!process.env.HIGGSFIELD_API_KEY, keys: { higgsfield: !!process.env.HIGGSFIELD_API_KEY, openrouter: !!process.env.OPENROUTER_API_KEY }, cap: capOf(), committed: committed(),
    spent: committed(),
    real: all("SELECT * FROM clips WHERE mode='real' ORDER BY created_at DESC").map(clipView),
    test: all("SELECT * FROM clips WHERE mode='test' ORDER BY created_at DESC LIMIT 40").map(clipView),
    talents,
  };
});
