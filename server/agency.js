// The agency web app's API (web/, served at /app), built to the agency handoff. Signing in is Better Auth's
// (server/auth.js, at /api/auth/*); everything under /api/agency/ needs its session.
import { all, db, one } from "./db.js";
import { httpError } from "./media.js";
import { sessionOf } from "./auth.js";

db.exec("DROP TABLE IF EXISTS agency_codes; DROP TABLE IF EXISTS agency_sessions;"); // the first sign-in, before Better Auth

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
  const s = await sessionOf(req);
  if (!s) throw httpError(401, "Sign in first.");
  if (M === "GET" && p === "/me") { send(res, 200, { email: s.user.email, name: s.user.name || null, initials: initials(s.user.email) }); return true; }
  if (M === "GET" && p === "/campaigns") {
    const list = all("SELECT * FROM activations ORDER BY created_at DESC").map(campaignOf);
    send(res, 200, { campaigns: list, stages: STAGES, review: list.filter((c) => c.status === "review").length });
    return true;
  }
  throw httpError(404, "No such route.");
}
