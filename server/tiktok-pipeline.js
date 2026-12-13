// Reading a new creator from TikTok: the colleague's CreatorIntel Pipeline A (`creatorintel run-creator`), run by Nodd for a
// handle the TikTok package doesn't have yet, only after the agency's click on its quote ("Read from TikTok · at most $5").
// It costs real money on the colleague's own keys (Apify scrape, OpenAI whisper-1 transcription, Gemini clip analysis and
// profile), so:
// - it is started once per click and never again by itself (a job resumed after a restart doesn't start it again);
// - the maximum is held in the costs ledger before it starts, and replaced by the pipeline's own cost (its `runs` table,
//   est_cost_usd) once it ends cleanly; an unclear end keeps the maximum ("unclear = bought");
// - the maximum is kept by Nodd: Apify has its own hard cap (--max-charge), and once the posts are in Nodd adds up their
//   length and stops the run if reading them all would pass the maximum; while clips are analysed it adds up what each cost.
// The pipeline runs with the colleague's project and its own .env (keys and DB): Nodd passes it no keys of its own and
// never reads that .env. It reads public data only and strips bios/avatars itself; Nodd doesn't enrich it.
// NODD_FAKE_CREATORINTEL=1 (the smoke test) simulates the steps, buys nothing and puts a made-up profile in a fake package.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { db, insert, newId, now, one, run } from "./db.js";
import { DATA } from "./env.js";
import { T } from "./i18n.js";

/** The quote. Measured on the colleague's runs (README §7 and @selly): 50 posts cost $1.20–2.00 and took 20–60 min. */
export const PIPE = { clips: 50, low: 1.2, high: 2.0, max: 5, minutes: [20, 60], apifyCap: 0.5, workers: 4, timeoutMin: 120,
  usdPerClipSecond: 0.0005, // whisper-1 $0.006/min + Gemini ~$0.0004/s of clip (selly: $1.29 for 3141 s), rounded up
  profileReserve: 0.3, clipFloor: 0.05, minClips: 8, listTimeoutMin: 6 }; // the profile is ~$0.10–0.14 on Gemini; a clip in flight at least 5 cents

const DIR = () => process.env.CREATORINTEL_DIR || path.join(os.homedir(), "imports", "hackstage_influencer_scrapper");
export const fakePipeline = () => process.env.NODD_FAKE_CREATORINTEL === "1";
const BIN = () => path.join(DIR(), ".venv", "bin", "creatorintel");
export const pipelineReady = () => fakePipeline() || fs.existsSync(BIN());
export const quoteOf = (handle) => ({ handle, clips: PIPE.clips, low: PIPE.low, high: PIPE.high, max: PIPE.max, minutes: PIPE.minutes, ready: pipelineReady() });

db.exec(`CREATE TABLE IF NOT EXISTS tiktok_pipeline_runs(  -- one paid reading of a creator's TikTok, started by the agency's click
  job_id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, handle TEXT NOT NULL, max_usd REAL NOT NULL, cost_id TEXT, pid INTEGER,
  started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, usd REAL, note TEXT, steps TEXT)`);
export const pipelineOf = (jobId) => one("SELECT * FROM tiktok_pipeline_runs WHERE job_id=?", jobId);

/** The fake package (smoke test): handles the fake run has "read", with a made-up profile. */
export const fakePackage = new Map();
function fakeProfile(h) {
  return { creator_id: `fake_${h}`, username: h, display_name: h, verified: false, fans: 1200, hearts: 34000, video_count: 5, captured_on: now().slice(0, 10),
    content_md: `# Style profile (test, made up)\n\n- Opens with a question to camera.`, content_sha: "fake", n_clips: 5,
    sample: { median_views_non_pinned: 900, median_engagement_rate: 0.07 }, topics: [{ value: "comedy", share: 1, n_clips: 5 }],
    stats: { sample: { n_clips: 5, date_from: "2026-11-01", date_to: "2026-12-01" }, topics: [{ value: "comedy", share: 1, n_clips: 5 }] },
    synthesis: { hook_patterns: [{ claim: "Opens with a question to camera.", strength: "moderate", evidence: ["1@00:00.5"] }] }, phrases: [], generated_at: now() };
}
const fakeRuns = new Map(); // handle -> runs rows of the fake run

const ledger = (row, usd, note) => run("UPDATE costs SET usd=?, purpose=?, note=? WHERE id=?", usd,
  `TikTok reading @${row.handle} (CreatorIntel: Apify, whisper-1, Gemini)`, note, row.cost_id);

/** Runs the pipeline for a handle (once), showing steps; returns { usd } when the package should now have the profile.
 *  runsSince(handle, iso) reads the package's `runs` rows of this run (injected: tiktok.js owns the package queries). */
export async function runPipeline({ job, talentId, handle, max, show, runsSince }) {
  const h = handle.toLowerCase();
  const prev = pipelineOf(job.id);
  if (prev) return resumed(prev, show, runsSince);
  // the maximum is held in the ledger before anything is sent
  const costId = newId("cost");
  insert("costs", { id: costId, at: now(), provider: "creatorintel", model: "Pipeline A", purpose: `TikTok reading @${h} (held at its maximum until the real price is known)`,
    talent_id: talentId, job_id: job.id, usd: max, note: fakePipeline() ? "test run: nothing was bought" : null });
  const started = now();
  run("INSERT INTO tiktok_pipeline_runs(job_id, talent_id, handle, max_usd, cost_id, started_at, status) VALUES(?,?,?,?,?,?,'running')", job.id, talentId, h, max, costId, started);
  const row = pipelineOf(job.id);
  const out = fakePipeline() ? await fakeRun(row, show) : await realRun(row, show);
  return settle(row, out, runsSince);
}

/** After the run: the pipeline's own costs when it ended cleanly; the maximum when it's unclear. Throws on failure. */
async function settle(row, out, runsSince) {
  let rows = null;
  try { rows = await runsSince(row.handle, row.started_at); } catch (e) { out.why ||= e.message; }
  const sum = Math.round(((rows || []).reduce((s, r) => s + Number(r.usd || 0), 0) + Number(row.pre_usd || 0)) * 10000) / 10000; // + the list read first (not in runs)
  const clean = out.ok && rows && rows.length && rows.every((r) => r.status === "ok");
  const nothing = !out.ok && !out.killed && rows && !rows.length; // the run stopped before its first paid step: only the list (if any) was bought // stopped before the first paid step (e.g. Gemini refused the preflight)
  const tag = fakePipeline() ? " (test run: nothing was bought)" : "";
  if (clean) { done(row, "done", sum, `from CreatorIntel runs: ${rows.map((r) => `${r.step} $${Number(r.usd).toFixed(4)}`).join(", ")}${tag}`); return { usd: sum }; }
  if (nothing) { const pre = Number(row.pre_usd || 0); done(row, "failed", pre, `${pre ? `only the list of videos was bought ($${pre.toFixed(2)})` : "nothing was bought"}: ${String(out.why || "").slice(0, 300)}${tag}`); throw new Error(`Reading @${row.handle} from TikTok stopped before its paid steps${pre ? ` (only the list of videos, $${pre.toFixed(2)}, was bought)` : ""}: ${out.why || "the pipeline failed"}.`); }
  if (out.capped && rows) { // the owner (2026-12-13): a run Nodd stopped itself is settled from what it spent, plus the clips that were in flight
    const counted = Math.max(sum, Number(out.spent || 0)), allow = PIPE.workers * Number(out.perClip || PIPE.clipFloor);
    const usd = Math.min(row.max_usd, Math.round((counted + allow) * 10000) / 10000);
    done(row, "stopped", usd, `stopped by Nodd: $${counted.toFixed(2)} spent (runs $${sum.toFixed(2)}, clips read so far) + $${allow.toFixed(2)} for ${PIPE.workers} clips in flight: ${String(out.why || "").slice(0, 300)}${tag}`);
    throw new Error(`Reading @${row.handle} was stopped to stay within $${row.max_usd.toFixed(2)}: ${out.why}. Counted as $${usd.toFixed(2)}: what it spent, plus the clips that were being read.`);
  }
  done(row, out.capped ? "stopped" : "unclear", row.max_usd, `counted at the maximum (outcome unclear); runs so far say $${sum.toFixed(2)}: ${String(out.why || "").slice(0, 300)}${tag}`);
  throw new Error(out.capped
    ? `Reading @${row.handle} was stopped to stay within $${row.max_usd.toFixed(2)}: ${out.why}. It's counted as $${row.max_usd.toFixed(2)} spent (the maximum) until the real price is checked.`
    : `Reading @${row.handle} from TikTok didn't finish cleanly (${out.why || "the pipeline failed"}). It's counted as $${row.max_usd.toFixed(2)} spent (the maximum), since what was bought isn't clear.`);
}
function done(row, status, usd, note) {
  ledger(row, usd, note);
  run("UPDATE tiktok_pipeline_runs SET status=?, usd=?, note=?, finished_at=?, pid=NULL WHERE job_id=?", status, usd, note, now(), row.job_id);
}

/** A job resumed after a restart: never started again. A leftover process is stopped; the outcome is read from the package. */
async function resumed(row, show, runsSince) {
  if (row.status === "done") return { usd: row.usd }; // the pipeline had finished; only Nodd's own steps are left
  if (row.status !== "running") throw new Error(row.note || "This reading already ended.");
  const left = row.pid && alive(row.pid);
  if (left) { try { process.kill(-row.pid, "SIGKILL"); } catch { /* gone */ } }
  show([{ ...T("add.pResumed"), state: "now" }]);
  // it may have finished before the restart: every step ok, the profile among them
  let rows = []; try { rows = await runsSince(row.handle, row.started_at); } catch { /* settle() says so */ }
  const finished = !left && rows.some((r) => r.step === "style_profile") && rows.every((r) => r.status === "ok");
  return settle(row, finished ? { ok: true } : { ok: false, killed: true, why: "Nodd restarted while it was running; it wasn't started again" }, runsSince);
}
const alive = (pid) => { try { process.kill(pid, 0); return /creatorintel/.test(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8")); } catch { return false; } };

/** Steps from what the run has said so far. */
function stepsOf(st, max) {
  const scrape = T(st.scraped ? "add.pScraped" : "add.pScrape", { clips: PIPE.clips, n: st.m ?? 0 });
  const analyse = T("add.pAnalyse", { n: st.n, m: st.m ?? "…" });
  const profile = T("add.pProfile");
  const spend = T("add.pSpend", { usd: st.spent.toFixed(2), max: max.toFixed(2) });
  const s = [];
  s.push({ ...scrape, state: st.scraped ? "done" : "now" });
  s.push({ ...analyse, state: st.analysed ? "done" : st.scraped ? "now" : "todo" });
  s.push({ ...profile, state: st.profiled ? "done" : st.analysed ? "now" : "todo" });
  s.push({ ...spend, state: "info" });
  return s;
}

async function fakeRun(row, show) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const st = { scraped: false, analysed: false, profiled: false, n: 0, m: null, spent: 0 };
  const fail = row.handle.startsWith("fake_fail");
  show(stepsOf(st, row.max_usd)); await sleep(200);
  st.scraped = true; st.m = 5; st.spent = 0.25; show(stepsOf(st, row.max_usd));
  fakeRuns.set(row.handle, [{ step: "scrape", status: "ok", usd: 0.25 }]);
  for (let i = 1; i <= 5; i++) { await sleep(80); st.n = i; st.spent += 0.15; show(stepsOf(st, row.max_usd)); if (fail && i === 3) break; }
  if (fail) { fakeRuns.get(row.handle).push({ step: "analyze_clips", status: "running", usd: 0 }); return { ok: false, why: "the test run crashed" }; }
  st.analysed = true; show(stepsOf(st, row.max_usd)); await sleep(100);
  st.profiled = true; show(stepsOf(st, row.max_usd));
  fakeRuns.get(row.handle).push({ step: "analyze_clips", status: "ok", usd: 0.75 }, { step: "style_profile", status: "ok", usd: 0.11 });
  fakePackage.set(row.handle, fakeProfile(row.handle));
  return { ok: true };
}
export const fakeRunsSince = (h) => fakeRuns.get(h) || [];

/** The real run: `creatorintel run-creator <handle> --clips 50 --max-charge 0.5 --workers 4 --yes`, in the colleague's
 *  project, with a clean environment (its own .env gives the keys and the DB). Output goes to a log file (chmod 600). */
async function realRun(row, show) {
  const dir = path.join(DATA, "creatorintel"); fs.mkdirSync(dir, { recursive: true });
  const logPath = path.join(dir, `${row.job_id}.log`);
  const fd = fs.openSync(logPath, "a", 0o600);
  const env = { PATH: process.env.PATH || "/usr/bin:/bin", HOME: os.homedir(), LANG: "C.UTF-8", PYTHONUNBUFFERED: "1", COLUMNS: "220", TERM: "dumb", NO_COLOR: "1",
    // the package Nodd reads (CREATORINTEL_URL): the run writes where Nodd reads; the colleague's .env has the dump's old password
    ...(/^postgres(ql)?:\/\//.test(process.env.CREATORINTEL_URL || "") ? { DATABASE_URL: process.env.CREATORINTEL_URL } : {}) };
  // the owner (2026-12-13, "a"): first read the list of their latest videos (metadata only, no download, a few cents of
  // Apify), then read only as many of the latest as fit in the maximum; long-video creators get a profile from fewer clips
  const fit = latestRun(path.join(DIR(), "data", "raw", row.handle)) ? null : await listFirst(row, env, logPath);
  if (fit && fit.clips < PIPE.minClips) return { ok: false, why: `only ${fit.clips} of their latest videos fit in $${row.max_usd.toFixed(2)} (they're long: ${Math.round(fit.seconds / 60)} min in the latest ${PIPE.clips}); a profile needs at least ${PIPE.minClips}` };
  const clips = fit ? fit.clips : PIPE.clips;
  if (fit) run("UPDATE tiktok_pipeline_runs SET note=? WHERE job_id=?", `reading the latest ${clips} of ${fit.listed} (they fit in $${row.max_usd.toFixed(2)})`, row.job_id);
  const args = ["run-creator", row.handle, "--clips", String(clips), "--max-charge", String(PIPE.apifyCap), "--workers", String(PIPE.workers), "--yes"];
  let ch;
  try { ch = spawn(BIN(), args, { cwd: DIR(), env, stdio: ["ignore", fd, fd], detached: true }); }
  finally { fs.closeSync(fd); }
  const pid = ch.pid;
  run("UPDATE tiktok_pipeline_runs SET pid=? WHERE job_id=?", pid ?? null, row.job_id);
  const exited = new Promise((resolve) => { ch.on("exit", (code, sig) => resolve({ code, sig })); ch.on("error", (e) => resolve({ code: -1, sig: null, err: e.message })); });
  const st = { scraped: false, analysed: false, profiled: false, n: 0, m: null, spent: 0 };
  const t0 = Date.now(), manifest = path.join(DIR(), "data", "derived", row.handle, "manifest.json"), rawDir = path.join(DIR(), "data", "raw", row.handle);
  const before = readJSON(manifest) || {}; // a manifest from an earlier run of this handle: only what changes now is counted
  let killedFor = null, apify = 0, checkedLength = false;
  const stop = (why) => { if (killedFor) return; killedFor = why; try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } };
  const tick = () => {
    const log = readText(logPath);
    const a = log.match(/Apify run \S+: \$([\d.]+), (\d+) clips/);
    const reuse = /: reuse profile_run/.test(log);
    if (a || reuse) { st.scraped = true; apify = a ? Number(a[1]) : 0; }
    const toDo = log.match(/(\d+) clips to analyze/);
    const man = readJSON(manifest) || {};
    const fresh = Object.entries(man).filter(([k, v]) => JSON.stringify(before[k]) !== JSON.stringify(v)).map(([, v]) => v);
    const clipUsd = fresh.reduce((s, v) => s + Number(v.cost_openai_usd || 0) + Number(v.cost_gemini_usd || 0) + (v.status === "error" ? 0.02 : 0), 0);
    const perClip = Math.max(PIPE.clipFloor, ...fresh.map((v) => Number(v.cost_openai_usd || 0) + Number(v.cost_gemini_usd || 0)));
    st.n = fresh.length; st.perClip = perClip;
    if (st.scraped) st.m = clipCount(rawDir) ?? (a ? Number(a[2]) : toDo ? Number(toDo[1]) : null);
    st.analysed = /^pipeline: \d+ ok/m.test(log); st.profiled = /^profile → /m.test(log);
    const scrapeUsd = st.scraped ? apify : (/new Apify run/.test(log) ? PIPE.apifyCap : 0);
    st.spent = Number(row.pre_usd || 0) + scrapeUsd + clipUsd;
    // the maximum: once the posts are in, what reading them all would cost; then, as they're read, what they cost
    if (st.scraped && !checkedLength) {
      const secs = clipSeconds(rawDir);
      if (secs != null) {
        checkedLength = true;
        const projected = Number(row.pre_usd || 0) + scrapeUsd + secs * PIPE.usdPerClipSecond + PIPE.profileReserve;
        if (projected > row.max_usd) stop(`their ${st.m ?? "?"} videos last ${Math.round(secs / 60)} min in all; reading them would cost about $${projected.toFixed(2)}`);
      }
    }
    if (!st.analysed && st.spent + PIPE.workers * perClip + PIPE.profileReserve > row.max_usd) stop(`$${st.spent.toFixed(2)} spent with ${st.n} of ${st.m ?? "?"} videos read`);
    if (Date.now() - t0 > PIPE.timeoutMin * 60000) stop(`still running after ${PIPE.timeoutMin} min`);
    show(stepsOf(st, row.max_usd));
  };
  const timer = setInterval(() => { try { tick(); } catch (e) { console.error(`TikTok reading @${row.handle}: ${e.message}`); } }, 3000);
  tick();
  const ex = await exited;
  clearInterval(timer);
  try { tick(); } catch { /* the log is gone */ }
  if (killedFor) return { ok: false, killed: true, capped: !/still running/.test(killedFor), why: killedFor, spent: st.spent, perClip: st.perClip ?? PIPE.clipFloor };
  if (ex.code === 0) return { ok: true };
  const tail = readText(logPath).trim().split("\n").filter((l) => !/key|token|secret|password|postgres(ql)?:\/\//i.test(l)).slice(-1)[0] || "";
  return { ok: false, why: ex.err || `the pipeline stopped (exit ${ex.code ?? ex.sig})${tail ? `: ${tail.slice(0, 200)}` : ""}` };
}
/** The list of their latest videos, metadata only (`creatorintel scrape <h> --results 50`), and how many of the latest fit:
 *  the list's cost + the download cap + their seconds at the per-second rate + the profile, within the maximum. */
async function listFirst(row, env, logPath) {
  const fd = fs.openSync(logPath, "a", 0o600);
  const ch = spawn(BIN(), ["scrape", row.handle, "--results", String(PIPE.clips), "--max-charge", String(PIPE.apifyCap), "--yes"], { cwd: DIR(), env, stdio: ["ignore", fd, fd], detached: true });
  fs.closeSync(fd);
  const ex = await new Promise((resolve) => { const t = setTimeout(() => { try { process.kill(-ch.pid, "SIGTERM"); } catch { /* gone */ } resolve({ code: -1, err: "the list took too long" }); }, PIPE.listTimeoutMin * 60000);
    ch.on("exit", (code) => { clearTimeout(t); resolve({ code }); }); ch.on("error", (e) => { clearTimeout(t); resolve({ code: -1, err: e.message }); }); });
  const log = readText(logPath), cost = Number((log.match(/reported cost \$([\d.]+)/g) || []).pop()?.match(/[\d.]+/)?.[0] || (ex.code === 0 ? 0 : PIPE.apifyCap));
  row.pre_usd = cost; run("UPDATE tiktok_pipeline_runs SET usd=? WHERE job_id=?", cost, row.job_id);
  let list = null;
  try { const d = path.join(DIR(), "data", "raw", row.handle); const f = fs.readdirSync(d).filter((x) => /^profile_run_.*\.json$/.test(x)).sort().reverse().find((x) => !readJSON(path.join(d, x))?.input?.shouldDownloadVideos); list = f && readJSON(path.join(d, f)); } catch { /* none */ }
  if (ex.code !== 0 || !list?.items?.length) return null; // no list: the run goes on as before, its length checked after the download
  const items = list.items.slice(0, PIPE.clips), budget = row.max_usd - cost - PIPE.apifyCap - PIPE.profileReserve;
  let n = 0, secs = 0;
  for (const i of items) { const d = i.isSlideshow ? 0 : Number(i.videoMeta?.duration || 0); if ((secs + d) * PIPE.usdPerClipSecond > budget) break; secs += d; n++; }
  return { clips: n, listed: items.length, seconds: items.reduce((s, i) => s + (i.isSlideshow ? 0 : Number(i.videoMeta?.duration || 0)), 0) };
}
const readText = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return ""; } };
const readJSON = (p) => { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } };
/** The latest scrape with videos on disk: its videos (not slideshows), and their length in seconds. */
function latestRun(rawDir) {
  try {
    const files = fs.readdirSync(rawDir).filter((f) => /^profile_run_.*\.json$/.test(f)).sort();
    for (const f of files.reverse()) { const r = readJSON(path.join(rawDir, f)); if (r?.input?.shouldDownloadVideos) return r; }
  } catch { /* not there yet */ }
  return null;
}
const videosOf = (r) => (r?.items || []).filter((i) => !i.isSlideshow);
const clipCount = (rawDir) => { const r = latestRun(rawDir); return r ? videosOf(r).length : null; };
const clipSeconds = (rawDir) => { const r = latestRun(rawDir); return r ? videosOf(r).reduce((s, i) => s + Number(i.videoMeta?.duration || 0), 0) : null; };
