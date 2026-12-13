// JSON API. Every route is small; slow work goes to jobs.
import { all, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { enqueue, jobView, jobsFor } from "./jobs.js";
import { checkImage, httpError, storeImage } from "./media.js";
import { isPast, today } from "./dates.js";
import { DEFAULT_KEEP, editPrompt } from "./prompts.js";
import { agyStatus } from "./agy.js";
import { execFile } from "node:child_process";
import {
  CONSENT_LEVELS, PROVIDERS, SECTIONS, assertOrigin, assertPictureAllowed, assertUnlocked,
  consentsOf, gate, loadTalent, readiness, DEFAULT_CONSENT_PROVIDERS,
} from "./talents.js";

export const ANTI_PRETTIFY =
  "Do not make the person more beautiful, more symmetrical or younger than described: keep their real proportions, skin texture, asymmetries, marks and age.";
const TOOLS = ["codex", "agy", "free"];
let codexCache = null;
function codexStatus() {
  if (codexCache && Date.now() - codexCache.at < 60000) return Promise.resolve(codexCache.v);
  return new Promise((res) => execFile("codex", ["login", "status"], { timeout: 20000 }, (err, out, errOut) => {
    const text = `${out}${errOut}`.trim();
    const v = /ChatGPT/i.test(text) ? { available: true, reason: text } : { available: false, reason: text || String(err?.message || "codex not found") };
    codexCache = { at: Date.now(), v };
    res(v);
  }));
}
const routes = [];
export const on = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)")}$`), fn });

export async function handleApi(req, url, body) {
  for (const r of routes) {
    if (r.method !== req.method) continue;
    const m = url.pathname.match(r.re);
    if (m) return r.fn({ params: m.groups || {}, body: body || {}, query: Object.fromEntries(url.searchParams) });
  }
  throw httpError(404, "No such route.");
}

const str = (v, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);
const live = (table, id) => {
  const r = one(`SELECT * FROM ${table} WHERE id=?`, id);
  if (!r) throw httpError(404, "Not found.");
  return r;
};
function touch(id) { run("UPDATE talents SET updated_at=? WHERE id=?", now(), id); }

function card(t) {
  const avatar = t.avatar_image_id ? one("SELECT id FROM images WHERE id=?", t.avatar_image_id) : null;
  return { id: t.id, name: t.name, handle: t.handle, kind: t.kind, category: t.category, origin: t.origin,
    withdrawn_at: t.withdrawn_at, avatar_image_id: avatar?.id || null, created_at: t.created_at, readiness: readiness(t) };
}

// ---- meta ----
on("GET", "/api/meta", () => ({
  today: today(), sections: SECTIONS, providers: PROVIDERS, consentLevels: CONSENT_LEVELS,
  antiPrettify: ANTI_PRETTIFY, defaultKeep: DEFAULT_KEEP,
  claudeReady: !!process.env.ANTHROPIC_API_KEY,
}));
on("GET", "/api/tools", async ({ query }) => ({
  codex: await codexStatus(),
  agy: await agyStatus({ fresh: query.fresh === "1" }),
}));
on("GET", "/api/costs", () => {
  const tot = (where, ...a) => one(`SELECT COALESCE(SUM(usd),0) usd, COUNT(*) calls FROM costs WHERE provider='anthropic' ${where}`, ...a);
  return {
    claude: { all: tot(""), today: tot("AND substr(at,1,10)=?", new Date().toISOString().slice(0, 10)) },
    codexPictures: one("SELECT COUNT(*) n FROM costs WHERE provider='codex'").n,
    recent: all("SELECT * FROM costs ORDER BY at DESC LIMIT 30"),
  };
});

// ---- roster & who ----
on("GET", "/api/talents", () => all("SELECT * FROM talents ORDER BY withdrawn_at IS NOT NULL, updated_at DESC").map(card));
on("POST", "/api/talents", () => {
  const t = insert("talents", { id: newId("tal"), created_at: now(), updated_at: now() });
  logEvent(t.id, "talent.created");
  return card(one("SELECT * FROM talents WHERE id=?", t.id));
});
on("GET", "/api/talents/:id", ({ params }) => {
  const t = loadTalent(params.id);
  return {
    talent: t, readiness: readiness(t), gate: gate(t),
    consents: consentsOf(t.id),
    images: all("SELECT * FROM images WHERE talent_id=? AND kind IS NOT 'frame' ORDER BY created_at DESC", t.id) /* a sheet's frames are for display only (server/frames.js) */.map((i) => ({ ...i, refs: JSON.parse(i.refs || "[]"), check: checkImage(i) })),
    dna: all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id),
    banned: all("SELECT * FROM banned WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id),
    exclusivities: all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id).map((e) => ({ ...e, ended: isPast(e.until) })),
    proposals: all("SELECT * FROM proposals WHERE talent_id=? ORDER BY created_at DESC", t.id).map((p) => ({ ...p, options: p.options ? JSON.parse(p.options) : null })),
    imagePrompts: all("SELECT * FROM image_prompts WHERE talent_id=? ORDER BY created_at DESC", t.id),
    jobs: jobsFor(t.id),
    events: all("SELECT * FROM events WHERE talent_id=? ORDER BY at DESC LIMIT 200", t.id).map((e) => ({ ...e, detail: JSON.parse(e.detail || "{}") })),
    costs: one("SELECT COALESCE(SUM(usd),0) usd, COUNT(*) calls FROM costs WHERE talent_id=? AND provider='anthropic'", t.id),
  };
});
on("PATCH", "/api/talents/:id", ({ params, body }) => {
  const t = loadTalent(params.id);
  const f = {};
  const who = ["name", "handle", "kind", "category"];
  for (const k of who) if (k in body) f[k] = str(body[k], 200);
  if ("kind" in body && f.kind && !["artist", "creator"].includes(f.kind)) throw httpError(400, "Kind is artist or creator.");
  if ("origin" in body) {
    if (!["real", "synthetic"].includes(body.origin)) throw httpError(400, "Origin is real or synthetic.");
    if (t.origin && t.origin !== body.origin && one("SELECT 1 FROM images WHERE talent_id=?", t.id))
      throw httpError(409, "This talent already has pictures; real/synthetic can't be switched. Make a new talent instead.");
    f.origin = body.origin;
    if (body.origin === "synthetic") f.invented_note = t.invented_note || `Invented in Nodd on ${today()}; not a real person.`;
  }
  if ("rights_held" in body) f.rights_held = body.rights_held ? 1 : 0;
  const next = { ...t, ...f };
  // Everything beyond Who is locked for a real talent until rights + consent exist.
  if ("life" in body || "consent_level" in body || "approver" in body) {
    assertUnlocked(next);
    if ("life" in body) f.life = str(body.life, 20000);
    if ("consent_level" in body) {
      const lv = body.consent_level == null ? null : Number(body.consent_level);
      if (lv != null && ![1, 2, 3].includes(lv)) throw httpError(400, "Consent level is 1, 2 or 3.");
      f.consent_level = lv;
    }
    if ("approver" in body) f.approver = str(body.approver, 200);
  }
  if ("name" in f && f.name !== t.name && t.name) logEvent(t.id, "talent.renamed", { from: t.name, to: f.name });
  update("talents", t.id, { ...f, updated_at: now() });
  const changed = Object.keys(f).filter((k) => k !== "invented_note" && f[k] !== t[k]);
  if (changed.length) logEvent(t.id, "talent.updated", { fields: changed });
  return { ok: true };
});
on("POST", "/api/talents/:id/withdraw", ({ params, body }) => {
  const t = loadTalent(params.id);
  update("talents", t.id, { withdrawn_at: now(), withdrawn_reason: str(body.reason, 500), updated_at: now() });
  logEvent(t.id, "talent.withdrawn", { reason: str(body.reason, 500) });
  return { ok: true };
});
on("POST", "/api/talents/:id/reinstate", ({ params }) => {
  const t = loadTalent(params.id);
  update("talents", t.id, { withdrawn_at: null, withdrawn_reason: null, updated_at: now() });
  logEvent(t.id, "talent.reinstated");
  return { ok: true };
});

// ---- consent (real talents) ----
on("POST", "/api/talents/:id/consents", ({ params, body }) => {
  const t = loadTalent(params.id);
  if (t.origin !== "real") throw httpError(400, "Consent records are for real talents.");
  if (!t.rights_held) throw httpError(403, "Tick “I hold the image rights” first.");
  const providers = (Array.isArray(body.providers) ? body.providers : DEFAULT_CONSENT_PROVIDERS).filter((p) => PROVIDERS[p]);
  const c = {
    id: newId("con"), talent_id: t.id, granted_by: str(body.granted_by, 200), purpose: str(body.purpose, 1000),
    providers: JSON.stringify(providers), until: str(body.until, 10), document: str(body.document, 4000), created_at: now(),
  };
  if (!c.granted_by || !c.purpose || !c.until) throw httpError(400, "Who, for what and until when are required.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.until)) throw httpError(400, "Until is a date (YYYY-MM-DD).");
  insert("consents", c);
  logEvent(t.id, "consent.added", { granted_by: c.granted_by, until: c.until, providers });
  touch(t.id);
  return { ok: true };
});
on("POST", "/api/consents/:id/revoke", ({ params }) => {
  const c = live("consents", params.id);
  update("consents", c.id, { revoked_at: now() });
  logEvent(c.talent_id, "consent.revoked", { id: c.id });
  return { ok: true };
});

// ---- avatar: proposals, prompts, drawing, edits, uploads ----
on("POST", "/api/talents/:id/proposals", ({ params, body }) => {
  const t = loadTalent(params.id);
  if (t.origin === "real") throw httpError(400, "Proposals invent people; this talent is real.");
  const brief = str(body.brief, 4000);
  if (!brief) throw httpError(400, "Write a brief: a kind of brand or audience.");
  const count = Math.min(Math.max(Number(body.count) || 3, 2), 3); // the craft note: two or three
  const p = insert("proposals", { id: newId("prop"), talent_id: t.id, brief, created_at: now() });
  const job = enqueue("propose_talents", t.id, { proposalId: p.id, brief, count });
  update("proposals", p.id, { job_id: job.id });
  return { job: jobView(job) };
});
on("POST", "/api/proposals/:id/choose", ({ params, body }) => {
  const p = live("proposals", params.id);
  const opts = JSON.parse(p.options || "[]");
  const o = opts[Number(body.index)];
  if (!o) throw httpError(400, "No such option.");
  const t = loadTalent(p.talent_id);
  update("talents", t.id, {
    name: o.name, handle: o.handle, kind: o.kind, category: o.category, life: o.life,
    origin: "synthetic", invented_note: t.invented_note || `Invented in Nodd on ${today()} from a brief; not a real person.`, updated_at: now(),
  });
  update("proposals", p.id, { chosen: Number(body.index) });
  logEvent(t.id, "proposal.chosen", { name: o.name, proposalId: p.id, index: Number(body.index), previousName: t.name || null });
  return { ok: true };
});
on("POST", "/api/talents/:id/face-prompt", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertOrigin(t); assertUnlocked(t);
  if (!t.life) throw httpError(400, "Write (or pick) their life first; the face is drawn from it.");
  const refs = (body.refs || []).filter(Boolean);
  if (refs.length) assertPictureAllowed(t, "anthropic");
  const row = insert("image_prompts", { id: newId("ipr"), talent_id: t.id, kind: "face", notes: str(body.notes, 4000), created_at: now() });
  const job = enqueue("face_prompt", t.id, { promptId: row.id, notes: row.notes, refs });
  update("image_prompts", row.id, { job_id: job.id });
  return { job: jobView(job) };
});
on("POST", "/api/talents/:id/sheet-prompt", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertOrigin(t); assertUnlocked(t);
  const faceId = str(body.face_id, 40);
  if (faceId) {
    const img = live("images", faceId);
    if (img.talent_id !== t.id) throw httpError(400, "That picture belongs to another talent.");
    assertPictureAllowed(t, "anthropic");
  } else if (!t.life) throw httpError(400, "Pick a face, or write their life first.");
  const row = insert("image_prompts", { id: newId("ipr"), talent_id: t.id, kind: "sheet", face_id: faceId, notes: str(body.notes, 4000), created_at: now() });
  const job = enqueue("sheet_fill", t.id, { promptId: row.id, notes: row.notes });
  update("image_prompts", row.id, { job_id: job.id });
  return { job: jobView(job) };
});
async function checkDrawAllowed(t, refs, tool) {
  assertOrigin(t); assertUnlocked(t);
  if (t.withdrawn_at) throw httpError(403, "This talent is withdrawn.");
  if (!TOOLS.includes(tool)) throw httpError(400, "Tool is codex, agy or free.");
  if (tool === "agy") {
    const st = await agyStatus();
    if (!st.available) throw httpError(409, `Nano Banana is unavailable: ${st.reason} Codex is available instead.`);
  }
  if (t.origin === "real") {
    if (t.consent_level === 1) throw httpError(403, "Consent level 1: no generated pictures for this talent.");
    assertPictureAllowed(t, tool === "agy" ? "google" : "openai");
  }
  for (const id of refs) {
    const img = live("images", id);
    if (img.talent_id !== t.id) throw httpError(400, "A reference picture belongs to another talent.");
    const c = checkImage(img);
    if (!c.ok) throw httpError(409, `Reference ${id}: ${c.reason}`);
  }
}
on("POST", "/api/talents/:id/draw", async ({ params, body }) => {
  const t = loadTalent(params.id);
  const refs = (body.refs || []).filter(Boolean);
  const tool = body.tool || "codex";
  await checkDrawAllowed(t, refs, tool);
  const kind = ["face", "sheet", "free"].includes(body.kind) ? body.kind : "free";
  const base = str(body.prompt, 12000);
  if (!base) throw httpError(400, "The prompt is empty.");
  // The sheet prompt carries its own "Do not beautify" sentence; elsewhere the line is added unless switched off.
  const prompt = body.prettify === true || kind === "sheet" ? base : `${base}\n\n${ANTI_PRETTIFY}`;
  const count = Math.min(Math.max(Number(body.count) || 1, 1), 6);
  const jobs = [];
  for (let i = 0; i < count; i++) jobs.push(jobView(enqueue("draw", t.id, { prompt, refs, tool, kind })));
  logEvent(t.id, "draw.requested", { count, refs, tool, kind });
  return { jobs };
});
on("POST", "/api/images/:id/edit", async ({ params, body }) => {
  const img = live("images", params.id);
  const t = loadTalent(img.talent_id);
  const tool = body.tool || "codex";
  await checkDrawAllowed(t, [img.id], tool);
  const changes = (body.changes || []).map((c) => str(c, 2000)).filter(Boolean);
  if (!changes.length) throw httpError(400, "Say the one thing to change.");
  if (changes.length > 3) throw httpError(400, "Up to three changes; beyond three it is a new picture.");
  const sheet = img.kind === "sheet";
  const closeUp = !!body.closeUp && sheet;
  let prompt = editPrompt({ sheet, keep: str(body.keep, 2000) || DEFAULT_KEEP, changes, closeUp, nowhere: str(body.nowhere, 500) });
  if (body.prettify !== true) prompt += `\n\n${ANTI_PRETTIFY}`;
  const instruction = closeUp ? `close-up only: ${changes.join("; ")}` : changes.join("; ");
  const job = enqueue("draw", t.id, { prompt, refs: [img.id], parentId: img.id, instruction, tool, kind: img.kind || "free" });
  return { job: jobView(job) };
});
on("POST", "/api/talents/:id/images", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertOrigin(t); assertUnlocked(t);
  const m = String(body.dataUrl || "").match(/^data:[^;]+;base64,(.+)$/);
  if (!m) throw httpError(400, "Send the picture as a data URL.");
  const img = storeImage(Buffer.from(m[1], "base64"), { talent_id: t.id, source: "upload", note: str(body.note, 500) });
  logEvent(t.id, "image.uploaded", { image: img.id, sha256: img.sha256 });
  touch(t.id);
  return { image: img.id };
});
on("POST", "/api/talents/:id/avatar", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertUnlocked(t);
  const img = live("images", body.image_id);
  if (img.talent_id !== t.id) throw httpError(400, "That picture belongs to another talent.");
  const c = checkImage(img);
  if (!c.ok) throw httpError(409, c.reason);
  update("talents", t.id, { avatar_image_id: img.id, updated_at: now() });
  logEvent(t.id, "avatar.chosen", { image: img.id, previous: t.avatar_image_id || null });
  return { ok: true };
});

on("POST", "/api/talents/:id/profile-photo", ({ params, body }) => { // the face shown in lists; the twin stays the avatar
  const t = loadTalent(params.id);
  assertUnlocked(t);
  const img = live("images", body.image_id);
  if (img.talent_id !== t.id) throw httpError(400, "That picture belongs to another talent.");
  const c = checkImage(img);
  if (!c.ok) throw httpError(409, c.reason);
  update("talents", t.id, { profile_image_id: img.id, updated_at: now() });
  logEvent(t.id, "profile_photo.chosen", { image: img.id, previous: t.profile_image_id || null });
  return { ok: true };
});

// ---- DNA ----
on("POST", "/api/talents/:id/dna", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertUnlocked(t);
  if (!SECTIONS[body.section]) throw httpError(400, "Unknown list.");
  const text = str(body.text, 600);
  if (!text) throw httpError(400, "Empty line.");
  insert("dna", { id: newId("dna"), talent_id: t.id, section: body.section, text, status: "confirmed", source: "me", created_at: now(), updated_at: now() });
  touch(t.id);
  return { ok: true };
});
on("PATCH", "/api/dna/:id", ({ params, body }) => {
  const l = live("dna", params.id);
  assertUnlocked(loadTalent(l.talent_id));
  const f = { updated_at: now() };
  if ("text" in body) { f.text = str(body.text, 600); if (!f.text) throw httpError(400, "Empty line."); }
  if ("status" in body) f.status = body.status === "confirmed" ? "confirmed" : "proposed";
  if (f.text && f.text !== l.text && l.source === "model") f.source = "model+me";
  update("dna", l.id, f);
  touch(l.talent_id);
  return { ok: true };
});
on("DELETE", "/api/dna/:id", ({ params }) => {
  const l = live("dna", params.id);
  update("dna", l.id, { deleted_at: now() });
  touch(l.talent_id);
  return { ok: true };
});
on("POST", "/api/talents/:id/dna/propose", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertOrigin(t); assertUnlocked(t);
  if (!t.life && !t.avatar_image_id) throw httpError(400, "Write their life (or choose a picture) first; the proposal starts from it.");
  const sections = (body.sections?.length ? body.sections : Object.keys(SECTIONS)).filter((s) => SECTIONS[s]);
  // a real person whose consent doesn't name Anthropic: the proposal is made from text only (their picture isn't sent)
  const noPicture = !t.avatar_image_id || (t.origin === "real" && !consentsOf(t.id).some((c) => c.active && c.providers.includes("anthropic")));
  if (!noPicture) assertPictureAllowed(t, "anthropic");
  return { job: jobView(enqueue("propose_dna", t.id, { sections, noPicture })) };
});

// ---- Rules ----
on("POST", "/api/talents/:id/banned", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertUnlocked(t);
  const kind = body.kind === "brand" ? "brand" : "topic";
  const text = str(body.text, 300);
  if (!text) throw httpError(400, "Empty.");
  insert("banned", { id: newId("ban"), talent_id: t.id, kind, text, created_at: now() });
  logEvent(t.id, "rules.banned.added", { kind, text });
  touch(t.id);
  return { ok: true };
});
on("DELETE", "/api/banned/:id", ({ params }) => {
  const b = live("banned", params.id);
  update("banned", b.id, { deleted_at: now() });
  logEvent(b.talent_id, "rules.banned.removed", { kind: b.kind, text: b.text });
  return { ok: true };
});
on("POST", "/api/talents/:id/exclusivities", ({ params, body }) => {
  const t = loadTalent(params.id);
  assertUnlocked(t);
  const e = { id: newId("exc"), talent_id: t.id, brand: str(body.brand, 200), category: str(body.category, 200), until: str(body.until, 10), note: str(body.note, 500), created_at: now() };
  if (!e.brand && !e.category) throw httpError(400, "A brand or a category.");
  if (e.until && !/^\d{4}-\d{2}-\d{2}$/.test(e.until)) throw httpError(400, "Until is a date (YYYY-MM-DD).");
  insert("exclusivities", e);
  logEvent(t.id, "rules.exclusivity.added", { brand: e.brand, category: e.category, until: e.until });
  touch(t.id);
  return { ok: true };
});
on("DELETE", "/api/exclusivities/:id", ({ params }) => {
  const e = live("exclusivities", params.id);
  update("exclusivities", e.id, { deleted_at: now() });
  logEvent(e.talent_id, "rules.exclusivity.removed", { brand: e.brand, category: e.category });
  return { ok: true };
});

// ---- jobs ----
on("POST", "/api/jobs/:id/retry", async ({ params, body }) => {
  const j = live("jobs", params.id);
  if (j.status !== "failed") throw httpError(400, "Only a failed job can be retried.");
  const payload = JSON.parse(j.payload);
  if (j.kind === "draw" && body.tool) {
    if (!TOOLS.includes(body.tool)) throw httpError(400, "Tool is codex, agy or free.");
    await checkDrawAllowed(loadTalent(j.talent_id), payload.refs || [], body.tool);
    payload.tool = body.tool;
  }
  update("jobs", j.id, { status: "queued", error: null, finished_at: null, payload: JSON.stringify(payload) });
  return { ok: true };
});
