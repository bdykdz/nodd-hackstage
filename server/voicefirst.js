// Voice first (the owner's lip-sync experiment, 2026-12-13): the talent's dialogue is read first (ElevenLabs, their own
// voice, through the usual reading cards), each line placed with the pauses the script wants on one track of the film's
// length (silence between), and that track goes to Seedance 2.5 on Higgsfield as an audio reference, so the mouth is drawn
// to the voice instead of the voice being laid on a mouth afterwards.
//
//  POST /api/activations/:id/voice-first/track  {seconds, pieces: [{source, id, from, to, at, gain_db?}], name?}
//       → a WAV (44.1 kHz mono, 16 bit; Higgsfield's uploads take audio/wav only) kept write-once as an audio file, with
//         where each piece sits (and its words, as the caller gave them) in a JSON next to it. Free.
//  POST /api/voice-first/card  {like_clip, track_id, prompt, resolution?, take?, mode?}
//       → a real (or test) Seedance card with the same pictures, length and shape as `like_clip`, the given prompt and the
//         track as its audio reference. Nothing is bought: the card is approved like any other (cap and ledger hold).
//  POST /api/voice-first/approve  {kind: "voice"|"clip", id, code, by}
//       → approves one card with its code and writes whose approval it was (`by`) in the card's log.
//  POST /api/voice-first/measure  {source, id, ranges: [[from, to, name]]}
//       → the mouth per frame (server/mouth.py, MediaPipe) and how well the sound's speech follows it in each range.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { CACHE, DATA, ROOT } from "./env.js";
import { insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { httpError } from "./media.js";
import { sourcePath, sourceRow } from "./edits.js";
import { approveClip, makeCard } from "./clips.js";
import { approveVoiceCard } from "./voice.js";

const AUDIO_DIR = path.join(DATA, "media", "audio");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const run = (cmd, args, opts = {}) => new Promise((res, rej) => execFile(cmd, args, { maxBuffer: 1 << 28, timeout: 10 * 60000, ...opts }, (e, out, err) => (e ? rej(new Error(String(err || e.message).slice(-400))) : res(out))));
const num = (v, what) => { const n = Number(v); if (!Number.isFinite(n)) throw httpError(400, `${what} isn't a number.`); return n; };

/** The dialogue track: each piece trimmed, placed to the millisecond, on silence of the film's length. */
export async function buildTrack(aid, body) {
  const seconds = num(body.seconds, "seconds");
  if (!(seconds >= 4 && seconds <= 30)) throw httpError(400, "The track is 4 to 30 s (Seedance's lengths).");
  const pieces = (body.pieces || []).map((p, i) => {
    const s = sourceRow({ source: p.source, id: p.id }, aid);
    const from = num(p.from ?? 0, `piece ${i + 1} from`), to = p.to == null ? null : num(p.to, `piece ${i + 1} to`), at = num(p.at, `piece ${i + 1} at`);
    const len = (to ?? s.probe?.seconds ?? 0) - from;
    if (!(len > 0.05) || at < 0 || at + len > seconds + 0.001) throw httpError(400, `Piece ${i + 1} (${len.toFixed(2)} s at ${at.toFixed(2)} s) must lie inside the ${seconds} s track.`);
    return { source: s.source, id: s.id, label: s.label, path: sourcePath(s), from, to, at, seconds: Math.round(len * 1000) / 1000, gain_db: Number(p.gain_db) || 0, words: p.words ? String(p.words).slice(0, 200) : null };
  }).sort((a, b) => a.at - b.at);
  if (!pieces.length) throw httpError(400, "Give at least one piece.");
  for (let i = 1; i < pieces.length; i++) if (pieces[i].at < pieces[i - 1].at + pieces[i - 1].seconds) throw httpError(400, `Pieces ${i} and ${i + 1} overlap.`);
  const args = ["-v", "error", "-y", "-f", "lavfi", "-t", String(seconds), "-i", "anullsrc=r=44100:cl=mono"];
  for (const p of pieces) args.push("-i", p.path);
  const chains = pieces.map((p, i) => `[${i + 1}:a:0]atrim=start=${p.from}${p.to != null ? `:end=${p.to}` : ""},asetpts=PTS-STARTPTS,aformat=sample_rates=44100:channel_layouts=mono,afade=t=in:d=0.01,areverse,afade=t=in:d=0.01,areverse,volume=${p.gain_db}dB,adelay=${Math.round(p.at * 1000)}[p${i}]`);
  const mix = `[0:a]${pieces.map((_, i) => `[p${i}]`).join("")}amix=inputs=${pieces.length + 1}:normalize=0:duration=first,atrim=end=${seconds}[out]`;
  const tmp = path.join(AUDIO_DIR, `.vf-${process.pid}-${Date.now()}.wav`);
  await run("ffmpeg", [...args, "-filter_complex", [...chains, mix].join(";"), "-map", "[out]", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", tmp]);
  const buf = fs.readFileSync(tmp), sha = sha256(buf), file = `${sha}.wav`, p = path.join(AUDIO_DIR, file);
  if (!fs.existsSync(p)) fs.writeFileSync(p, buf, { flag: "wx", mode: 0o444 });
  fs.rmSync(tmp, { force: true });
  const id = newId("aud"), name = `${String(body.name || "dialogue-track").replace(/[^\w.-]+/g, "-").slice(0, 60)}.wav`;
  insert("audio_refs", { id, name, file, sha256: sha, bytes: buf.length, probe: JSON.stringify({ seconds, codec: "pcm_s16le", sample_rate: 44100, channels: 1 }), created_at: now() });
  const plan = { audio_id: id, seconds, pieces: pieces.map(({ path: _p, ...x }) => x), made_at: now() };
  const planFile = path.join(AUDIO_DIR, `${sha}.plan.json`);
  if (!fs.existsSync(planFile)) fs.writeFileSync(planFile, JSON.stringify(plan, null, 2), { flag: "wx", mode: 0o444 });
  return { id, name, sha256: sha, bytes: buf.length, ...plan };
}
on("POST", "/api/activations/:id/voice-first/track", async ({ params, body }) => {
  if (!one("SELECT id FROM activations WHERE id=?", params.id)) throw httpError(404, "No such activation.");
  return buildTrack(params.id, body);
});

/** A Seedance card like an earlier one (pictures, length, shape, sound), with a new prompt and the dialogue track. */
on("POST", "/api/voice-first/card", async ({ body }) => {
  const like = one("SELECT * FROM clips WHERE id=?", String(body.like_clip || ""));
  if (!like) throw httpError(404, "No such clip to copy.");
  const req = JSON.parse(like.request);
  if (!/seedance/.test(req.model)) throw httpError(400, "Voice first is for Seedance cards.");
  return makeCard({
    mode: body.mode === "test" ? "test" : "real", model: req.model, prompt: String(body.prompt || ""), duration: req.duration,
    resolution: body.resolution || req.resolution, aspect_ratio: req.aspect_ratio, sound: req.sound,
    pictures: req.pictures.map((p) => ({ image_id: p.image_id, name: p.name })),
    voice_track: [String(body.track_id || "")], voice_first: true, take: body.take || 1,
    shot_name: `${like.shot_name || like.id} · voice first`, // no film_id: the experiment's film doesn't replace the film's own take
  });
});

/** Approves one card with its code; `by` (whose approval it is) goes in the card's log. */
on("POST", "/api/voice-first/approve", async ({ body }) => {
  const by = String(body.by || "").trim().slice(0, 300);
  if (!by) throw httpError(400, "Say whose approval this is.");
  if (body.kind === "voice") return approveVoiceCard(String(body.id), String(body.code || ""), by);
  if (body.kind === "clip") {
    const out = await approveClip(String(body.id), String(body.code || ""));
    const c = one("SELECT log FROM clips WHERE id=?", String(body.id));
    update("clips", String(body.id), { log: `${c?.log || ""}${now()} ${by}\n` });
    return out;
  }
  throw httpError(400, "kind is voice or clip.");
});

// The mouth measured per frame (MediaPipe Face Landmarker, packages in .cache/mp, model in .cache/mp-models, EGL libraries in
// .cache/mp-libs: see STATE.md), and how the sound's speech follows it.
const MP = { pkgs: path.join(CACHE, "mp"), model: path.join(CACHE, "mp-models", "face_landmarker.task"), libs: path.join(CACHE, "mp-libs", "usr", "lib", "x86_64-linux-gnu") };
export async function measureMouth(file, opts = {}) {
  const job = path.join(CACHE, `mouth-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(job, JSON.stringify({ src: file, rows: !!opts.rows, ...(opts.threshold ? { threshold: opts.threshold } : {}), ...(opts.ranges ? { sync: opts.ranges } : {}), ...(opts.strip ? { strip: opts.strip, strip_at: opts.strip_at } : {}), ...(opts.envelope ? { envelope: true } : {}) }));
  try {
    const out = await run("python3", ["-I", path.join(ROOT, "server/mouth.py"), MP.pkgs, MP.model, job], { env: { ...process.env, LD_LIBRARY_PATH: MP.libs } });
    return JSON.parse(out);
  } finally { fs.rmSync(job, { force: true }); }
}
on("POST", "/api/voice-first/measure", async ({ body }) => {
  const file = sourcePath(sourceRow({ source: body.source, id: String(body.id) }, body.activation_id));
  return measureMouth(file, { ranges: body.ranges, threshold: body.threshold });
});
