// "Redo the voices" (the owner, 2026-12-13): a finished film gets its voices again without buying a new video. One click
// makes one new producer run (a new version of the same video) that starts at listening, on the same film's clips:
// ElevenLabs speech to text on each shot (server/stt.js), a reading for every line (the talent's own voice; a character
// who isn't a talent in the library voice picked and recorded for them, server/cast.js), the readings on the mouths,
// then the edit and a new export. Nothing is retried by itself; no video is bought.
// What it can spend is said before the click (redoQuote): the most characters from the voice allowance (eleven_v4, three
// readings a line), about what the speech to text costs, and whether a voice must still be picked (one short Claude
// call). The click carries the quote's code; a quote that changed since is refused.
import crypto from "node:crypto";
import { insert, newId, now, one } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView } from "./jobs.js";
import { httpError } from "./media.js";
import { talentsOf } from "./activations.js";
import { filmClips } from "./autoedit.js";
import { probe, sourcePath } from "./edits.js";
import { voiceCommitted, voiceOf, voiceProblem } from "./voice.js";
import { getSetting } from "./db.js";
import { castOf } from "./cast.js";
import { norm, syllables } from "./review-numbers.js";
import { STT_MODEL, STT_USD_PER_HOUR, sttUsd } from "./stt.js";

const READINGS = 3;
const runOf = (id) => { const r = one("SELECT * FROM producer_runs WHERE id=?", id); if (!r) throw httpError(404, "No such run."); return { ...r, options: JSON.parse(r.options || "{}"), state: JSON.parse(r.state || "{}") }; };
const OPEN = "status IN ('running','stopped','paused') AND phase <> 'done'";

/** What "Redo the voices" on this run would do and spend, before the click. */
export async function redoQuote(runId) {
  const run = runOf(runId);
  const f = run.state.film_id && one("SELECT * FROM films WHERE id=?", run.state.film_id);
  if (!f) throw httpError(409, "This version has no film yet.");
  const parts = filmClips(f);
  if (!parts) throw httpError(409, "The film's shots aren't all back yet.");
  const mode = parts.every((p) => p.clip.mode === "test") ? "test" : "real";
  const talents = talentsOf(run.activation_id);
  const script = (JSON.parse(f.film || "{}").script || []).map((x) => ({ who: String(x.who || ""), line: String(x.line || "").normalize("NFC").trim() })).filter((x) => x.line);
  const talentOf = (who) => talents.find((x) => x.name && norm(x.name, true).split(" ")[0] === norm(who, true).split(" ")[0]);
  const lines = script.map((L) => {
    const t = talentOf(L.who), c = t ? null : castOf(run.activation_id, L.who, mode), chars = [...L.line].length;
    const v = t ? voiceOf(t.id) : null;
    return { who: L.who, line: L.line, kind: t ? "talent" : "character", voice: t ? (v && v.how !== "none" ? v.voice_name : null) : c?.voice_name || null,
      to_pick: !t && !c, problem: t ? (v && v.how !== "none" ? voiceProblem(t, v) : `${t.name} has no voice.`) : null, chars, max_chars: chars * READINGS };
  });
  let filmSeconds = 0;
  for (const p of parts) filmSeconds += (await probe(sourcePath({ source: "clip", id: p.clip.id }))).seconds || 0;
  const readSeconds = lines.filter((l) => !l.problem).reduce((s, l) => s + READINGS * (syllables(l.line) / 4 + 0.6), 0); // each reading is heard once too (to pick the best)
  const charsMax = lines.filter((l) => !l.problem).reduce((s, l) => s + l.max_chars, 0);
  const allowance = getSetting("voice.allowance_chars"), used = voiceCommitted();
  const sttUsdMax = mode === "test" ? 0 : sttUsd((filmSeconds + readSeconds) * 1.2);
  const toPick = [...new Set(lines.filter((l) => l.to_pick).map((l) => l.who))];
  const busy = one(`SELECT id FROM producer_runs WHERE activation_id=? AND ${OPEN}`, run.activation_id);
  const q = { run: run.id, film: f.id, mode, lines, readings: READINGS, model: "eleven_v4", chars_max: mode === "test" ? 0 : charsMax,
    allowance: mode === "test" ? null : { allowance, used, after: used + charsMax, over: allowance == null || used + charsMax > allowance },
    stt: { model: STT_MODEL, usd_per_hour: STT_USD_PER_HOUR, film_s: Math.round(filmSeconds * 10) / 10, readings_s: Math.round(readSeconds * 10) / 10, usd_max: sttUsdMax },
    to_pick: toPick, claude_usd_about: mode === "test" || !toPick.length ? 0 : 0.05, video_usd: 0,
    busy: busy ? busy.id : null };
  q.code = crypto.createHash("sha256").update(JSON.stringify({ run: q.run, film: q.film, mode, lines: lines.map((l) => [l.who, l.line, l.voice, l.max_chars, !!l.problem]), chars: q.chars_max })).digest("hex").slice(0, 16);
  return q;
}

/**
 * The click: one new run (a new version) from listening on, on the same film; nothing bought for the video. `code` is the
 * quote's, as shown. Returns {run, job}. Throws if the quote changed, the allowance would be passed, or a video of this
 * campaign is being made.
 */
export async function redoVoices(runId, { code, by = "the owner" } = {}) {
  const q = await redoQuote(runId);
  if (String(code || "") !== q.code) throw httpError(409, "What it would spend changed since you looked; look again.");
  if (q.busy) throw httpError(409, "A video of this campaign is being made; redo the voices when it has finished.");
  if (q.allowance?.over) throw httpError(409, q.allowance.allowance == null ? "No character allowance set yet (Editing → Voices)." : `That would go over the voice allowance: ${q.allowance.used} used or held + at most ${q.chars_max} = ${q.allowance.after}, allowance ${q.allowance.allowance}.`);
  const src = runOf(runId);
  const S = src.state;
  const keep = ["treatment_conv", "treatment_id", "scripts", "request", "look", "prep_conv", "director_conv", "film_id", "bought"];
  const state = Object.fromEntries(keep.filter((k) => S[k] !== undefined).map((k) => [k, S[k]]));
  state.redo_of = src.id;
  const run = insert("producer_runs", { id: newId("prod"), activation_id: src.activation_id, idea_id: src.idea_id, status: "running", phase: "listen",
    options: JSON.stringify({ storyboard: false, auto: true, allowance: null, test: !!src.options.test, redo_voices: true, redo_of: src.id }), state: JSON.stringify(state), created_at: now(), updated_at: now() });
  insert("producer_steps", { id: newId("pst"), run_id: run.id, at: now(), step: "start", action: "redo the voices",
    why: `By ${by}'s click on “Redo the voices” for ${src.id}: the same film (no video bought), heard again with ElevenLabs speech to text (about $${q.stt.usd_max.toFixed(4)} at most), and every line read again in eleven_v4, ${q.readings} readings each, at most ${q.chars_max.toLocaleString("en")} characters from the voice allowance${q.to_pick.length ? `; voices to pick for ${q.to_pick.join(", ")} (one short Claude call)` : ""}; then the edit and a new export.`,
    detail: JSON.stringify({ quote: q }) });
  const job = enqueue("producer", null, { runId: run.id }, src.activation_id);
  return { run: run.id, job: jobView(job), quote: q };
}

on("GET", "/api/producer/:id/redo-voices", ({ params }) => redoQuote(params.id));
on("POST", "/api/producer/:id/redo-voices", ({ params, body }) => redoVoices(params.id, { code: body?.code }));
