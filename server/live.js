// Live updates: the server tells open pages what changed, so nobody has to refresh (the owner, 2026-12-13).
//
// How changes are seen, in one place: at start, a TEMP trigger on every table of nodd.db (this connection only)
// copies the ids of each written row (id, activation_id, talent_id, conversation_id, run_id, …) into temp.live_changes.
// That catches every write, whichever module makes it (insert/update/run, db.prepare, transactions), and a rolled-back
// write leaves nothing. A timer drains the table every 100 ms, works out the topics (a campaign, a talent, a brand, a job,
// a producer run) and, after a 300 ms window that coalesces bursts, sends them as Server-Sent Events.
// Job progress lines (kept in memory, not in the database) are announced by jobs.js through jobLive().
//
// The streams: GET /api/events (the agency's session, behind Cloudflare Access like the rest of /api) gets every event;
// GET /api/creator/events (her session) gets only events about her own talent and the campaigns she is in or invited to.
// Events carry ids only, never content: the page refetches what it shows through the usual API, with its usual checks.
// Nothing here may throw into a write: the triggers only copy ids, and everything after them is caught.
import { db, one, all } from "./db.js";

const HEARTBEAT_MS = Number(process.env.NODD_LIVE_HEARTBEAT_MS) || 20_000;
const WINDOW_MS = 300;
const RECHECK_EVERY = 15; // heartbeats between session re-checks (~5 min)
const MAX_STREAMS = 500;
const COLS = ["id", "activation_id", "talent_id", "conversation_id", "run_id", "treatment_id", "edit_id", "export_id", "brand_id", "film_id", "director_id"];

let installedSig = "";
function install() {
  db.exec("CREATE TEMP TABLE IF NOT EXISTS live_changes(tbl TEXT NOT NULL, row TEXT NOT NULL)");
  const tables = all("SELECT name FROM main.sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
  const sig = tables.join(",");
  if (sig === installedSig) return;
  for (const t of tables) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(t)) continue;
    const cols = db.prepare(`PRAGMA main.table_info(${t})`).all().map((c) => c.name).filter((c) => COLS.includes(c));
    if (!cols.length) continue; // no id worth telling anyone (settings, sent_pictures, …)
    for (const [op, ref] of [["INSERT", "NEW"], ["UPDATE", "NEW"], ["DELETE", "OLD"]]) {
      const obj = `json_object(${cols.map((c) => `'${c}', ${ref}.${c}`).join(", ")})`;
      db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS live_${t}_${op.toLowerCase()} AFTER ${op} ON main.${t} BEGIN INSERT INTO temp.live_changes(tbl, row) VALUES('${t}', ${obj}); END`);
    }
  }
  installedSig = sig;
}

// ---------- from a written row to its topics ----------
const cache = new Map(); // immutable links: conversation/run/treatment/edit/export/film -> activation
function link(kind, id) {
  if (!id) return null;
  const k = `${kind}:${id}`;
  if (cache.has(k)) return cache.get(k);
  const sql = { conv: "SELECT activation_id a FROM conversations WHERE id=?", run: "SELECT activation_id a FROM producer_runs WHERE id=?",
    trt: "SELECT activation_id a FROM treatments WHERE id=?", edit: "SELECT activation_id a FROM edits WHERE id=?",
    exp: "SELECT activation_id a FROM exports WHERE id=?", film: "SELECT activation_id a FROM films WHERE id=?" }[kind];
  let a = null;
  try { a = one(sql, id)?.a || null; } catch { /* table not there */ }
  if (a) { if (cache.size > 5000) cache.clear(); cache.set(k, a); }
  return a;
}
function topicsOf(tbl, r) {
  const out = [];
  const activation = (tbl === "activations" ? r.id : null) || r.activation_id || link("conv", r.conversation_id)
    || link("run", r.run_id) || link("trt", r.treatment_id) || link("edit", r.edit_id)
    || link("exp", r.export_id) || link("film", r.film_id) || link("conv", r.director_id) || null;
  const talent = (tbl === "talents" ? r.id : null) || r.talent_id || null;
  const brand = (tbl === "brands" ? r.id : null) || r.brand_id || null;
  if (activation) out.push({ t: "campaign", id: activation });
  if (talent) out.push({ t: "talent", id: talent });
  if (brand) out.push({ t: "brand", id: brand });
  if (tbl === "jobs" && r.id) out.push({ t: "job", id: r.id, activation: r.activation_id || null, talent: r.talent_id || null });
  const run = tbl === "producer_runs" ? r.id : r.run_id && link("run", r.run_id) ? r.run_id : null;
  if (run) out.push({ t: "run", id: run, activation: activation || link("run", run) });
  return out;
}

// ---------- coalescing and sending ----------
const pending = new Map(); // "t:id" -> event
let flushTimer = null;
function queue(ev) {
  pending.set(`${ev.t}:${ev.id}`, ev);
  if (!flushTimer) flushTimer = setTimeout(flush, WINDOW_MS);
}
const streams = new Set(); // { res, who: 'agency' | 'creator', talent, user }

/** The talents who may hear about a campaign: its creator, and anyone invited to it. */
function talentsOfCampaign(aid, memo) {
  if (!memo.has(aid)) {
    let ids = [];
    try { ids = all("SELECT talent_id FROM activation_talents WHERE activation_id=? UNION SELECT talent_id FROM campaign_invites WHERE activation_id=?", aid, aid).map((r) => r.talent_id); }
    catch { ids = all("SELECT talent_id FROM activation_talents WHERE activation_id=?", aid).map((r) => r.talent_id); }
    memo.set(aid, new Set(ids));
  }
  return memo.get(aid);
}
function mayHear(talent, ev, memo) {
  const inCampaign = (aid) => !!aid && talentsOfCampaign(aid, memo).has(talent);
  if (ev.t === "talent") return ev.id === talent;
  if (ev.t === "campaign") return inCampaign(ev.id);
  if (ev.t === "job") return ev.talent === talent || inCampaign(ev.activation);
  if (ev.t === "run") return inCampaign(ev.activation);
  return false; // brands: the agency's only
}
function flush() {
  flushTimer = null;
  if (!pending.size) return;
  const events = [...pending.values()];
  pending.clear();
  if (!streams.size) return;
  const memo = new Map();
  const every = `data: ${JSON.stringify(events)}\n\n`;
  for (const s of streams) {
    try {
      if (s.who === "agency") write(s, every);
      else {
        const mine = events.filter((ev) => mayHear(s.talent, ev, memo));
        if (mine.length) write(s, `data: ${JSON.stringify(mine)}\n\n`);
      }
    } catch (e) { console.error("live: send failed:", e.message); }
  }
}
function write(s, text) {
  if (s.res.writableEnded || s.res.destroyed) return close(s);
  s.res.write(text);
}
function close(s) {
  if (!streams.delete(s)) return;
  clearInterval(s.beat);
  try { if (!s.res.writableEnded) s.res.end(); } catch { /* gone */ }
}

function drain() {
  try {
    if (db.isTransaction) return; // never inside someone's open transaction; next tick
    const rows = db.prepare("SELECT rowid, tbl, row FROM temp.live_changes ORDER BY rowid LIMIT 5000").all();
    if (!rows.length) return;
    db.prepare("DELETE FROM temp.live_changes WHERE rowid <= ?").run(rows.at(-1).rowid);
    for (const x of rows) {
      let r; try { r = JSON.parse(x.row); } catch { continue; }
      for (const ev of topicsOf(x.tbl, r)) queue(ev);
    }
  } catch (e) { console.error("live: drain failed:", e.message); }
}

/** A running job's progress line changed (jobs.js keeps those in memory only). */
export function jobLive(jobId) {
  try {
    const j = one("SELECT id, activation_id, talent_id FROM jobs WHERE id=?", jobId);
    if (j) queue({ t: "job", id: j.id, activation: j.activation_id || null, talent: j.talent_id || null });
  } catch { /* never into the caller */ }
}

/** Installs the triggers (after every module has made its tables) and starts draining. Called once, at listen. */
export function startLive() {
  try { install(); } catch (e) { console.error("live: triggers not installed:", e.message); }
  setInterval(drain, 100).unref();
  setInterval(() => { try { install(); } catch (e) { console.error("live: re-install failed:", e.message); } }, 30_000).unref(); // a table made or rebuilt later
}

/** GET /api/events (agency) and GET /api/creator/events (creator): an SSE stream of {t, id, …} events. */
export async function liveStream(req, res, who) {
  const { sessionOf, creatorSessionOf } = await import("./auth.js"); // not at the top: jobs.js imports this file, and scripts that load jobs.js need no sign-in
  const sessionFor = async () => (who === "agency" ? await sessionOf(req) : await creatorSessionOf(req));
  const s0 = await sessionFor();
  if (!s0) { res.writeHead(401, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }); return res.end(JSON.stringify({ error: "Sign in first.", key: "err.signIn", vars: {} })); }
  if (streams.size >= MAX_STREAMS) { res.writeHead(503, { "content-type": "application/json; charset=utf-8", "retry-after": "10" }); return res.end(JSON.stringify({ error: "Too many live connections." })); }
  res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform", "x-accel-buffering": "no", connection: "keep-alive" });
  req.socket.setKeepAlive?.(true);
  req.socket.setNoDelay?.(true);
  const s = { res, who, talent: who === "creator" ? s0.talent.id : null, beats: 0, beat: null };
  streams.add(s);
  res.write(`retry: 3000\nevent: hello\ndata: {}\n\n`);
  s.beat = setInterval(async () => {
    try {
      if (++s.beats % RECHECK_EVERY === 0) { // signed out, removed from the list, or withdrawn since: the stream ends
        const again = await sessionFor();
        if (!again || (who === "creator" && again.talent.id !== s.talent)) { write(s, "event: bye\ndata: {}\n\n"); return close(s); }
      }
      write(s, ": ping\n\n");
    } catch { close(s); }
  }, HEARTBEAT_MS);
  s.beat.unref?.();
  const gone = () => close(s);
  req.on("close", gone);
  res.on("close", gone);
  res.on("error", gone);
}

export const liveStats = () => ({ streams: streams.size, agency: [...streams].filter((s) => s.who === "agency").length });
