// The producer (docs/craft/producer.md). From a beginning you picked, one button runs the rest with the pieces already
// built and their exact prompts: the treatment author (and its readers), the picture preparer, the director, the edit
// made by itself, and the voice cards. It writes no creative prompt. After each step a producer (Claude) is shown what
// came out and makes its call: go on, leave out the pictures, or run a step again when the result is plainly wrong; its
// words are the "why" of each step and, for a step run again, go as they are to whoever made it.
// It stops where you decide: (1) the storyboard, (2) the price card, (3) listening; and when only you can answer.
// It never approves, sends or buys anything.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { CACHE, ROOT } from "./env.js";
import { all, db, insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { converse, imageBlock } from "./claude.js";
import { httpError, readVerified } from "./media.js";
import { today } from "./dates.js";
import { PRODUCER_SYSTEM } from "./prompts.js";
import { briefView, latestBrief, talentsOf } from "./activations.js";
import { addMessage, apiMessages, convView, messagesOf, newConversation, startTreatment, touch } from "./craft.js";
import { addFilmPicture, filmOf, startDirector } from "./director.js";
import { findPicture, givenImageId, givenPictures, startPictures, steerPictures, versionsOf } from "./pictures.js";
import { approveClip, clipView, makeCard } from "./clips.js";
import { capCheck } from "./filmcap.js";
import { filmClips, graphicLine, graphicWords, sameWords, startAuto } from "./autoedit.js";
import { sourcePath } from "./edits.js";
import { approveVoiceCard, readingCard } from "./voice.js";
import { startLineFix } from "./linefix.js";
import { heardPlacement, onMouthPlan, placeUnheard } from "./onmouth.js";
import { musicOf } from "./music.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import { like, matchLines, norm } from "./review-numbers.js";
import { afterDirector, criticBlocksFor, criticView, precardRound, startReview } from "./critic.js";
import { noOverlap, transcribe } from "./stt.js";
import { castVoices } from "./cast.js";
import { plannedLines } from "./review-numbers.js";
import { notifyEvents } from "./notify.js";

db.exec(`CREATE TABLE IF NOT EXISTS producer_runs(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, idea_id TEXT, status TEXT NOT NULL, stop TEXT, phase TEXT NOT NULL,
  options TEXT, state TEXT, conversation_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS producer_steps(
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, at TEXT NOT NULL, step TEXT NOT NULL, action TEXT NOT NULL, why TEXT, detail TEXT);`);

const MAX_AGAIN = 2;
const live = (table, id) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, "Not found."); return r; };
const runOf = (id) => { const r = live("producer_runs", id); return { ...r, options: JSON.parse(r.options || "{}"), state: JSON.parse(r.state || "{}") }; };
const save = (run, f = {}) => { update("producer_runs", run.id, { state: JSON.stringify(run.state), updated_at: now(), ...f }); Object.assign(run, f); if (f.status) notifyEvents.videoRun(run.id); }; // done / stopped / asking: a push to the agency (server/notify.js)
const log = (run, step, action, why = null, detail = null) => insert("producer_steps", { id: newId("pst"), run_id: run.id, at: now(), step, action, why, detail: detail ? JSON.stringify(detail) : null });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const required = (aid) => (briefView(latestBrief(aid))?.required || []).map((r) => String(r.text ?? r)).filter(Boolean);
const lastAssistant = (convId) => [...messagesOf(convId)].reverse().find((m) => m.role === "assistant");
const convCost = (ids) => ids.length ? one(`SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id IN (${ids.map(() => "?").join(",")})`, ...ids).usd : 0;

// ---------- reading the producer's call ----------
export function parseCall(text) {
  const ls = String(text || "").split("\n");
  let at = -1, m = null;
  ls.forEach((l, i) => { const x = l.match(/^[ \t*`]*@@(NEXT|SKIP|AGAIN|ASK)\b[ \t*`:]*(.*?)[ \t*`]*$/); if (x) { at = i; m = x; } });
  if (!m) return null;
  return { kind: m[1], step: (m[2] || "").trim().toLowerCase().split(/\s+/)[0] || null, words: ls.slice(at + 1).join("\n").trim(), why: ls.slice(0, at).join("\n").trim() };
}
/** One call to the producer: what came out of a step, and which calls it may make. */
async function decide(run, job, blocks, allowed) {
  let conv = run.conversation_id ? one("SELECT * FROM conversations WHERE id=?", run.conversation_id) : null;
  if (!conv) {
    conv = newConversation({ activation_id: run.activation_id, kind: "producer", system: PRODUCER_SYSTEM, extra: { run: run.id } });
    save(run, { conversation_id: conv.id });
  }
  const msgs = messagesOf(conv.id);
  // After a restart: a call already made for this step is read again, not asked again.
  if (!(msgs.at(-1)?.role === "user" && msgs.at(-1)?.note === run.phase)) addMessage(conv.id, "user", [{ type: "text", text: `Today's date is ${today()}.` }, ...blocks,
    { type: "text", text: `You may answer with: ${allowed.join(", ")}.` }], { note: run.phase });
  for (let tries = 0; tries < 2; tries++) {
    setLive(job.id, `the producer looks at ${run.phase.replace("decide:", "")}`);
    const r = await converse({ system: PRODUCER_SYSTEM, messages: apiMessages(conv.id), purpose: "producer", jobId: job.id, activationId: run.activation_id, conversationId: conv.id, effort: "medium" });
    addMessage(conv.id, "assistant", r.msg.content, { text: r.text });
    const c = parseCall(r.text);
    const ok = c && allowed.some((a) => a.split(" ")[0] === `@@${c.kind}` && (!a.includes(" ") || a.split(" ")[1] === c.step));
    if (ok && !(c.kind === "AGAIN" && !c.words) && !(c.kind === "ASK" && !c.words)) return c;
    addMessage(conv.id, "user", `End with one of: ${allowed.join(", ")}, on a line of its own${allowed.some((a) => a.startsWith("@@AGAIN") || a.startsWith("@@ASK")) ? " (after @@AGAIN or @@ASK, say on the next lines what is wrong, or what you ask)" : ""}.`, { note: run.phase });
  }
  return { kind: "ASK", words: "The producer didn't make a call I could read. Please look and go on by hand.", why: "" };
}

// ---------- waiting on a step's conversation ----------
async function waitConv(run, job, convId, label) {
  let idle = 0;
  for (;;) {
    const c = one("SELECT * FROM conversations WHERE id=?", convId);
    if (c.status !== "running") return c;
    if (paused(run)) return null;
    const j = one("SELECT * FROM jobs WHERE status IN ('queued','running') AND json_extract(payload,'$.conversationId')=? ORDER BY created_at DESC LIMIT 1", convId);
    idle = j ? 0 : idle + 1;
    if (idle >= 3) return { ...c, status: "failed" }; // nothing is working on it any more
    setLive(job.id, `${label}${j ? ` (${jobView(j).live || j.status})` : ""}`);
    await sleep(3000);
  }
}
const paused = (run) => one("SELECT status FROM producer_runs WHERE id=?", run.id).status !== "running";
/** A step's conversation stopped on something only you can answer: the run waits for you. */
function stopFor(run, step, conv, what) {
  run.state.asking = { step, conversation: conv.id, kind: conv.kind, status: conv.status, what };
  log(run, step, "stopped", what);
  save(run, { status: "stopped", stop: "answer" });
}
const againCount = (run, step) => (run.state.again?.[step] || 0);

// ---------- what each call is shown ----------
function treatmentBlocks(run) {
  const t = live("treatments", run.state.treatment_id);
  const req = required(run.activation_id);
  const readers = all("SELECT * FROM conversations WHERE kind IN ('critic','viewer') AND json_extract(extra,'$.sent_to')=? ORDER BY created_at", run.state.treatment_conv);
  const words = (c) => lastAssistant(c.id)?.text || "";
  const answer = lastAssistant(run.state.treatment_conv)?.text.split(/^[ \t]*@@TREATMENT.*$/m)[0].trim();
  return [
    { type: "text", text: `STEP DONE: the treatment. The author wrote treatment v${t.version}${t.parent_id ? ", answering its readers" : ""}.` },
    { type: "text", text: `REQUIRED, exactly as the client wrote them, and whether each is in the treatment word for word:\n${req.map((r) => `- «${r}»: ${sameWords(t.text).includes(sameWords(r)) ? "in it" : "NOT in it"}`).join("\n") || "(none)"}` },
    { type: "text", text: `THE TREATMENT v${t.version}:\n\n${t.text}` },
    ...readers.map((c) => ({ type: "text", text: `${c.kind === "critic" ? "THE CRITIC" : "THE COLD VIEWER"} said:\n\n${words(c)}` })),
    ...(answer ? [{ type: "text", text: `THE AUTHOR, before handing over this version:\n\n${answer}` }] : []),
    { type: "text", text: "NEXT STEP: pictures. The picture preparer decides which pictures would help the director, draws them and hands them over. It can be left out (@@SKIP pictures): the director then has only the talent's sheet." },
  ];
}
function picturesBlocks(run) {
  const conv = live("conversations", run.state.prep_conv);
  const pkg = JSON.parse(conv.extra || "{}").package;
  const out = [{ type: "text", text: `STEP DONE: pictures. The video model is ${JSON.parse(conv.extra).model}. For a film made with Seedance, a face drawn by Codex (or edited from a picture) is refused: the talent goes on their own Seedream sheet as it is, and any other person with a face must be a text-only Seedream picture.` }];
  for (const g of givenPictures(run.activation_id, run.state.treatment_id).filter((x) => x.talent)) { // the look Nodd chose for this script (server/looks.js)
    assertPictureAllowed(g.talent, "anthropic");
    const { img, buf } = readVerified(g.image_id);
    out.push({ type: "text", text: `“${g.name}”: ${g.what}.` }, { ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: g.talent.id } });
  }
  for (const v of versionsOf(conv.id)) {
    if (!v.image_id) { out.push({ type: "text", text: `“${v.name}”: ${v.error || "not made"}.` }); continue; }
    const img = live("images", v.image_id);
    const owner = loadTalent(img.talent_id);
    assertPictureAllowed(owner, "anthropic");
    const { buf } = readVerified(img);
    out.push({ type: "text", text: `“${v.label}”, made by ${img.tool === "seedream" ? "Seedream from text alone" : `Codex${JSON.parse(v.from_names || "[]").length ? ` from ${JSON.parse(v.from_names).join(", ")}` : ""}`}:` }, { ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: owner.id } });
  }
  out.push({ type: "text", text: `THE PREPARER'S HAND-OVER:\n${JSON.stringify(pkg ? { assets: pkg.assets.map((a) => ({ for: a.for, file: a.label || a.file || null })), notes: pkg.notes } : null, null, 2)}` });
  out.push({ type: "text", text: "NEXT STEP: the director gets the talent's sheet and the pictures in the hand-over, in its order, each with what it is for. (Then the owner sees them side by side, unless they switched that stop off.)" });
  return out;
}
function directorBlocks(run) {
  const f = live("films", run.state.film_id);
  const film = JSON.parse(f.film || "{}");
  const shots = JSON.parse(f.shots);
  const cards = all("SELECT * FROM clips WHERE film_id=? ORDER BY created_at", f.id).map(clipView);
  const req = required(run.activation_id);
  const inPrompts = (r) => shots.some((s) => sameWords(s.spec.prompt).includes(sameWords(r)));
  const inGraphics = (r) => (film.graphics || []).some((g) => sameWords(graphicWords(g)).includes(sameWords(r)));
  return [
    { type: "text", text: `STEP DONE: the director handed over ${shots.length} request(s) to ${f.model}.` },
    ...shots.map((s) => { const c = cards.filter((x) => x.shot_name === s.name).at(-1);
      return { type: "text", text: `REQUEST “${s.name}”: ${s.spec.duration} s, ${s.spec.resolution}, ${s.spec.aspect_ratio}, sound ${s.spec.sound ? "on" : "off"}; pictures in order: ${s.spec.pictures.map((p, i) => `${i + 1}. ${p.name}`).join(", ") || "none"}.${s.problems.length ? `\nIT CAN'T BE CARDED: ${s.problems.join("; ")}` : ""}${s.card_error ? `\nNO CARD: ${s.card_error}` : ""}${c ? `\nIts card: estimate $${c.estimate_usd?.toFixed?.(2)}, at most $${c.max_usd?.toFixed?.(2)}.` : ""}\n\nTHE PROMPT:\n${s.spec.prompt}` }; }),
    { type: "text", text: `SCRIPT:\n${(film.script || []).map((x) => `- ${x.who}: ${x.line}`).join("\n") || "(none)"}\n\nGRAPHICS:\n${(film.graphics || []).map((g) => `- ${graphicLine(g)}`).join("\n") || "(none)"}\n\nDOUBTS:\n${typeof film.doubts === "string" ? film.doubts : JSON.stringify(film.doubts ?? null)}` },
    { type: "text", text: `WHAT THE DRY RUN TOLD THE DIRECTOR (once):\n${JSON.parse(f.issues || "[]").map((x) => `- ${x}`).join("\n") || "(nothing)"}` },
    { type: "text", text: `REQUIRED, exactly as the client wrote them, and where each is:\n${req.map((r) => `- «${r}»: ${[inPrompts(r) ? "in a prompt" : null, inGraphics(r) ? "in the graphics (laid on in editing)" : null].filter(Boolean).join(", ") || "NOWHERE"}`).join("\n") || "(none)"}` },
    ...criticBlocksFor(run),
    { type: "text", text: "NEXT STEP: the price card. The owner sees everything on one page and decides; nothing is bought by you." },
  ];
}

// ---------- the film's pictures, from the preparer's hand-over (or the sheet alone) ----------
function setFilmPictures(run) {
  const a = live("activations", run.activation_id);
  const old = all("SELECT * FROM film_pictures WHERE activation_id=? AND deleted_at IS NULL", a.id);
  for (const p of old) update("film_pictures", p.id, { deleted_at: now() }); // kept; earlier requests still name them
  const added = [];
  const sheets = givenPictures(a.id, run.state.treatment_id).filter((g) => g.talent); // the look Nodd chose for this script (server/looks.js)
  const conv = run.state.prep_conv ? live("conversations", run.state.prep_conv) : null;
  const pkg = conv ? JSON.parse(conv.extra || "{}").package : null;
  const fromPkg = (pkg?.assets || []).filter((x) => x.label);
  for (const g of sheets) {
    const asset = fromPkg.find((x) => x.label.toLowerCase() === g.name.toLowerCase());
    added.push(addFilmPicture(a, { image_id: g.image_id, name: g.name, note: asset?.for || g.what, avatar: g === sheets[0], prep_id: conv?.id }));
  }
  for (const x of fromPkg) {
    if (sheets.some((g) => g.name.toLowerCase() === x.label.toLowerCase())) continue;
    const f = findPicture(conv, x.label);
    if (!f) continue;
    const name = f.version ? f.version.name : f.label;
    if (added.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
    added.push(addFilmPicture(a, { image_id: f.given ? givenImageId(conv, f.given) : f.version.image_id, name, note: x.for || "", prep_id: conv.id }));
  }
  return { removed: old.length, added: added.map((p) => ({ id: p.id, name: p.name, image_id: p.image_id, note: p.note })) };
}

// ---------- listening: what the film says, against the script (the matching lives in server/review-numbers.js) ----------
export { matchLines };
// ElevenLabs speech to text (server/stt.js), the one transcriber (the owner, 2026-12-13: no local whisper any more). Each
// sound is sent once; a failure stops the run ("Listening failed: …") and "Try again" allows one more call per click.
function listen(file, language, { run, job, mode = "real", purpose = "" }) {
  return transcribe(file, { language, mode, purpose, activationId: run.activation_id, runId: run.id, jobId: job?.id || null, again: run.state.stt_again || null });
}

// ---------- the run ----------
registerHandler("producer", async ({ runId }, job) => {
  const run = runOf(runId);
  try { return await produce(run, job); }
  catch (e) { log(run, run.phase, "failed", e.message); save(run, { status: "failed" }); throw e; }
});
async function produce(run, job) {
  const a = live("activations", run.activation_id);
  for (;;) {
    if (paused(run)) return { paused: true };
    const S = run.state;
    switch (run.phase) {
      case "treatment": {
        if (!S.treatment_conv) {
          const r = startTreatment(a, run.idea_id ? live("ideas", run.idea_id) : null);
          S.treatment_conv = r.conversation; save(run);
          log(run, "treatment", "run", null, { conversation: r.conversation });
        }
        const c = await waitConv(run, job, S.treatment_conv, "the author is writing");
        if (!c) return { paused: true };
        if (c.status === "questions" || c.status === "unfinished") { stopFor(run, "treatment", c, c.status === "questions" ? "The author asks something only you can answer." : "The author stopped after twelve replies; tell it to go on."); return { stopped: "answer" }; }
        if (c.status !== "done") throw new Error(`The treatment step ${c.status}.`);
        const t = one("SELECT * FROM treatments WHERE conversation_id=? ORDER BY version DESC LIMIT 1", S.treatment_conv);
        S.treatment_id = t.id; save(run);
        log(run, "treatment", "done", null, { treatment: t.id, version: t.version, usd: convCost(all("SELECT id FROM conversations WHERE id=? OR parent_id=? OR json_extract(extra,'$.sent_to')=?", S.treatment_conv, S.treatment_conv, S.treatment_conv).map((x) => x.id)) });
        save(run, { phase: "decide:treatment" });
        break;
      }
      case "decide:treatment": {
        const allowed = ["@@NEXT", "@@SKIP pictures", ...(againCount(run, "treatment") < MAX_AGAIN ? ["@@AGAIN treatment"] : []), "@@ASK"];
        const c = await decide(run, job, treatmentBlocks(run), allowed);
        if (c.kind === "ASK") { S.asking = { step: "producer", what: c.words }; log(run, "treatment", "asks you", c.why, { question: c.words }); save(run, { status: "stopped", stop: "answer" }); return { stopped: "answer" }; }
        if (c.kind === "AGAIN") {
          S.again = { ...S.again, treatment: againCount(run, "treatment") + 1 };
          const seq = addMessage(S.treatment_conv, "user", c.words, { note: "producer" });
          touch(S.treatment_conv, "running");
          enqueue("treatment", null, { conversationId: S.treatment_conv, fromSeq: seq, parentId: S.treatment_id }, a.id);
          log(run, "treatment", "again", c.why, { told: c.words });
          save(run, { phase: "treatment" });
          break;
        }
        if (c.kind === "SKIP") { log(run, "pictures", "skipped", c.why); S.skipped = [...(S.skipped || []), "pictures"]; save(run, { phase: "set pictures" }); break; }
        log(run, "treatment", "go on", c.why);
        save(run, { phase: "pictures" });
        break;
      }
      case "pictures": {
        if (!S.prep_conv) {
          const r = await startPictures(a, { treatment_id: S.treatment_id, allowance: run.options.allowance ?? "" });
          S.prep_conv = r.conversation; save(run);
          log(run, "pictures", "run", null, { conversation: r.conversation });
        }
        const c = await waitConv(run, job, S.prep_conv, "the picture preparer is working");
        if (!c) return { paused: true };
        if (c.status === "waiting") { stopFor(run, "pictures", c, "The picture preparer asked for a paid Seedream picture (a person with a face). Approve its card or withdraw it; it goes on either way."); return { stopped: "answer" }; }
        if (c.status === "questions" || c.status === "unfinished") { stopFor(run, "pictures", c, c.status === "questions" ? "The picture preparer asks something only you can answer." : "The picture preparer stopped after 24 replies; tell it to go on."); return { stopped: "answer" }; }
        if (c.status !== "done") throw new Error(`The pictures step ${c.status}.`);
        log(run, "pictures", "done", null, { versions: versionsOf(c.id).filter((v) => v.label).map((v) => v.label), usd: convCost([c.id]) });
        save(run, { phase: run.state.redraw ? "storyboard" : "decide:pictures" });
        if (run.state.redraw) { delete S.redraw; save(run); }
        break;
      }
      case "decide:pictures": {
        const allowed = ["@@NEXT", ...(againCount(run, "pictures") < MAX_AGAIN ? ["@@AGAIN pictures"] : []), "@@ASK"];
        const c = await decide(run, job, picturesBlocks(run), allowed);
        if (c.kind === "ASK") { S.asking = { step: "producer", what: c.words }; log(run, "pictures", "asks you", c.why, { question: c.words }); save(run, { status: "stopped", stop: "answer" }); return { stopped: "answer" }; }
        if (c.kind === "AGAIN") {
          S.again = { ...S.again, pictures: againCount(run, "pictures") + 1 };
          steerPictures(live("conversations", S.prep_conv), c.words);
          log(run, "pictures", "again", c.why, { told: c.words });
          save(run, { phase: "pictures" });
          break;
        }
        log(run, "pictures", "go on", c.why);
        save(run, { phase: "set pictures" });
        break;
      }
      case "set pictures": {
        const r = setFilmPictures(run);
        log(run, "pictures", "given to the director", `${r.added.length} picture(s), in this order: ${r.added.map((p) => p.name).join(", ")}${r.removed ? `; the ${r.removed} picture(s) the film had before were taken off (kept)` : ""}.`, r);
        save(run, { phase: "storyboard" });
        break;
      }
      case "storyboard": {
        if (run.options.storyboard === false) { log(run, "storyboard", "not stopped", "You switched this stop off for this film."); save(run, { phase: "director" }); break; }
        log(run, "storyboard", "stopped", "The film's pictures, side by side, in the order the director will get them: the film before it costs anything.");
        save(run, { status: "stopped", stop: "storyboard" });
        return { stopped: "storyboard" };
      }
      case "director": {
        if (!S.director_conv) {
          const r = await startDirector(a, live("treatments", S.treatment_id));
          S.director_conv = r.conversation; save(run);
          log(run, "director", "run", null, { conversation: r.conversation });
        }
        const c = await waitConv(run, job, S.director_conv, "the director is writing");
        if (!c) return { paused: true };
        if (c.status === "questions" || c.status === "unfinished") { stopFor(run, "director", c, c.status === "questions" ? "The director asks something only you can answer." : "The director stopped after sixteen replies; tell it to go on."); return { stopped: "answer" }; }
        if (c.status === "failed" && S.director_retry_job !== job.id) { // the owner's "Try again": the director's conversation goes on from where it failed, once per click
          S.director_retry_job = job.id; save(run);
          touch(S.director_conv, "running");
          enqueue("director", null, { conversationId: S.director_conv }, a.id);
          log(run, "director", "again", "You pressed Try again: the director goes on from its last message.");
          break;
        }
        if (c.status !== "done") throw new Error(`The director step ${c.status}.`);
        const f = one("SELECT * FROM films WHERE conversation_id=? ORDER BY created_at DESC LIMIT 1", c.id);
        if (!f) throw new Error("The director finished without a film.");
        S.film_id = f.id; save(run);
        log(run, "director", "done", null, { film: f.id, usd: convCost([c.id]) });
        save(run, { phase: afterDirector(run, f, { log, save }) }); // the critic's rounds (server/critic.js), then the producer's call
        break;
      }
      case "critic": { // before any card: the critic reads the requests; up to three rounds with the director, text only
        save(run, { phase: await precardRound(run, job, { log, save }) });
        break;
      }
      case "decide:director": {
        const allowed = ["@@NEXT", ...(againCount(run, "director") < MAX_AGAIN ? ["@@AGAIN director"] : []), "@@ASK"];
        const c = await decide(run, job, directorBlocks(run), allowed);
        if (c.kind === "ASK") { S.asking = { step: "producer", what: c.words }; log(run, "director", "asks you", c.why, { question: c.words }); save(run, { status: "stopped", stop: "answer" }); return { stopped: "answer" }; }
        if (c.kind === "AGAIN") {
          S.again = { ...S.again, director: againCount(run, "director") + 1 };
          addMessage(S.director_conv, "user", c.words, { note: "producer" });
          touch(S.director_conv, "running");
          enqueue("director", null, { conversationId: S.director_conv }, a.id);
          log(run, "director", "again", c.why, { told: c.words });
          save(run, { phase: "director" });
          break;
        }
        log(run, "director", "go on", c.why);
        save(run, { phase: "price" });
        break;
      }
      case "price": {
        const f = live("films", S.film_id);
        if (filmClips(f)) { log(run, "price card", "the film came back", null, { clips: filmClips(f).map((p) => ({ clip: p.clip.id, mode: p.clip.mode })) }); save(run, { phase: run.options.auto ? "listen" : "edit" }); break; }
        if (run.options.auto && run.options.test) { // a test video: test cards of the director's requests, nothing bought
          const shots = JSON.parse(f.shots);
          const made = [];
          for (const sh of shots) {
            let c = one("SELECT * FROM clips WHERE film_id=? AND shot_name=? AND mode='test' AND status <> 'withdrawn' ORDER BY created_at DESC LIMIT 1", f.id, sh.name);
            if (!c) { const v = await makeCard({ mode: "test", model: f.model, ...sh.spec, film_id: f.id, shot_name: sh.name, scenario: "stand_in" }); c = one("SELECT * FROM clips WHERE id=?", v.id); }
            if (c.status === "card") await approveClip(c.id, c.approval_code);
            made.push({ clip: c.id, shot: c.shot_name });
          }
          S.bought = made.map((m) => ({ ...m, test: true, max_usd: 0 })); save(run);
          log(run, "video", "test", `A test video: ${made.map((m) => `“${m.shot}”`).join(", ")} as test cards (a made-up film comes back on this machine; nothing is bought). It goes on by itself when it comes back.`, { bought: S.bought });
          save(run, { status: "stopped", stop: "video" });
          return { stopped: "video" };
        }
        if (run.options.auto) { // bought by the owner's click on “Generate” for this script; the cap still holds
          const shots = JSON.parse(f.shots);
          let cards = shots.map((sh) => one("SELECT * FROM clips WHERE film_id=? AND shot_name=? AND mode='real' AND status <> 'withdrawn' ORDER BY created_at DESC LIMIT 1", f.id, sh.name));
          if (cards.some((c) => !c)) throw new Error("The director's film has a shot without a card.");
          // A bought take that failed is never bought again by itself. A refused one (nothing bought) is sent again
          // only after you say “go on” (e.g. once credits are added), as a new card of the same request.
          // Higgsfield charges nothing for a failed (or nsfw) film: that counts as refused, not as bought.
          const free = (c) => c.status === "refused" || (c.status === "failed" && c.provider === "higgsfield" && c.cost_usd === 0);
          const face = cards.find((c) => c.status === "refused_face");
          if (face) throw new Error(`The provider refused a face in “${face.shot_name}”: ${face.error || ""} Stopped; nothing is worked around.`);
          const bad = cards.find((c) => ["failed", "unknown", "collect_failed"].includes(c.status) && !free(c));
          if (bad) throw new Error(`The video “${bad.shot_name}” was bought and ${bad.status === "failed" ? "failed" : "came back unclear"}: ${bad.error || ""} It isn't bought again by itself.`);
          const refused = cards.filter(free);
          if (refused.length && !S.retry) throw new Error(`The video was refused, nothing was bought: ${refused[0].error} Press “Try to go on” to send it again.`);
          if (refused.length) {
            cards = await Promise.all(cards.map(async (c) => {
              if (!free(c)) return c;
              const sh = shots.find((x) => x.name === c.shot_name);
              const v = await makeCard({ mode: "real", model: f.model, ...sh.spec, take: (c.take || 1) + 1, film_id: f.id, shot_name: sh.name });
              return one("SELECT * FROM clips WHERE id=?", v.id);
            }));
            delete S.retry; save(run);
            log(run, "video", "again", `You said go on after the refusal (${refused[0].error}): a new card of the same request, take ${cards[0].take}.`);
          }
          // A shot that shows the talent carries their sheet, or the video model invents another person.
          const sheets = givenPictures(a.id, S.treatment_id).filter((g) => g.talent); // the look Nodd chose for this script (server/looks.js)
          const bare = cards.filter((c) => { const req = JSON.parse(c.request); const ids = (req.pictures || []).map((x) => x.image_id);
            return sheets.some((g) => new RegExp(`\\b${g.talent.name.split(" ")[0]}\\b`, "i").test(req.prompt || "") && !ids.includes(g.image_id)); });
          if (bare.length) {
            const words = `Not bought: ${bare.map((c) => `“${c.shot_name}”`).join(", ")} shows ${sheets.map((g) => g.talent.name).join(" and ")} but doesn't carry ${sheets.map((g) => `the sheet “${g.name}”`).join(" / ")} as a reference picture; without it the video model makes another person. Give every shot that shows the talent their sheet.`;
            if (againCount(run, "director") >= MAX_AGAIN) throw new Error(words);
            S.again = { ...S.again, director: againCount(run, "director") + 1 };
            addMessage(S.director_conv, "user", words, { note: "producer" });
            touch(S.director_conv, "running");
            enqueue("director", null, { conversationId: S.director_conv }, a.id);
            log(run, "director", "again", words, { told: words });
            save(run, { phase: "director" });
            break;
          }
          // the whole film within both limits before any shot is bought (server/filmcap.js); each card is checked again under the lock
          const fits = capCheck(run, cards.filter((c) => c.status === "card").reduce((s, c) => s + c.max_usd, 0), "This film's video");
          if (fits.over) throw new Error(`${fits.text} Nothing was bought.`);
          for (const c of cards) if (c.status === "card") await approveClip(c.id, c.approval_code);
          S.bought = cards.map((c) => ({ clip: c.id, shot: c.shot_name, max_usd: c.max_usd })); save(run);
          log(run, "video", "bought", `By your click on “Generate” for this script: ${cards.map((c) => `“${c.shot_name}” at most $${Number(c.max_usd).toFixed(2)}`).join(", ")}. It goes on by itself when the film comes back.`, { bought: S.bought });
          save(run, { status: "stopped", stop: "video" });
          return { stopped: "video" };
        }
        log(run, "price card", "stopped", "Everything on one page. Nothing is approved or sent by the producer: approve the card yourself (or make a test card). When the film comes back, it goes on by itself.");
        save(run, { status: "stopped", stop: "price" });
        return { stopped: "price" };
      }
      case "edit": {
        const f = live("films", S.film_id);
        const clips = filmClips(f).map((p) => p.clip.id);
        let j = all("SELECT * FROM jobs WHERE kind='auto_edit' AND json_extract(payload,'$.filmId')=? ORDER BY created_at DESC", f.id).find((x) => JSON.stringify(JSON.parse(x.payload).clips) === JSON.stringify(clips));
        if (!j) j = startAuto(f, "producer");
        if (!S.edit_job) { S.edit_job = j.id; save(run); log(run, "edit", "run", "The edit made by itself, from the director's hand-over: the graphics' exact words, the required words, the music you chose, “Generat cu AI”, and words in the picture repaired where they can be.", { job: j.id }); }
        for (;;) { j = one("SELECT * FROM jobs WHERE id=?", S.edit_job); if (!["queued", "running"].includes(j.status)) break; if (paused(run)) return { paused: true }; setLive(job.id, "the edit is being made"); await sleep(3000); }
        if (j.status !== "done") throw new Error(`The edit failed: ${j.error}`);
        const res = JSON.parse(j.result || "{}");
        S.edit = { version: res.version, export: res.export, problems: res.problems || null }; save(run);
        if (res.export) for (;;) { const x = one("SELECT * FROM exports WHERE id=?", res.export); if (!["queued", "running", "rendering"].includes(x.status)) { if (x.status !== "done") throw new Error(`The export failed: ${x.error || x.status}`); break; } if (paused(run)) return { paused: true }; setLive(job.id, "the export is rendering"); await sleep(3000); }
        log(run, "edit", "done", res.problems ? `Not exported: ${res.problems.join(" ")}` : null, S.edit);
        if (res.export) reviewFilm(run, res.export);
        save(run, { phase: "listen" });
        break;
      }
      case "listen": {
        const f = live("films", S.film_id);
        const film = JSON.parse(f.film || "{}");
        const parts = filmClips(f);
        const bl = String(briefView(latestBrief(a.id))?.language || "Romanian").toLowerCase();
        const lang = /^(ro|rom|român)/.test(bl) ? "ro" : /^(en|eng)/.test(bl) ? "en" : "";
        const talents = talentsOf(a.id);
        const heard = [];
        let offset = 0;
        for (const p of parts) {
          setLive(job.id, `listening to “${p.shot.name}” (ElevenLabs speech to text)`);
          const file = sourcePath({ source: "clip", id: p.clip.id });
          const r = await listen(file, lang, { run, job, mode: p.clip.mode === "test" ? "test" : "real", purpose: `the film's shot “${p.shot.name}” (${run.id})` });
          heard.push({ clip: p.clip.id, shot: p.shot.name, offset, ...r });
          offset += r.seconds;
        }
        // Lines are matched within the shot they were heard in (times are the clip's own).
        const words = heard.flatMap((h) => h.segments.flatMap((s) => s.words.map((w) => ({ ...w, clip: h.clip }))));
        const lines = (film.script || []).map((x) => ({ who: String(x.who || ""), line: String(x.line || "") })).filter((x) => x.line.trim());
        // A line not heard goes to the shot whose prompt has it, at the director's time when the prompt gives one ("a–b s").
        const planned = plannedLines(lines, JSON.parse(f.shots || "[]"));
        const matched = matchLines(lines, words).map((L, idx) => {
          const clip = words.find((w) => w.start === L.from)?.clip || null, pl = planned[idx];
          const shotClip = parts.find((p) => p.shot.name === pl?.shot)?.clip.id || (parts.length === 1 ? parts[0].clip.id : null);
          const range = /^(\d+(?:[.,]\d+)?)–/.exec(pl?.window || "");
          return { ...L, idx, clip: clip || (L.from == null ? shotClip : null), ...(L.from == null && range ? { planned_at: Number(range[1].replace(",", ".")) } : {}) };
        });
        if (noOverlap(lines, words, norm)) log(run, "listening", "no overlap", `What was heard shares no word with the script: «${words.map((w) => w.word).join(" ").slice(0, 200)}». The lines are read and laid where the script puts them.`);
        // The voice repair: a reading card for every line, heard or not (the owner, 2026-12-13): a talent's in their own
        // voice, a character who isn't a talent in the library voice Nodd picked for them (server/cast.js); eleven_v4,
        // three readings each, never approved here (in auto mode the click that bought the film approves them below).
        const cards = [];
        const mode = parts.every((p) => p.clip.mode === "test") ? "test" : "real";
        const talentOf = (who) => talents.find((x) => x.name && (norm(x.name, true).split(" ")[0] === norm(who, true).split(" ")[0]));
        const others = [...new Map(matched.filter((L) => !talentOf(L.who) && L.who.trim()).map((L) => [L.who, L.who])).values()];
        let cast = {};
        if (others.length) {
          setLive(job.id, "choosing voices for the characters who aren't talents");
          cast = await castVoices({ activationId: a.id, characters: others, script: lines, prompts: JSON.parse(f.shots || "[]").map((sh) => sh.spec?.prompt || ""), mode, runId: run.id, jobId: job.id });
          S.cast = cast; save(run);
          log(run, "listening", "voices cast", others.map((w) => cast[w]?.voice_id ? `${w}: “${cast[w].voice_name}”${cast[w].reused ? " (the voice picked for this character before)" : ` (picked by Nodd: ${cast[w].why || ""})`}${cast[w].on_screen ? "" : ", heard off screen"}` : `${w}: no voice (${cast[w]?.error || "not picked"}); the film's own voice stays on their lines`).join("; "), { cast });
        }
        for (const L of matched) {
          const t = talentOf(L.who), c = t ? null : cast[L.who];
          if (!t && c && !c.on_screen) L.offscreen = true;
          if (!t && !c?.voice_id) continue;
          try { const r = await readingCard(a.id, t || null, { mode, text: L.line, model_id: "eleven_v4", readings: 3, ...(t ? {} : { voice_id: c.voice_id, speaker: `${L.who} (a character, not a talent)` }) });
            cards.push({ line: L.line, who: L.who, character: !t, card: r.card.id, mode, max_credits: r.card.credits_max, usd: r.card.display.usd }); }
          catch (e) { cards.push({ line: L.line, who: L.who, character: !t, error: e.message }); }
        }
        const v = S.edit?.version ? one("SELECT * FROM edit_versions WHERE id=?", S.edit.version) : null;
        const editLines = v ? JSON.parse(v.summary || "[]") : [];
        S.listen = { heard, lines: matched, cards, mode, words_on_screen: editLines.filter((l) => /repair|Dropped|Added|Not laid on|wrote wrong|misspel/i.test(l)), edit_summary: editLines };
        save(run);
        if (run.options.auto) {
          for (const c of cards.filter((x) => x.card)) {
            const row = one("SELECT * FROM voice_cards WHERE id=?", c.card);
            if (row.status === "card") {
              try { await approveVoiceCard(row.id, row.approval_code, run.options.redo_voices ? `by the click on “Redo the voices” (producer run ${run.id})` : `by the click on “Generate” (producer run ${run.id})`); }
              catch (e) { c.error = e.message; log(run, "listening", "not read", `«${c.line}»: ${e.message}`); }
            }
          }
          save(run);
          const nT = cards.filter((c) => c.card && !c.character && !c.error).length, nC = cards.filter((c) => c.card && c.character && !c.error).length;
          log(run, "listening", "heard", `Heard (ElevenLabs speech to text, ${heard[0]?.model || "?"}): ${matched.map((L) => `${L.who}: «${L.line}» — ${L.verdict}${L.heard && L.verdict !== "as written" ? ` (heard «${L.heard}»)` : ""}`).join("; ") || "no lines in the script"}. ${nT} line(s) of the talent's read in their own voice${nC ? `, ${nC} line(s) of characters who aren't talents in the voice picked for them` : ""} (eleven_v4, 3 readings each), by your click on “${run.options.redo_voices ? "Redo the voices" : "Generate"}”.`, { cards });
          save(run, { phase: "voice" });
          break;
        }
        log(run, "listening", "prepared", `Heard (ElevenLabs speech to text, ${heard[0]?.model || "?"}): ${matched.map((L) => `${L.who}: «${L.line}» — ${L.verdict}${L.heard && L.verdict !== "as written" ? ` (heard «${L.heard}»)` : ""}`).join("; ") || "no lines in the script"}. ${cards.filter((c) => c.card).length} reading card(s) prepared (${mode === "test" ? "test: the local voice, nothing bought" : "not approved: nothing is bought until you click"}).`, { cards });
        log(run, "listening", "stopped", "Listen before anything is final. The voice cards are ready and not approved; nothing paid has been sent.");
        save(run, { phase: "listening", status: "stopped", stop: "listening" });
        return { stopped: "listening" };
      }
      case "voice": { // the readings come back; for each line, the reading that says it best (heard on this machine)
        const cards = (S.listen.cards || []).filter((c) => c.card);
        for (;;) {
          const rows = cards.map((c) => one("SELECT status FROM voice_cards WHERE id=?", c.card));
          if (rows.every((r) => !["card", "approved", "sending"].includes(r.status))) break;
          if (paused(run)) return { paused: true };
          setLive(job.id, "the readings are being made (ElevenLabs)");
          await sleep(3000);
        }
        S.picks = S.picks || {};
        for (const c of cards) {
          if (S.picks[c.line]) continue;
          const row = one("SELECT * FROM voice_cards WHERE id=?", c.card);
          const takes = JSON.parse(row.results || "[]").filter((r) => r.what === "reading" && r.status === "done" && r.video);
          if (!takes.length) { log(run, "voice", "no reading", `«${c.line}»: ${row.error || row.status}. The model's own voice stays on this line.`); S.picks[c.line] = { none: true }; continue; }
          const scored = [];
          for (const t of takes) {
            setLive(job.id, `listening to the readings of «${c.line}»`);
            const r = await listen(sourcePath({ source: "video", id: t.video }), "ro", { run, job, mode: c.mode, purpose: `reading ${t.n} of «${c.line.slice(0, 40)}»` });
            const ws = r.segments.flatMap((sg) => sg.words);
            const heardText = ws.map((w) => w.word).join(" ");
            scored.push({ video: t.video, n: t.n, heard: heardText, likeness: like(norm(c.line, true), norm(heardText, true)), from: ws.length ? Math.max(0, ws[0].start - 0.04) : 0, to: ws.length ? Math.min(r.seconds, ws.at(-1).end + 0.08) : r.seconds, seconds: r.seconds,
              words: ws.map((w) => ({ word: w.word, start: w.start, end: w.end })) }); // kept: the fix cuts a reading at its own pauses
          }
          scored.sort((x, y) => y.likeness - x.likeness || (x.to - x.from) - (y.to - y.from));
          S.picks[c.line] = { ...scored[0], all: scored };
          log(run, "voice", "chosen", `«${c.line}»: reading ${scored[0].n} (heard «${scored[0].heard}», ${Math.round(scored[0].likeness * 100)}% alike, ${(scored[0].to - scored[0].from).toFixed(2)} s of speech)${scored.length > 1 ? `; the others: ${scored.slice(1).map((x) => `${x.n} «${x.heard}» ${Math.round(x.likeness * 100)}%`).join(", ")}` : ""}.`);
          save(run);
        }
        save(run, { phase: "fix" });
        break;
      }
      case "fix": { // each line laid on the mouth the film really has (measured), the model's line cut out (server/onmouth.js)
        const f = live("films", S.film_id);
        const parts = filmClips(f);
        const scene = musicOf(a.id).kind === "scene";
        S.fixes = S.fixes || {};
        S.onmouth = S.onmouth || {};
        for (const p of parts) {
          const lines = (S.listen.lines || []).filter((L) => L.clip === p.clip.id && S.picks?.[L.line]?.video);
          if (!lines.length || S.fixes[p.clip.id]?.video || S.fixes[p.clip.id]?.none) continue;
          if (!S.fixes[p.clip.id]?.job) {
            const h = S.listen.heard.find((x) => x.clip === p.clip.id);
            const words = h.segments.flatMap((sg) => sg.words);
            let body, plan = null;
            try {
              setLive(job.id, `measuring the mouths of “${p.shot.name}” (on this machine)`);
              plan = await onMouthPlan({ clip: { file: sourcePath({ source: "clip", id: p.clip.id }), seconds: h.seconds }, lines, words, picks: S.picks,
                pathOf: (v) => sourcePath({ source: "video", id: v }), listen: (file) => listen(file, "ro", { run, job, mode: p.clip.mode === "test" ? "test" : "real", purpose: "a reading, word by word" }), scene });
              body = { clip: { source: "clip", id: p.clip.id }, ...plan.body };
            } catch (e) { // the mouths couldn't be measured: the readings go where the lines were heard, as before
              log(run, "voice", "mouths not measured", `“${p.shot.name}”: ${e.message} The readings go where the film's lines were heard.`);
              const unheard = placeUnheard({ lines, unheard: lines.filter((L) => L.from == null), picks: S.picks, clip: { seconds: h.seconds } });
              body = { clip: { source: "clip", id: p.clip.id }, mode: scene ? "speech" : "fill", lines: [...lines.filter((L) => L.from != null).map((L) => heardPlacement(L, S.picks[L.line], words, h.seconds)), ...unheard.map((u) => ({ from: u.from, to: u.to, recording: u.recording }))] };
              if (unheard.length) log(run, "voice", "not on a mouth", unheard.map((u) => `«${u.line}»: ${u.rep.flag}, at ${u.rep.at.toFixed(2)} s`).join("; "), { lines: unheard.map((u) => u.rep) });
            }
            S.onmouth[p.clip.id] = plan ? { shot: p.shot.name, windows: plan.windows, fill_at: plan.fill_at, lines: plan.report.map((r) => ({ ...r, shot: p.shot.name })) } : null;
            if (!body.lines.length) { log(run, "voice", "not laid", `“${p.shot.name}”: no reading could be laid; the model's own voice stays.`, plan); S.fixes[p.clip.id] = { none: true }; save(run); continue; }
            const j = startLineFix(a, body);
            S.fixes[p.clip.id] = { job: j.id, body }; save(run);
            const said = plan ? plan.report.map((r) => r.kind === "not laid" ? `«${r.part}» NOT LAID: ${r.why}; the model's own voice stays there`
              : r.window ? `«${r.part}»${r.unheard ? " (not heard in the film)" : ""} on the mouth ${r.window[0].toFixed(2)}–${r.window[1].toFixed(2)} s (${r.window_s} s): reading ${r.take.n ?? ""} ${r.take.seconds} s${r.sped_up_percent ? ` +${r.sped_up_percent}%` : ""} at ${r.at.toFixed(2)} s, ends ${r.ends.toFixed(2)} s${r.past_mouth_s > 0 ? `, ${r.past_mouth_s} s past the mouth` : ""}`
              : r.unheard ? `«${r.part}» ${r.flag}: reading ${r.take.n ?? ""} at ${r.at.toFixed(2)} s`
              : `«${r.part}» ${r.kind === "voice-over" ? "a voice-over (no face on screen)" : "no moving mouth found under it"}: reading ${r.take.n ?? ""} at ${r.at.toFixed(2)} s, where the film spoke it`).join("; ")
              : body.lines.map((x, i) => `«${lines[i]?.line}» in ${x.from.toFixed(2)}–${x.to.toFixed(2)} s, the reading at ${x.recording.at.toFixed(2)} s${x.recording.speed_up_percent ? ` (+${x.recording.speed_up_percent}%)` : ""}`).join("; ");
            log(run, "voice", "laid on", `“${p.shot.name}”: ${said}. ${scene ? "Over the music: only the speech frequencies of the model's line lowered." : `The model's line cut out and filled with the room's own quiet${plan?.fill_at != null ? ` (from ${plan.fill_at.toFixed(2)} s)` : ""}; each reading as loud as the line it replaces (−1 dB), with a little room.`}`, { body, onmouth: S.onmouth[p.clip.id] });
            const flagged = plan ? plan.report.filter((r) => r.unheard && r.kind !== "not laid") : [];
            if (flagged.length) log(run, "voice", flagged.some((r) => r.kind === "no mouth found") ? "not on a mouth" : "not heard, laid", flagged.map((r) => `«${r.part}»: ${r.flag}, at ${r.at.toFixed(2)} s`).join("; "), { lines: flagged });
            const notLaid = plan ? plan.report.filter((r) => r.kind === "not laid") : [];
            if (notLaid.length) log(run, "voice", "doesn't fit", `${notLaid.map((r) => `«${r.part}»${r.window ? ` (mouth ${r.window[0].toFixed(2)}–${r.window[1].toFixed(2)} s, ${r.window_s} s; reading ${r.take?.seconds} s)` : ""}: ${r.why}`).join("; ")}. The model's own voice stays there; nothing new was bought.`, { lines: notLaid });
          }
          for (;;) {
            const j = one("SELECT * FROM jobs WHERE id=?", S.fixes[p.clip.id].job);
            if (j.status === "done") { S.fixes[p.clip.id].video = JSON.parse(j.result).video; save(run); break; }
            if (j.status === "failed") throw new Error(`Laying the reading on “${p.shot.name}” failed: ${j.error}`);
            if (paused(run)) return { paused: true };
            setLive(job.id, `laying the reading on “${p.shot.name}”`);
            await sleep(3000);
          }
        }
        save(run, { phase: "final edit" });
        break;
      }
      case "final edit": { // the edit made by itself, on the pieces with the talent's own voice, then the labelled export
        const f = live("films", S.film_id);
        const parts = filmClips(f);
        if (!S.final_job) {
          const pieces = parts.map((p) => (S.fixes?.[p.clip.id]?.video ? { source: "video", id: S.fixes[p.clip.id].video } : { source: "clip", id: p.clip.id }));
          const talentIds = [...new Set(parts.flatMap((p) => JSON.parse(p.clip.talent_ids || "[]")))];
          const j = enqueue("auto_edit", talentIds[0] || null, { filmId: f.id, clips: parts.map((p) => p.clip.id), pieces, trigger: "producer", talentIds }, f.activation_id);
          S.final_job = j.id; save(run);
          log(run, "edit", "run", "The edit made by itself on the film with the talent's own voice: the graphics' exact words, the required words, “Generat cu AI”, then the export.", { job: j.id, pieces });
        }
        let j;
        for (;;) { j = one("SELECT * FROM jobs WHERE id=?", S.final_job); if (!["queued", "running"].includes(j.status)) break; if (paused(run)) return { paused: true }; setLive(job.id, "the edit is being made"); await sleep(3000); }
        if (j.status !== "done") throw new Error(`The edit failed: ${j.error}`);
        const res = JSON.parse(j.result || "{}");
        S.edit = { version: res.version, export: res.export, problems: res.problems || null }; save(run);
        if (res.export) for (;;) { const x = one("SELECT * FROM exports WHERE id=?", res.export); if (!["queued", "running", "rendering"].includes(x.status)) { if (x.status !== "done") throw new Error(`The export failed: ${x.error || x.status}`); break; } if (paused(run)) return { paused: true }; setLive(job.id, "the export is rendering"); await sleep(3000); }
        if (res.export) reviewFilm(run, res.export);
        const notLaid = Object.values(S.onmouth || {}).flatMap((x) => x?.lines || []).filter((r) => r.kind === "not laid");
        const noMouth = Object.values(S.onmouth || {}).flatMap((x) => x?.lines || []).filter((r) => r.unheard && r.kind === "no mouth found");
        log(run, "done", "the film", `${res.problems ? `Not exported: ${res.problems.join(" ")}` : "Exported, with “Generat cu AI”."}${notLaid.length ? ` Not on the mouth: ${notLaid.map((r) => `«${r.part}» (${r.why})`).join("; ")}; the model's own voice stays there.` : ""}${noMouth.length ? ` Not heard and no mouth found, laid where the script puts it: ${noMouth.map((r) => `«${r.part}» at ${r.at.toFixed(2)} s`).join("; ")}.` : ""}`, S.edit);
        save(run, { phase: "done", status: "done", stop: null });
        return { done: true };
      }
      default:
        return { phase: run.phase };
    }
  }
}

/** Every film that comes back is reviewed, for free on this machine, then by the critic (server/critic.js); it never holds the run up. */
function reviewFilm(run, exportId) {
  try { const j = startReview(exportId, run.id); log(run, "review", "started", "The film is reviewed by itself: frames every 0.5 s, the transcript, the mouths and the lines measured here (free), then the critic watches it. A card it proposes is prepared, never sent.", { export: exportId, job: j.id }); }
  catch (e) { log(run, "review", "not started", e.message, { export: exportId }); }
}

// ---------- the price card's watcher: when the film comes back, it goes on by itself ----------
setInterval(() => {
  for (const r of all("SELECT * FROM producer_runs WHERE status='stopped' AND stop='video'")) { // the bought video failed or was refused: say so
    const run = runOf(r.id);
    const c = (run.state.bought || []).map((b) => one("SELECT * FROM clips WHERE id=?", b.clip)).find((x) => x && ["refused", "refused_face", "failed", "unknown", "collect_failed"].includes(x.status));
    if (!c) continue;
    const free = c.status === "refused" || (c.status === "failed" && c.provider === "higgsfield" && c.cost_usd === 0);
    const why = c.status === "refused_face" ? `The provider refused a face in “${c.shot_name}”: ${c.error} Stopped; nothing is worked around.`
      : free ? `The video was refused, nothing was bought: ${c.error} Press “Try to go on” to send it again.` : `The video “${c.shot_name}” ${c.status === "failed" ? "failed" : "came back unclear"}: ${c.error || ""} It isn't bought again by itself.`;
    log(run, "video", "failed", why);
    save(run, { status: "failed", stop: null });
  }
  for (const r of all("SELECT * FROM producer_runs WHERE status='stopped' AND stop IN ('price','video')")) {
    const run = runOf(r.id);
    const f = run.state.film_id ? one("SELECT * FROM films WHERE id=?", run.state.film_id) : null;
    if (f && filmClips(f)) resume(run, "the film came back");
  }
  for (const r of all("SELECT * FROM producer_runs WHERE status='stopped' AND stop='answer'")) {
    const run = runOf(r.id);
    const ask = run.state.asking;
    if (ask?.conversation && one("SELECT status FROM conversations WHERE id=?", ask.conversation)?.status !== ask.status) resume(run, "answered");
  }
}, 15000).unref();
function resume(run, why) {
  if (one("SELECT 1 FROM jobs WHERE kind='producer' AND status IN ('queued','running') AND json_extract(payload,'$.runId')=?", run.id)) return null;
  if (run.stop === "answer") { delete run.state.asking; }
  if (run.stop === "storyboard") run.phase = "director";
  save(run, { status: "running", stop: null, phase: run.phase });
  log(run, run.phase, "goes on", why);
  return enqueue("producer", null, { runId: run.id }, run.activation_id);
}

// ---------- routes ----------
on("POST", "/api/activations/:id/producer", ({ params, body }) => {
  const a = live("activations", params.id);
  const idea = live("ideas", String(body.idea_id));
  if (idea.activation_id !== a.id) throw httpError(400, "That beginning belongs to another activation.");
  if (one("SELECT 1 FROM producer_runs WHERE activation_id=? AND status IN ('running','stopped','paused','failed') AND phase NOT IN ('listening','done')", a.id))
    throw httpError(409, "A producer run for this activation hasn't finished; go on with it, or end it first.");
  const options = { storyboard: body.storyboard !== false, allowance: body.allowance ?? null };
  const run = insert("producer_runs", { id: newId("prod"), activation_id: a.id, idea_id: idea.id, status: "running", phase: "treatment", options: JSON.stringify(options), state: "{}", created_at: now(), updated_at: now() });
  log(runOf(run.id), "start", "run", `From the beginning you picked.${options.storyboard ? "" : " Not stopping at the storyboard (you switched it off)."}`);
  return { run: run.id, job: jobView(enqueue("producer", null, { runId: run.id }, a.id)) };
});
/** Go on: after the storyboard, after you stepped in, or after answering. Stops 2 and 3 can't be skipped. */
on("POST", "/api/producer/:id/go-on", ({ params }) => goOn(params.id));
export function goOn(id) {
  const run = runOf(id);
  if (run.status === "running") throw httpError(409, "It's working.");
  if (run.stop === "price") throw httpError(409, "The price card is yours: approve a card (or make a test card). When the film comes back it goes on by itself.");
  if (run.stop === "listening" || run.phase === "done") throw httpError(409, "Listen first; this is the last stop. Say “Done” when you're finished.");
  if (run.stop === "answer" && run.state.asking?.conversation) {
    const st = one("SELECT status FROM conversations WHERE id=?", run.state.asking.conversation).status;
    if (["questions", "unfinished", "waiting"].includes(st)) throw httpError(409, "It's still waiting for your answer there.");
  }
  if (run.status === "failed") {
    log(run, run.phase, "again", "You asked it to go on after the failure.");
    if (run.phase === "price") { run.state.retry = true; save(run); }
    run.state.stt_again = newId("again"); save(run); // a transcript that failed may be asked for once more, by this click only (server/stt.js)
  }
  return { job: resume(run, "you said go on") ? "started" : "already working" };
}
/** Your answer to whoever asked (the author, the preparer, the director, or the producer itself), exactly as typed. */
on("POST", "/api/producer/:id/answer", ({ params, body }) => answerRun(params.id, body.text));
export function answerRun(id, typed) {
  const run = runOf(id);
  const ask = run.state.asking;
  if (run.stop !== "answer" || !ask) throw httpError(409, "Nobody is asking.");
  const text = String(typed ?? "");
  if (!text.trim()) throw httpError(400, "Write your answer first.");
  if (ask.step === "producer") { addMessage(run.conversation_id, "user", `The owner answers:\n${text}`, { note: run.phase }); }
  else if (ask.kind === "pictures") steerPictures(live("conversations", ask.conversation), text);
  else {
    const seq = addMessage(ask.conversation, "user", text, { note: "user" });
    touch(ask.conversation, "running");
    enqueue(ask.kind, null, { conversationId: ask.conversation, fromSeq: seq }, run.activation_id);
  }
  log(run, ask.step, "you answered", null, { text });
  return { job: resume(run, "you answered") ? "started" : "already working" };
}
/** Step in: the run waits; everything it made is in the usual panels, to go on by hand. */
on("POST", "/api/producer/:id/pause", ({ params }) => {
  const run = runOf(params.id);
  if (!["running", "stopped"].includes(run.status)) throw httpError(409, `It's ${run.status}.`);
  log(run, run.phase, "you stepped in", "The run waits. Go on by hand in the panels, or press “Go on”.");
  save(run, { status: "paused" });
  return { ok: true };
});
on("POST", "/api/producer/:id/done", ({ params }) => {
  const run = runOf(params.id);
  if (run.stop !== "listening") throw httpError(409, "Only after listening.");
  log(run, "listening", "done", "You listened.");
  save(run, { status: "done", stop: null, phase: "done" });
  return { ok: true };
});
/** At the storyboard: another version of the same name takes a picture's place (same name, note and order). */
on("POST", "/api/producer/:id/storyboard/choose", ({ params, body }) => {
  const run = runOf(params.id);
  if (run.stop !== "storyboard" && run.status !== "paused") throw httpError(409, "Only at the storyboard.");
  const p = live("film_pictures", String(body.picture_id));
  const conv = live("conversations", run.state.prep_conv);
  const f = findPicture(conv, String(body.label));
  if (!f?.version) throw httpError(404, "No such version.");
  update("film_pictures", p.id, { deleted_at: now() });
  const n = insert("film_pictures", { id: newId("fpic"), activation_id: p.activation_id, image_id: f.version.image_id, name: p.name, note: p.note, avatar: p.avatar, stand_in: p.stand_in, sort: p.sort, created_at: now(), prep_id: p.prep_id });
  log(run, "storyboard", "you chose", `“${f.label}” in place of the picture “${p.name}”.`);
  return n;
});
/** At the storyboard: your words go to the preparer as they are; it draws again, and the storyboard comes back. */
on("POST", "/api/producer/:id/storyboard/redraw", ({ params, body }) => {
  const run = runOf(params.id);
  if (run.stop !== "storyboard") throw httpError(409, "Only at the storyboard.");
  if (!run.state.prep_conv) throw httpError(400, "The pictures step was left out; there's no preparer to ask.");
  const text = String(body.text ?? "");
  if (!text.trim()) throw httpError(400, "Say what to redraw, in your words.");
  steerPictures(live("conversations", run.state.prep_conv), `${body.label ? `About “${body.label}”:\n` : ""}${text}`);
  log(run, "storyboard", "you asked for a redraw", null, { label: body.label || null, text });
  run.state.redraw = true;
  save(run, { status: "running", stop: null, phase: "pictures" });
  return { job: jobView(enqueue("producer", null, { runId: run.id }, run.activation_id)) };
});
on("PATCH", "/api/producer/:id", ({ params, body }) => { // switch stop 1 off (or on) for this film
  const run = runOf(params.id);
  if ("storyboard" in body) { run.options.storyboard = !!body.storyboard; update("producer_runs", run.id, { options: JSON.stringify(run.options) }); log(run, "storyboard", body.storyboard ? "stop on" : "stop off", body.storyboard ? "You switched the storyboard stop on." : "You switched the storyboard stop off for this film."); }
  return { ok: true };
});
on("GET", "/api/activations/:id/producer", ({ params }) => {
  const a = live("activations", params.id);
  return { runs: all("SELECT * FROM producer_runs WHERE activation_id=? ORDER BY created_at DESC", a.id).map((r) => {
    const run = runOf(r.id);
    const S = run.state;
    const steps = all("SELECT * FROM producer_steps WHERE run_id=? ORDER BY at, rowid", r.id).map((s) => ({ ...s, detail: s.detail ? JSON.parse(s.detail) : null }));
    const job = one("SELECT * FROM jobs WHERE kind='producer' AND json_extract(payload,'$.runId')=? ORDER BY created_at DESC LIMIT 1", r.id);
    const convIds = [run.conversation_id, S.treatment_conv, S.prep_conv, S.director_conv].filter(Boolean);
    const readerIds = S.treatment_conv ? all("SELECT id FROM conversations WHERE json_extract(extra,'$.sent_to')=? OR parent_id=?", S.treatment_conv, S.treatment_conv).map((x) => x.id) : [];
    const view = { ...run, steps, job: job ? jobView(job) : null, usd: { producer: convCost([run.conversation_id].filter(Boolean)), all_claude: convCost([...convIds, ...readerIds]) },
      producer_conv: run.conversation_id ? convView(live("conversations", run.conversation_id)) : null };
    // The storyboard: the film's pictures in the director's order, with what each is for, and the other versions of each name.
    const pics = all("SELECT * FROM film_pictures WHERE activation_id=? AND deleted_at IS NULL ORDER BY sort, created_at", a.id);
    const versions = S.prep_conv ? versionsOf(S.prep_conv).filter((v) => v.label) : [];
    view.storyboard = pics.map((p) => ({ ...p, versions: versions.filter((v) => v.name.toLowerCase() === p.name.toLowerCase()).map((v) => ({ label: v.label, image_id: v.image_id })) }));
    // The price card's page: the treatment, the readers and the author's answer; the rest (pictures, prompts, script, graphics, doubts, price) is the film.
    if (S.treatment_id) {
      const t = one("SELECT * FROM treatments WHERE id=?", S.treatment_id);
      const readers = all("SELECT * FROM conversations WHERE kind IN ('critic','viewer') AND json_extract(extra,'$.sent_to')=? ORDER BY created_at", S.treatment_conv).map((c) => ({ kind: c.kind, text: lastAssistant(c.id)?.text || "" }));
      view.treatment = { id: t.id, version: t.version, text: t.text, readers, author: lastAssistant(S.treatment_conv)?.text.split(/^[ \t]*@@TREATMENT.*$/m)[0].trim() || "",
        earlier: t.parent_id ? one("SELECT version FROM treatments WHERE id=?", t.parent_id)?.version : null };
    }
    if (S.edit?.export) view.export = one("SELECT id, status, file, sha256 FROM exports WHERE id=?", S.edit.export);
    view.critic = criticView(run.id, S.edit?.export || null); // the critic's rounds before the card, the film's review, the owner's mark
    return view;
  }) };
});
