// The agency web app's API (web/, served at /app), built to the agency handoff. Signing in is Better Auth's
// (server/auth.js, at /api/auth/*); everything under /api/agency/ needs its session.
import { all, db, getSetting, insert, newId, now, one } from "./db.js";
import { askJSON } from "./claude.js";
import { latestBrief, newBrief, startCheck } from "./activations.js";
import { enqueue, jobView } from "./jobs.js";
import { readiness, loadTalent, facePhoto, consentsOf } from "./talents.js";
import "./match.js";
import "./tiktok.js";
import { campaignApi, scriptsOf } from "./agency-campaign.js";
import { rosterApi } from "./agency-roster.js";
import { videoStage, videosApi, videosOf } from "./agency-videos.js";
import { editorApi } from "./editor.js";
import { httpError } from "./media.js";
import { addAsset, attachBrandAssets, brandByName, brandsApi, campaignAssetsApi, campaignBrand } from "./agency-brands.js";
import { sessionOf } from "./auth.js";
import { pushApi } from "./push.js";
import { E, LANGS, T, langOf, setLang } from "./i18n.js";
import { campaignCreatorApi, campaignInviteView, canSignIn, creatorStage, declinedOn, inviteToCampaign, rosterInviteApi } from "./creator.js";

db.exec("DROP TABLE IF EXISTS agency_codes; DROP TABLE IF EXISTS agency_sessions;"); // the first sign-in, before Better Auth

const initials = (email) => email.split("@")[0].split(/[._-]/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "AS";

// ---------- campaigns: today's activations, read as the agency sees them ----------
const STAGES = ["Brief", "Match", "Scripts", "Videos", "Export", "Done"];
function campaignOf(a) {
  const brand = one("SELECT name FROM brands WHERE id=?", a.brand_id);
  const brief = one("SELECT id FROM briefs WHERE activation_id=? ORDER BY version DESC LIMIT 1", a.id);
  const talent = one("SELECT t.id, t.name, t.avatar_image_id, t.profile_image_id FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  const scripts = one("SELECT status FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  // task: what the agency has to do next, as the Review tab says it (only when the campaign waits on them)
  let stage, detail, status, task = null;
  const video = talent && videoStage(a); // once a video is asked for, the campaign is at Videos (then Export, Done)
  if (!brief) [stage, detail, status] = ["Brief", T("st.briefMissing"), "draft"];
  else if (!talent) {
    const m = matchJob(a.id);
    if (m && ["queued", "running"].includes(m.status)) [stage, detail, status] = ["Match", T("st.finding"), "making"];
    else [stage, detail, status, task] = ["Match", m?.status === "done" ? T("st.shortlisted", { n: JSON.parse(m.result).shortlist.length }) : T("st.noCreator"), "pick", T("task.pick")];
  }
  else if (video) ({ stage, detail, status, task } = video);
  else if (scripts?.status === "running") [stage, detail, status] = ["Scripts", T("st.scriptsWriting"), "making"];
  else if (scripts?.status === "ready") {
    const sv = scriptsOf(a), n = sv.scripts.length, done = sv.answered;
    if (done < n) [stage, detail, status, task] = ["Scripts", done ? T("st.answered", { done, n }) : T("st.toReview", { n }), "review", done ? T("task.reviewMore", { n: n - done }) : T("task.review", { n })];
    else [stage, detail, status] = ["Scripts", T("st.answered", { done: n, n }), "review"];
  }
  else if (scripts?.status === "failed") [stage, detail, status, task] = ["Scripts", T("st.scriptsStopped"), "review", T("task.writeAgain")];
  else [stage, detail, status, task] = ["Scripts", T("st.noScripts"), "review", T("task.write")];
  const cs = creatorStage(a); // the creator app's side: an invite waiting or declined, her requests, things waiting on her
  if (cs && !talent && cs.stage === "Match") [stage, detail, status, task] = [cs.stage, cs.detail, cs.status, cs.task];
  else if (cs && talent && cs.stage !== "Match" && (cs.task || (cs.onlyIfIdle && !task))) [detail, status, task] = [cs.detail, cs.status, cs.task ?? task];
  return {
    id: a.id, name: a.title ? `${brand?.name} · ${a.title}` : brand?.name || "", title: a.title || null, brand: brand?.name || "",
    creator: talent ? { id: talent.id, name: talent.name, photo: facePhoto(talent) } : null,
    stage, detail, status, task, due: a.due || null, created_at: a.created_at,
  };
}

/** /api/agency/* : returns true when it answered. */
export async function agencyApi(req, res, url, body, send) {
  if (!url.pathname.startsWith("/api/agency/")) return false;
  const p = url.pathname.slice("/api/agency".length), M = req.method;
  const s = await sessionOf(req);
  if (!s) throw E(401, "err.signIn", {}, "Sign in first.");
  const lang = langOf(s.user.id);
  const push = pushApi("agency", s.user.id, M, p, body, req.headers["user-agent"]); // their devices, inbox and mute settings (server/push.js)
  if (push !== undefined) { send(res, 200, push); return true; }
  if (M === "GET" && p === "/me") { send(res, 200, { email: s.user.email, name: s.user.name || null, initials: initials(s.user.email), lang }); return true; }
  if (M === "PUT" && p === "/me") { setLang(s.user.id, body?.lang); send(res, 200, { lang: body.lang }); return true; }
  const L = LANGS[lang || "en"];
  if (M === "GET" && p === "/campaigns") {
    const list = all("SELECT * FROM activations ORDER BY created_at DESC").map(campaignOf);
    send(res, 200, { campaigns: list, stages: STAGES, review: list.filter((c) => c.task).length });
    return true;
  }
  if (M === "GET" && p === "/review") { // everything waiting on the agency, by campaign deadline (none last), then oldest first
    const list = all("SELECT * FROM activations ORDER BY created_at").map(campaignOf);
    const items = list.filter((c) => c.task).sort((x, y) => (x.due || "9999").localeCompare(y.due || "9999") || x.created_at.localeCompare(y.created_at));
    send(res, 200, { items, campaigns: list.reverse(), review: items.length });
    return true;
  }
  if (M === "POST" && p === "/brief/read") { send(res, 200, await readBrief(body?.text, L)); return true; }
  if (M === "GET" && p === "/creators") {
    send(res, 200, { creators: all("SELECT id, name, handle, avatar_image_id, profile_image_id FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map((t) => ({ id: t.id, name: t.name || "", handle: t.handle || null, photo: facePhoto(t) })) });
    return true;
  }
  { const out = rosterInviteApi(M, p, body, s, lang || "en"); if (out !== undefined) { send(res, 200, out); return true; } } // 2.07 the invite to join
  if (p === "/roster" || p.startsWith("/roster/")) { const out = await rosterApi(M, p, body, L, lang); if (out !== undefined) { send(res, 200, out); return true; } }
  if (M === "POST" && p === "/campaigns") { send(res, 200, createCampaign(body || {}, L)); return true; }
  if (p === "/brands" || p.startsWith("/brands/")) { const out = brandsApi(M, p, body); if (out !== undefined) { send(res, 200, out); return true; } }
  const mm = p.match(/^\/campaigns\/([\w-]+)\/(match|pick)$/);
  if (mm) {
    const a = one("SELECT * FROM activations WHERE id=?", mm[1]);
    if (!a) throw E(404, "err.noCampaign", {}, "No such campaign.");
    if (M === "GET" && mm[2] === "match") { send(res, 200, matchView(a)); return true; }
    if (M === "POST" && mm[2] === "match") { startMatch(a, L); send(res, 200, matchView(a)); return true; }
    if (M === "POST" && mm[2] === "pick") { send(res, 200, pick(a, body?.talent_id, !!body?.manual)); return true; }
  }
  const cm = p.match(/^\/campaigns\/([\w-]+)(\/.*)?$/);
  if (cm && cm[1] !== "new") {
    const a = one("SELECT * FROM activations WHERE id=?", cm[1]);
    if (!a) throw E(404, "err.noCampaign", {}, "No such campaign.");
    if (M === "GET" && !cm[2]) { send(res, 200, campaignView(a, L)); return true; }
    const cc = campaignCreatorApi(a, M, cm[2] || "", body); // the creator app's side: invite, scripts sent, her answers
    if (cc !== undefined) { send(res, 200, cc); return true; }
    const ed = await editorApi(a, M, cm[2] || "", body, lang); // the video editor (server/editor.js)
    if (ed !== undefined) { send(res, 200, ed); return true; }
    const v = await videosApi(a, M, cm[2] || "", body, () => { const t = one("SELECT t.name FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id); return { scripts: scriptsOf(a), who: t?.name?.split(" ")[0] || "", by: s.user.email }; });
    if (v !== undefined) { send(res, 200, v); return true; }
    const ba = campaignAssetsApi(a, M, cm[2] || "", body);
    if (ba !== undefined) { send(res, 200, ba); return true; }
    const out = campaignApi(a, M, cm[2] || "", body, L);
    if (out !== undefined) { send(res, 200, out); return true; }
  }
  throw E(404, "err.noRoute", {}, "No such route.");
}

// ---------- new brief (3.01–3.05) ----------
const clean = (v, max = 400) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const LIST = { type: "array", items: { type: "string" } };
const READ_SCHEMA = { type: "object", additionalProperties: false, required: ["brand", "product", "category", "goal", "placement", "title", "summary", "rules"], properties: {
  brand: { type: "string" }, product: { type: "string" }, category: { type: "string" }, goal: { type: "string" }, placement: { type: "string" }, title: { type: "string" }, summary: { type: "string" },
  rules: { type: "object", additionalProperties: false, required: ["required", "show", "never", "format"], properties: { required: LIST, show: LIST, never: LIST, format: LIST } } } };
/** 3.01: Nodd reads the brand, product, category, goal and placement from the brief as the brand wrote it. Nothing is saved. */
async function readBrief(text, L) {
  text = typeof text === "string" ? text : "";
  if (text.trim().length < 20) throw E(400, "err.pasteBrief", {}, "Paste the brief first.");
  if (text.length > 50000) throw E(400, "err.briefLong", {}, "That brief is too long.");
  const { data } = await askJSON({
    purpose: "brief read", effort: "low", schema: READ_SCHEMA,
    system: [
      "An agency pasted a brief exactly as a brand sent it. Read what it says; don't add anything it doesn't say.",
      "brand: the brand's name. product, category, goal, placement: as the brief gives them, in a few words each; empty when the brief doesn't say.",
      "title: a short name for this campaign, 2 to 4 words, from the brief. summary: one short line, e.g. \"Lumo Lime, sparkling water · Lumo's TikTok · get 18–24s to try it at 3 lei\".",
      `Write product, category, goal, placement, title and summary in ${L}; keep names as the brief writes them.`,
      "rules: what the brief itself requires, each item one short line, only what the brief says (empty lists when it says nothing):",
      "- required: words, slogans, legal lines or names that must appear in the ad exactly so; copy each character for character from the brief, nothing else on the line.",
      "- show: what must be shown (the product, the label, a moment), in the brief's own words.",
      "- never: what is forbidden (words, claims, things on screen, other brands), in the brief's own words.",
      "- format: length, aspect, format or placement constraints (e.g. \"15 s\", \"9:16\"), in the brief's own words.",
      "Keep the brief's language for the rules.",
    ].join("\n"),
    content: [{ type: "text", text: `<<<BRIEF\n${text}\nBRIEF>>>` }],
  });
  return data;
}
const COUNTRIES = ["Romania", "Moldova", "Anywhere"], AGES = ["18–24", "25–34", "35+"], GENDERS = ["All", "Mostly women", "Mostly men"];
const AGE_RE = /^(\d{1,2})\s*(–|-|—)\s*(\d{1,2})$|^(\d{1,2})\s*\+$/;
/** The audience (3.03): several countries (named or free), several age bands, a gender, particular groups in the agency's
 * words. Older clients send one {country, age, gender}; both are accepted. Stored with a one-line text the rest of the
 * pipeline reads (country, age, gender keep their old meaning: the list joined). */
export function audienceOf(a0 = {}) {
  const list = (v, max = 12) => [...new Set((Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map((x) => clean(x, 80)).filter(Boolean))].slice(0, max);
  let countries = list(a0.countries ?? a0.country), ages = list(a0.ages ?? a0.age), groups = list(a0.groups, 20);
  const gender = clean(a0.gender ?? (Array.isArray(a0.genders) ? a0.genders[0] : ""), 40) || "All";
  if (countries.includes("Anywhere")) countries = [];
  if (!GENDERS.includes(gender) || ages.some((x) => !AGES.includes(x) && !AGE_RE.test(x))) throw E(400, "err.audience", {}, "Pick the audience.");
  if (a0.country !== undefined && !a0.countries && !COUNTRIES.includes(a0.country)) throw E(400, "err.audience", {}, "Pick the audience.");
  const text = [countries.length ? countries.join(", ") : "Anywhere", ages.length ? `ages ${ages.join(", ")}` : "all ages", gender === "All" ? "all genders" : gender.toLowerCase(), ...groups].join(" · ");
  return { countries, ages, gender, groups, country: countries.join(", ") || "Anywhere", age: ages.join(", "), text };
}
/** 3.05 "Find creators": the campaign, its brief (version 1) and the brand (found by name, or added). The creator is picked at matching. */
function createCampaign(b, L) {
  const text = typeof b.text === "string" ? b.text : "";
  if (!text.trim()) throw E(400, "err.pasteBrief", {}, "Paste the brief first.");
  const r = b.read || {};
  const name = clean(r.brand, 200);
  if (!name && !b.brand_id) throw E(400, "err.noBrand", {}, "Nodd couldn't find the brand's name in the brief; add it to the brief.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.due || "") || b.due < new Date().toISOString().slice(0, 10)) throw E(400, "err.deadline", {}, "Pick a deadline from today on.");
  const aud = audienceOf(b.audience || {});
  const named = b.named_talent_id ? one("SELECT id FROM talents WHERE id=? AND withdrawn_at IS NULL", b.named_talent_id) : null;
  if (b.named_talent_id && !named) throw E(400, "err.notOnRoster", {}, "That creator isn't on your roster.");
  // the brand picked in the brief (one on file), else found by the name read from the brief, else added
  let brand = b.brand_id ? one("SELECT * FROM brands WHERE id=? AND deleted_at IS NULL", b.brand_id) : brandByName(name);
  if (b.brand_id && !brand) throw E(400, "err.noBrand2", {}, "No such brand.");
  if (!brand) brand = insert("brands", { id: newId("brand"), name, category: clean(r.category, 200) || null, products: clean(r.product, 400) || null, restrictions: null, created_at: now(), updated_at: now() });
  const a = insert("activations", { id: newId("act"), brand_id: brand.id, title: clean(r.title, 80) || null, due: b.due,
    audience: JSON.stringify(aud), named_talent_id: named?.id || null, created_at: now(), updated_at: now() });
  const rules = (Array.isArray(b.brand_rules) ? b.brand_rules : []).map((x) => clean(x, 1000)).filter(Boolean).slice(0, 30);
  // words the brief requires exactly so (read from it, kept or removed by the agency): the pipeline checks them on screen
  const required = (Array.isArray(b.required) ? b.required : []).map((x) => clean(x, 500)).filter(Boolean).slice(0, 20);
  newBrief(a.id, { brief: text, brand_rules: rules, required,
    read: { product: clean(r.product), category: clean(r.category), goal: clean(r.goal), placement: clean(r.placement), summary: clean(r.summary) } }, brand);
  for (const x of (Array.isArray(b.assets) ? b.assets : []).slice(0, 30)) addAsset(brand.id, x); // uploaded in the brief: kept with the brand
  attachBrandAssets(a);
  startMatch(a, L);
  return { id: a.id };
}

// ---------- finding creators, shortlist (3.06–3.09; the work is in server/match.js) ----------
const matchJob = (id) => one("SELECT * FROM jobs WHERE activation_id=? AND kind='match_creators' ORDER BY created_at DESC LIMIT 1", id);
function startMatch(a, L) {
  if (one("SELECT 1 FROM activation_talents WHERE activation_id=?", a.id)) throw E(409, "err.hasCreator", {}, "This campaign already has its creator.");
  if (!latestBrief(a.id)) throw E(400, "err.noBrief", {}, "This campaign has no brief yet.");
  const m = matchJob(a.id);
  if (m && ["queued", "running"].includes(m.status)) return m;
  return enqueue("match_creators", null, { activationId: a.id, lang: L }, a.id);
}
function briefFacts(a) {
  const b = latestBrief(a.id), read = b?.read ? JSON.parse(b.read) : {}, aud = a.audience ? JSON.parse(a.audience) : null;
  return b && { summary: read.summary || "", product: read.product || "", goal: read.goal || "", placement: read.placement || "",
    audience: aud || null,
    rules: JSON.parse(b.brand_rules || "[]"), due: a.due || null, text: b.text };
}
/** 4.01–4.08: the campaign with its creator, the brief and its rule check, and the scripts. */
function campaignView(a, L) {
  const b = latestBrief(a.id);
  const t = one("SELECT t.id, t.name, t.handle, t.avatar_image_id, t.profile_image_id FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  const check = b && { status: b.check_status, ...(b.check_result ? JSON.parse(b.check_result) : {}) };
  const scripts = scriptsOf(a, L);
  return {
    campaign: campaignOf(a), brief: briefFacts(a), check, brand: campaignBrand(a),
    creator: t ? { id: t.id, name: t.name, handle: t.handle || null, photo: facePhoto(t), consent: consentPills(t.id) } : null,
    scripts, videos: videosOf(a, scripts, t?.name?.split(" ")[0] || ""), cap: getSetting("video.cap_usd"), // the total limit (all films); each video's own cap is on its row (filmCap) and its page
    exported: JSON.parse(one("SELECT exports FROM campaign_exports WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id)?.exports || "null"),
  };
}
/** The creator's consent as the script card shows it (pills), from the consent records, never from a script's prose:
 * picture and voice covered or not, until when, and whether there's anything to watch. */
function consentPills(talentId) {
  const t = loadTalent(talentId);
  if (t.origin !== "real") return { synthetic: true };
  const on = consentsOf(t.id).filter((c) => c.active);
  const providers = new Set(on.flatMap((c) => c.providers));
  const until = on.some((c) => !c.until) ? null : on.map((c) => c.until).sort().at(-1) || null;
  return { synthetic: false, any: on.length > 0, image: ["higgsfield", "openai", "google", "openrouter"].some((p) => providers.has(p)), voice: providers.has("elevenlabs"), until };
}
function matchView(a) {
  const m = matchJob(a.id), j = m && jobView(m);
  const picked = one("SELECT t.id, t.name FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  return {
    campaign: campaignOf(a), picked: picked || null,
    brief: briefFacts(a),
    job: j ? { id: j.id, status: j.status, steps: Array.isArray(j.live) ? j.live : [], result: j.result, error: j.error } : null,
    invite: campaignInviteView(a.id), declined: declinedOn(a.id), // 4.01 / 4.02
  };
}
/** Invite (for now: pick). Creators can't sign in to Nodd yet, so the pick takes effect at once and the rule check runs with them.
 * manual: nobody fitted (3.09), so the agency picks a Ready creator from its roster itself; the brief's rule check then runs
 * with them as for any pick, and stops the brief if their own rules really refuse it. */
function pick(a, talentId, manual = false) {
  if (one("SELECT 1 FROM activation_talents WHERE activation_id=?", a.id)) throw E(409, "err.hasCreator", {}, "This campaign already has its creator.");
  const m = matchJob(a.id);
  const list = m?.status === "done" ? JSON.parse(m.result).shortlist : [];
  if (manual) {
    if (m?.status !== "done" || list.length) throw E(400, "err.fromShortlist", {}, "Pick a creator from the shortlist.");
    if (!one("SELECT 1 FROM talents WHERE id=? AND withdrawn_at IS NULL", talentId)) throw E(400, "err.notOnRoster", {}, "That creator isn't on your roster.");
  } else if (!list.some((c) => c.id === talentId)) throw E(400, "err.fromShortlist", {}, "Pick a creator from the shortlist.");
  const t = loadTalent(talentId);
  if (!readiness(t).usable) throw E(409, "err.notReady", { name: t.name }, `${t.name} isn't ready any more; find creators again.`);
  if (canSignIn(t)) { inviteToCampaign(a, t); return { ok: true, invited: true }; } // she answers in the creator app (C2.02); 4.01 meanwhile
  insert("activation_talents", { activation_id: a.id, talent_id: t.id, position: 0 });
  db.prepare("UPDATE activations SET updated_at=? WHERE id=?").run(now(), a.id);
  startCheck(latestBrief(a.id));
  return { ok: true };
}
