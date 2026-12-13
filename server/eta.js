// How far along long work is, and about how long is left (4.03 scripts being written, 5.01 a video being made).
// Estimated from the step count and how long the same steps took in past runs (jobs and script runs for the scripts,
// producer_steps for a video), never from a fixed timer; with no past runs, a rough default per step. Time waiting on
// the agency (a question, a stop) isn't counted as a step's time. The live line the pipeline writes (setLive) is turned
// into a code the app puts in words; lines it doesn't know aren't shown (they're English and often a tool's own log).
import { all, one } from "./db.js";
import { T } from "./i18n.js";

const ms = (s) => (s ? Date.parse(s) : NaN);
const median = (xs) => { const v = xs.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

/** est: seconds per step; at: the current step; inStep: seconds spent in it (excluding waits); floor: a known share done of it. */
export function progressOf(est, at, inStep, startedAt, floor = 0) {
  const total = est.reduce((a, b) => a + b, 0) || 1;
  const cur = est[at] || 0;
  const share = Math.max(floor, cur ? Math.min(inStep / cur, 0.95) : 0); // never claims a step is done before its event arrives
  const done = est.slice(0, at).reduce((a, b) => a + b, 0) + share * cur;
  const left = Math.max(cur * (1 - share), Math.min(15, cur * 0.1)) + est.slice(at + 1).reduce((a, b) => a + b, 0);
  return { started_at: startedAt, pct: Math.max(1, Math.min(99, Math.round((done / total) * 100))), eta_s: Math.round(left), step_eta_s: Math.round(Math.max(0, cur - inStep)), est: est.map(Math.round), from_past: null };
}

// ---------- the three scripts: beginnings → the three kept → the scripts written ----------
const SCRIPT_DEFAULTS = [45, 30, 150];
function scriptMarks(r) {
  const S = JSON.parse(r.state || "{}");
  const t0 = ms(r.created_at);
  const bj = (S.beginnings?.jobs || []).map((id) => one("SELECT status, finished_at FROM jobs WHERE id=?", id)).filter(Boolean);
  const t1 = S.beginnings?.reused ? t0 : bj.length && bj.every((j) => j.status === "done") ? Math.max(...bj.map((j) => ms(j.finished_at))) : NaN;
  const convs = (S.picks || []).map((p) => p.conversation && one("SELECT created_at, status FROM conversations WHERE id=?", p.conversation)).filter(Boolean);
  const t2 = convs.length ? Math.min(...convs.map((c) => ms(c.created_at))) : NaN;
  return { S, t0, t1, t2, convs };
}
let scriptCache = { at: 0, est: null, n: 0 };
function scriptEstimates() {
  if (Date.now() - scriptCache.at < 60_000 && scriptCache.est) return scriptCache;
  const past = all("SELECT * FROM script_runs WHERE status='ready' ORDER BY created_at DESC LIMIT 12").map((r) => {
    const m = scriptMarks(r);
    return [m.t1 - m.t0, m.t2 - m.t1, ms(r.updated_at) - m.t2].map((x) => x / 1000);
  }).filter((d) => d.every((x) => Number.isFinite(x) && x >= 0 && x < 3 * 3600));
  const est = SCRIPT_DEFAULTS.map((def, i) => median(past.map((d) => d[i])) ?? def);
  scriptCache = { at: Date.now(), est, n: past.length };
  return scriptCache;
}
/** A three-scripts run while it's running: the share done, about how long is left, and since when. */
export function scriptsProgress(r) {
  if (r.status !== "running") return null;
  const { S, t0, t1, t2, convs } = scriptMarks(r), now = Date.now();
  const { est, n } = scriptEstimates();
  let at, since, floor = 0;
  if (S.picks && convs.length) { at = 2; since = t2; floor = convs.filter((c) => c.status !== "running").length / Math.max(3, convs.length); }
  else if (Number.isFinite(t1)) { at = 1; since = t1; }
  else { at = 0; since = t0; }
  return { ...progressOf(est, at, (now - since) / 1000, r.created_at, floor), from_past: n };
}

// ---------- a video: pictures → shots → the video → the voice → the edit ----------
const VIDEO_DEFAULTS = { real: [110, 200, 260, 100, 70], test: [60, 120, 30, 60, 60] };
const STEP_OF = { start: 0, treatment: 0, "decide:treatment": 0, pictures: 0, "decide:pictures": 0, "set pictures": 0, storyboard: 0,
  director: 1, "decide:director": 1, video: 2, price: 2, "price card": 2, listen: 3, listening: 3, voice: 3, fix: 3, edit: 4, "final edit": 4, done: 5 };
const WAIT = new Set(["asks you", "stopped", "failed", "ended"]), GO = new Set(["you answered", "goes on", "go on", "again"]);
/** Seconds of work per step for one run, from its producer_steps (time waiting on the agency left out). */
function videoDurations(run, untilMs = null) {
  const dur = [0, 0, 0, 0, 0, 0];
  let cur = 0, prev = ms(run.created_at), waiting = false;
  for (const s of all("SELECT at, step, action FROM producer_steps WHERE run_id=? ORDER BY at, rowid", run.id)) {
    const t = ms(s.at);
    if (!waiting) dur[cur] += (t - prev) / 1000;
    if (s.step in STEP_OF) cur = Math.max(cur, STEP_OF[s.step]);
    if (WAIT.has(s.action)) waiting = true; else if (GO.has(s.action) || !waiting) waiting = false;
    prev = t;
  }
  if (untilMs && !waiting) dur[cur] += (untilMs - prev) / 1000;
  return { dur, cur, waiting };
}
let videoCache = { at: 0 };
function videoEstimates(test) {
  const k = test ? "test" : "real";
  if (Date.now() - videoCache.at < 60_000 && videoCache[k]) return videoCache[k];
  const past = all("SELECT id, created_at, options FROM producer_runs WHERE status='done' ORDER BY created_at DESC LIMIT 20")
    .filter((r) => !!JSON.parse(r.options || "{}").test === !!test).slice(0, 10).map((r) => videoDurations(r).dur);
  const est = VIDEO_DEFAULTS[k].map((def, i) => median(past.map((d) => d[i]).filter((x) => x > 0)) ?? def);
  videoCache = { ...videoCache, at: Date.now(), [k]: { est, n: past.length } };
  return videoCache[k];
}
/** A video while it's being made (running, or rendering at the provider): share done, time left, since when. */
export function videoProgress(run, at, floor = 0) {
  if (!(run.status === "running" || (run.status === "stopped" && run.stop === "video"))) return null;
  const { est, n } = videoEstimates(!!run.options?.test);
  const { dur } = videoDurations(run, Date.now());
  return { ...progressOf(est, Math.min(at, 4), dur[Math.min(at, 4)], run.created_at, floor), from_past: n };
}

// ---------- the live line, as a code ----------
const LIVE = [
  [/^three calls are writing beginnings/, () => T("live.beginnings")],
  [/^choosing the three to make/, () => T("live.choosing")],
  [/^the author is writing (\d+) of the 3 scripts/, (m) => T("live.writingN", { n: Number(m[1]) })],
  [/^the producer looks at/, () => T("live.producer")],
  [/^the author is writing/, () => T("live.author")],
  [/^the picture preparer is working/, () => T("live.preparer")],
  [/^the director is writing/, () => T("live.director")],
  [/^the edit is being made/, () => T("live.edit")],
  [/^the export is rendering/, () => T("live.export")],
  [/^listening to the readings of «(.+)»/, (m) => T("live.listenReadings", { line: m[1] })],
  [/^listening to “(.+)”/, (m) => T("live.listen", { shot: m[1] })],
  [/^the readings are being made/, () => T("live.readings")],
  [/^laying the reading on “(.+)”/, (m) => T("live.laying", { shot: m[1] })],
];
export function liveCode(line) {
  if (typeof line !== "string") return null;
  for (const [re, f] of LIVE) { const m = line.match(re); if (m) return f(m); }
  return null;
}
