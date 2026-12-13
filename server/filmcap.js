// The money limits (the owner, 2026-12-13: "cap per film, editable per film").
//
// Two limits hold for every purchase, and a purchase must fit both:
//  - the film's cap: each video (producer run) has its own cap in USD. It counts what was bought for that film: its paid
//    video clips (Higgsfield / OpenRouter) and its paid pictures (OpenRouter), each at its price or, until the price is
//    known, at the maximum held in the ledger. Claude's calls are shown next to it but aren't in it (they're never
//    checked before they're made). The readings are in credits, within the voice allowance (voice.allowance_chars).
//    The default is the setting film.cap_usd (made with 15 if missing). The agency can set it before "Make the video"
//    (kept per script, so it also applies when an in-app creator's approval makes the video), and raise or lower it
//    while the film is being made or stopped at its cap: never below what the film already spent or holds. Every change
//    is written in the run's log. Raising it starts nothing: a stopped film goes on only by "Go on".
//  - the total limit (all films): the setting video.cap_usd, a running total over everything ever bought (as before).
//
// A run without a cap of its own (one made before this) gets the default at read time.
import { all, db, getSetting, insert, newId, now, one, setSetting } from "./db.js";
import { E } from "./i18n.js";

export const FILM_CAP_MAX = 200;
export const LEDGER = "provider IN ('openrouter','higgsfield')"; // the total counts both

db.exec(`CREATE TABLE IF NOT EXISTS run_caps(       -- a film's own cap (one per producer run); missing = the default
  run_id TEXT PRIMARY KEY, cap_usd REAL NOT NULL, by TEXT, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS film_cap_presets(        -- the cap the agency set on a script's video before it starts (its click, or the creator's approval)
  activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, cap_usd REAL NOT NULL, by TEXT, at TEXT NOT NULL, PRIMARY KEY(activation_id, conversation_id));`);
if (getSetting("film.cap_usd") == null) setSetting("film.cap_usd", 15);

const money = (x) => `$${Number(x).toFixed(2)}`;
const r2 = (x) => Math.round(x * 100) / 100;
export const defaultFilmCap = () => getSetting("film.cap_usd") ?? 15;
export const totalCap = () => getSetting("video.cap_usd");
/** Everything bought, all films and outside them: spent or held. */
export const totalCommitted = () => one(`SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE ${LEDGER}`).usd;

const runRow = (id) => one("SELECT * FROM producer_runs WHERE id=?", id);
const stateOf = (r) => (typeof r.state === "string" ? JSON.parse(r.state || "{}") : r.state || {});
/** The film's cap: its own, else the default. */
export const filmCapOf = (runId) => one("SELECT cap_usd FROM run_caps WHERE run_id=?", runId)?.cap_usd ?? defaultFilmCap();

/** What a film spent or holds: the ledger rows of its real clips and its paid pictures. */
export function filmSpent(run) {
  const S = stateOf(run);
  const ids = new Set();
  const films = all("SELECT id FROM films WHERE id=? OR (conversation_id IS NOT NULL AND conversation_id=?)", S.film_id || "", S.director_conv || "").map((f) => f.id);
  if (films.length) for (const c of all(`SELECT ledger_id FROM clips WHERE mode='real' AND ledger_id IS NOT NULL AND film_id IN (${films.map(() => "?").join(",")})`, ...films)) ids.add(c.ledger_id);
  for (const b of S.bought || []) { const c = one("SELECT ledger_id FROM clips WHERE id=? AND mode='real'", b.clip); if (c?.ledger_id) ids.add(c.ledger_id); }
  if (S.prep_conv) for (const c of all("SELECT ledger_id FROM image_cards WHERE mode='real' AND ledger_id IS NOT NULL AND json_extract(prep,'$.conversation')=?", S.prep_conv)) ids.add(c.ledger_id);
  const list = [...ids];
  return list.length ? one(`SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE id IN (${list.map(() => "?").join(",")})`, ...list).usd : 0;
}

/** The film (producer run) a clip or a picture card was made for, or null (a clip or picture outside any film). */
export function runOfClip(c) {
  if (!c?.film_id) return null;
  return one("SELECT * FROM producer_runs WHERE json_extract(state,'$.film_id')=? OR json_extract(state,'$.director_conv')=(SELECT conversation_id FROM films WHERE id=?) ORDER BY created_at DESC LIMIT 1", c.film_id, c.film_id) || null;
}
export function runOfImageCard(c) {
  const conv = c?.prep ? JSON.parse(c.prep).conversation : null;
  return conv ? one("SELECT * FROM producer_runs WHERE json_extract(state,'$.prep_conv')=? ORDER BY created_at DESC LIMIT 1", conv) || null : null;
}

/** Both limits for a purchase of at most `usd`: { total, film, over, limit, text }. `run` may be null (not a film's). */
export function capCheck(run, usd, what = "This card") {
  const cap = totalCap(), used = totalCommitted(), after = used + usd;
  const total = { cap, used, after, over: cap == null || after > cap + 1e-9 };
  let film = null;
  if (run) { const fc = filmCapOf(run.id), fu = filmSpent(run); film = { run: run.id, cap: fc, used: fu, after: fu + usd, over: fu + usd > fc + 1e-9 }; }
  if (cap == null) return { total, film, over: true, limit: "total", text: "No total limit (all films) set yet. Set one before buying." };
  if (total.over) return { total, film, over: true, limit: "total", text: `${what} would go over the total limit (all films): ${money(used)} already spent or held + at most ${money(usd)} = ${money(after)}, total limit ${money(cap)}.` };
  if (film?.over) return { total, film, over: true, limit: "film", text: `${what} would go over this film's cap: ${money(film.used)} already spent or held for this film + at most ${money(usd)} = ${money(film.after)}, the film's cap ${money(film.cap)}.` };
  return { total, film, over: false, limit: null, text: `${film ? `This film's cap ${money(film.cap)} · ${money(film.used)} spent or held for it · ` : ""}Total limit (all films) ${money(cap)} · ${money(used)} already spent or held · ${what.toLowerCase()} at most ${money(usd)}.` };
}

// ---------- editing a film's cap ----------
function amount(v) {
  const usd = Number(v);
  if (v === "" || v == null || !Number.isFinite(usd) || usd <= 0 || usd > FILM_CAP_MAX)
    throw E(400, "err.filmCapRange", { max: FILM_CAP_MAX }, `A film's cap is an amount in US dollars, more than $0 and at most $${FILM_CAP_MAX}.`);
  return r2(usd);
}
const stepLog = (runId, step, action, why, detail) => insert("producer_steps", { id: newId("pst"), run_id: runId, at: now(), step, action, why, detail: detail ? JSON.stringify(detail) : null });

/** The cap of a film being made or stopped: not below what it spent or holds; logged (who, from, to, when). Starts nothing. */
export function setFilmCap(runId, v, by) {
  const usd = amount(v);
  const r = runRow(runId);
  if (!r) throw E(404, "err.noVideo", {}, "That isn't one of this campaign's videos.");
  if (r.status === "done" || r.status === "ended" || r.phase === "done") throw E(409, "err.filmCapDone", {}, "This film is finished; its cap can't change.");
  const spent = r2(filmSpent(r));
  if (usd + 1e-9 < spent) throw E(409, "err.filmCapBelow", { spent: money(spent) }, `This film has already spent or holds ${money(spent)}; its cap can't be lower than that.`);
  const from = filmCapOf(r.id);
  if (Math.abs(from - usd) < 1e-9) return { cap: from, spent };
  db.prepare("INSERT INTO run_caps(run_id,cap_usd,by,at) VALUES(?,?,?,?) ON CONFLICT(run_id) DO UPDATE SET cap_usd=excluded.cap_usd, by=excluded.by, at=excluded.at").run(r.id, usd, by || null, now());
  stepLog(r.id, "cap", "changed", `${by || "Someone"} changed this film's cap from ${money(from)} to ${money(usd)}.${usd > from && r.status !== "running" ? " Nothing starts by itself: “Try again” goes on." : ""}`, { by: by || null, from, to: usd, at: now() });
  return { cap: usd, spent };
}
/** The run's first cap, when it starts: the one set on its script, else the default. */
export function startFilmCap(runId, aid, conv, by) {
  const p = presetOf(aid, conv);
  const usd = p?.cap_usd ?? defaultFilmCap();
  db.prepare("INSERT OR IGNORE INTO run_caps(run_id,cap_usd,by,at) VALUES(?,?,?,?)").run(runId, usd, p?.by || null, now());
  return usd;
}
export const presetOf = (aid, conv) => one("SELECT * FROM film_cap_presets WHERE activation_id=? AND conversation_id=?", aid, conv) || null;
/** The cap set on a script's video before it starts (the agency's click, or the in-app creator's approval, uses it). */
export function setPreset(aid, conv, v, by) {
  const usd = amount(v);
  db.prepare("INSERT INTO film_cap_presets(activation_id,conversation_id,cap_usd,by,at) VALUES(?,?,?,?,?) ON CONFLICT(activation_id,conversation_id) DO UPDATE SET cap_usd=excluded.cap_usd, by=excluded.by, at=excluded.at").run(aid, conv, usd, by || null, now());
  return { cap: usd };
}
/** The money of a film, as the agency's page shows it. */
export function filmMoney(run) {
  return { film: { cap: filmCapOf(run.id), spent: r2(filmSpent(run)) }, total: { cap: totalCap(), used: r2(totalCommitted()) } };
}
