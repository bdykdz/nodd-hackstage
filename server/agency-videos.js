// Videos (5.01, 5.02, 5.07–5.10): one video per approved script, made by the producer from that approved version
// (server/producer.js, the automatic run: pictures, shots, the video, the lines in the creator's voice, the edit with
// "Generat cu AI", the export), then the agency's quality check and the export.
//
// Money: creators can't sign in yet, so a video starts with the agency's click "Make the video", which shows the most it
// can cost (the cap) and buys the film within it, as "Generate" does (the user's rule). Once creators sign in, their
// approval of a script starts it instead (decided 2026-12-12). "Make a test video" buys nothing: test cards, a made-up film.
//
// One video at a time per campaign: the film's pictures are kept per campaign, so a second click waits in line and starts
// when the one before has finished (or was ended).
import { all, db, getSetting, insert, newId, now, one, update } from "./db.js";
import { E, T } from "./i18n.js";
import { enqueue, jobView } from "./jobs.js";
import { committed } from "./clips.js";
import { defaultFilmCap, filmMoney, presetOf, setFilmCap, setPreset, startFilmCap } from "./filmcap.js";
import { liveCode, videoProgress } from "./eta.js";
import { answerRun, goOn } from "./producer.js";
import { criticView, markFilm, shelf, startReview } from "./critic.js";
import { lookPending, sheetFor } from "./looks.js";
import { redoQuote, redoVoices } from "./revoice.js";
import { notifyEvents } from "./notify.js";

db.exec(`
CREATE TABLE IF NOT EXISTS video_requests(   -- each click on "Make the video" (or a test video), started in order, one at a time per campaign
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT NOT NULL, test INTEGER NOT NULL,
  run_id TEXT, created_at TEXT NOT NULL, started_at TEXT);
CREATE TABLE IF NOT EXISTS video_answers(    -- the agency's approval of one export of a video; the latest per video counts
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, run_id TEXT NOT NULL, export_id TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS campaign_exports( -- 5.08: the videos the agency chose to download; the campaign is done
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, exports TEXT NOT NULL, created_at TEXT NOT NULL);
`);

if (!db.prepare("PRAGMA table_info(video_requests)").all().some((c) => c.name === "by")) db.exec("ALTER TABLE video_requests ADD COLUMN by TEXT"); // 'creator': her approval of the script started it

// Busy: a video being made, or waiting on something it asked (a failed one holds nothing; "Go on" checks again).
const OPEN = "status IN ('running','stopped','paused') AND phase <> 'done'";
const runOf = (r) => ({ ...r, options: JSON.parse(r.options || "{}"), state: JSON.parse(r.state || "{}") });
const runsOf = (aid, conv) => all(`SELECT * FROM producer_runs WHERE activation_id=? AND json_extract(state,'$.treatment_conv')=? ORDER BY created_at`, aid, conv).map(runOf);
const busy = (aid) => !!one(`SELECT 1 FROM producer_runs WHERE activation_id=? AND ${OPEN}`, aid);
const capUsd = () => getSetting("video.cap_usd");

/** Starts the oldest waiting click of a campaign, if nothing else is being made there. */
function startNext(aid) {
  if (busy(aid)) return null;
  const q = one("SELECT * FROM video_requests WHERE activation_id=? AND run_id IS NULL ORDER BY created_at LIMIT 1", aid);
  if (!q) return null;
  if (lookPending(q.treatment_id)) return null; // Nodd is still choosing this script's look (server/looks.js): the video starts once it has
  const sr = one("SELECT * FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", aid);
  const pick = JSON.parse(sr?.state || "{}").picks?.find((p) => p.conversation === q.conversation_id);
  const t = one("SELECT * FROM treatments WHERE id=?", q.treatment_id);
  const lead = one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", aid);
  const look = lead ? sheetFor(lead, t.id).look : null; // written down with the run: the look its pictures use
  const fcap = `$${(presetOf(aid, q.conversation_id)?.cap_usd ?? defaultFilmCap()).toFixed(2)}`; // the film's own cap (server/filmcap.js)
  const run = insert("producer_runs", { id: newId("prod"), activation_id: aid, idea_id: pick?.idea || null, status: "running", phase: "pictures",
    options: JSON.stringify({ storyboard: false, auto: true, allowance: null, test: !!q.test }),
    state: JSON.stringify({ treatment_conv: q.conversation_id, treatment_id: t.id, scripts: sr?.id || null, request: q.id, look: look ? { id: look.id, name: look.name } : null }), created_at: now(), updated_at: now() });
  insert("producer_steps", { id: newId("pst"), run_id: run.id, at: now(), step: "start", action: q.test ? "test video" : "make the video",
    why: q.test ? "A test video, by the agency's click: test cards, a made-up film, nothing bought."
      : q.by === "creator" ? `By the creator's approval of this script (version ${t.version}), which the agency had approved and sent (the owner's decision, 2026-12-12): her approval buys this film (the video and her readings), at most this film's cap (${fcap}); the total limit (all films) and the voice allowance still hold.`
      : `By the agency's click on “Make the video” for this approved script (version ${t.version}): that click buys this film (the video and the creator's readings), at most this film's cap (${fcap}); the total limit (all films) and the voice allowance still hold.`, detail: null });
  startFilmCap(run.id, aid, q.conversation_id);
  update("video_requests", q.id, { run_id: run.id, started_at: now() });
  enqueue("producer", null, { runId: run.id }, aid);
  return run;
}
setInterval(() => { for (const r of all("SELECT DISTINCT activation_id FROM video_requests WHERE run_id IS NULL")) startNext(r.activation_id); }, 5000).unref();

// The steps of a video, as the agency sees them (5.01).
const STEPS = [["v.pictures", ["treatment", "decide:treatment", "pictures", "decide:pictures", "set pictures", "storyboard"]], ["v.shots", ["director", "critic", "decide:director"]],
  ["v.video", ["price"]], ["v.voice", ["listen", "voice", "fix", "listening"]], ["v.edit", ["edit", "final edit"]]];
function stepsOf(r, who) {
  let at = STEPS.findIndex(([, ps]) => ps.includes(r.phase));
  if (r.phase === "done") at = STEPS.length;
  return STEPS.map(([k], i) => ({ ...T(k, { name: who }), state: i < at ? "done" : i === at ? "now" : "todo" }));
}
/** Why a video stopped, as a code; the provider's or the step's own words go along as they are. */
function stopOf(r) {
  if (r.status === "failed") {
    const why = one("SELECT why FROM producer_steps WHERE run_id=? AND action='failed' ORDER BY at DESC, rowid DESC LIMIT 1", r.id)?.why || "";
    const k = /over this film's cap/i.test(why) ? "v.fail.filmCap" : /over the total limit|No total limit/i.test(why) ? "v.fail.totalCap" : /refused a face/i.test(why) ? "v.fail.face" : /nothing was bought/i.test(why) ? "v.fail.refused" : /isn't bought again/i.test(why) ? "v.fail.bought" : "v.fail.other";
    return { ...T(k), detail: why.replace(/\s*Press “[^”]+”[^.]*\.\s*$/, ""), retry: k !== "v.fail.face" && k !== "v.fail.bought" };
  }
  if (r.status === "stopped" && r.stop === "answer") {
    const ask = r.state.asking;
    const q = ask?.conversation ? one("SELECT text FROM messages WHERE conversation_id=? AND role='assistant' ORDER BY seq DESC LIMIT 1", ask.conversation)?.text : ask?.what || null; // the producer's own question has no conversation
    // the questions themselves first (a model's @@QUESTIONS block), its note before them behind "More"; nothing cut
    const text = String(q || ""), qs = text.match(/@@QUESTIONS[^\n]*\n([\s\S]*?)(?=\n[ \t]*@@[A-Z]|$)/)?.[1]?.trim();
    const note = text.split(/\n[ \t]*@@[A-Z]/)[0].replace(/^[ \t]*@@[A-Z]+.*$/gm, "").trim();
    return { ...T("v.asks"), detail: qs || note || null, more: qs && note ? note : null, answer: true };
  }
  if (r.status === "paused") return { ...T("v.paused"), retry: true };
  if (r.status === "ended") return { ...T("v.ended"), ended: true };
  return null;
}
const answerOf = (runId) => one("SELECT * FROM video_answers WHERE run_id=? ORDER BY created_at DESC LIMIT 1", runId);
export function exportOf(r) {
  const id = r.state.edit?.export;
  const x = id && one("SELECT id, status, file, checks, probe, created_at FROM exports WHERE id=?", id);
  if (!x || x.status !== "done") return null;
  const c = JSON.parse(x.checks || "{}");
  return { id: x.id, url: `/exports/${x.id}`, at: x.created_at, seconds: c.seconds?.got ?? null, label: !!c.label?.first_frame,
    required: (c.required || []).map((q) => ({ line: q.line, on: !!q.on_screen })), safe: [...(c.texts || []), ...(c.layers || [])].every((t) => t.inside_safe !== false),
    edited: one("SELECT 1 FROM editor_exports WHERE export_id=?", x.id) ? true : undefined,
    sound: c.sound ? c.sound.ok : null, stills: (c.stills || []).map((s) => s.url) };
}
function videoView(r, who, n) {
  const x = exportOf(r), ans = answerOf(r.id), steps = stepsOf(r, who), stop = stopOf(r);
  const at = steps.findIndex((s) => s.state === "now");
  const shots = x || stop ? null : shotsOf(r);
  const floor = at === 2 && shots?.length ? shots.filter((s) => s.done).length / shots.length : 0; // the video step: shots back so far
  return { id: r.id, n, test: !!r.options.test, status: r.status, phase: r.phase, at: r.created_at, steps, stop,
    progress: x || stop || at < 0 ? null : videoProgress(r, at, floor), live: x || stop ? null : liveOf(r, shots),
    film: x, approved: !!(x && ans && ans.export_id === x.id) };
}
// ---------- 5.01 while it's being made: what it's doing now, the pictures and shots as they come, the money so far ----------
const prepOf = (r) => (r.state.prep_conv ? all("SELECT name, image_id, error, job_id FROM prep_pictures WHERE conversation_id=? ORDER BY created_at, idx", r.state.prep_conv) : []);
function shotsOf(r) {
  return (r.state.bought || []).map((b) => {
    const c = one("SELECT id, status, file, provider, mode FROM clips WHERE id=?", b.clip);
    return { name: b.shot, status: c?.status || "unknown", done: c?.status === "completed", url: c?.status === "completed" && c.file ? `/clips/${c.id}` : null, provider: c?.provider || null, test: c?.mode === "test" };
  });
}
/** What the producer is doing right now, as a code: a picture being drawn, the shots rendering, or its own live line. */
function liveOf(r, shots) {
  if (r.status === "stopped" && r.stop === "video" && shots?.length) {
    const done = shots.filter((s) => s.done).length, p = shots.find((s) => s.provider)?.provider;
    return T(shots[0].test ? "live.renderingTest" : "live.rendering", { done, n: shots.length, provider: p === "higgsfield" ? "Higgsfield" : p === "openrouter" ? "OpenRouter" : "" });
  }
  if (r.status !== "running") return null;
  if (["pictures", "treatment"].includes(r.phase)) {
    const ps = prepOf(r), i = ps.findIndex((p) => !p.image_id && !p.error && p.job_id);
    if (i >= 0) return T("live.drawing", { n: i + 1, of: ps.length, name: ps[i].name });
  }
  const j = one("SELECT * FROM jobs WHERE kind='producer' AND status IN ('queued','running') AND json_extract(payload,'$.runId')=? ORDER BY created_at DESC LIMIT 1", r.id);
  return j ? liveCode(jobView(j).live) : null;
}
/** Money spent on this video so far: Claude's calls for the campaign while it was being made, and the shots bought
 * (their price, or the maximum held until it's known). The readings are within the voice allowance (credits, not dollars). */
function spentOf(r, a) {
  const end = r.status === "running" || (r.status === "stopped") ? new Date().toISOString() : r.updated_at;
  const claude = one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE activation_id=? AND at>=? AND at<=?", a.id, r.created_at, end).usd;
  let video = 0, held = false;
  for (const b of r.state.bought || []) {
    const c = one("SELECT mode, cost_usd, max_usd, ledger_id, approved_at FROM clips WHERE id=?", b.clip);
    if (!c || c.mode !== "real") continue;
    const led = c.ledger_id ? one("SELECT usd FROM costs WHERE id=?", c.ledger_id)?.usd : null;
    const usd = c.cost_usd ?? led ?? (c.approved_at ? c.max_usd : 0);
    if (c.cost_usd == null && usd) held = true;
    video += usd || 0;
  }
  return { usd: Math.round((claude + video) * 100) / 100, claude: Math.round(claude * 100) / 100, video: Math.round(video * 100) / 100, held, cap: capUsd(), used: Math.round(committed() * 100) / 100, ...filmMoney(r) }; // film: this film's cap and what it spent or holds (video and pictures); total: all films
}

/** Does the campaign's creator use the creator app (approved videos go to her)? */
const waitsOnHerApp = (a) => { const t = one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id); return !!(t && t.origin === "real" && t.email && !t.withdrawn_at); };
/** A creator who uses the creator app approves each script herself, and only her approval makes its video (the owner,
 * 2026-12-13: "nothing without her approval"). True while the approved version hasn't been approved by her. */
function waitsOnHer(a, s) {
  const t = one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  if (!(t && t.origin === "real" && t.email && !t.withdrawn_at)) return false;
  return !s.approved || !one("SELECT 1 FROM creator_answers WHERE activation_id=? AND kind='script' AND target=? AND version_id=? AND answer='approve'", a.id, s.conversation, s.approved.id);
}

/** The videos of a campaign, per approved script: its versions (each a run), a click waiting in line, and what can be done. */
export function videosOf(a, scripts, who) {
  return (scripts?.scripts || []).filter((s) => s.conversation && !s.rejected).map((s) => { // a rejected script has no video
    const runs = runsOf(a.id, s.conversation);
    const waiting = one("SELECT id, test, created_at FROM video_requests WHERE activation_id=? AND conversation_id=? AND run_id IS NULL ORDER BY created_at LIMIT 1", a.id, s.conversation);
    const latest = runs.at(-1);
    return { key: s.key, conversation: s.conversation, title: s.latest?.title || "", scriptApproved: s.approved, waitsOnHer: waitsOnHer(a, s), filmCap: presetOf(a.id, s.conversation)?.cap_usd ?? defaultFilmCap(),
      waiting: waiting ? { test: !!waiting.test, behind: busy(a.id) } : null,
      latest: latest ? videoView(latest, who, runs.length) : null, versions: runs.length };
  });
}

/** The campaign's state for the list and Review: what the videos need, or null when nothing has started. */
const convsOf = (aid) => new Set((JSON.parse(one("SELECT state FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", aid)?.state || "{}").picks || []).map((p) => p.conversation).filter(Boolean));
export function videoStage(a) {
  if (one("SELECT 1 FROM campaign_exports WHERE activation_id=?", a.id)) return { stage: "Done", detail: T("st.exported"), status: "done", task: null };
  const convs = convsOf(a.id);
  const runs = all("SELECT * FROM producer_runs WHERE activation_id=? AND status <> 'ended' ORDER BY created_at", a.id).map(runOf).filter((r) => convs.has(r.state.treatment_conv));
  const latestPer = new Map(); for (const r of runs) latestPer.set(r.state.treatment_conv || r.id, r);
  const L = [...latestPer.values()];
  const waiting = one("SELECT COUNT(*) n FROM video_requests WHERE activation_id=? AND run_id IS NULL", a.id).n;
  if (!L.length && !waiting) return null;
  const toCheck = L.filter((r) => exportOf(r) && !(answerOf(r.id)?.export_id === exportOf(r).id)).length;
  const stuck = L.filter((r) => stopOf(r)).length;
  const making = L.filter((r) => r.status === "running" || (r.status === "stopped" && r.stop === "video")).length + waiting;
  const approved = L.filter((r) => exportOf(r) && answerOf(r.id)?.export_id === exportOf(r).id).length;
  if (stuck) return { stage: "Videos", detail: T("st.videoStopped"), status: "review", task: T("task.video") };
  if (toCheck) return { stage: "Videos", detail: T("st.videosToCheck", { n: toCheck }), status: "review", task: T("task.checkVideos", { n: toCheck }) };
  if (making) return { stage: "Videos", detail: T("st.videoMaking"), status: "making", task: null };
  if (approved) return { stage: "Export", detail: T("st.videosApproved", { n: approved }), status: "review", task: T("task.export") };
  return { stage: "Videos", detail: T("st.videoMaking"), status: "making", task: null };
}

const runIn = (a, id) => {
  const r = one("SELECT * FROM producer_runs WHERE id=? AND activation_id=?", id, a.id);
  if (!r) throw E(404, "err.noVideo", {}, "That isn't one of this campaign's videos.");
  return runOf(r);
};

/** 5.02 / 5.07: one video with its film, checks, the lines as heard, and its versions. */
function videoDetail(a, r, who) {
  const runs = runsOf(a.id, r.state.treatment_conv);
  const n = runs.findIndex((x) => x.id === r.id) + 1;
  const t = r.state.treatment_id ? one("SELECT id, text FROM treatments WHERE id=?", r.state.treatment_id) : null;
  const laid = Object.values(r.state.onmouth || {}).flatMap((x) => x?.lines || []);
  const lines = (r.state.listen?.lines || []).map((L) => {
    const pk = r.state.picks?.[L.line], card = (r.state.listen?.cards || []).find((c) => c.line === L.line), om = laid.find((x) => x.line === L.line);
    return { who: L.who, line: L.line, verdict: L.verdict, heard: L.heard || null, reread: !!pk?.video, likeness: pk?.likeness != null ? Math.round(pk.likeness * 100) : null,
      character: !!card?.character, voice: card?.character ? r.state.cast?.[L.who]?.voice_name || null : null, // a character who isn't a talent: the library voice Nodd picked
      laid: om?.kind || null, noMouth: !!(om?.unheard && om.kind === "no mouth found"), unheard: !!om?.unheard }; // where its reading went; a line not heard and on no mouth is flagged
  });
  const pictures = prepOf(r).filter((p) => p.image_id).map((p) => ({ name: p.name, url: `/media/${p.image_id}` }));
  return { ...videoView(r, who, n), conversation: r.state.treatment_conv, script: t ? { id: t.id, text: t.text } : null, lines,
    critic: criticView(r.id, exportOf(r)?.id || null), // the critic's rounds before the card, the film's review, the ★
    pictures, shots: shotsOf(r), spent: spentOf(r, a), redoOf: r.options.redo_voices ? r.options.redo_of || null : null,
    canRedoVoices: !!(r.state.film_id && r.phase === "done" && exportOf(r) && !busy(a.id)),
    versions: runs.map((x, i) => ({ id: x.id, n: i + 1, test: !!x.options.test, ready: !!exportOf(x), at: x.created_at })) };
}

/** The export page (5.08, 5.09): every approved video, and what was downloaded. */
function exportView(a, scripts) {
  const list = (scripts?.scripts || []).filter((s) => s.conversation).flatMap((s) => {
    const runs = runsOf(a.id, s.conversation);
    const r = [...runs].reverse().find((x) => exportOf(x) && answerOf(x.id)?.export_id === exportOf(x).id);
    return r ? [{ key: s.key, title: s.latest?.title || "", run: r.id, n: runs.indexOf(r) + 1, test: !!r.options.test, film: exportOf(r) }] : [];
  });
  const done = one("SELECT * FROM campaign_exports WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  return { videos: list, done: done ? { at: done.created_at, exports: JSON.parse(done.exports) } : null, log: done ? auditOf(a) : [] };
}
/** 5.09: every step that counts, in order: scripts approved, videos made (bought or test), lines re-read, checks, approvals, the export. */
function auditOf(a) {
  const out = [];
  for (const x of all("SELECT * FROM script_answers WHERE activation_id=? ORDER BY created_at", a.id)) out.push({ at: x.created_at, ...T("log.scriptApproved", { v: one("SELECT version FROM treatments WHERE id=?", x.treatment_id)?.version }) });
  for (const r of all("SELECT * FROM producer_runs WHERE activation_id=? ORDER BY created_at", a.id).map(runOf)) {
    out.push({ at: r.created_at, ...T(r.options.test ? "log.testVideo" : "log.videoStarted") });
    for (const s of all("SELECT * FROM producer_steps WHERE run_id=? AND ((step='video' AND action IN ('bought','test','failed')) OR (step='voice' AND action='chosen') OR (step='done')) ORDER BY at, rowid", r.id))
      out.push({ at: s.at, ...T(`log.${s.step}.${s.action.replace(/\s+/g, "_")}`) });
  }
  for (const x of all("SELECT * FROM video_answers WHERE activation_id=? ORDER BY created_at", a.id)) out.push({ at: x.created_at, ...T("log.videoApproved") });
  for (const x of all("SELECT * FROM campaign_exports WHERE activation_id=? ORDER BY created_at", a.id)) out.push({ at: x.created_at, ...T("log.exported", { n: JSON.parse(x.exports).length }) });
  return out.sort((p, q) => p.at.localeCompare(q.at));
}

/** /campaigns/:id/videos… (also …/videos/:id/redo-voices: the quote, then the click) and the script's "Make the video". Returns undefined when the path isn't the videos'. */
export function videosApi(a, M, rest, body, ctx, fromCreator = false) { // fromCreator: only server/creator.js (her approval), never a request body
  if (!/^\/(scripts\/[\w-]+\/video(\/cap)?|export|shelf|videos\/[\w-]+(\/[\w-]+)?)$/.test(rest)) return undefined;
  const { scripts, who, by } = ctx();
  let mc = rest.match(/^\/scripts\/([\w-]+)\/video\/cap$/);
  if (mc && M === "PUT") { // the cap of this script's next video, set before it starts (the agency's click, or the creator's approval, uses it)
    const s = scripts?.scripts.find((x) => x.conversation === mc[1]);
    if (!s) throw E(404, "err.noScript", {}, "That isn't one of this campaign's scripts.");
    return setPreset(a.id, s.conversation, body?.usd, by);
  }
  if (mc) return undefined;
  mc = rest.match(/^\/videos\/([\w-]+)\/cap$/);
  if (mc && M === "PUT") { runIn(a, mc[1]); setFilmCap(mc[1], body?.usd, by); return videoDetail(a, runOf(one("SELECT * FROM producer_runs WHERE id=?", mc[1])), who); } // never starts anything
  let m = rest.match(/^\/scripts\/([\w-]+)\/video$/);
  if (m && M === "POST") { // "Make the video" (or a test video) on an approved script
    const s = scripts?.scripts.find((x) => x.conversation === m[1]);
    if (!s) throw E(404, "err.noScript", {}, "That isn't one of this campaign's scripts.");
    if (!s.approved) throw E(409, "err.approveFirst", {}, "Approve the script first.");
    if (!fromCreator && waitsOnHer(a, s)) throw E(409, "err.waitsOnHer", {}, "This video is made when the creator approves the script in the creator app.");
    if (!one("SELECT 1 FROM activation_talents WHERE activation_id=?", a.id)) throw E(409, "err.pickFirst", {}, "Pick a creator first.");
    if (one("SELECT 1 FROM video_requests WHERE activation_id=? AND conversation_id=? AND run_id IS NULL", a.id, s.conversation)) throw E(409, "err.videoWaiting", {}, "This video is already waiting its turn.");
    const open = runsOf(a.id, s.conversation).find((r) => ["running", "stopped", "paused", "failed"].includes(r.status) && r.phase !== "done");
    if (open) throw E(409, "err.videoOpen", {}, "This script's video isn't finished; go on with it or end it first.");
    if (!fromCreator && body?.cap_usd != null && !body?.test) setPreset(a.id, s.conversation, body.cap_usd, by); // the cap typed next to the button
    insert("video_requests", { id: newId("vrq"), activation_id: a.id, conversation_id: s.conversation, treatment_id: s.approved.id, test: body?.test ? 1 : 0, by: fromCreator ? "creator" : null, created_at: now() });
    startNext(a.id);
    return { ok: true };
  }
  if (M === "GET" && rest === "/export") return exportView(a, scripts);
  if (M === "GET" && rest === "/shelf") return shelf(); // the owner's ★ and ✗ films, across campaigns
  if (M === "POST" && rest === "/export") { // 5.08: the agency's pick; the files are the exports themselves (write-once, hashed)
    const ok = new Set(exportView(a, scripts).videos.map((v) => v.film.id));
    const ids = [...new Set((body?.exports || []).map(String))];
    if (!ids.length || ids.some((id) => !ok.has(id))) throw E(400, "err.pickVideos", {}, "Pick approved videos to export.");
    insert("campaign_exports", { id: newId("cex"), activation_id: a.id, exports: JSON.stringify(ids), created_at: now() });
    return exportView(a, scripts);
  }
  m = rest.match(/^\/videos\/([\w-]+)(?:\/(approve|go-on|answer|end|mark|review|redo-voices))?$/);
  if (!m) return undefined;
  const r = runIn(a, m[1]);
  if (M === "GET" && !m[2]) return videoDetail(a, r, who);
  if (m[2] === "redo-voices") { // the quote (GET), then the click with its code (POST): a new version, no video bought
    if (r.phase !== "done" || !exportOf(r)) throw E(409, "err.redoFinished", {}, "Only a finished video's voices can be redone.");
    if (M === "GET") return redoQuote(r.id);
    if (M === "POST") return redoVoices(r.id, { code: body?.code, by: "the agency" }).then((x) => ({ ...videoDetail(a, runOf(one("SELECT * FROM producer_runs WHERE id=?", x.run)), who), started: x.run }));
  }
  if (M !== "POST") return undefined;
  if (m[2] === "mark" || m[2] === "review") { // ★ / ✗ with one line on why; the review run again by hand (free, then the critic)
    const x = exportOf(r);
    if (!x) throw E(409, "err.noFilm", {}, "That film isn't this video's latest.");
    if (m[2] === "mark") markFilm(x.id, { mark: body?.mark, line: body?.line }); else startReview(x.id, r.id);
  } else if (m[2] === "approve") {
    const x = exportOf(r);
    if (!x || String(body?.export_id) !== x.id) throw E(409, "err.noFilm", {}, "That film isn't this video's latest.");
    insert("video_answers", { id: newId("van"), activation_id: a.id, run_id: r.id, export_id: x.id, created_at: now() });
    if (waitsOnHerApp(a)) notifyEvents.videoSent(a.id, r, x.id, runsOf(a.id, r.state.treatment_conv).findIndex((y) => y.id === r.id) + 1); // sent to her: a push
  } else if (m[2] === "end") { // the agency gives up on this version; another click can make a new one
    const st = stopOf(r);
    if (!st || st.ended) throw E(409, "err.videoWorking", {}, "This video is still being made.");
    update("producer_runs", r.id, { status: "ended", updated_at: now() });
    insert("producer_steps", { id: newId("pst"), run_id: r.id, at: now(), step: r.phase, action: "ended", why: "The agency ended this video.", detail: null });
    startNext(a.id);
  } else {
    if (m[2] === "go-on" && r.status === "failed" && busy(a.id)) throw E(409, "err.videoBusy", {}, "Another video of this campaign is being made; go on when it has finished.");
    if (m[2] === "go-on") goOn(r.id); else answerRun(r.id, body?.text); // the producer's own steps, as its routes do them
  } // go-on and answer: the producer's own routes do it
  return videoDetail(a, runOf(one("SELECT * FROM producer_runs WHERE id=?", r.id)), who);
}
