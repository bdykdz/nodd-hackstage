// Three scripts (docs/way.md, the pipeline of the mid-hackathon review): from the brief, the beginnings (three calls, as
// always), then Claude picks the three to make — the strongest, clearly different on at least two of angle, hook,
// format, emotion, persona — and the treatment author writes each (with its readers). You pick one and press
// “Generate”: that click buys the film (video and the talent's readings, within the cap and the voice allowance) and the
// producer runs everything else by itself, to the labelled export.
import { all, db, insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { askJSON } from "./claude.js";
import { httpError } from "./media.js";
import { assertCanCreate, briefJSON } from "./activations.js";
import { startTreatment } from "./craft.js";
import { lookPending } from "./looks.js";

db.exec(`CREATE TABLE IF NOT EXISTS script_runs(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, status TEXT NOT NULL, state TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`);

export const PICK_SYSTEM = `Creative directors have written beginnings for a short ad from the client's brief. Choose the three to make into films: the strongest, and clearly different from one another on at least two of angle, hook, format, emotion and persona — not three polishes of one idea. For each, say in a few words how it differs from the other two.`;
const PICK_SCHEMA = { type: "object", additionalProperties: false, required: ["picks"], properties: {
  picks: { type: "array", items: { type: "object", additionalProperties: false, required: ["number", "differs"], properties: {
    number: { type: "integer", description: "the beginning's number" }, differs: { type: "string" } } } } } };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const live = (id) => { const r = one("SELECT * FROM script_runs WHERE id=?", id); if (!r) throw httpError(404, "Not found."); return { ...r, state: JSON.parse(r.state || "{}") }; };
const save = (run, f = {}) => update("script_runs", run.id, { state: JSON.stringify(run.state), updated_at: now(), ...f });

on("POST", "/api/activations/:id/scripts", ({ params }) => startScripts(params.id));
export function startScripts(activationId) {
  const a = one("SELECT * FROM activations WHERE id=?", activationId);
  if (!a) throw httpError(404, "No such activation.");
  assertCanCreate(a.id);
  if (one("SELECT 1 FROM script_runs WHERE activation_id=? AND status='running'", a.id)) throw httpError(409, "The scripts are already being written.");
  const run = insert("script_runs", { id: newId("scr"), activation_id: a.id, status: "running", state: "{}", created_at: now(), updated_at: now() });
  return { run: run.id, job: jobView(enqueue("three_scripts", null, { runId: run.id }, a.id)) };
}

registerHandler("three_scripts", async ({ runId }, job) => {
  const run = live(runId);
  try { return await write(run, job); }
  catch (e) { save(run, { status: "failed", error: e.message }); throw e; }
});
async function write(run, job) {
  const S = run.state;
  const a = one("SELECT * FROM activations WHERE id=?", run.activation_id);
  const { brief } = assertCanCreate(a.id);
  // 1. the beginnings: three calls, unless this brief already has them
  if (!S.beginnings) {
    const have = all("SELECT id FROM ideas WHERE brief_id=?", brief.id);
    S.beginnings = have.length ? { reused: true } : { jobs: [0, 1, 2].map(() => enqueue("beginnings", null, { runId: newId("run"), briefId: brief.id, start: null }, a.id).id) };
    save(run);
  }
  for (const id of S.beginnings.jobs || []) for (;;) {
    const j = one("SELECT status, error FROM jobs WHERE id=?", id);
    if (j.status === "done") break;
    if (j.status === "failed") throw new Error(`Writing beginnings failed: ${j.error}`);
    setLive(job.id, "three calls are writing beginnings");
    await sleep(3000);
  }
  // 2. the three to make
  if (!S.picks) {
    const ideas = all("SELECT * FROM ideas WHERE brief_id=? ORDER BY created_at, sort", brief.id);
    if (!ideas.length) throw new Error("No beginnings came back.");
    setLive(job.id, "choosing the three to make");
    const r = await askJSON({ system: PICK_SYSTEM, purpose: "three scripts (pick)", jobId: job.id, activationId: a.id, effort: "medium", schema: PICK_SCHEMA,
      content: [{ type: "text", text: `THE BRIEF\n\n${briefJSON(brief)}\n\n---\n\nTHE BEGINNINGS\n\n${ideas.map((x, i) => `${i + 1}.\n${x.text}`).join("\n\n")}` }] });
    const picks = [];
    for (const p of r.data.picks) { const x = ideas[p.number - 1]; if (x && !picks.some((q) => q.idea === x.id) && picks.length < 3) picks.push({ idea: x.id, differs: p.differs }); }
    if (!picks.length) throw new Error("Claude didn't pick any beginning.");
    S.picks = picks; S.pick_usd = r.usd; save(run);
  }
  // 3. a treatment for each, side by side
  for (const p of S.picks) if (!p.conversation) { p.conversation = startTreatment(a, one("SELECT * FROM ideas WHERE id=?", p.idea)).conversation; save(run); }
  for (;;) {
    const st = S.picks.map((p) => one("SELECT status FROM conversations WHERE id=?", p.conversation).status);
    const working = S.picks.filter((p, i) => st[i] === "running" && one("SELECT 1 FROM jobs WHERE status IN ('queued','running') AND json_extract(payload,'$.conversationId')=?", p.conversation));
    if (!working.length) break;
    setLive(job.id, `the author is writing ${working.length} of the 3 scripts`);
    await sleep(4000);
  }
  save(run, { status: "ready" });
  return { picks: S.picks.length };
}

/** The script you chose: the producer makes the film from it, by itself. Your click buys it. */
on("POST", "/api/scripts/:id/generate", ({ params, body }) => {
  const run = live(params.id);
  const p = run.state.picks?.find((x) => x.conversation === body.conversation);
  if (!p) throw httpError(400, "That isn't one of the three scripts.");
  const t = one("SELECT * FROM treatments WHERE conversation_id=? ORDER BY version DESC LIMIT 1", p.conversation);
  if (!t) throw httpError(409, "That script isn't written yet.");
  if (lookPending(t.id)) throw httpError(409, "Nodd is still choosing the look for this script (a few seconds); nothing was bought. Press “Generate” again in a moment.");
  if (one("SELECT 1 FROM producer_runs WHERE activation_id=? AND status IN ('running','stopped','paused') AND phase NOT IN ('listening','done')", run.activation_id))
    throw httpError(409, "A film is already being made for this activation.");
  const pr = insert("producer_runs", { id: newId("prod"), activation_id: run.activation_id, idea_id: p.idea, status: "running", phase: "pictures",
    options: JSON.stringify({ storyboard: false, auto: true, allowance: null }), state: JSON.stringify({ treatment_conv: p.conversation, treatment_id: t.id, scripts: run.id }), created_at: now(), updated_at: now() });
  insert("producer_steps", { id: newId("pst"), run_id: pr.id, at: now(), step: "start", action: "generate", why: `You chose treatment v${t.version} and pressed “Generate”: that click buys this film (the video and the talent's readings; the cap and the voice allowance still hold). Everything else runs by itself.`, detail: null });
  return { run: pr.id, job: jobView(enqueue("producer", null, { runId: pr.id }, run.activation_id)) };
});

on("GET", "/api/activations/:id/scripts", ({ params }) => {
  const r = one("SELECT * FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", params.id);
  if (!r) return { run: null };
  const run = live(r.id);
  const job = one("SELECT * FROM jobs WHERE kind='three_scripts' AND json_extract(payload,'$.runId')=? ORDER BY created_at DESC LIMIT 1", r.id);
  const picks = (run.state.picks || []).map((p) => {
    const c = one("SELECT status FROM conversations WHERE id=?", p.conversation || "");
    const t = p.conversation ? one("SELECT id, version, text FROM treatments WHERE conversation_id=? ORDER BY version DESC LIMIT 1", p.conversation) : null;
    return { ...p, idea_text: one("SELECT text FROM ideas WHERE id=?", p.idea)?.text, status: c?.status || null, treatment: t };
  });
  return { run: { id: run.id, status: run.status, error: run.error, created_at: run.created_at, job: job ? jobView(job) : null, picks } };
});
