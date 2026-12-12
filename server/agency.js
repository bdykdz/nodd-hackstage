// The agency web app's API (web/, served at /app). Built to the agency handoff: sign in with an email and a 6-digit
// code (no password), then campaigns. Everything under /api/agency/ needs a session, except signing in.
//
// Who may sign in: AGENCY_EMAILS in .env (comma-separated). No email service is connected yet, so the code is written
// to the server log; once one is chosen, sendCode() is the only place that changes.
import crypto from "node:crypto";
import { all, db, now, one, run } from "./db.js";
import { httpError } from "./media.js";

db.exec(`
CREATE TABLE IF NOT EXISTS agency_codes(      -- one sign-in code: hashed, single use, 15 minutes, 5 tries
  id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL, code_hash TEXT NOT NULL, created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, used_at TEXT);
CREATE TABLE IF NOT EXISTS agency_sessions(   -- the cookie holds the token; only its hash is kept
  token_hash TEXT PRIMARY KEY, email TEXT NOT NULL, created_at TEXT NOT NULL, last_seen TEXT NOT NULL, ended_at TEXT);
`);

const COOKIE = "nodd_session";
const CODE_MS = 15 * 60 * 1000, SESSION_DAYS = 30, MAX_TRIES = 5;
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const allowed = () => new Set(String(process.env.AGENCY_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean));
const cleanEmail = (e) => String(e || "").trim().toLowerCase();

function sendCode(email, code) {
  console.log(`[sign-in] code for ${email}: ${code} (no email service connected yet)`);
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).filter((p) => p.length === 2));
}
function sessionOf(req) {
  const t = cookies(req)[COOKIE];
  if (!t || !/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
  const s = one("SELECT * FROM agency_sessions WHERE token_hash=? AND ended_at IS NULL", sha(t));
  if (!s || Date.now() - Date.parse(s.created_at) > SESSION_DAYS * 864e5) return null;
  run("UPDATE agency_sessions SET last_seen=? WHERE token_hash=?", now(), s.token_hash);
  return s;
}
const cookieLine = (req, value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${req.secure ? "; Secure" : ""}`;
const initials = (email) => email.split("@")[0].split(/[._-]/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "AS";

// ---------- campaigns: today's activations, read as the agency sees them ----------
const STAGES = ["Brief", "Match", "Scripts", "Videos", "Export", "Done"];
const plural = (n, one1, many) => `${n} ${n === 1 ? one1 : many}`;
function campaignOf(a) {
  const brand = one("SELECT name FROM brands WHERE id=?", a.brand_id);
  const brief = one("SELECT id FROM briefs WHERE activation_id=? ORDER BY version DESC LIMIT 1", a.id);
  const talent = one("SELECT t.id, t.name, t.avatar_image_id FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  const scripts = one("SELECT status FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  const prod = one("SELECT status, stop, phase FROM producer_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  const exported = one("SELECT COUNT(*) n FROM exports WHERE activation_id=?", a.id).n;
  let stage, detail, status;
  if (!brief) [stage, detail, status] = ["Brief", "Brief not written yet", "draft"];
  else if (!talent) [stage, detail, status] = ["Match", "No creator picked", "pick"];
  else if (prod?.status === "done") [stage, detail, status] = exported ? ["Done", plural(exported, "export", "exports"), "done"] : ["Export", "Final film ready", "review"];
  else if (prod?.status === "running") [stage, detail, status] = ["Videos", "Video being made", "making"];
  else if (prod) [stage, detail, status] = ["Videos", prod.status === "failed" ? "The video stopped: it needs you" : "The video needs you", "review"];
  else if (scripts?.status === "running") [stage, detail, status] = ["Scripts", "Scripts being written", "making"];
  else if (scripts?.status === "ready") [stage, detail, status] = ["Scripts", "3 scripts to review", "review"];
  else [stage, detail, status] = ["Scripts", "No scripts yet", "review"];
  return {
    id: a.id, name: a.title ? `${brand?.name} · ${a.title}` : brand?.name || "Untitled", brand: brand?.name || "",
    creator: talent ? { id: talent.id, name: talent.name, photo: talent.avatar_image_id ? `/media/${talent.avatar_image_id}` : null } : null,
    stage, detail, status, due: a.due || null, created_at: a.created_at,
  };
}

/** /api/agency/* : returns true when it answered. */
export async function agencyApi(req, res, url, body, send) {
  if (!url.pathname.startsWith("/api/agency/")) return false;
  const p = url.pathname.slice("/api/agency".length), M = req.method;

  if (M === "POST" && p === "/sign-in/code") {
    const email = cleanEmail(body.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw httpError(400, "Enter your work email.");
    // the same answer whether or not the address may sign in, so the page doesn't tell who has an account
    if (allowed().has(email)) {
      const code = String(crypto.randomInt(0, 1e6)).padStart(6, "0");
      run("INSERT INTO agency_codes(email, code_hash, created_at) VALUES(?,?,?)", email, sha(`${email}|${code}`), now());
      sendCode(email, code);
    } else console.log(`[sign-in] ${email} isn't in AGENCY_EMAILS; no code made`);
    send(res, 200, { sent: true, email });
    return true;
  }
  if (M === "POST" && p === "/sign-in/verify") {
    const email = cleanEmail(body.email), code = String(body.code || "").replace(/\D/g, "");
    const c = one("SELECT * FROM agency_codes WHERE email=? AND used_at IS NULL ORDER BY id DESC LIMIT 1", email);
    const fresh = c && Date.now() - Date.parse(c.created_at) < CODE_MS && c.attempts < MAX_TRIES;
    if (c) run("UPDATE agency_codes SET attempts=attempts+1 WHERE id=?", c.id);
    if (!fresh || code.length !== 6 || sha(`${email}|${code}`) !== c.code_hash) throw httpError(401, "That code doesn't match. Use the newest email from Nodd.");
    run("UPDATE agency_codes SET used_at=? WHERE id=?", now(), c.id);
    const token = crypto.randomBytes(32).toString("base64url");
    run("INSERT INTO agency_sessions(token_hash, email, created_at, last_seen) VALUES(?,?,?,?)", sha(token), email, now(), now());
    res.setHeader("set-cookie", cookieLine(req, token, SESSION_DAYS * 86400));
    send(res, 200, { email, initials: initials(email) });
    return true;
  }
  if (M === "POST" && p === "/sign-out") {
    const t = cookies(req)[COOKIE];
    if (t) run("UPDATE agency_sessions SET ended_at=? WHERE token_hash=?", now(), sha(t));
    res.setHeader("set-cookie", cookieLine(req, "", 0));
    send(res, 200, { ok: true });
    return true;
  }

  const s = sessionOf(req);
  if (!s) throw httpError(401, "Sign in first.");
  if (M === "GET" && p === "/me") { send(res, 200, { email: s.email, initials: initials(s.email) }); return true; }
  if (M === "GET" && p === "/campaigns") {
    const list = all("SELECT * FROM activations ORDER BY created_at DESC").map(campaignOf);
    send(res, 200, { campaigns: list, stages: STAGES, review: list.filter((c) => c.status === "review").length });
    return true;
  }
  throw httpError(404, "No such route.");
}
