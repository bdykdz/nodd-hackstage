// Speech to text, the one path for every transcript Nodd decides with or shows (the owner, 2026-12-13: "let's not use
// the local whisper any more, so we don't have to worry"): ElevenLabs Scribe (scribe_v2), word timestamps, Romanian.
// The local faster-whisper large-v3-turbo heard only a YouTube outro ("Nu uitați să dați like…") on prod_344a8970b91b.
//
// Money, as for every paid call: each sound is sent once and never again by itself. The answer is kept per sound (sha256
// of the exact WAV sent, language, model), so the same sound is never paid for twice; a failed or unclear one is not sent
// again until the owner presses "Try again" (an `again` token: one more call per click). The price is written to `costs`
// before sending ($0.20 an hour of sound, elevenlabs.io/pricing/api, read 2026-12-13: ~$0.0008 for a 15 s film), kept if
// the answer is unclear, set to 0 if ElevenLabs plainly refuses (4xx). It is part of the click that bought the film.
// Test mode (a test film) and the smoke test (NODD_FAKE_STT / NODD_FAKE_ELEVENLABS) never leave the machine.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { db, getSetting, insert, newId, now, one, update } from "./db.js";

export const STT_MODEL = "scribe_v2";
export const STT_USD_PER_HOUR = 0.2;
const EL = "https://api.elevenlabs.io";
const FAKE_ALL = () => !!(process.env.NODD_FAKE_STT || process.env.NODD_FAKE_ELEVENLABS);

db.exec(`CREATE TABLE IF NOT EXISTS transcripts(  -- every speech-to-text call: sent once, its answer kept per sound
  id TEXT PRIMARY KEY, sha256 TEXT NOT NULL, language TEXT, model TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
  purpose TEXT, file TEXT, activation_id TEXT, run_id TEXT, seconds REAL, usd REAL, cost_id TEXT, again TEXT,
  result TEXT, error TEXT, created_at TEXT NOT NULL, finished_at TEXT);
CREATE INDEX IF NOT EXISTS transcripts_sha ON transcripts(sha256);`);

/** The exact sound sent: mono 16 kHz 16-bit WAV, written bit-exact so the same film gives the same bytes (and hash). */
function wavOf(file) {
  return new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-map_metadata", "-1", "-fflags", "+bitexact", "-flags:a", "+bitexact", "-f", "wav", "-"],
    { encoding: "buffer", maxBuffer: 1 << 29, timeout: 120000 }, (e, out, err) => (e ? rej(new Error(`the sound couldn't be read: ${String(err || e.message).trim().split("\n").at(-1)}`)) : res(out))));
}
const usdOf = (seconds) => Math.ceil((seconds / 3600) * STT_USD_PER_HOUR * 1e6) / 1e6;

/** Scribe's words → the shape every caller already reads: {segments: [{start, end, text, words: [{start, end, word, p}]}]}. */
export function toSegments(resp) {
  const words = (resp.words || []).filter((w) => w.type === "word" && String(w.text || "").trim() && w.start != null)
    .map((w) => ({ start: Math.round(w.start * 100) / 100, end: Math.round((w.end ?? w.start) * 100) / 100, word: String(w.text).trim(), p: w.logprob != null ? Math.round(Math.exp(w.logprob) * 100) / 100 : null }));
  const segments = [];
  for (const w of words) {
    const cur = segments.at(-1), prev = cur?.words.at(-1);
    if (!cur || w.start - prev.end >= 0.7 || /[.!?…]$/.test(prev.word)) segments.push({ start: w.start, end: w.end, text: "", words: [w] });
    else { cur.words.push(w); cur.end = w.end; }
  }
  for (const s of segments) s.text = s.words.map((w) => w.word).join(" ");
  return segments;
}

// ---------- transports ----------
const real = async (wav, language) => {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw Object.assign(new Error("ELEVENLABS_API_KEY isn't set in .env"), { refused: true });
  const form = new FormData();
  form.append("model_id", STT_MODEL);
  if (language) form.append("language_code", language);
  form.append("timestamps_granularity", "word");
  form.append("tag_audio_events", "false");
  form.append("diarize", "false");
  form.append("file", new Blob([wav], { type: "audio/wav" }), "sound.wav");
  const r = await fetch(`${EL}/v1/speech-to-text`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(180000), headers: { "xi-api-key": key }, body: form });
  const text = await r.text();
  if (r.status >= 400 && r.status < 500) throw Object.assign(new Error(`ElevenLabs refused it (HTTP ${r.status}): ${text.slice(0, 200)}`), { refused: true });
  if (!r.ok) throw new Error(`ElevenLabs answered HTTP ${r.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
};
/** The smoke test and test films: nothing leaves the machine. A transcript set for this file's name (setting
 * `stt.fake:<file name>`: {words: [[word, start, end], …]} or {fail: "why"}) is answered; a reading Nodd made answers its
 * own line, spread over its length; anything else answers nothing heard. */
const fake = async (wav, language, file, seconds) => {
  const set = getSetting(`stt.fake:${path.basename(file)}`);
  if (set?.fail) throw new Error(set.fail);
  if (set?.words) return { language_code: language || "ro", words: set.words.map(([text, start, end]) => ({ type: "word", text, start, end, logprob: -0.05 })) };
  const v = one("SELECT * FROM videos WHERE file=? AND origin='voice'", path.basename(file));
  const card = v && one("SELECT display FROM voice_cards WHERE id=?", JSON.parse(v.params || "{}").card);
  if (card) {
    const ws = JSON.parse(card.display).line.split(/\s+/).filter(Boolean), from = Math.min(0.1, seconds / 10), span = Math.max(0.1, seconds - 2 * from);
    return { language_code: language || "ro", words: ws.map((text, i) => ({ type: "word", text, start: from + (span * i) / ws.length, end: from + (span * (i + 0.9)) / ws.length, logprob: -0.05 })) };
  }
  return { language_code: language || "ro", words: [] };
};

/**
 * Every word of a media file with its time. opts: language ("ro" | "en" | ""), mode ("real" | "test"), purpose (said in
 * the ledger), activationId, runId, jobId, again (the owner's "Try again" token: allows one more call after a failure).
 * Returns {segments, seconds, model, language, source, cached}. Throws "Listening failed: …" (never falls back).
 */
export async function transcribe(file, { language = "ro", mode = "real", purpose = "", activationId = null, runId = null, jobId = null, again = null } = {}) {
  const wav = await wavOf(file);
  const sha = crypto.createHash("sha256").update(wav).digest("hex");
  const seconds = Math.round(((wav.length - 44) / 32000) * 100) / 100;
  const fakeIt = mode === "test" || FAKE_ALL();
  const m = mode === "test" ? "test" : "real";
  const prev = one("SELECT * FROM transcripts WHERE sha256=? AND language IS ? AND model=? AND mode=? ORDER BY created_at DESC, rowid DESC LIMIT 1", sha, language || null, STT_MODEL, m);
  if (prev?.status === "done") return { ...JSON.parse(prev.result), cached: true };
  if (prev && !(again && prev.again !== again)) {
    throw new Error(`Listening failed: ${prev.error || prev.status} (sent once at ${prev.created_at.slice(0, 16).replace("T", " ")}; not sent again by itself: press “Try again” for one more call).`);
  }
  const usd = fakeIt ? 0 : usdOf(seconds);
  const costId = newId("cost");
  insert("costs", { id: costId, at: now(), provider: "elevenlabs", model: fakeIt ? `${STT_MODEL} (test)` : STT_MODEL, purpose: `speech to text: ${purpose || path.basename(file)} (${seconds} s)`,
    job_id: jobId, activation_id: activationId, usd, note: fakeIt ? "test: nothing sent" : `$${STT_USD_PER_HOUR} an hour of sound, written before sending; part of the click that bought the film` });
  const id = newId("stt");
  insert("transcripts", { id, sha256: sha, language: language || null, model: STT_MODEL, mode: m, status: "sending", purpose, file: path.basename(file), activation_id: activationId, run_id: runId,
    seconds, usd, cost_id: costId, again: again || null, created_at: now() });
  let resp;
  try { resp = fakeIt ? await fake(wav, language, file, seconds) : await real(wav, language); }
  catch (e) {
    const why = e.name === "TimeoutError" ? "no answer in 3 minutes" : e.message;
    if (e.refused) update("costs", costId, { usd: 0, note: `refused, nothing used: ${why}`.slice(0, 300) });
    update("transcripts", id, { status: e.refused ? "refused" : "unclear", error: e.refused ? why : `${why} (unclear: counted as bought)`, finished_at: now(), ...(e.refused ? { usd: 0 } : {}) });
    throw new Error(`Listening failed: ${why}${e.refused ? "" : " (counted as bought)"}. Not sent again by itself.`);
  }
  const out = { segments: toSegments(resp), seconds, model: STT_MODEL, language: resp.language_code || language || null, source: fakeIt ? "elevenlabs (test: nothing sent)" : "elevenlabs" };
  update("transcripts", id, { status: "done", result: JSON.stringify(out), finished_at: now() });
  return out;
}

/** The light sanity check: the transcript shares no word with the script (logged, it decides nothing). */
export function noOverlap(lines, words, norm) {
  const want = new Set(lines.flatMap((L) => norm(L.line, true).split(" ").filter((w) => w.length > 2)));
  const got = words.map((w) => norm(w.word, true)).filter((w) => w.length > 2);
  return got.length > 0 && want.size > 0 && !got.some((w) => want.has(w));
}
export const sttUsd = usdOf;
