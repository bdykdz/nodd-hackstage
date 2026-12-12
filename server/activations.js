// Brands and activations: brief (verbatim, versioned), rule check, ideas, treatments, wishes, files.
// The brief and the required words reach every model exactly as typed. Nothing is overwritten.
import crypto from "node:crypto";
import { all, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler } from "./jobs.js";
import { askJSON, imageBlock } from "./claude.js";
import { httpError, readVerified, readVerifiedFile, storeFile } from "./media.js";
import { isPast, today, untilText } from "./dates.js";
import { assertPictureAllowed, loadTalent, readiness, talentContext } from "./talents.js";

const str = (v, max = 4000) => (v == null ? null : String(v).trim().slice(0, max) || null);
const lines = (v) => (Array.isArray(v) ? v : String(v || "").split("\n")).map((x) => String(x)).filter((x) => x.trim()); // kept exactly as typed
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const live = (table, id) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, "Not found."); return r; };

// ---------- brands ----------
on("GET", "/api/brands", () => all("SELECT * FROM brands WHERE deleted_at IS NULL ORDER BY name"));
on("POST", "/api/brands", ({ body }) => {
  const b = { id: newId("brand"), name: str(body.name, 200), category: str(body.category, 200), products: str(body.products, 4000), restrictions: str(body.restrictions, 8000), created_at: now(), updated_at: now() };
  if (!b.name) throw httpError(400, "A brand needs a name.");
  return insert("brands", b);
});
on("PATCH", "/api/brands/:id", ({ params, body }) => {
  const b = live("brands", params.id);
  const f = { updated_at: now() };
  for (const k of ["name", "category", "products", "restrictions"]) if (k in body) f[k] = str(body[k], 8000);
  if ("name" in f && !f.name) throw httpError(400, "A brand needs a name.");
  update("brands", b.id, f);
  return { ok: true };
});
on("DELETE", "/api/brands/:id", ({ params }) => {
  const b = live("brands", params.id);
  update("brands", b.id, { deleted_at: now() }); // activations keep their own snapshot of the brand
  return { ok: true };
});

// ---------- helpers ----------
function talentsOf(activationId) {
  return all("SELECT talent_id FROM activation_talents WHERE activation_id=? ORDER BY position", activationId).map((r) => loadTalent(r.talent_id));
}
function latestBrief(activationId) {
  return one("SELECT * FROM briefs WHERE activation_id=? ORDER BY version DESC LIMIT 1", activationId);
}
function briefView(b) {
  return b && { ...b, required: JSON.parse(b.required), allowed: JSON.parse(b.allowed), not_claimed: JSON.parse(b.not_claimed),
    brand: JSON.parse(b.brand_snapshot), check: b.check_result ? JSON.parse(b.check_result) : null };
}
function assertTalentsUsable(talents) {
  for (const t of talents) {
    const r = readiness(t);
    if (!r.usable) {
      const why = [...r.blocked, ...["avatar", "dna", "rules"].filter((k) => !r[k].ok).map((k) => `${k === "dna" ? "DNA" : k[0].toUpperCase() + k.slice(1)}: ${r[k].why}`)];
      throw httpError(403, `${t.name || "This talent"} can't be used yet — ${why.join(" ")}`);
    }
  }
}
/** What the check depends on; if any of it changes, the check is stale. */
function checkBasis(brief, talents) {
  const brand = JSON.parse(brief.brand_snapshot);
  const rules = talents.map((t) => ({
    id: t.id,
    banned: all("SELECT kind, text FROM banned WHERE talent_id=? AND deleted_at IS NULL ORDER BY id", t.id),
    excl: all("SELECT brand, category, until FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL ORDER BY id", t.id).map((e) => ({ ...e, ended: isPast(e.until) })),
  }));
  return crypto.createHash("sha256").update(JSON.stringify({ text: brief.text, brand, rules, today: today() })).digest("hex");
}

/** Plain, fixed comparisons (no model): banned brand names and same-category exclusivities. */
function plainConflicts(brand, talents) {
  const stops = [], notices = [], info = [];
  for (const t of talents) {
    for (const b of all("SELECT * FROM banned WHERE talent_id=? AND kind='brand' AND deleted_at IS NULL", t.id)) {
      if (norm(b.text) && (norm(brand.name).includes(norm(b.text)) || norm(b.text).includes(norm(brand.name))))
        stops.push({ talent: t.name, rule: `Banned brand “${b.text}”`, why: `The brand is ${brand.name}.` });
    }
    for (const e of all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id)) {
      const label = [e.brand, e.category].filter(Boolean).join(" / ");
      const same = e.brand && norm(e.brand) === norm(brand.name);
      if (isPast(e.until)) { info.push({ talent: t.name, rule: `Exclusivity ${label}`, why: `ENDED on ${e.until}; no longer in force.` }); continue; }
      if (same) { info.push({ talent: t.name, rule: `Exclusivity ${label}`, why: `With this same brand, ${untilText(e.until)}.` }); continue; }
      if (e.category && brand.category && norm(e.category) === norm(brand.category))
        stops.push({ talent: t.name, rule: `Exclusivity ${label}`, why: `${e.brand ? `With ${e.brand}, a` : "A"}nother brand in the same category (${e.category}), ${untilText(e.until)}.` });
      else if (!e.category) notices.push({ talent: t.name, rule: `Exclusivity ${label}`, why: `No category recorded, ${untilText(e.until)}. Decide whether it covers ${brand.name}.` });
    }
  }
  return { stops, notices, info };
}

function brandText(brand) {
  return [`Brand: ${brand.name}`, brand.category && `Category: ${brand.category}`, brand.products && `Products: ${brand.products}`,
    brand.restrictions && `The brand's restrictions:\n${brand.restrictions}`].filter(Boolean).join("\n");
}
/** The brief block every model gets: verbatim brief, then the three lists exactly as typed. */
function briefText(b) {
  const bv = briefView(b);
  const list = (xs) => (xs.length ? xs.map((x) => `- ${x}`).join("\n") : "(none)");
  return [
    "THE CLIENT'S BRIEF, verbatim:", "<<<BRIEF", bv.text, "BRIEF>>>", "",
    "REQUIRED — the client's exact wording. It is required: it must appear in the finished ad exactly so, character for character:", list(bv.required), "",
    "ALLOWED — may be said, needn't be:", list(bv.allowed), "",
    "NOT TO BE CLAIMED — this limits claims, not imagination:", list(bv.not_claimed),
  ].join("\n");
}
function wishesText(activationId) {
  const ws = all("SELECT * FROM wishes WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", activationId);
  return ws.length ? `The user's wishes, in their own words:\n${ws.map((w) => `- ${w.text}`).join("\n")}` : "";
}
/** Uploaded files as content blocks (text inline, PDF as a document, pictures as images). */
function fileBlocks(activationId) {
  const blocks = [];
  for (const f of all("SELECT * FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", activationId)) {
    const buf = readVerifiedFile(f);
    if (f.mime === "application/pdf") blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: buf.toString("base64") }, title: f.name });
    else if (/^image\/(png|jpeg|webp|gif)$/.test(f.mime)) blocks.push({ type: "text", text: `File uploaded by the user: ${f.name}` }, imageBlock(buf, f.mime));
    else blocks.push({ type: "text", text: `File uploaded by the user: ${f.name}\n<<<FILE\n${buf.toString("utf8")}\nFILE>>>` });
  }
  return blocks;
}
/** Each talent: who they are (with DNA and dated rules) and, when consent allows, their avatar picture. */
function talentBlocks(talents) {
  const blocks = [];
  talents.forEach((t, i) => {
    if (t.avatar_image_id) {
      try { assertPictureAllowed(t, "anthropic"); const { img, buf } = readVerified(t.avatar_image_id); blocks.push(imageBlock(buf, img.mime)); }
      catch (e) { if (e.status === 409) throw e; /* no consent for Anthropic: text only */ }
    }
    blocks.push({ type: "text", text: `${talents.length > 1 ? `TALENT ${i + 1} OF ${talents.length}` : "THE TALENT"}${t.avatar_image_id ? " (their avatar picture is attached just above)" : ""}:\n${talentContext(t)}` });
  });
  return blocks;
}
function assertCanCreate(activationId) {
  const talents = talentsOf(activationId);
  assertTalentsUsable(talents);
  const b = latestBrief(activationId);
  if (!b) throw httpError(400, "No brief yet.");
  if (b.check_status === "stopped") throw httpError(403, "The rule check stopped this brief. Change the brief, the brand or the talent's rules, then check again.");
  if (!["clear", "notices"].includes(b.check_status)) throw httpError(409, b.check_status === "failed" ? "The rule check failed; run it again." : "The rule check hasn't finished yet.");
  if (b.check_basis !== checkBasis(b, talents)) throw httpError(409, "The brief, the brand or a talent's rules changed since the check (or the date moved past an end date). Check again.");
  return { talents, brief: b };
}
function ctxIntro(talents) {
  return [
    "You work with Nodd, a studio that makes short video ads, mostly for the Romanian market, in which a talent's AI twin is the star.",
    talents.length > 1 ? `This is a crossover: ${talents.map((t) => t.name).join(" and ")} are both the stars.` : `${talents[0].name} is the star.`,
    "Everything you get about the talent(s), the brand, the brief and the user's wishes follows. The brief, the lists and the wishes are exactly as the user typed them.",
  ].join("\n");
}

// ---------- activations ----------
function summary(a) {
  const brand = one("SELECT * FROM brands WHERE id=?", a.brand_id);
  const b = latestBrief(a.id);
  return { ...a, brand: b ? JSON.parse(b.brand_snapshot) : brand, talents: talentsOf(a.id).map((t) => ({ id: t.id, name: t.name, avatar_image_id: t.avatar_image_id })),
    briefVersion: b?.version || 0, checkStatus: b?.check_status || null,
    ideas: one("SELECT COUNT(*) n FROM ideas WHERE activation_id=?", a.id).n,
    treatments: one("SELECT COUNT(*) n FROM treatments WHERE activation_id=?", a.id).n };
}
on("GET", "/api/activations", () => all("SELECT * FROM activations ORDER BY updated_at DESC").map(summary));
on("POST", "/api/activations", ({ body }) => {
  const brand = live("brands", body.brand_id);
  const ids = [...new Set((body.talent_ids || []).filter(Boolean))];
  if (ids.length < 1 || ids.length > 2) throw httpError(400, "Choose one talent, or two for a crossover.");
  const talents = ids.map(loadTalent);
  assertTalentsUsable(talents);
  if (!str(body.brief, 50000)) throw httpError(400, "Paste the brand's brief.");
  const a = insert("activations", { id: newId("act"), brand_id: brand.id, created_at: now(), updated_at: now() });
  ids.forEach((id, i) => insert("activation_talents", { activation_id: a.id, talent_id: id, position: i }));
  const b = newBrief(a.id, body, brand);
  for (const t of talents) logEvent(t.id, "activation.created", { activation: a.id, brand: brand.name });
  return { id: a.id, brief: b.id };
});
function newBrief(activationId, body, brand) {
  const text = String(body.brief ?? body.text ?? "");
  if (!text.trim()) throw httpError(400, "The brief is empty.");
  const prev = latestBrief(activationId);
  const b = insert("briefs", {
    id: newId("brief"), activation_id: activationId, version: (prev?.version || 0) + 1, text, // exactly as typed
    required: JSON.stringify(lines(body.required)), allowed: JSON.stringify(lines(body.allowed)), not_claimed: JSON.stringify(lines(body.not_claimed)),
    brand_snapshot: JSON.stringify({ id: brand.id, name: brand.name, category: brand.category, products: brand.products, restrictions: brand.restrictions }),
    check_status: "pending", created_at: now(),
  });
  run("UPDATE activations SET updated_at=? WHERE id=?", now(), activationId);
  startCheck(b);
  return b;
}
function startCheck(b) {
  update("briefs", b.id, { check_status: "running", check_result: null });
  enqueue("check_brief", null, { briefId: b.id }, b.activation_id);
}
on("GET", "/api/activations/:id", ({ params }) => {
  const a = live("activations", params.id);
  const talents = talentsOf(a.id);
  const briefs = all("SELECT * FROM briefs WHERE activation_id=? ORDER BY version DESC", a.id).map(briefView);
  const cur = briefs[0];
  return {
    activation: summary(a),
    talents: talents.map((t) => ({ id: t.id, name: t.name, handle: t.handle, avatar_image_id: t.avatar_image_id, readiness: readiness(t), dna: all("SELECT section, text FROM dna WHERE talent_id=? AND status='confirmed' AND deleted_at IS NULL", t.id) })),
    brands: all("SELECT * FROM brands WHERE deleted_at IS NULL ORDER BY name"),
    briefs,
    checkStale: cur && ["clear", "notices", "stopped"].includes(cur.check_status) ? cur.check_basis !== checkBasis(one("SELECT * FROM briefs WHERE id=?", cur.id), talents) : false,
    wishes: all("SELECT * FROM wishes WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", a.id),
    files: all("SELECT id, name, mime, bytes, sha256, created_at FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", a.id),
    ideas: all("SELECT * FROM ideas WHERE activation_id=? ORDER BY created_at DESC, sort", a.id).map((i) => ({ ...i, dna_used: JSON.parse(i.dna_used || "[]") })),
    treatments: all("SELECT * FROM treatments WHERE activation_id=? ORDER BY version DESC", a.id).map((t) => ({ ...t, used: JSON.parse(t.used || "{}") })),
    jobs: all("SELECT * FROM jobs WHERE activation_id=? ORDER BY created_at DESC LIMIT 80", a.id).map(jobView),
    costs: one("SELECT COALESCE(SUM(usd),0) usd, COUNT(*) calls FROM costs WHERE activation_id=?", a.id),
  };
});
on("POST", "/api/activations/:id/briefs", ({ params, body }) => {
  const a = live("activations", params.id);
  const brand = body.brand_id ? live("brands", body.brand_id) : live("brands", a.brand_id);
  if (brand.id !== a.brand_id) update("activations", a.id, { brand_id: brand.id });
  const b = newBrief(a.id, body, brand);
  return { id: b.id, version: b.version };
});
on("POST", "/api/briefs/:id/check", ({ params }) => {
  const b = live("briefs", params.id);
  const brand = one("SELECT * FROM brands WHERE id=?", JSON.parse(b.brand_snapshot).id);
  // A re-check uses the brand as it is now (its category or name may have been corrected).
  if (brand && !brand.deleted_at) update("briefs", b.id, { brand_snapshot: JSON.stringify({ id: brand.id, name: brand.name, category: brand.category, products: brand.products, restrictions: brand.restrictions }) });
  startCheck(live("briefs", b.id));
  return { ok: true };
});
on("POST", "/api/briefs/:id/split", ({ params }) => {
  const b = live("briefs", params.id);
  return { job: jobView(enqueue("split_brief", null, { briefId: b.id }, b.activation_id)) };
});

// wishes & files
on("POST", "/api/activations/:id/wishes", ({ params, body }) => {
  const a = live("activations", params.id);
  const text = String(body.text ?? "");
  if (!text.trim()) throw httpError(400, "Empty wish.");
  insert("wishes", { id: newId("wish"), activation_id: a.id, text, created_at: now() });
  return { ok: true };
});
on("DELETE", "/api/wishes/:id", ({ params }) => { update("wishes", live("wishes", params.id).id, { deleted_at: now() }); return { ok: true }; });
const MIMES = { ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
on("POST", "/api/activations/:id/files", ({ params, body }) => {
  const a = live("activations", params.id);
  const name = str(body.name, 200) || "file";
  const ext = (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
  const mime = MIMES[ext];
  if (!mime) throw httpError(400, `I can pass on .txt, .md, .csv, .pdf, .png, .jpg and .webp files. ${ext || "This file"} isn't one of them yet.`);
  const m = String(body.dataUrl || "").match(/^data:[^;]*;base64,(.+)$/);
  if (!m) throw httpError(400, "Send the file as a data URL.");
  const f = storeFile(Buffer.from(m[1], "base64"), name, { activation_id: a.id, mime });
  return { id: f.id };
});
on("DELETE", "/api/files/:id", ({ params }) => { update("files", live("files", params.id).id, { deleted_at: now() }); return { ok: true }; });

// ideas & treatments
on("POST", "/api/activations/:id/ideas", ({ params, body }) => {
  const a = live("activations", params.id);
  const { brief } = assertCanCreate(a.id);
  const calls = Math.min(Math.max(Number(body.calls) || 4, 1), 8);
  const per = Math.min(Math.max(Number(body.per) || 4, 1), 10);
  const runId = newId("run");
  const jobs = [];
  for (let i = 0; i < calls; i++) jobs.push(jobView(enqueue("ideas", null, { runId, briefId: brief.id, per }, a.id)));
  return { runId, jobs };
});
on("POST", "/api/activations/:id/treatments/generate", ({ params, body }) => {
  const a = live("activations", params.id);
  const { brief } = assertCanCreate(a.id);
  const idea = body.idea_id ? live("ideas", body.idea_id) : null;
  if (idea && idea.activation_id !== a.id) throw httpError(400, "That idea belongs to another activation.");
  return { job: jobView(enqueue("treatment", null, { briefId: brief.id, ideaId: idea?.id || null }, a.id)) };
});
on("POST", "/api/activations/:id/treatments", ({ params, body }) => {
  const a = live("activations", params.id);
  const text = String(body.text ?? "");
  if (!text.trim()) throw httpError(400, "The treatment is empty.");
  const parent = body.parent_id ? live("treatments", body.parent_id) : null;
  const prev = one("SELECT MAX(version) v FROM treatments WHERE activation_id=?", a.id).v || 0;
  const t = insert("treatments", { id: newId("trt"), activation_id: a.id, brief_id: latestBrief(a.id)?.id, version: prev + 1, text, source: "me",
    idea_id: parent?.idea_id || null, parent_id: parent?.id || null, used: "{}", created_at: now() });
  run("UPDATE activations SET updated_at=? WHERE id=?", now(), a.id);
  return { id: t.id, version: t.version };
});

// ---------- jobs ----------
registerHandler("check_brief", async ({ briefId }, job) => {
  const b = live("briefs", briefId);
  const talents = talentsOf(b.activation_id);
  const brand = JSON.parse(b.brand_snapshot);
  const basis = checkBasis(b, talents);
  const plain = plainConflicts(brand, talents);
  // The model reads the brief for meaning: banned topics and brands, and exclusivities whose category may be the same in other words.
  const items = [];
  for (const t of talents) {
    for (const x of all("SELECT * FROM banned WHERE talent_id=? AND deleted_at IS NULL", t.id)) items.push({ talent: t.name, kind: x.kind === "brand" ? "banned brand" : "banned topic", rule: x.text });
    for (const e of all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id)) {
      if (isPast(e.until) || (e.brand && norm(e.brand) === norm(brand.name))) continue;
      if (e.category && brand.category && norm(e.category) === norm(brand.category)) continue; // already a plain stop
      items.push({ talent: t.name, kind: "exclusivity", rule: `${[e.brand, e.category].filter(Boolean).join(" / ")}, ${untilText(e.until)}` });
    }
  }
  let model = [], usd = 0;
  if (items.length) {
    const schema = { type: "object", additionalProperties: false, required: ["findings"], properties: { findings: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["index", "verdict", "quote", "why"],
      properties: { index: { type: "integer" }, verdict: { type: "string", enum: ["conflict", "possible", "none"] }, quote: { type: "string" }, why: { type: "string" } } } } } };
    const res = await askJSON({
      purpose: "rule check", jobId: job.id, activationId: b.activation_id, effort: "medium", schema,
      system: [
        "You check a client's brief against a talent's rules before any idea is made. You do not judge the brief's quality.",
        "For each numbered rule say: conflict (the brief or the brand clearly falls under it), possible (it might; the user should look), or none.",
        "For a banned topic or brand: does the brief ask for, mention or depend on it? For an exclusivity: is this brand in the same category as the exclusive brand/category, even if named differently?",
        "quote: the words of the brief that matter (empty if none). why: one plain sentence.",
      ].join("\n"),
      content: [{ type: "text", text: `${brandText(brand)}\n\n${briefText(b)}\n\nRULES:\n${items.map((x, i) => `${i}. [${x.talent}] ${x.kind}: ${x.rule}`).join("\n")}` }],
    });
    usd = res.usd;
    model = res.data.findings.filter((f) => items[f.index] && f.verdict !== "none").map((f) => ({ ...items[f.index], ...f }));
  }
  const stops = [...plain.stops], notices = [...plain.notices];
  for (const f of model) {
    const row = { talent: f.talent, rule: `${f.kind[0].toUpperCase()}${f.kind.slice(1)} “${f.rule}”`, why: f.why, quote: f.quote, by: "model" };
    (f.verdict === "conflict" ? stops : notices).push(row);
  }
  const status = stops.length ? "stopped" : notices.length ? "notices" : "clear";
  update("briefs", b.id, { check_status: status, check_result: JSON.stringify({ stops, notices, info: plain.info, at: now(), usd }), check_basis: basis });
  return { status, usd };
});

registerHandler("split_brief", async ({ briefId }, job) => {
  const b = live("briefs", briefId);
  const schema = { type: "object", additionalProperties: false, required: ["required", "allowed", "not_claimed"],
    properties: { required: { type: "array", items: { type: "string" } }, allowed: { type: "array", items: { type: "string" } }, not_claimed: { type: "array", items: { type: "string" } } } };
  const { data, usd } = await askJSON({
    purpose: "split brief", jobId: job.id, activationId: b.activation_id, effort: "medium", schema,
    system: [
      "Split a client's brief into three lists, in the client's own words: copy each item from the brief character for character, never paraphrase.",
      "REQUIRED: wording that must appear exactly so (slogans, legal lines, names, prices the client requires). ALLOWED: what may be said but needn't be. NOT TO BE CLAIMED: claims the client forbids (it limits claims, not imagination).",
      "Leave a list empty when the brief has nothing for it.",
    ].join("\n"),
    content: [{ type: "text", text: `<<<BRIEF\n${b.text}\nBRIEF>>>` }],
  });
  // Mark any item that isn't found word for word in the brief, so nothing paraphrased slips in unnoticed.
  const mark = (xs) => xs.map((x) => ({ text: x, verbatim: b.text.includes(x) }));
  return { required: mark(data.required), allowed: mark(data.allowed), not_claimed: mark(data.not_claimed), usd };
});

registerHandler("ideas", async ({ runId, briefId, per }, job) => {
  const b = live("briefs", briefId);
  const talents = talentsOf(b.activation_id);
  const brand = JSON.parse(b.brand_snapshot);
  const schema = { type: "object", additionalProperties: false, required: ["beginnings"], properties: { beginnings: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["text", "dna_used"],
    properties: { text: { type: "string" }, dna_used: { type: "array", items: { type: "string" } } } } } } };
  const { data, usd } = await askJSON({
    purpose: "ideas", jobId: job.id, activationId: b.activation_id, schema,
    system: [
      ctxIntro(talents),
      `Write ${per} beginnings of ideas for this ad, unlike each other. They are unfinished: in any form, with no endings needed. Do not rank them or pick a favourite; the user chooses.`,
      "Each may say which lines of the talent's DNA it uses (dna_used, quoting the lines; empty if none).",
      "The REQUIRED words are required in the finished ad; a beginning needn't contain them.",
    ].join("\n"),
    content: [...talentBlocks(talents), ...fileBlocks(b.activation_id),
      { type: "text", text: [brandText(brand), "", briefText(b), "", wishesText(b.activation_id)].join("\n") }],
  });
  for (const x of data.beginnings) {
    insert("ideas", { id: newId("idea"), activation_id: b.activation_id, brief_id: b.id, run_id: runId, job_id: job.id, text: x.text,
      dna_used: JSON.stringify(x.dna_used || []), sort: Math.random(), created_at: one("SELECT created_at FROM jobs WHERE id=?", job.id).created_at });
  }
  return { count: data.beginnings.length, usd };
});

registerHandler("treatment", async ({ briefId, ideaId }, job) => {
  const b = live("briefs", briefId);
  const talents = talentsOf(b.activation_id);
  const brand = JSON.parse(b.brand_snapshot);
  const idea = ideaId ? live("ideas", ideaId) : null;
  const wishes = all("SELECT id FROM wishes WHERE activation_id=? AND deleted_at IS NULL", b.activation_id).map((w) => w.id);
  const files = all("SELECT id FROM files WHERE activation_id=? AND deleted_at IS NULL", b.activation_id).map((f) => f.id);
  const { data, usd } = await askJSON({
    purpose: "treatment", jobId: job.id, activationId: b.activation_id,
    schema: { type: "object", additionalProperties: false, required: ["treatment"], properties: { treatment: { type: "string" } } },
    system: [
      ctxIntro(talents),
      idea ? "Develop the beginning the user picked into a treatment." : "Write a treatment for this ad.",
      "A treatment is the ad written so that someone could film it. Write it in Romanian, as long as it needs.",
      "The REQUIRED words must appear in the ad exactly as written, character for character.",
      "No length is preferred; only the client or the place it runs can fix one.",
    ].join("\n"),
    content: [...talentBlocks(talents), ...fileBlocks(b.activation_id),
      { type: "text", text: [brandText(brand), "", briefText(b), "", wishesText(b.activation_id),
        idea ? `\nThe beginning the user picked:\n<<<BEGINNING\n${idea.text}\nBEGINNING>>>` : ""].join("\n") }],
  });
  const prev = one("SELECT MAX(version) v FROM treatments WHERE activation_id=?", b.activation_id).v || 0;
  const t = insert("treatments", { id: newId("trt"), activation_id: b.activation_id, brief_id: b.id, version: prev + 1, text: data.treatment,
    source: "model", idea_id: idea?.id || null, used: JSON.stringify({ wishes, files, brief_version: b.version }), job_id: job.id, created_at: now() });
  run("UPDATE activations SET updated_at=? WHERE id=?", now(), b.activation_id);
  return { treatment: t.id, version: t.version, usd };
});
