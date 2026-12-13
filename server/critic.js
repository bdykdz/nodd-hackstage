// The critic (the owner's rubric, docs/craft/critic.md, given to it as text). Two places:
//  1. Before any video card: the director's requests are read against the rubric, the brief and the talent; the critic
//     says what a viewer would feel (observations, not orders) and whether it's ready or wants another round; the
//     director revises. At most three rounds, text only; then the price card, as before. Every round is stored.
//  2. After every film comes back: a free review on this machine (server/review-numbers.js: frames every 0.5 s, the
//     transcript with word times, the mouths, per line its syllables and mouth), then the critic watches it and writes what
//     works, what reads as AI, what is off-brief, and one proposal: a post fix (free), a new reading or a new prompt
//     (cards, prepared and never approved or sent).
// The shelf: the owner marks a film ★ (or ✗) with one line on why; the critic gets the starred and the latest rejected
// films (their prompts, a few frames, the owner's lines) to compare against. That's how it learns the owner's taste.
// Nothing here buys anything. Frames of a real person go to Claude only if the talent's consent names Anthropic.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { DATA, ROOT } from "./env.js";
import { all, db, insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { askJSON, imageBlock } from "./claude.js";
import { httpError } from "./media.js";
import { briefText, latestBrief, talentsOf } from "./activations.js";
import { talentForDirector } from "./director.js";
import { addMessage, messagesOf, touch } from "./craft.js";
import { exportFile } from "./edits.js";
import { assertPictureAllowed } from "./talents.js";
import { readingCard } from "./voice.js";
import { lineTable, measure, norm } from "./review-numbers.js";
import { fitText, linesFit, misfits } from "./pace.js";
import { transcribe } from "./stt.js";

db.exec(`
CREATE TABLE IF NOT EXISTS critic_rounds(  -- before the card: each round of the critic on the director's requests
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, film_id TEXT, round INTEGER NOT NULL, status TEXT NOT NULL, verdict TEXT, notes TEXT, error TEXT,
  revised_film_id TEXT, director_said TEXT, changes TEXT, usd REAL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS film_reviews(   -- after the film: the free numbers, then the critic's review and what it prepared
  id TEXT PRIMARY KEY, export_id TEXT NOT NULL, run_id TEXT, activation_id TEXT, status TEXT NOT NULL, dir TEXT, numbers TEXT,
  critic TEXT, critic_error TEXT, error TEXT, prepared TEXT, frames_sent INTEGER, usd REAL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS film_marks(     -- the shelf: the owner's ★ (or ✗) on a film, with one line on why; the latest per film counts
  id TEXT PRIMARY KEY, export_id TEXT NOT NULL, run_id TEXT, activation_id TEXT, mark TEXT NOT NULL, line TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
`);

try { db.exec("ALTER TABLE critic_rounds ADD COLUMN fit TEXT"); } catch { /* there already */ } // each line against its time, measured for that round
export const MAX_ROUNDS = 3;
const RUBRIC_FILE = path.join(ROOT, "docs/craft/critic.md");
const REVIEWS = path.join(DATA, "reviews");
const rubric = () => fs.readFileSync(RUBRIC_FILE, "utf8");
const r2 = (x) => Math.round(x * 100) / 100;
// Only who it is and how to answer; what to look for is the owner's rubric, given as text.
const SYSTEM = "You are the critic on Nodd's films: short ads for TikTok, made with a video model. The owner's rubric is given to you as text; read the film against it, the client's brief and the talent. Write in plain English.";

// ---------- what every critic call is given ----------
function contextBlocks(aid) {
  const b = latestBrief(aid);
  const talents = talentsOf(aid);
  return [
    { type: "text", text: `THE OWNER'S RUBRIC FOR YOU (docs/craft/critic.md), as they wrote it:\n\n${rubric()}` },
    { type: "text", text: b ? briefText(b) : "THE CLIENT'S BRIEF: (none)" },
    ...talents.map((t, i) => ({ type: "text", text: `${talents.length > 1 ? `THE TALENT, ${i + 1} OF ${talents.length}` : "THE TALENT"}:\n${talentForDirector(t)}` })),
  ];
}
/** May frames of this campaign's film go to Claude? Only if every talent in it allows Anthropic (a synthetic talent always does). */
export function framesAllowed(aid) {
  if (!aid) return { ok: false, why: "the film belongs to no campaign, so who is in it isn't known" };
  for (const t of talentsOf(aid)) { try { assertPictureAllowed(t, "anthropic"); } catch (e) { return { ok: false, why: e.message }; } }
  return { ok: true };
}
const filmOfRun = (runId) => {
  const r = runId && one("SELECT state FROM producer_runs WHERE id=?", runId);
  const fid = r && JSON.parse(r.state || "{}").film_id;
  return fid ? one("SELECT * FROM films WHERE id=?", fid) : null;
};
const promptsText = (f) => JSON.parse(f.shots || "[]").map((s) => `REQUEST “${s.name}” (${s.spec.duration} s):\n${s.spec.prompt}`).join("\n\n");
const runOfExport = (exportId) => one("SELECT id FROM producer_runs WHERE json_extract(state,'$.edit.export')=? ORDER BY created_at DESC LIMIT 1", exportId)?.id || null;

/** Three frames of a film (at a quarter, half, three quarters), made once and kept. */
function shelfFrames(exportId) {
  let file;
  try { file = exportFile(exportId).path; } catch { return Promise.resolve([]); }
  const dir = path.join(REVIEWS, "shelf");
  fs.mkdirSync(dir, { recursive: true });
  const dur = Number(JSON.parse(one("SELECT probe FROM exports WHERE id=?", exportId)?.probe || "{}").seconds) || null;
  return Promise.all([0.25, 0.5, 0.75].map((q, k) => new Promise((res) => {
    const out = path.join(dir, `${exportId}-${k + 1}.jpg`);
    if (fs.existsSync(out)) return res(out);
    const at = dur ? String(r2(dur * q)) : String(2 + k * 4);
    execFile("ffmpeg", ["-v", "error", "-y", "-ss", at, "-i", file, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", out], { timeout: 60000 }, (e) => res(e || !fs.existsSync(out) ? null : out));
  }))).then((xs) => xs.filter(Boolean));
}
/** The shelf as the critic sees it: the starred films and the latest rejected ones, each with the owner's line, its prompts and three frames. */
export async function shelfBlocks(exceptExport = null) {
  try { return await shelfOf(exceptExport); } catch (e) { return [{ type: "text", text: `THE OWNER'S SHELF couldn't be read here (${e.message}).` }]; }
}
async function shelfOf(exceptExport) {
  const s = shelf();
  const pick = [...s.starred.slice(0, 4), ...s.rejected.slice(0, 3)].filter((m) => m.export_id !== exceptExport);
  if (!pick.length) return [{ type: "text", text: "THE OWNER'S SHELF: no film is marked yet (★ for one they love, ✗ for one they reject)." }];
  const out = [{ type: "text", text: "THE OWNER'S SHELF, to compare with: films they starred (★) and the latest they rejected (✗), each with their one line on why, its prompts and a few frames. This is how the owner's taste shows; compare, don't copy." }];
  for (const m of pick) {
    const f = filmOfRun(m.run_id);
    out.push({ type: "text", text: `${m.mark === "star" ? "★ STARRED" : "✗ REJECTED"} (film ${m.export_id}${m.campaign ? `, ${m.campaign}` : ""}). The owner's line: ${m.line ? `«${m.line}»` : "(none)"}\n\n${f ? promptsText(f) : "(its prompts aren't known)"}` });
    const ok = framesAllowed(m.activation_id);
    if (!ok.ok) { out.push({ type: "text", text: `(Its frames aren't shown: ${ok.why})` }); continue; }
    for (const p of await shelfFrames(m.export_id)) out.push(imageBlock(fs.readFileSync(p), "image/jpeg"));
  }
  return out;
}

// ---------- 1. before the card: the rounds ----------
const PRECARD_SCHEMA = { type: "object", additionalProperties: false, required: ["observations", "verdict"], properties: {
  observations: { type: "string", description: "What a viewer would feel and why, against the rubric, the brief and the talent; observations, not orders." },
  verdict: { type: "string", enum: ["ready", "another round"] } } };
function precardBlocks(run, f, rounds) {
  const film = JSON.parse(f.film || "{}");
  const shots = JSON.parse(f.shots || "[]");
  const t = run.state.treatment_id ? one("SELECT text, version FROM treatments WHERE id=?", run.state.treatment_id) : null;
  const talents = talentsOf(run.activation_id);
  const fit = linesFit(talents, film.script, shots);
  const blocks = [
    ...(t ? [{ type: "text", text: `THE TREATMENT (v${t.version}) the director worked from:\n\n${t.text}` }] : []),
    { type: "text", text: `THE DIRECTOR'S REQUESTS to the video model ${f.model} (round ${rounds.length + 1} of at most ${MAX_ROUNDS}; nothing is made or bought yet):\n\n${shots.map((s) => `REQUEST “${s.name}”: ${s.spec.duration} s, ${s.spec.aspect_ratio}, sound ${s.spec.sound ? "on" : "off"}; pictures: ${s.spec.pictures.map((p) => p.name).join(", ") || "none"}.\n\n${s.spec.prompt}`).join("\n\n---\n\n")}` },
    { type: "text", text: `SCRIPT:\n${(film.script || []).map((x) => `- ${x.who}: ${x.line}`).join("\n") || "(none)"}\n\nGRAPHICS (laid on in editing):\n${(film.graphics || []).map((g) => `- ${typeof g === "string" ? g : JSON.stringify(g)}`).join("\n") || "(none)"}` },
    { type: "text", text: `EACH SPOKEN LINE, COUNTED and against the time its prompt gives it (measured here, Romanian vowel groups; the talent's own reading is laid on that mouth afterwards):\n${fit.length ? fitText(talents, fit) : "(no spoken lines)"}` },
  ];
  for (const r of rounds) blocks.push({ type: "text", text: `YOUR ROUND ${r.round} (${r.verdict || r.status}):\n${r.notes || r.error || ""}${r.director_said ? `\n\nTHE DIRECTOR, revising after it:\n${r.director_said}` : ""}${r.changes ? `\n\nWHAT CHANGED IN THE REQUESTS: ${changeLine(JSON.parse(r.changes))}` : ""}` });
  return blocks;
}
const changeLine = (ch) => ch.map((c) => `“${c.name}” ${c.what}${c.what === "changed" ? ` (${c.words_before} → ${c.words_after} words)` : ""}`).join("; ") || "nothing";
/** Which requests changed between two hand-overs. */
export function shotChanges(before, after) {
  const B = new Map(before.map((s) => [s.name.toLowerCase(), s])), A = new Map(after.map((s) => [s.name.toLowerCase(), s]));
  const w = (s) => String(s?.spec?.prompt || "").split(/\s+/).filter(Boolean).length;
  const out = after.map((s) => { const b = B.get(s.name.toLowerCase());
    return { name: s.name, what: !b ? "new" : b.spec.prompt === s.spec.prompt && b.spec.duration === s.spec.duration ? "the same" : "changed", words_before: b ? w(b) : 0, words_after: w(s), seconds_before: b?.spec?.duration ?? null, seconds_after: s.spec.duration }; });
  for (const b of before) if (!A.has(b.name.toLowerCase())) out.push({ name: b.name, what: "gone", words_before: w(b), words_after: 0 });
  return out;
}
const roundsOf = (runId) => all("SELECT * FROM critic_rounds WHERE run_id=? ORDER BY round", runId);

/** After the director hands over: the next phase. A revision answering the critic is recorded on its round. */
export function afterDirector(run, f, h) {
  const S = run.state;
  S.critic = S.critic || { done: false };
  const pending = S.critic.pending && one("SELECT * FROM critic_rounds WHERE id=?", S.critic.pending);
  if (pending) {
    const before = pending.film_id ? one("SELECT shots FROM films WHERE id=?", pending.film_id) : null;
    const last = [...messagesOf(S.director_conv)].reverse().find((m) => m.role === "assistant");
    const said = String(last?.text || "").split(/^[ \t*`]*@@(?:SHOOT|SEE|READ|QUESTIONS|FILM)\b/m)[0].trim();
    const changes = shotChanges(before ? JSON.parse(before.shots) : [], JSON.parse(f.shots || "[]"));
    update("critic_rounds", pending.id, { revised_film_id: f.id, director_said: said || null, changes: JSON.stringify(changes), updated_at: now() });
    h.log(run, "critic", "revised", `The director revised after round ${pending.round}: ${changeLine(changes)}.`, { round: pending.round, film: f.id, changes });
    delete S.critic.pending;
  }
  h.save(run);
  return S.critic.done ? "decide:director" : "critic";
}
/** One round of the critic on the director's requests. Returns the next phase. A failed call never blocks: it goes on, with a note. */
export async function precardRound(run, job, h) {
  const S = run.state;
  S.critic = S.critic || { done: false };
  const f = one("SELECT * FROM films WHERE id=?", S.film_id);
  const rounds = roundsOf(run.id);
  let row = rounds.find((r) => r.film_id === f.id && r.status === "done" && !r.revised_film_id); // read again after a restart, not asked again
  if (!row) {
    const n = rounds.length + 1;
    setLive(job.id, `the critic reads the requests (round ${n} of at most ${MAX_ROUNDS})`);
    try {
      const shelfB = await shelfBlocks();
      const r = await askJSON({ system: SYSTEM, purpose: "critic", jobId: job.id, activationId: run.activation_id, effort: "high", schema: PRECARD_SCHEMA,
        content: [...contextBlocks(run.activation_id), ...shelfB, ...precardBlocks(run, f, rounds),
          { type: "text", text: `Read the requests as a viewer would see the film they'll make. Say what you'd feel and why (observations, not orders), and whether it's ready for the owner's price card or wants another round with the director (this is round ${n} of at most ${MAX_ROUNDS}).` }] });
      row = insert("critic_rounds", { id: newId("crr"), run_id: run.id, film_id: f.id, round: n, status: "done", verdict: r.data.verdict, notes: r.data.observations, usd: r.usd, created_at: now(), updated_at: now() });
    } catch (e) {
      insert("critic_rounds", { id: newId("crr"), run_id: run.id, film_id: f.id, round: n, status: "failed", error: e.message, created_at: now(), updated_at: now() });
      let off = [];
      try { off = misfits(linesFit(talentsOf(run.activation_id), JSON.parse(f.film || "{}").script, JSON.parse(f.shots || "[]"))); } catch { /* the numbers only */ }
      h.log(run, "critic", "not read", `The critic couldn't read the requests (${e.message}). It goes on to the price card without it; nothing is bought by this.${off.length ? ` Measured here: ${off.map((p) => `«${p.line}» needs ${p.needs_s} s at ${p.pace} syllables a second, its prompt gives ${p.window_s} s (${p.fit})`).join("; ")}.` : ""}`, { round: n });
      S.critic.done = true; h.save(run);
      return "decide:director";
    }
  }
  // each spoken line against the time its prompt gives it, at the talent's measured pace: numbers, not a rule; a line
  // that doesn't fit goes back to the director as an observation (within these rounds), and the director decides the words
  const talents = talentsOf(run.activation_id);
  const fit = linesFit(talents, JSON.parse(f.film || "{}").script, JSON.parse(f.shots || "[]"));
  const off = misfits(fit);
  if (!row.fit) { update("critic_rounds", row.id, { fit: JSON.stringify(fit) }); row.fit = JSON.stringify(fit); }
  const fitLine = off.length ? `${off.length} spoken line(s) may not fit the time their prompt gives them: ${off.map((p) => `«${p.line}» needs ${p.needs_s} s at ${p.pace} syllables a second, the prompt gives ${p.window_s} s (${p.fit})`).join("; ")}.` : null;
  if (row.verdict === "ready" && !off.length) {
    h.log(run, "critic", "ready", row.notes, { round: row.round, verdict: row.verdict, usd: row.usd, fit });
    S.critic.done = true; h.save(run);
    return "decide:director";
  }
  if (row.round >= MAX_ROUNDS) {
    h.log(run, "critic", "last round", `${row.notes}${fitLine ? `\n\n${fitLine}` : ""}\n\n(Round ${row.round} of ${MAX_ROUNDS}: ${row.verdict === "ready" ? "the lines still don't fit; " : "it would have liked another round; "}the price card shows these notes.)`, { round: row.round, verdict: row.verdict, usd: row.usd, fit });
    S.critic.done = true; h.save(run);
    return "decide:director";
  }
  const words = [`A critic read your requests against the owner's rubric for critics (docs/craft/critic.md), the client's brief and the talent (round ${row.round} of at most ${MAX_ROUNDS}). These are observations, what a viewer would feel, not orders; you decide what to change, if anything.`,
    "", row.notes, "",
    ...(off.length ? ["THE SPOKEN LINES AGAINST THE TIME YOUR PROMPTS GIVE THEM, measured here (numbers, not a rule: you decide the words; if you change a line, keep what it means):", fitText(talents, fit), "",
      "A line that doesn't fit its mouth runs past it, or is sped up beyond what sounds natural. Make the line fit its time, or give it the time it needs; it's yours to choose.", ""] : []),
    "If you change something, send the changed @@SHOOT(s) and @@FILM again; before the moves, say in a few lines what you changed and why (and what you kept, and why). If you keep it as it is, say why and send @@FILM again."].join("\n");
  addMessage(S.director_conv, "user", words, { note: "critic" });
  touch(S.director_conv, "running");
  enqueue("director", null, { conversationId: S.director_conv }, run.activation_id);
  S.critic.pending = row.id; h.save(run);
  h.log(run, "critic", row.verdict === "ready" ? "lines don't fit" : "another round", fitLine ? `${row.notes}\n\n${fitLine} Sent to the director with the numbers.` : row.notes, { round: row.round, verdict: row.verdict, usd: row.usd, fit });
  return "director";
}
/** What the producer is shown with the director's step: the critic's rounds. */
export function criticBlocksFor(run) {
  const rs = roundsOf(run.id);
  if (!rs.length) return [];
  return [{ type: "text", text: `THE CRITIC (the owner's rubric, docs/craft/critic.md), ${rs.length} round(s):\n\n${rs.map((r) => `Round ${r.round}: ${r.status === "failed" ? `not read (${r.error})` : `${r.verdict}\n${r.notes}`}${r.changes ? `\nThe director then changed: ${changeLine(JSON.parse(r.changes))}${r.director_said ? `\nIn its words: ${r.director_said}` : ""}` : ""}`).join("\n\n")}` }];
}

// ---------- 2. after the film: the review ----------
const REVIEW_SCHEMA = { type: "object", additionalProperties: false, required: ["works", "reads_as_ai", "off_brief", "proposal"], properties: {
  works: { type: "string" }, reads_as_ai: { type: "string", description: "Frame by frame, with the times." }, off_brief: { type: "string" },
  proposal: { type: "object", additionalProperties: false, required: ["kind", "what", "line"], properties: {
    kind: { type: "string", enum: ["post fix", "new reading", "new prompt"], description: "post fix: free, in editing; new reading: the talent reads a line again (a paid card); new prompt: the director writes the shot again (a paid card)." },
    what: { type: "string", description: "The cheapest change that fixes the worst problem, and why." },
    line: { type: "string", description: "For a new reading: the line, exactly as it should be read; otherwise empty." } } } } };

/** Starts the free review of an export (and then the critic's). Returns the job. */
export function startReview(exportId, runId = null) {
  const x = one("SELECT * FROM exports WHERE id=?", exportId);
  if (!x) throw httpError(404, "No such export.");
  if (x.status !== "done") throw httpError(409, "That export isn't finished.");
  const busy = one("SELECT * FROM jobs WHERE kind='film_review' AND status IN ('queued','running') AND json_extract(payload,'$.exportId')=?", exportId);
  if (busy) return busy;
  return enqueue("film_review", null, { exportId, runId: runId || runOfExport(exportId) }, x.activation_id);
}
const languageOf = (aid) => { const b = aid && latestBrief(aid); const l = String(b?.language || "Romanian").toLowerCase(); return /^(ro|rom|român)/.test(l) ? "ro" : /^(en|eng)/.test(l) ? "en" : ""; };
registerHandler("film_review", async ({ exportId, runId }, job) => {
  const x = one("SELECT * FROM exports WHERE id=?", exportId);
  const id = newId("rev");
  const dir = path.join(REVIEWS, id);
  insert("film_reviews", { id, export_id: exportId, run_id: runId || null, activation_id: x.activation_id, status: "measuring", dir: path.relative(DATA, dir), created_at: now(), updated_at: now() });
  try {
    setLive(job.id, "the review: frames and mouths (on this machine), the transcript (ElevenLabs)");
    const run = runId ? one("SELECT options FROM producer_runs WHERE id=?", runId) : null;
    const mode = JSON.parse(run?.options || "{}").test ? "test" : "real"; // a test film's review never leaves the machine
    const language = languageOf(x.activation_id);
    const m = await measure(exportFile(exportId).path, dir, { language,
      transcribe: (file) => transcribe(file, { language, mode, purpose: `the review of ${exportId}`, activationId: x.activation_id, runId: runId || null, jobId: job.id }) });
    const f = filmOfRun(runId);
    const script = f ? (JSON.parse(f.film || "{}").script || []).map((s) => ({ who: String(s.who || ""), line: String(s.line || "") })).filter((s) => s.line.trim()) : null;
    const numbers = { seconds: m.seconds, step: m.step, frames: m.frames, transcript: m.transcript, mouths: m.mouths, lines: lineTable(script, m.transcript, m.mouths.faces) };
    update("film_reviews", id, { status: "measured", numbers: JSON.stringify(numbers), updated_at: now() });
    return await criticReview(id, job);
  } catch (e) {
    update("film_reviews", id, { status: "failed", error: e.message, updated_at: now() });
    throw e;
  }
});
function numbersText(n) {
  const L = n.lines.map((l) => `- ${l.who ? `${l.who}: ` : ""}«${l.line}» heard ${l.heard ? `«${l.heard}»` : "nowhere"}${l.from != null ? ` at ${l.from}–${l.to} s (${l.seconds} s)` : ""}; ${l.words} words, ${l.syllables} syllables${l.syll_per_s != null ? `, ${l.syll_per_s} syllables a second` : ""} (at 5 a second it needs ${l.needs_s_at_5} s); mouth: ${l.mouth.verdict}${l.mouth.face ? ` (face ${l.mouth.face}${l.mouth.covered != null ? `, ${Math.round(l.mouth.covered * 100)}% of the line on its open windows, ${l.mouth.overhang_s} s overhang` : ""}${l.mouth.windows?.length ? `; its windows ${l.mouth.windows.map(([a, b]) => `${a}–${b}`).join(", ")} s` : ""})` : ""}.`);
  const F = n.mouths.faces.map((f) => `- face ${f.face} (about ${Math.round(f.size * 100)}% of the frame's height, at x ${f.where[0]}, y ${f.where[1]}): visible ${f.visible.map(([a, b]) => `${a}–${b}`).join(", ")} s; mouth open ${f.open.map(([a, b]) => `${a}–${b}`).join(", ") || "never"} s`);
  const T = (n.transcript.segments || []).map((s) => `- ${s.start}–${s.end} s: ${s.text}`);
  return `THE NUMBERS, measured on this machine (free): ${n.seconds} s, frames every ${n.step} s.\n\nTRANSCRIPT (ElevenLabs speech to text ${n.transcript.model || "—"}, word times${n.transcript.error ? `; ${n.transcript.error}` : ""}):\n${T.join("\n") || "(nothing heard)"}\n\nMOUTHS (${n.mouths.measure || "MediaPipe"}; open = lips apart past ${n.mouths.open_threshold}):\n${F.join("\n") || "(no face tracked)"}\n\nPER LINE:\n${L.join("\n") || "(no lines)"}`;
}
/** The critic's part of a review: it watches the frames and the numbers. A failed call leaves the numbers, with why. */
export async function criticReview(reviewId, job = null) {
  const rv = one("SELECT * FROM film_reviews WHERE id=?", reviewId);
  const n = JSON.parse(rv.numbers);
  const f = filmOfRun(rv.run_id);
  const dir = path.join(DATA, rv.dir);
  const ok = framesAllowed(rv.activation_id);
  const frames = ok.ok ? (n.frames.length > 40 ? n.frames.filter((_, i) => i % Math.ceil(n.frames.length / 40) === 0) : n.frames) : [];
  if (job) setLive(job.id, "the critic watches the film");
  try {
    const content = [...(rv.activation_id ? contextBlocks(rv.activation_id) : [{ type: "text", text: `THE OWNER'S RUBRIC FOR YOU (docs/craft/critic.md), as they wrote it:\n\n${rubric()}` }]),
      ...(f ? [{ type: "text", text: `THE DIRECTOR'S REQUESTS this film was made from:\n\n${promptsText(f)}\n\nSCRIPT:\n${(JSON.parse(f.film || "{}").script || []).map((x) => `- ${x.who}: ${x.line}`).join("\n") || "(none)"}` }] : []),
      ...(await shelfBlocks(rv.export_id)),
      { type: "text", text: numbersText(n) },
      ...(frames.length ? [{ type: "text", text: `THE FILM, frame by frame (every ${frames.length === n.frames.length ? n.step : r2(n.seconds / frames.length)} s; the time is before each frame):` }, ...frames.flatMap((fr) => [{ type: "text", text: `${fr.t} s` }, imageBlock(fs.readFileSync(path.join(dir, "frames", fr.file)), "image/jpeg")])]
        : [{ type: "text", text: `(The frames aren't shown to you: ${ok.why}. Judge from the numbers and the requests, and say what you couldn't see.)` }]),
      { type: "text", text: "The film came back. Watch it against the rubric: what works, what reads as AI (frame by frame, with times), what is off-brief, and one proposal, the cheapest that fixes the worst problem: a post fix (free, in editing), a new reading of a line (a paid card), or a new prompt (a paid card). Nothing is bought by you; a card is only prepared for the owner." }];
    const r = await askJSON({ system: SYSTEM, purpose: "critic review", jobId: job?.id, activationId: rv.activation_id, effort: "high", schema: REVIEW_SCHEMA, content });
    update("film_reviews", reviewId, { status: "reviewed", critic: JSON.stringify(r.data), frames_sent: frames.length, usd: r.usd, updated_at: now() });
    const prepared = await prepare(reviewId, r.data, job);
    update("film_reviews", reviewId, { status: "done", prepared: JSON.stringify(prepared), updated_at: now() });
    return { review: reviewId, proposal: r.data.proposal.kind, prepared };
  } catch (e) {
    update("film_reviews", reviewId, { status: "numbers only", critic_error: e.message, updated_at: now() });
    return { review: reviewId, critic_error: e.message };
  }
}
/** The next card, prepared from the proposal and never approved or sent: a reading card, or the director asked for a new prompt (its cards). */
async function prepare(reviewId, review, job) {
  const rv = one("SELECT * FROM film_reviews WHERE id=?", reviewId);
  const p = review.proposal;
  const run = rv.run_id ? one("SELECT * FROM producer_runs WHERE id=?", rv.run_id) : null;
  const S = run ? JSON.parse(run.state || "{}") : {};
  const test = run ? !!JSON.parse(run.options || "{}").test : false;
  if (p.kind === "post fix") return { kind: p.kind, note: "Free, in editing: nothing to approve." };
  if (p.kind === "new reading") {
    const talents = rv.activation_id ? talentsOf(rv.activation_id) : [];
    const n = JSON.parse(rv.numbers);
    const L = n.lines.find((l) => norm(l.line, true) === norm(p.line, true)) || n.lines.find((l) => p.line && norm(l.line, true).includes(norm(p.line, true).split(" ").slice(0, 3).join(" ")));
    const t = talents.find((x) => L?.who && norm(x.name, true).split(" ")[0] === norm(L.who, true).split(" ")[0]) || talents[0];
    if (!t || !String(p.line || "").trim()) return { kind: p.kind, error: !t ? "No talent to read it." : "The critic named no line." };
    try { const c = await readingCard(rv.activation_id, t, { mode: test ? "test" : "real", text: p.line, model_id: "eleven_v4", readings: 3 });
      return { kind: p.kind, card: c.card.id, mode: test ? "test" : "real", line: p.line, talent: t.id, usd: c.card.display?.usd ?? null, note: "Prepared, not approved: nothing is bought until the owner clicks this card." }; }
    catch (e) { return { kind: p.kind, line: p.line, error: e.message }; }
  }
  // a new prompt: the director writes it, in its own conversation; its hand-over makes cards, unapproved
  if (!S.director_conv || !one("SELECT 1 FROM conversations WHERE id=?", S.director_conv)) return { kind: p.kind, error: "No director conversation to ask." };
  const conv = one("SELECT * FROM conversations WHERE id=?", S.director_conv);
  if (conv.status === "running") return { kind: p.kind, error: "The director is busy in that conversation." };
  const words = ["The film came back, and a critic watched it on this machine (frames every 0.5 s, the transcript, where each mouth opens and closes) against the owner's rubric for critics (docs/craft/critic.md). Observations, not orders:",
    "", `WHAT WORKS:\n${review.works}`, "", `WHAT READS AS AI:\n${review.reads_as_ai}`, "", `OFF-BRIEF:\n${review.off_brief}`, "", `ITS PROPOSAL (a new prompt):\n${p.what}`, "",
    "Write the next request(s) as you see fit and hand over with @@FILM; before the moves, say in a few lines what you changed and why. The cards it makes are prepared for the owner; nothing is bought until they click one."].join("\n");
  const seq = addMessage(conv.id, "user", words, { note: "critic review" });
  touch(conv.id, "running");
  const j = enqueue("director", null, { conversationId: conv.id, fromSeq: seq }, rv.activation_id);
  return { kind: p.kind, director_conv: conv.id, from_seq: seq, job: j.id, at: now(), note: "The director is writing the new request; its cards will wait, unapproved, for the owner's click." };
}

// ---------- the shelf ----------
export function markFilm(exportId, { mark, line } = {}) {
  const x = one("SELECT * FROM exports WHERE id=?", exportId);
  if (!x) throw httpError(404, "No such film.");
  const m = mark == null || mark === "" || mark === "none" ? null : String(mark);
  if (m && !["star", "reject"].includes(m)) throw httpError(400, "Mark a film ★ (star) or ✗ (reject).");
  const text = String(line ?? "").trim().replace(/\s+/g, " ");
  if (text.length > 280) throw httpError(400, "One line, please (at most 280 characters).");
  db.prepare("UPDATE film_marks SET deleted_at=? WHERE export_id=? AND deleted_at IS NULL").run(now(), exportId);
  if (m) insert("film_marks", { id: newId("fmk"), export_id: exportId, run_id: runOfExport(exportId), activation_id: x.activation_id, mark: m, line: text || null, created_at: now() });
  return markOf(exportId);
}
export const markOf = (exportId) => { const r = one("SELECT mark, line, created_at FROM film_marks WHERE export_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", exportId); return r ? { mark: r.mark, line: r.line, at: r.created_at } : null; };
export function shelf() {
  const rows = all("SELECT m.*, b.name brand, a.title FROM film_marks m LEFT JOIN activations a ON a.id=m.activation_id LEFT JOIN brands b ON b.id=a.brand_id WHERE m.deleted_at IS NULL ORDER BY m.created_at DESC")
    .map((m) => ({ export_id: m.export_id, run_id: m.run_id, activation_id: m.activation_id, campaign: [m.brand, m.title].filter(Boolean).join(" · ") || null, mark: m.mark, line: m.line, at: m.created_at, url: `/exports/${m.export_id}` }));
  return { starred: rows.filter((m) => m.mark === "star"), rejected: rows.filter((m) => m.mark === "reject").slice(0, 10) };
}

// ---------- views ----------
const reviewOf = (exportId) => one("SELECT * FROM film_reviews WHERE export_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", exportId);
export function reviewView(rv) {
  if (!rv) return null;
  const n = rv.numbers ? JSON.parse(rv.numbers) : null;
  const p = rv.prepared ? JSON.parse(rv.prepared) : null;
  if (p?.director_conv) { const fl = one("SELECT id FROM films WHERE conversation_id=? AND created_at>=? ORDER BY created_at DESC LIMIT 1", p.director_conv, p.at || rv.updated_at); if (fl) p.film = fl.id; }
  return { id: rv.id, export_id: rv.export_id, status: rv.status, at: rv.created_at, error: rv.error, critic_error: rv.critic_error, frames_sent: rv.frames_sent,
    numbers: n && { seconds: n.seconds, frames: n.frames.length, step: n.step, transcript: (n.transcript.segments || []).map((s) => ({ from: s.start, to: s.end, text: s.text })), model: n.transcript.model,
      faces: n.mouths.faces.map((f) => ({ face: f.face, visible: f.visible, open: f.open })), lines: n.lines },
    critic: rv.critic ? JSON.parse(rv.critic) : null, prepared: p, usd: rv.usd };
}
/** What a video's page shows of the critic: the rounds before the card, the latest review, the owner's mark. */
export function criticView(runId, exportId = null) {
  const rounds = roundsOf(runId).map((r) => ({ round: r.round, status: r.status, verdict: r.verdict, notes: r.notes, error: r.error, director_said: r.director_said, changes: r.changes ? JSON.parse(r.changes) : null, fit: r.fit ? JSON.parse(r.fit) : null, at: r.created_at }));
  const st = one("SELECT state FROM producer_runs WHERE id=?", runId);
  const onmouth = st ? Object.values(JSON.parse(st.state || "{}").onmouth || {}).flatMap((x) => x.lines || []) : [];
  const job = exportId && one("SELECT status FROM jobs WHERE kind='film_review' AND json_extract(payload,'$.exportId')=? ORDER BY created_at DESC LIMIT 1", exportId);
  return { rounds, onmouth, review: exportId ? reviewView(reviewOf(exportId)) : null, reviewing: job ? ["queued", "running"].includes(job.status) : false, mark: exportId ? markOf(exportId) : null };
}

// ---------- routes (the owner's pages; the agency's are in agency-videos.js) ----------
on("POST", "/api/exports/:id/review", ({ params }) => ({ job: jobView(startReview(params.id)) }));
on("GET", "/api/exports/:id/review", ({ params }) => reviewView(reviewOf(params.id)) || { status: "none" });
on("POST", "/api/exports/:id/mark", ({ params, body }) => markFilm(params.id, body || {}));
on("GET", "/api/shelf", () => shelf());
on("GET", "/api/producer/:id/critic", ({ params }) => { const r = one("SELECT state FROM producer_runs WHERE id=?", params.id); if (!r) throw httpError(404, "Not found."); return criticView(params.id, JSON.parse(r.state || "{}").edit?.export || null); });
