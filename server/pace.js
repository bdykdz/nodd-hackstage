// How fast a talent's own reading voice speaks, measured on their past readings (free, on this machine), and each spoken
// line of the director's requests against the time its prompt gives it. Software only measures and says the numbers;
// the director decides the words (the owner, 2026-12-13: no fixed rules or caps that cut text).
//  - talentPace(id): the median syllables a second over the talent's real readings (ElevenLabs takes), speaking time only
//    (the silence at the ends and pauses of 0.15 s or more inside are not counted). eleven_v4 readings first (the
//    producer reads with v4); without any, a stated default.
//  - linesFit(aid, script, shots): per line, its syllables, the talent's pace, the speaking time it needs, the time its
//    prompt gives it, and whether that fits.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { CACHE, DATA } from "./env.js";
import { all, one } from "./db.js";
import { norm, plannedLines, syllables } from "./review-numbers.js";

export const DEFAULT_PACE = 5.5; // a natural Romanian reading (docs/craft/director-notes, the voice test of 2026-12-12), when nothing of the talent's is measured
export const MODEL_SHARE = [0.67, 0.75]; // what the video model gave a line in past films, of the time the prompt named (LINES_FACT in director.js)
export const MAX_SPEED_UP = 0.10; // a reading laid on a mouth can be sped up at most 10% (server/line.py)
const PACE_FILE = path.join(CACHE, "pace.json");
const r2 = (x) => Math.round(x * 100) / 100;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null; };

/** The level of a sound file in 10 ms frames (dB), mono 16 kHz. */
export function frameLevels(file) {
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], { maxBuffer: 1 << 28, timeout: 120000 });
  const a = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const hop = 160, out = [];
  for (let i = 0; i + hop <= a.length; i += hop) { let s = 0; for (let j = i; j < i + hop; j++) s += a[j] * a[j]; out.push(10 * Math.log10(s / hop + 1e-10)); }
  return { db: out, hop: 0.01, peak: out.length ? Math.max(...out) : -100, seconds: a.length / 16000 };
}
/** Speaking time of a reading: frames within 20 dB of its loudest, from the first to the last, minus pauses of 0.15 s or more. */
export function speakingSeconds(L) {
  const on = L.db.map((v) => v > L.peak - 20);
  const first = on.indexOf(true), last = on.lastIndexOf(true);
  if (first < 0) return 0;
  let n = 0, gap = 0;
  for (let i = first; i <= last; i++) { if (on[i]) { n += 1 + (gap < 15 ? gap : 0); gap = 0; } else gap++; }
  return n * L.hop;
}

let memo = null;
const cache = () => { if (!memo) { try { memo = JSON.parse(fs.readFileSync(PACE_FILE, "utf8")); } catch { memo = {}; } } return memo; };
function takeSeconds(videoId) {
  const c = cache();
  if (c[videoId] != null) return c[videoId];
  const v = one("SELECT file FROM videos WHERE id=?", videoId);
  if (!v) return null;
  let s = null;
  try { s = r2(speakingSeconds(frameLevels(path.join(DATA, "videos", v.file)))); } catch { s = null; }
  c[videoId] = s;
  try { fs.writeFileSync(PACE_FILE, JSON.stringify(c)); } catch { /* a cache only */ }
  return s;
}
const plainText = (t) => String(t || "").replace(/\[[^\]]*\]/g, " ").trim(); // v3 audio tags aren't spoken

/** The talent's pace: syllables a second of their own readings, measured here; or the default, said as such. */
export function talentPace(talentId) {
  const rows = talentId ? all("SELECT display, results FROM voice_cards WHERE kind='reading' AND mode='real' AND status='done' AND talent_id=? ORDER BY created_at DESC LIMIT 40", talentId) : [];
  const takes = rows.flatMap((r) => { const d = JSON.parse(r.display || "{}"); return JSON.parse(r.results || "[]").filter((x) => x.what === "reading" && x.status === "done" && x.video).map((x) => ({ model: d.model, text: plainText(d.line), video: x.video })); });
  const v4 = takes.filter((t) => t.model === "eleven_v4");
  const use = v4.length ? v4 : takes;
  const rates = use.map((t) => { const s = takeSeconds(t.video), n = syllables(t.text); return s > 0.2 && n ? n / s : null; }).filter((x) => x != null);
  if (!rates.length) return { syll_per_s: DEFAULT_PACE, measured: false, takes: 0, model: null };
  return { syll_per_s: r2(median(rates)), measured: true, takes: rates.length, model: v4.length ? "eleven_v4" : [...new Set(use.map((t) => t.model))].join(", ") };
}
export function paceText(t, p) {
  return p.measured
    ? `${t.name}'s own reading voice (${p.model}) speaks about ${p.syll_per_s} syllables a second: measured here on ${p.takes} of their readings, speaking time only (pauses not counted).`
    : `No reading in ${t.name}'s own voice has been measured yet: ${p.syll_per_s} syllables a second is a default (a natural Romanian reading), not their measured pace.`;
}

const whoOf = (talents, who) => talents.find((x) => who && norm(x.name || "", true).split(" ")[0] === norm(who, true).split(" ")[0]) || (talents.length === 1 ? talents[0] : null);
/** Each spoken line against the time its prompt gives it, at the speaker's measured pace. */
export function linesFit(talents, script, shots) {
  const paces = new Map(talents.map((t) => [t.id, talentPace(t.id)]));
  return plannedLines(script, shots).map((p) => {
    const t = whoOf(talents, p.who);
    const pace = (t && paces.get(t.id)) || { syll_per_s: DEFAULT_PACE, measured: false, takes: 0, model: null };
    const needs = r2(p.syllables / pace.syll_per_s), fastest = r2(needs / (1 + MAX_SPEED_UP));
    const fit = p.window_s == null ? "no window" : fastest > p.window_s ? "doesn't fit" : needs > p.window_s * MODEL_SHARE[0] ? "tight" : "fits";
    return { ...p, talent: t?.id || null, pace: pace.syll_per_s, pace_measured: pace.measured, needs_s: needs, needs_s_sped_up: fastest, fit };
  });
}
export const misfits = (fit) => fit.filter((x) => x.fit === "doesn't fit" || x.fit === "tight");
/** The numbers as words, for the critic and the director. */
export function fitText(talents, fit) {
  const paces = talents.map((t) => paceText(t, talentPace(t.id)));
  const rows = fit.map((p) => `- ${p.who ? `${p.who}: ` : ""}«${p.line}»: ${p.syllables} syllables; at ${p.pace} syllables a second it needs ${p.needs_s} s of speaking (${p.needs_s_sped_up} s at the most the reading can be sped up, 10%); ${p.window ? `the prompt${p.shot ? ` of “${p.shot}”` : ""} gives it ${/^about/.test(p.window) ? p.window : `${p.window} (${p.window_s} s)`}` : `the prompt${p.shot ? ` of “${p.shot}”` : ""} gives it no time of its own in seconds`}: ${p.fit === "doesn't fit" ? "it doesn't fit" : p.fit === "tight" ? `it fits that time, but not two thirds of it (${r2(p.window_s * MODEL_SHARE[0])} s)` : p.fit === "fits" ? "it fits" : "can't be checked"}.`);
  return [...paces, `In past films the video model gave a line about ${Math.round(MODEL_SHARE[0] * 100)}–${Math.round(MODEL_SHARE[1] * 100)}% of the time the prompt named for it; the reading laid on the mouth starts where it opens and can be sped up at most 10%.`, ...rows].join("\n");
}
