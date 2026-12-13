// Looks (the owner's decision, 2026-12-13): every outfit a creator gives becomes a look, the twin in that outfit, with its
// own character sheet, made by itself.
//
// The first outfit is the main twin: server/autotwin.js drew it from that outfit, so it needs nothing new (its sheet is
// talents.avatar_image_id). Every other outfit, once the main twin is done: Claude fills the owner's sheet prompt
// (sheet_fill: only the brackets, describing that outfit) looking at her front photo, the outfit photo and the main sheet;
// Codex draws one sheet from her three face photos, the main sheet and the outfit photo (draw, kind 'sheet'). A look she
// adds later in the app is made the same way. Once per look, never retried by itself; a failure is kept and shown plainly.
// Her consent must name Anthropic and OpenAI (and every call checks it again: assertPictureAllowed). Cost per look: one
// Claude call (~$0.07) and one Codex drawing (the owner's ChatGPT plan).
//
// Nodd picks the look, at the script step (creative decisions belong to the model): once a script version is written, one
// short Claude call (look_pick) reads the brief, the script and her ready looks (names and what each outfit is) and names
// one, with a one-line why. Recorded per version (script_looks). The video made from that version uses that look's sheet
// wherever the twin's sheet goes (sheetFor: the picture preparer, the producer, the director's pictures and so Higgsfield's
// references). A missing, failed or removed look falls back to the main twin, except that a look removed after a script
// was sent (or filmed) with it stays on that script. The owner's author prompts (TREATMENT_SYSTEM, PICK_SYSTEM) are untouched:
// the author only reads her looks in its content (talentBlocks), and the choice is this module's own call.
import { all, db, getSetting, insert, logEvent, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { enqueue, registerHandler } from "./jobs.js";
import { askJSON } from "./claude.js";
import { checkImage, storeImage } from "./media.js";
import { consentsOf, loadTalent } from "./talents.js";
import { framesView } from "./frames.js";

db.exec(`
CREATE TABLE IF NOT EXISTS talent_looks(   -- one outfit = one look: the twin in that outfit, with its own sheet (an image of kind 'sheet'); main = the first outfit, whose sheet is the main twin
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, name TEXT, outfit_image_id TEXT, upload_id TEXT, main INTEGER NOT NULL DEFAULT 0,   -- outfit null: a main twin not drawn from an outfit photo
  state TEXT NOT NULL,                     -- queued | prompt | drawing | ready | failed
  why TEXT, prompt_id TEXT, fill_job TEXT, draw_job TEXT, sheet_image_id TEXT, outfit TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, ready_at TEXT, removed_at TEXT);
CREATE INDEX IF NOT EXISTS talent_looks_talent ON talent_looks(talent_id);
CREATE TABLE IF NOT EXISTS script_looks(   -- the look Nodd chose for one version of a script (Claude, once the script is written), and why
  treatment_id TEXT PRIMARY KEY, activation_id TEXT, talent_id TEXT, status TEXT NOT NULL, look_id TEXT, why_en TEXT, why_ro TEXT,
  offered TEXT, job_id TEXT, error TEXT, created_at TEXT NOT NULL);
`);

export const MAX_LOOKS = 6;
const allowed = (tid, p) => consentsOf(tid).some((c) => c.active && c.providers.includes(p));
const imageOf = (id) => (id ? one("SELECT * FROM images WHERE id=?", id) : null);
const good = (id) => { const i = imageOf(id); return !!i && checkImage(i).ok; };
const jobOf = (id) => (id ? one("SELECT status, result, error FROM jobs WHERE id=?", id) : null);
const photoIn = (tid, slot) => one("SELECT image_id FROM creator_uploads WHERE talent_id=? AND slot=? AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1", tid, slot)?.image_id || null;
const sheetOf = (t, l) => (l.main ? t.avatar_image_id : l.sheet_image_id);
const autotwin = (tid) => getSetting(`autotwin:${tid}`);

/** Her main twin is done: a sheet chosen and intact, and the automatic twin, if there was one, has finished. */
function mainDone(t) {
  if (t.origin !== "real" || t.withdrawn_at || !good(t.avatar_image_id)) return false;
  const at = autotwin(t.id);
  return !at || ["done", "failed"].includes(at.state);
}
/** The outfit photo the main twin was drawn from (the first outfit, among autotwin's references). */
const isMainOutfit = (t, imageId) => { const at = autotwin(t.id); return at?.state === "done" && (at.refs || []).includes(imageId); };

// ---------- making the looks ----------
/** Outfit photos with no look yet, of creators whose main twin is done. */
function pending() {
  return all(`SELECT u.* FROM creator_uploads u JOIN talents t ON t.id=u.talent_id WHERE u.slot='look' AND u.removed_at IS NULL AND u.image_id IS NOT NULL
    AND t.origin='real' AND t.withdrawn_at IS NULL AND NOT EXISTS (SELECT 1 FROM talent_looks l WHERE l.upload_id=u.id) ORDER BY u.created_at`)
    .filter((u) => mainDone(loadTalent(u.talent_id)));
}
function addLookRow(u) {
  const t = loadTalent(u.talent_id);
  const main = isMainOutfit(t, u.image_id) && !one("SELECT 1 FROM talent_looks WHERE talent_id=? AND main=1", t.id);
  const l = insert("talent_looks", { id: newId("look"), talent_id: t.id, name: u.name || null, outfit_image_id: u.image_id, upload_id: u.id, main: main ? 1 : 0,
    state: main ? "ready" : "queued", sheet_image_id: main ? t.avatar_image_id : null, created_at: now(), updated_at: now(), ready_at: main ? now() : null });
  logEvent(t.id, main ? "look.main" : "look.queued", { look: l.id, name: l.name, outfit: u.image_id });
  return l;
}
function fail(l, step, why) {
  update("talent_looks", l.id, { state: "failed", why: String(why || "failed").slice(0, 600), updated_at: now() });
  logEvent(l.talent_id, "look.failed", { look: l.id, name: l.name, step, why: String(why || "").slice(0, 300) });
}
/** What sheet_fill is given for a look, besides her front photo: the outfit photo, the main sheet, what they are, one more field. */
function lookExtra(t, l) {
  const name = l.name || "this look";
  return {
    purpose: "look sheet prompt",
    pictures: [
      { id: l.outfit_image_id, what: `The outfit of this look, which the creator named “${name}”: the creator's own photo of themselves wearing it.` },
      { id: t.avatar_image_id, what: "Their main character sheet, already made from their photos: the same person (face, hair, build)." },
    ],
    system: `This sheet is one of the person's looks: the same person as in the main sheet, wearing the outfit in the outfit photo (the look the creator named “${name}”). The clothes you write in the brackets are that outfit, each piece as it is in the photo; the face, hair and build stay as in their face photo and their main sheet. Their life is the same in every look.`,
    fields: { outfit: { type: "string", description: "one short line naming this outfit (its main pieces and colours), for whoever chooses which look a film uses" } },
  };
}
function startLook(l) {
  const t = loadTalent(l.talent_id);
  if (!allowed(t.id, "anthropic") || !allowed(t.id, "openai")) return fail(l, "consent", "Their consent doesn't name both Anthropic (Claude) and OpenAI (Codex); nothing was sent.");
  const front = photoIn(t.id, "face_front") || t.profile_image_id;
  if (!good(front) || !good(l.outfit_image_id) || !good(t.avatar_image_id)) return fail(l, "photos", "Their front photo, the outfit photo or the main sheet is missing or changed since it was stored.");
  const row = insert("image_prompts", { id: newId("ipr"), talent_id: t.id, kind: "sheet", face_id: front, notes: `The look “${l.name || ""}” (${l.id}), made by itself from the creator's outfit photo.`, created_at: now() });
  const job = enqueue("sheet_fill", t.id, { promptId: row.id, notes: null, extra: lookExtra(t, l) });
  update("image_prompts", row.id, { job_id: job.id });
  update("talent_looks", l.id, { state: "prompt", prompt_id: row.id, fill_job: job.id, updated_at: now() });
  logEvent(t.id, "look.started", { look: l.id, name: l.name, job: job.id });
}
function advance(l) {
  if (l.state === "queued") return startLook(l);
  const t = loadTalent(l.talent_id);
  if (l.state === "prompt") {
    const j = jobOf(l.fill_job);
    if (!j) return fail(l, "prompt", "its job is gone");
    if (j.status === "failed") return fail(l, "prompt", j.error);
    if (j.status !== "done") return;
    const p = one("SELECT text, fills FROM image_prompts WHERE id=?", l.prompt_id);
    if (!p?.text) return fail(l, "prompt", "no prompt came back");
    let outfit = null; try { outfit = JSON.parse(p.fills || "{}").outfit || null; } catch { /* none */ }
    const refs = [photoIn(t.id, "face_front") || t.profile_image_id, photoIn(t.id, "face_left"), photoIn(t.id, "face_right"), t.avatar_image_id, l.outfit_image_id]
      .filter((id, i, a) => id && a.indexOf(id) === i && good(id));
    const job = enqueue("draw", t.id, { prompt: p.text, refs, tool: "codex", kind: "sheet", instruction: `The look “${l.name || ""}” (${l.id}), made by itself from the creator's outfit photo` });
    update("talent_looks", l.id, { state: "drawing", draw_job: job.id, outfit, updated_at: now() });
    logEvent(t.id, "look.drawing", { look: l.id, job: job.id, refs: refs.length });
  } else if (l.state === "drawing") {
    const j = jobOf(l.draw_job);
    if (!j) return fail(l, "draw", "its job is gone");
    if (j.status === "failed") return fail(l, "draw", j.error);
    if (j.status !== "done") return;
    const sheet = (JSON.parse(j.result || "{}").images || []).find((id) => good(id));
    if (!sheet) return fail(l, "draw", "no sheet came back");
    update("talent_looks", l.id, { state: "ready", sheet_image_id: sheet, ready_at: now(), updated_at: now() });
    logEvent(t.id, "look.ready", { look: l.id, name: l.name, sheet });
  }
}
/** Her main twin is always her first look. When it wasn't drawn from one of her outfit photos (the automatic twin failed and
 *  the agency made it, or it was made before the app), it's still offered, as the main twin, once she has other looks. */
function ensureMain() {
  for (const r of all(`SELECT DISTINCT talent_id FROM talent_looks WHERE removed_at IS NULL AND talent_id NOT IN (SELECT talent_id FROM talent_looks WHERE main=1)`)) {
    const t = loadTalent(r.talent_id);
    if (!mainDone(t)) continue;
    const l = insert("talent_looks", { id: newId("look"), talent_id: t.id, name: null, outfit_image_id: null, upload_id: null, main: 1, state: "ready",
      sheet_image_id: t.avatar_image_id, created_at: now(), updated_at: now(), ready_at: now() });
    logEvent(t.id, "look.main", { look: l.id, name: null, outfit: null, why: "the main twin wasn't drawn from an outfit photo; offered as the main look" });
  }
}
function step() {
  for (const u of pending()) addLookRow(u);
  ensureMain();
  for (const l of all("SELECT * FROM talent_looks WHERE removed_at IS NULL AND state IN ('queued','prompt','drawing') ORDER BY created_at")) {
    try { advance(l); } catch (e) { fail(l, l.state, e.message); }
  }
}
/** The backfill, said at start: creators whose twin is done and who have outfit photos without a look get their looks now. */
function backfillReport() {
  const ups = pending();
  if (!ups.length) { console.log("looks: at start, no outfit photo is waiting for its look (nothing to make)."); return; }
  const by = new Map();
  for (const u of ups) {
    const t = loadTalent(u.talent_id), b = by.get(t.id) || { name: t.name, make: 0, main: 0 };
    if (isMainOutfit(t, u.image_id) && !b.main && !one("SELECT 1 FROM talent_looks WHERE talent_id=? AND main=1", t.id)) b.main++; else b.make++;
    by.set(t.id, b);
  }
  const make = [...by.values()].reduce((n, b) => n + b.make, 0), main = [...by.values()].reduce((n, b) => n + b.main, 0);
  console.log(`looks: at start (backfill), ${make} look sheet(s) to make by themselves, for ${[...by.values()].filter((b) => b.make).length} creator(s) whose twin is done`
    + `${make ? ` (${[...by.values()].filter((b) => b.make).map((b) => `${b.name}: ${b.make}`).join(", ")}; each one Claude call ~$0.07 + one Codex drawing)` : ""}`
    + `; ${main} first outfit(s) recorded as the main twin's look (nothing made).`);
  for (const [tid, b] of by) logEvent(tid, "looks.backfill", { make: b.make, main: b.main });
}
/** Started by the server (index.js), never by a module imported elsewhere (the smoke test imports some in its own process). */
export function startLooks() {
  setTimeout(() => { try { backfillReport(); step(); } catch (e) { console.error(`looks: ${e.message}`); } }, 1500).unref();
  setInterval(() => { try { step(); } catch (e) { console.error(`looks: ${e.message}`); } }, 5_000).unref();
}

// ---------- reading them ----------
export const looksOf = (tid) => all("SELECT * FROM talent_looks WHERE talent_id=? AND removed_at IS NULL ORDER BY main DESC, created_at", tid);
/** Her looks that can be used now: made, not removed, the sheet intact. */
export const readyLooks = (t) => looksOf(t.id).filter((l) => l.state === "ready" && good(sheetOf(t, l)));
/** What a look's outfit is, in words: the line Claude wrote with its sheet, or (the first look) what its sheet prompt says. */
function describeLook(t, l) {
  if (l.outfit) return l.outfit;
  if (l.main) {
    const at = autotwin(t.id), p = at?.state === "done" && at.prompt && one("SELECT fills FROM image_prompts WHERE id=?", at.prompt);
    let who = null; try { who = JSON.parse(p?.fills || "{}").who || null; } catch { /* none */ }
    if (who) return `their first look, the main twin; as written for its sheet: ${who}`;
    return "their first look, the main twin";
  }
  return "(not described)";
}
const nameOf = (l) => l.name || (l.main ? "the main twin" : "unnamed");
/** For the author's content (talentBlocks): her looks, when there are two or more to choose from. Never the system prompt. */
export function looksForAuthor(t) {
  const ls = readyLooks(t);
  if (ls.length < 2) return null;
  return `THEIR LOOKS: the outfits their twin is ready to wear in a film (one look per film):\n${ls.map((l) => `- “${nameOf(l)}”: ${describeLook(t, l)}`).join("\n")}`;
}
/** Is this picture a talent's sheet (the main twin, or a look's)? */
export const isTalentSheet = (imageId) => !!(one("SELECT 1 FROM talents WHERE avatar_image_id=?", imageId) || one("SELECT 1 FROM talent_looks WHERE sheet_image_id=?", imageId));
/** May she see this picture (a look's sheet of hers)? */
export const isHerLookSheet = (tid, imageId) => !!one("SELECT 1 FROM talent_looks WHERE talent_id=? AND sheet_image_id=?", tid, imageId);

function progressOf(l) { // C3.05: photo checked, matching to her twin (Claude's prompt, then Codex's sheet), ready
  const st = l?.state || "waiting";
  return { photo: "done", match: st === "ready" ? "done" : st === "failed" ? "failed" : ["prompt", "drawing"].includes(st) ? "working" : "waiting", ready: st === "ready",
    percent: { waiting: 6, queued: 12, prompt: 30, drawing: 62, ready: 100, failed: 0 }[st] ?? 0, minutesLeft: { waiting: 7, queued: 6, prompt: 6, drawing: 4 }[st] ?? 0 };
}
const stateOf = (l) => (l.state === "ready" ? "ready" : l.state === "failed" ? "failed" : "making");
function viewOf(t, l, media) {
  const sheet = l.state === "ready" ? sheetOf(t, l) : null;
  const frames = sheet ? framesView(sheet, media) : null; // its sheet's profile, front and back (server/frames.js); thumb: the front
  return { id: l.id, name: l.name, state: stateOf(l), why: l.state === "failed" ? l.why : null, sheet: sheet ? media(sheet) : null, frames, thumb: frames?.[1] || null, photo: l.outfit_image_id ? media(l.outfit_image_id) : null,
    url: sheet || l.outfit_image_id ? media(sheet || l.outfit_image_id) : null, main: !!l.main, removable: !l.main, outfit: l.outfit || null,
    isNew: !l.main && l.state === "ready" && !!l.ready_at && Date.now() - Date.parse(l.ready_at) < 3 * 864e5, at: l.created_at, readyAt: l.ready_at || null, progress: progressOf(l) };
}
function waitingView(t, u, media) { // an outfit whose look starts once her twin is done
  const main = isMainOutfit(t, u.image_id);
  return { id: u.id, name: u.name, state: "waiting", why: null, sheet: null, frames: null, thumb: null, photo: media(u.image_id), url: media(u.image_id), main, removable: !main, outfit: null,
    isNew: false, at: u.created_at, readyAt: null, progress: progressOf(null) };
}
/** Her looks, the first (the main twin) first, then outfits still waiting for her twin. `media`: a picture id → its URL. */
export function looksView(t, media) {
  const rows = looksOf(t.id).map((l) => viewOf(t, l, media));
  const waiting = all("SELECT u.* FROM creator_uploads u WHERE u.talent_id=? AND u.slot='look' AND u.removed_at IS NULL AND NOT EXISTS (SELECT 1 FROM talent_looks l WHERE l.upload_id=u.id) ORDER BY u.created_at", t.id)
    .map((u) => waitingView(t, u, media));
  return [...rows, ...waiting];
}
const liveCount = (tid) => one("SELECT COUNT(*) n FROM creator_uploads WHERE talent_id=? AND slot='look' AND removed_at IS NULL", tid).n;

// ---------- removing a look ----------
/** Was this version sent to her, or filmed, before `at`? Then a look it uses stays on it. */
function inUse(treatmentIds, at) {
  for (const id of treatmentIds.filter(Boolean)) {
    if (one("SELECT 1 FROM script_sends WHERE treatment_id=? AND created_at<=?", id, at)) return true;
    if (one("SELECT 1 FROM producer_runs WHERE json_extract(state,'$.treatment_id')=? AND created_at<=?", id, at)) return true;
  }
  return false;
}
export function removeLook(t, id) {
  const l = one("SELECT * FROM talent_looks WHERE id=? AND talent_id=? AND removed_at IS NULL", id, t.id);
  if (!l) { // an outfit still waiting for her twin
    const u = one("SELECT * FROM creator_uploads WHERE id=? AND talent_id=? AND slot='look' AND removed_at IS NULL", id, t.id);
    if (!u) throw E(404, "c.err.noLook", {}, "That isn't one of your looks.");
    if (isMainOutfit(t, u.image_id)) throw E(409, "c.err.lookMain", {}, "This is your twin's first look; it stays.");
    update("creator_uploads", u.id, { removed_at: now() });
    logEvent(t.id, "look.removed", { upload: u.id, name: u.name, by: "creator" });
    return;
  }
  if (l.main) throw E(409, "c.err.lookMain", {}, "This is your twin's first look; it stays.");
  const at = now();
  update("talent_looks", l.id, { removed_at: at, updated_at: at });
  if (l.upload_id) update("creator_uploads", l.upload_id, { removed_at: at });
  // scripts not yet sent or filmed with it are asked again (it isn't offered any more); a script already sent with it keeps it
  let again = 0;
  for (const s of all("SELECT * FROM script_looks WHERE look_id=?", l.id)) {
    if (inUse([s.treatment_id], at)) continue;
    db.prepare("DELETE FROM script_looks WHERE treatment_id=?").run(s.treatment_id); again++;
  }
  logEvent(t.id, "look.removed", { look: l.id, name: l.name, by: "creator", asked_again: again });
}

// ---------- the creator app: /api/creator/looks… ----------
async function readRaw(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw E(413, "c.err.tooBig", {}, "That file is too big."); chunks.push(c); }
  return Buffer.concat(chunks);
}
/** Her looks (C3.01, C3.04–C3.06). Undefined when the path isn't these. `hold`: her active consent held in the app. */
export async function looksApi(req, t, M, p, url, hold) {
  if (!/^\/looks(\/|$)/.test(p)) return undefined;
  const media = (id) => `/api/creator/media/${id}`;
  if (p === "/looks" && M === "GET") return { looks: looksView(t, media), max: MAX_LOOKS };
  if (p === "/looks" && M === "POST") { // C3.04: one outfit photo (a JPEG made on her phone) and its name → its look is made by itself
    if (!hold) throw E(403, "c.err.consentFirst", {}, "Give your consent first.");
    if (!t.photos_done_at) throw E(409, "c.err.photosFirst", {}, "Finish your photos first.");
    if (liveCount(t.id) >= MAX_LOOKS) throw E(409, "c.err.looksMax", { n: MAX_LOOKS }, `At most ${MAX_LOOKS} looks.`);
    const buf = await readRaw(req, 25 * 1024 * 1024);
    let img;
    try { img = storeImage(buf, { talent_id: t.id, source: "upload", tool: "upload", kind: "upload", note: `${t.name}'s outfit photo for a new look, from the creator app` }); }
    catch { throw E(400, "c.err.notPhoto", {}, "That isn't a photo we can use (PNG, JPEG or WebP)."); }
    const name = String(url.searchParams.get("name") || "").trim().slice(0, 40) || `Look ${liveCount(t.id) + 1}`;
    const u = insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot: "look", name, image_id: img.id, created_at: now() });
    logEvent(t.id, "image.uploaded", { image: img.id, sha256: img.sha256, by: "creator", slot: "look", look: "added later" });
    step(); // its look starts now if her twin is done
    const l = one("SELECT * FROM talent_looks WHERE upload_id=?", u.id);
    return { look: l ? viewOf(t, one("SELECT * FROM talent_looks WHERE id=?", l.id), media) : waitingView(t, u, media) };
  }
  const m = p.match(/^\/looks\/((?:look|cup)_[a-f0-9]+)$/);
  if (!m) return undefined;
  if (M === "GET") { // C3.05: one look while it's made
    const v = looksView(t, media).find((x) => x.id === m[1]);
    if (!v) throw E(404, "c.err.noLook", {}, "That isn't one of your looks.");
    return { look: v };
  }
  if (M === "DELETE") { removeLook(t, m[1]); return { looks: looksView(t, media), max: MAX_LOOKS }; }
  return undefined;
}

// ---------- Nodd picks the look for a script version ----------
const leadOf = (activationId) => one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", activationId);
const PICK_LOOK_SYSTEM = `A short ad has been written for a creator. Their AI twin can be filmed in any of the looks listed: each look is one outfit, never a place. Choose the look this film should use. It's a creative call and it's yours: read what the script says or implies about who they are in it, where they are and the mood. Then say why in one short line, once in English and once in Romanian.`;
const PICK_LOOK_SCHEMA = { type: "object", additionalProperties: false, required: ["look", "why_en", "why_ro"], properties: {
  look: { type: "integer", description: "the look's number in the list" },
  why_en: { type: "string", description: "why this look, in one short line, in English" },
  why_ro: { type: "string", description: "the same line in Romanian" } } };

/** The pick of this version, asked for now if it never was (once per version). Null when there's nothing to choose (fewer than two ready looks). */
export function ensurePick(treatmentId) {
  const r = one("SELECT * FROM script_looks WHERE treatment_id=?", treatmentId);
  if (r) return r;
  const tr = one("SELECT id, activation_id FROM treatments WHERE id=?", treatmentId);
  const t = tr && leadOf(tr.activation_id);
  if (!t) return null;
  const ls = readyLooks(t);
  if (ls.length < 2) return null;
  const j = enqueue("look_pick", t.id, { treatmentId }, tr.activation_id);
  db.prepare("INSERT OR IGNORE INTO script_looks(treatment_id, activation_id, talent_id, status, offered, job_id, created_at) VALUES(?,?,?,?,?,?,?)")
    .run(treatmentId, tr.activation_id, t.id, "running", JSON.stringify(ls.map((l) => l.id)), j.id, now());
  return one("SELECT * FROM script_looks WHERE treatment_id=?", treatmentId);
}
/** Nodd is still choosing the look of this version (a video from it waits for that). */
export const lookPending = (treatmentId) => ensurePick(treatmentId)?.status === "running";

registerHandler("look_pick", async ({ treatmentId }, job) => {
  const r = one("SELECT * FROM script_looks WHERE treatment_id=?", treatmentId);
  if (!r) return { skipped: true };
  try {
    const tr = one("SELECT * FROM treatments WHERE id=?", treatmentId);
    const t = loadTalent(r.talent_id);
    const offered = JSON.parse(r.offered || "[]").map((id) => one("SELECT * FROM talent_looks WHERE id=?", id)).filter(Boolean);
    if (offered.length < 2) throw new Error("fewer than two looks to choose from");
    const b = tr.brief_id ? one("SELECT * FROM briefs WHERE id=?", tr.brief_id) : null;
    const { briefJSON } = await import("./activations.js");
    const res = await askJSON({ system: PICK_LOOK_SYSTEM, purpose: "look pick", talentId: t.id, jobId: job.id, activationId: tr.activation_id, effort: "low", schema: PICK_LOOK_SCHEMA,
      content: [{ type: "text", text: `THE BRIEF\n\n${b ? briefJSON(b) : "(none)"}\n\n---\n\nTHE SCRIPT\n\n${tr.text}\n\n---\n\n${t.name ? `${t.name.split(" ")[0].toUpperCase()}'S LOOKS` : "THE LOOKS"}\n\n${offered.map((l, i) => `${i + 1}. “${nameOf(l)}”: ${describeLook(t, l)}`).join("\n")}` }],
      fake: () => ({ look: offered.length, why_en: "(test) the last look offered", why_ro: "(test) ultimul look oferit" }) }); // the smoke test only (NODD_FAKE_CLAUDE)
    const l = offered[res.data.look - 1];
    if (!l) throw new Error(`Claude named look ${res.data.look}, which isn't one of the ${offered.length}.`);
    db.prepare("UPDATE script_looks SET status='done', look_id=?, why_en=?, why_ro=?, error=NULL WHERE treatment_id=?").run(l.id, String(res.data.why_en || "").slice(0, 300), String(res.data.why_ro || "").slice(0, 300), treatmentId);
    logEvent(t.id, "look.picked", { treatment: treatmentId, look: l.id, name: l.name, usd: res.usd });
    return { look: l.id, usd: res.usd };
  } catch (e) {
    db.prepare("UPDATE script_looks SET status='failed', error=? WHERE treatment_id=?").run(String(e.message).slice(0, 600), treatmentId);
    throw e;
  }
});

/** The pick of a version, or of the version it was made from (a version the producer had rewritten keeps its look). */
function pickRow(treatmentId) {
  let id = treatmentId;
  for (let i = 0; id && i < 30; i++) {
    const r = one("SELECT * FROM script_looks WHERE treatment_id=?", id);
    if (r) return r;
    id = one("SELECT parent_id FROM treatments WHERE id=?", id)?.parent_id || null;
  }
  return null;
}
/**
 * The one helper every video step reads the twin's sheet through: the sheet of the look Nodd chose for this script version,
 * else the main twin (no pick, the pick failed, the look is gone, not ready, or removed before this script was sent or filmed).
 * Returns { image_id, look: { id, name, main } | null }.
 */
export function sheetFor(t, treatmentId = null) {
  const main = { image_id: t.avatar_image_id || null, look: null };
  if (!treatmentId || !t.avatar_image_id) return main;
  const r = pickRow(treatmentId);
  if (r?.status !== "done" || !r.look_id || r.talent_id !== t.id) return main;
  const l = one("SELECT * FROM talent_looks WHERE id=? AND talent_id=?", r.look_id, t.id);
  if (!l || l.state !== "ready") return main;
  if (l.removed_at && !inUse([treatmentId, r.treatment_id], l.removed_at)) return main;
  const id = sheetOf(t, l);
  if (!good(id)) return main;
  return { image_id: id, look: { id: l.id, name: l.name, main: !!l.main } };
}
/** The look of a script version, for its card: chosen (name, sheet, why in `lang`), being chosen, failed, her only look, or null. */
export function scriptLookView(treatmentId, lang, media) {
  const tr = one("SELECT id, activation_id FROM treatments WHERE id=?", treatmentId);
  const t = tr && leadOf(tr.activation_id);
  if (!t) return null;
  const r = ensurePick(treatmentId);
  if (!r) { const ls = readyLooks(t); return ls.length === 1 ? { status: "only", name: ls[0].name, sheet: media(sheetOf(t, ls[0])), thumb: framesView(sheetOf(t, ls[0]), media)?.[1] || null } : null; }
  if (r.status !== "done") return { status: r.status, error: r.status === "failed" ? r.error : null };
  const l = one("SELECT * FROM talent_looks WHERE id=?", r.look_id);
  const s = sheetFor(t, treatmentId);
  return { status: "done", id: l?.id || null, name: l?.name || null, why: lang === "ro" ? r.why_ro : r.why_en, sheet: s.image_id ? media(s.image_id) : null, thumb: s.image_id ? framesView(s.image_id, media)?.[1] || null : null,
    removed: !!l?.removed_at, used: s.look?.id === r.look_id };
}
