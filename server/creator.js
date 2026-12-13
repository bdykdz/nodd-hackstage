// The creator app (web/src/creator, served at /c) and what the agency does for creators: the invite to join (2.07),
// the campaign invite (3.07 → 4.01/4.02, C2.02/C2.03), sending scripts (4.08, 4.12), and the creator's answers on
// scripts and videos (C2.04–C2.09).
//
// Who: a creator signs in with Better Auth's emailed code (server/auth.js) using the email the agency stored on her roster
// entry (talents.email). Every /api/creator/ route works out her talent from that session and reads only her own rows:
// her talent, the campaigns she is the creator of or is invited to, her pictures and the films sent to her.
// /api/creator/* and /c/* are open past Cloudflare Access (the creators' bypass); the session is the only gate.
//
// Money: her approval of a script that the agency approved and sent starts that script's video (decided 2026-12-12),
// through the agency's own "Make the video" path (server/agency-videos.js): it buys the film within the cap; the voice
// allowance still holds. Nothing else here buys anything.
import { fromNodeHeaders } from "better-auth/node";
import { all, db, getSetting, insert, logEvent, newId, now, one, setSetting, update } from "./db.js";
import { E, LANGS, T } from "./i18n.js";
import { auth, creatorByEmail, creatorSessionOf } from "./auth.js";
import { PUBLIC_URL } from "./env.js";
import { consentsOf, facePhoto, readiness, DEFAULT_CONSENT_PROVIDERS } from "./talents.js";
import { latestBrief, startCheck } from "./activations.js";
import { startScripts } from "./scripts.js";
import { cardOf, scriptsOf } from "./agency-campaign.js";
import { exportOf, videosApi } from "./agency-videos.js";
import { readVerified } from "./media.js";
import { exportFile } from "./edits.js";
import { inviteEmail, sendMail } from "./mail.js";
import { isHerUpload, nextStep, progressOf, setupApi, setupView } from "./onboarding.js";
import { MAX_LOOKS, isHerLookSheet, looksApi, looksView, scriptLookView } from "./looks.js";
import { framesView, profileFrame } from "./frames.js";
import { redrawApi, redrawView } from "./redraw.js";
import { autoVoiceOf } from "./voice.js";
import { notifyEvents as N } from "./notify.js";
import { pushApi } from "./push.js";

db.exec(`
CREATE TABLE IF NOT EXISTS creator_invites(  -- the invite to join Nodd (2.07): her personal link /c/i/<code>
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, code TEXT NOT NULL UNIQUE, by_email TEXT, created_at TEXT NOT NULL,
  sent_at TEXT, opened_at TEXT, reminders TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS campaign_invites( -- the creator's yes or no to a campaign (waiting | accepted | declined | withdrawn)
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, talent_id TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL,
  opened_at TEXT, reminders TEXT NOT NULL DEFAULT '[]', reasons TEXT, note TEXT, answered_at TEXT);
CREATE TABLE IF NOT EXISTS script_sends(     -- a script version sent to the creator (4.08 all three, 4.12 a revised one)
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT NOT NULL, created_at TEXT NOT NULL, opened_at TEXT);
CREATE TABLE IF NOT EXISTS creator_answers(  -- every answer of the creator on a script version or a video's film; the latest per target counts
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, activation_id TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, version_id TEXT NOT NULL,
  answer TEXT NOT NULL, reasons TEXT, note TEXT, result TEXT, created_at TEXT NOT NULL);
`);
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn("consents", "method", "TEXT");      // 'hold' when the creator gave it herself in the app (C1.08)
addColumn("consents", "promises", "TEXT");    // JSON: the promises on the screen she held to agree to
addColumn("talents", "usage_limit", "INTEGER"); // videos a month (C1.20 / C3.08); null = no limit set
addColumn("talents", "setup_done_at", "TEXT");  // "Finish setup" in the creator app (C1.20)

// The fixed lists (docs/04-data-model.md). Keys go to the page; the page has the words in both languages.
export const REASONS = {
  script: ["never_say", "tone", "salesy", "long", "look", "claim"],
  video: ["looks_off", "voice_off", "lipsync", "not_how"],
  decline: ["not_my_brand", "clash", "no_time", "other"],
};
// The refused categories drawn on C1.20 / C3.08, kept as her banned topics (the rule checks and matching already read them).
export const CATEGORIES = ["Alcohol", "Gambling", "Politics", "Fast food"];
// What she agrees to on C1.08, word for word in English (the record keeps what the screen said, the providers included).
const PROMISES = [
  "Your face and voice: used only for videos you approve, one by one.",
  "Your rules, always: refused categories, usage limits and exclusivity are hard limits. Nobody can change them but you.",
  "Off whenever you want: hold one button to switch your twin off. You don't need anyone's permission.",
  "Who makes it: your photos and voice go only to the tools that make your twin and videos: Claude (Anthropic), Codex (OpenAI), Higgsfield and ElevenLabs.",
];
// What the hold grants (the owner, 2026-12-13): the default providers, and ElevenLabs for her voice (named on the screen).
export const HOLD_PROVIDERS = [...DEFAULT_CONSENT_PROVIDERS, "elevenlabs"];
/** Her active consent held in the app, if it names every provider the screen names now (an older one, without ElevenLabs, is asked again). */
const holdOf = (tid) => consentsOf(tid).filter((c) => c.method === "hold" && c.active && HOLD_PROVIDERS.every((p) => c.providers.includes(p))).at(-1) || null;

const first = (n) => String(n || "").split(" ")[0];
/** Her own photo in the creator app, on her own media route (she can't open /media/...): her front photo, else her twin. */
const initials = (email) => { const ps = String(email || "").split("@")[0].split(/[._-]/).filter(Boolean); return (ps.length > 1 ? ps.slice(0, 2).map((p) => p[0]) : [(ps[0] || "").slice(0, 2)]).join("").toUpperCase() || "AS"; };
const agencyName = () => getSetting("agency.name") || null;
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

/** May this roster entry sign in to the creator app? A real person with an email, not withdrawn. */
export const canSignIn = (t) => !!(t && t.origin === "real" && t.email && !t.withdrawn_at);

// ---------- the invite to join (2.07, C1.01) ----------
const inviteRow = (tid) => one("SELECT * FROM creator_invites WHERE talent_id=? ORDER BY created_at DESC LIMIT 1", tid);
const linkOf = (code) => `${PUBLIC_URL}/c/i/${code}`;
function ensureInvite(t, byEmail) {
  let r = inviteRow(t.id);
  if (!r) {
    const slug = first(t.name).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "").slice(0, 16) || "nodd";
    const code = `${slug}-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("")}`;
    r = insert("creator_invites", { id: newId("cinv"), talent_id: t.id, code, by_email: byEmail || null, created_at: now(), reminders: "[]" });
  }
  return r;
}
function inviteView(t, r) {
  const reminders = parse(r?.reminders, []);
  const last = reminders.at(-1) || r?.sent_at || null;
  return r ? { code: r.code, link: linkOf(r.code), sent_at: r.sent_at, opened_at: r.opened_at, reminders,
    remind_after: last ? new Date(Date.parse(last) + 24 * 3600e3).toISOString() : null, by: initials(r.by_email), agency: agencyName() } : null;
}
function inviteMail(t, r, lang, reminder = false) {
  return inviteEmail({ to: t.email, name: first(t.name), by: initials(r.by_email), agency: agencyName(), link: linkOf(r.code), lang, reminder });
}
/** The creator's own setup steps, in order, as 2.03 shows them after the agency's three. */
export function creatorSetup(t) {
  const inv = inviteRow(t.id);
  const hold = consentsOf(t.id).some((c) => c.method === "hold" && c.active);
  return [
    { k: "setup.invite", done: !!inv?.sent_at },
    { k: "setup.consent", done: hold },
    { k: "setup.photosVoice", done: !!t.photos_done_at },
    { k: "setup.twinReady", done: readiness(t).avatar.ok },
    { k: "setup.rulesSet", done: !!t.setup_done_at },
  ];
}

// ---------- the campaign invite (3.07 → 4.01 / 4.02 and C2.02 / C2.03) ----------
export const campaignInviteOf = (aid) => one("SELECT * FROM campaign_invites WHERE activation_id=? AND status IN ('waiting','declined') ORDER BY created_at DESC LIMIT 1", aid);
export const declinedOn = (aid) => all("SELECT talent_id FROM campaign_invites WHERE activation_id=? AND status='declined'", aid).map((r) => r.talent_id);
/** The agency's "Invite": a creator who can sign in gets a campaign invite and answers it; anyone else is picked at once. */
export function inviteToCampaign(a, t) {
  if (campaignInviteOf(a.id)?.status === "waiting") throw E(409, "c.err.inviteWaiting", {}, "An invite for this campaign is already waiting.");
  if (declinedOn(a.id).includes(t.id)) throw E(409, "c.err.declined", { name: first(t.name) }, `${first(t.name)} declined this campaign.`);
  const inv = insert("campaign_invites", { id: newId("kinv"), activation_id: a.id, talent_id: t.id, status: "waiting", created_at: now(), reminders: "[]" });
  N.campaignInvite(inv); // a push to her (C2.02)
  return inv;
}
export function campaignInviteView(aid) {
  const r = campaignInviteOf(aid);
  if (!r) return null;
  const t = one("SELECT * FROM talents WHERE id=?", r.talent_id);
  const reminders = parse(r.reminders, []);
  const last = reminders.at(-1) || r.created_at;
  return { id: r.id, status: r.status, at: r.created_at, opened_at: r.opened_at, answered_at: r.answered_at, reasons: parse(r.reasons, []), note: r.note || "",
    reminders, remind_after: new Date(Date.parse(last) + 24 * 3600e3).toISOString(),
    creator: t ? { id: t.id, name: t.name, photo: profileFrame(t) } : null }; // the agency's view (4.01)
}
function accept(a, inv) {
  if (one("SELECT 1 FROM activation_talents WHERE activation_id=?", a.id)) throw E(409, "err.hasCreator", {}, "This campaign already has its creator.");
  update("campaign_invites", inv.id, { status: "accepted", answered_at: now() });
  insert("activation_talents", { activation_id: a.id, talent_id: inv.talent_id, position: 0 });
  db.prepare("UPDATE activations SET updated_at=? WHERE id=?").run(now(), a.id);
  const b = latestBrief(a.id);
  if (b) startCheck(b); // the brief's rule check runs again with her, as for a pick
  // the owner (2026-12-13): her yes starts the scripts, as the agency's "Write scripts" would (Claude, no video bought)
  if (!one("SELECT 1 FROM script_runs WHERE activation_id=?", a.id)) {
    try { startScripts(a.id); } catch (e) { logEvent(inv.talent_id, "scripts.not_started", { activation: a.id, why: e.key || e.message }); }
  }
}

// ---------- scripts sent to her, and her answers ----------
const runOfScripts = (aid) => one("SELECT * FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", aid);
const picksOf = (aid) => parse(runOfScripts(aid)?.state, {}).picks || [];
const lastSend = (conv) => one("SELECT * FROM script_sends WHERE conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT 1", conv);
const answerOn = (kind, target, version) => one("SELECT * FROM creator_answers WHERE kind=? AND target=? AND version_id=? ORDER BY created_at DESC LIMIT 1", kind, target, version);
const latestAnswer = (kind, target) => one("SELECT * FROM creator_answers WHERE kind=? AND target=? ORDER BY created_at DESC LIMIT 1", kind, target);
/** Version numbers per script, as the agency sees them (v1, v2… within one script's conversation). */
function versionNo(conv, treatmentId) {
  const ts = all("SELECT id, conversation_id, parent_id, source FROM treatments WHERE activation_id=(SELECT activation_id FROM conversations WHERE id=?) ORDER BY created_at", conv);
  // a version belongs to the script when it came from its conversation, or is the agency's edit of one that did
  const mine = new Set();
  for (const t of ts) if (t.conversation_id === conv || (t.parent_id && mine.has(t.parent_id))) mine.add(t.id);
  return [...mine].indexOf(treatmentId) + 1;
}
/** The scripts of one campaign as the creator gets them: the latest version sent of each, and whether she answered it. */
function sentScripts(a) {
  return picksOf(a.id).map((p, i) => ({ p, i })).filter(({ p }) => p.conversation).map(({ p, i }) => {
    const s = lastSend(p.conversation);
    if (!s) return null;
    const sends = all("SELECT treatment_id FROM script_sends WHERE conversation_id=? ORDER BY created_at", p.conversation);
    const ans = answerOn("script", p.conversation, s.treatment_id);
    return { key: "ABC"[i] || String(i + 1), conversation: p.conversation, treatment_id: s.treatment_id, n: versionNo(p.conversation, s.treatment_id), sent_at: s.created_at,
      opened_at: s.opened_at, revised: new Set(sends.map((x) => x.treatment_id)).size > 1, answer: ans ? { answer: ans.answer, reasons: parse(ans.reasons, []), note: ans.note || "", at: ans.created_at, result: parse(ans.result, null) } : null };
  }).filter(Boolean);
}
/** The films sent to her: the latest version of each script's video, approved by the agency (5.02 "Approve and send"). */
function sentVideos(a) {
  const convs = picksOf(a.id).map((p, i) => [p.conversation, "ABC"[i] || String(i + 1)]).filter(([c]) => c);
  return convs.map(([conv, key]) => {
    const runs = all("SELECT * FROM producer_runs WHERE activation_id=? AND json_extract(state,'$.treatment_conv')=? AND status <> 'ended' ORDER BY created_at", a.id, conv)
      .map((r) => ({ ...r, options: parse(r.options, {}), state: parse(r.state, {}) }));
    const r = runs.at(-1);
    const x = r && exportOf(r);
    const ok = x && one("SELECT 1 FROM video_answers WHERE run_id=? AND export_id=? LIMIT 1", r.id, x.id);
    if (!ok) return null;
    const ans = answerOn("video", r.id, x.id);
    return { key, run: r.id, n: runs.length, test: !!r.options.test, film: x, conversation: conv, treatment_id: r.state.treatment_id || null,
      answer: ans ? { answer: ans.answer, reasons: parse(ans.reasons, []), note: ans.note || "", at: ans.created_at } : null };
  }).filter(Boolean);
}

// ---------- the creator's side ----------
const myCampaigns = (t) => all("SELECT a.* FROM activation_talents x JOIN activations a ON a.id=x.activation_id WHERE x.talent_id=? ORDER BY a.created_at DESC", t.id);
// her own photo for the creator app: the creator-app route (her session can't open the agency's /media/…)
const herPhoto = (t) => (facePhoto(t) ? `/api/creator/media/${t.profile_image_id || t.avatar_image_id}` : null);
const brandOf = (a) => one("SELECT * FROM brands WHERE id=?", a.brand_id) || {};
const campaignName = (a) => { const b = brandOf(a).name || ""; return a.title ? `${b} · ${a.title}` : b; };
const langOfT = (t) => { const l = getSetting(`creator_lang:${t.id}`); return LANGS[l] ? l : null; };

function approvals(t) {
  const items = [];
  for (const inv of all("SELECT * FROM campaign_invites WHERE talent_id=? AND status='waiting' ORDER BY created_at", t.id)) {
    const a = one("SELECT * FROM activations WHERE id=?", inv.activation_id);
    if (!a) continue;
    const read = parse(latestBrief(a.id)?.read, {});
    items.push({ id: `inv_${inv.id}`, kind: "invite", campaign: campaignName(a), brand: brandOf(a).name || "", due: a.due || null, placement: read.placement || "", isNew: !inv.opened_at, revised: false });
  }
  for (const a of myCampaigns(t)) {
    const waiting = sentScripts(a).filter((s) => !s.answer);
    if (waiting.length) items.push({ id: `scr_${a.id}`, kind: "scripts", campaign: campaignName(a), brand: brandOf(a).name || "", due: a.due || null, n: waiting.length,
      keys: waiting.map((s) => s.key), revised: waiting.some((s) => s.revised), isNew: waiting.some((s) => !s.opened_at), photo: herPhoto(t) });
    for (const v of sentVideos(a).filter((x) => !x.answer))
      items.push({ id: `vid_${v.run}`, kind: "video", campaign: campaignName(a), brand: brandOf(a).name || "", due: a.due || null, key: v.key, n: v.n, revised: v.n > 1, isNew: false, still: v.film.stills[0] ? `/api/creator/films/${v.film.id}/still/0` : null, photo: herPhoto(t) });
  }
  return items.sort((x, y) => (x.due || "9999").localeCompare(y.due || "9999"));
}
function approvedThisMonth(t) {
  const m = new Date().toISOString().slice(0, 7);
  return all("SELECT created_at FROM creator_answers WHERE talent_id=? AND answer='approve'", t.id).filter((r) => r.created_at.startsWith(m)).length;
}

/** One item of the queue, in full (C2.02, C2.04, C2.07). */
function itemView(t, id, L) {
  const [kind, rid] = [id.slice(0, 4), id.slice(4)];
  if (kind === "inv_") {
    const inv = one("SELECT * FROM campaign_invites WHERE id=? AND talent_id=?", rid, t.id);
    if (!inv) throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
    if (!inv.opened_at) update("campaign_invites", inv.id, { opened_at: now() });
    const a = one("SELECT * FROM activations WHERE id=?", inv.activation_id), b = brandOf(a), read = parse(latestBrief(a.id)?.read, {});
    const ex = all("SELECT brand, category, until FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id).filter((e) => !e.until || e.until >= new Date().toISOString().slice(0, 10));
    return { id, kind: "invite", status: inv.status, campaign: campaignName(a), brand: b.name || "", product: read.product || b.products || "", category: b.category || read.category || "",
      placement: read.placement || "", due: a.due || null, scope: 3, clashFree: ex.map((e) => e.brand || e.category).filter(Boolean) };
  }
  if (kind === "scr_") {
    const a = myCampaigns(t).find((x) => x.id === rid);
    if (!a) throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
    const list = sentScripts(a);
    for (const s of list) if (!s.opened_at) db.prepare("UPDATE script_sends SET opened_at=? WHERE conversation_id=? AND treatment_id=? AND opened_at IS NULL").run(now(), s.conversation, s.treatment_id);
    const read = parse(latestBrief(a.id)?.read, {});
    return { id, kind: "scripts", campaign: campaignName(a), brand: brandOf(a).name || "", due: a.due || null, placement: read.placement || "",
      scripts: list.map((s) => ({ ...s, text: one("SELECT text FROM treatments WHERE id=?", s.treatment_id)?.text || "", card: cardOf(s.treatment_id, L),
        look: scriptLookView(s.treatment_id, L === "Romanian" ? "ro" : "en", (img) => `/api/creator/media/${img}`) })) };
  }
  if (kind === "vid_") {
    const r = one("SELECT * FROM producer_runs WHERE id=?", rid);
    const a = r && myCampaigns(t).find((x) => x.id === r.activation_id);
    const v = a && sentVideos(a).find((x) => x.run === rid);
    if (!v) throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
    const read = parse(latestBrief(a.id)?.read, {});
    const script = v.treatment_id ? one("SELECT text FROM treatments WHERE id=?", v.treatment_id)?.text || "" : "";
    return { id, kind: "video", campaign: campaignName(a), brand: brandOf(a).name || "", due: a.due || null, placement: read.placement || "", key: v.key, n: v.n, test: v.test,
      film: { id: v.film.id, url: `/api/creator/films/${v.film.id}`, seconds: v.film.seconds, label: v.film.label }, script, answer: v.answer };
  }
  throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
}

const cleanReasons = (list, set) => [...new Set((Array.isArray(list) ? list : []).map(String))].filter((r) => REASONS[set].includes(r));
const cleanNote = (s) => (typeof s === "string" ? s.trim().slice(0, 1000) : "");

/** Her approval of a script version: approved by both, then its video starts (the owner's decision), within the cap. */
function answerScript(t, a, b) {
  const s = sentScripts(a).find((x) => x.conversation === b?.conversation);
  if (!s || s.treatment_id !== b?.treatment_id) throw E(409, "c.err.notLatest", {}, "That isn't the version waiting for you.");
  if (s.answer) throw E(409, "c.err.answered", {}, "You already answered this one.");
  if (b.answer === "changes") {
    const reasons = cleanReasons(b.reasons, "script"), note = cleanNote(b.note);
    if (!reasons.length && !note) throw E(400, "c.err.why", {}, "Pick what should change, or write it.");
    const row = insert("creator_answers", { id: newId("cans"), talent_id: t.id, activation_id: a.id, kind: "script", target: s.conversation, version_id: s.treatment_id, answer: "changes",
      reasons: JSON.stringify(reasons), note, created_at: now() });
    N.scriptAnswered(row); // a push to the agency, with her reasons
    return { ok: true };
  }
  // approved by both: start its video by the same path as the agency's "Make the video" (buys within the cap)
  const row = insert("creator_answers", { id: newId("cans"), talent_id: t.id, activation_id: a.id, kind: "script", target: s.conversation, version_id: s.treatment_id, answer: "approve", created_at: now() });
  let result;
  try {
    const scripts = scriptsOf(a);
    const sc = scripts?.scripts.find((x) => x.conversation === s.conversation);
    if (sc?.approved?.id !== s.treatment_id) result = { started: false, why: "agency_changed" }; // the agency approved another version since: no video from this one
    else if (one(`SELECT 1 FROM producer_runs WHERE activation_id=? AND json_extract(state,'$.treatment_conv')=? AND COALESCE(json_extract(options,'$.test'),0)=0`, a.id, s.conversation))
      result = { started: false, why: "video_exists" }; // this script already has a real video: her approval doesn't buy another; the agency's "Make it again" does
    else { videosApi(a, "POST", `/scripts/${s.conversation}/video`, { test: false }, () => ({ scripts, who: first(t.name) }), true); result = { started: true }; }
  } catch (e) { result = { started: false, why: e.key || e.message }; }
  update("creator_answers", row.id, { result: JSON.stringify(result) });
  N.scriptAnswered(row, result); // a push to the agency: approved, and whether its video started
  return { ok: true, video: result };
}
function answerVideo(t, a, b) {
  const v = sentVideos(a).find((x) => x.run === b?.run);
  if (!v || v.film.id !== b?.export_id) throw E(409, "c.err.notLatest", {}, "That isn't the version waiting for you.");
  if (v.answer) throw E(409, "c.err.answered", {}, "You already answered this one.");
  const changes = b.answer === "changes";
  const reasons = changes ? cleanReasons(b.reasons, "video") : [], note = changes ? cleanNote(b.note) : "";
  if (changes && !reasons.length && !note) throw E(400, "c.err.why", {}, "Pick what should change, or write it.");
  const row = insert("creator_answers", { id: newId("cans"), talent_id: t.id, activation_id: a.id, kind: "video", target: v.run, version_id: v.film.id, answer: changes ? "changes" : "approve",
    reasons: JSON.stringify(reasons), note, created_at: now() });
  N.videoAnswered(row); // a push to the agency
  return { ok: true };
}

function rulesView(t) {
  const banned = all("SELECT id, kind, text, created_at FROM banned WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id);
  const isOn = (c) => banned.find((b) => b.kind === "topic" && b.text.toLowerCase() === c.toLowerCase());
  return {
    categories: CATEGORIES.map((c) => ({ key: c, refused: !!isOn(c), at: isOn(c)?.created_at || null })),
    other: banned.filter((b) => !CATEGORIES.some((c) => c.toLowerCase() === b.text.toLowerCase())).map((b) => ({ kind: b.kind, text: b.text })),
    limit: t.usage_limit ?? null,
    exclusive: all("SELECT brand, category, until FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id),
    done: !!t.setup_done_at,
  };
}
function usageView(t) {
  const month = new Date().toISOString().slice(0, 7);
  const rows = all("SELECT * FROM creator_answers WHERE talent_id=? AND kind='video' AND answer='approve' ORDER BY created_at DESC", t.id).map((r) => {
    const a = one("SELECT * FROM activations WHERE id=?", r.activation_id);
    const key = picksOf(r.activation_id).findIndex((p) => p.conversation === one("SELECT json_extract(state,'$.treatment_conv') c FROM producer_runs WHERE id=?", r.target)?.c);
    return { brand: brandOf(a).name || "", campaign: campaignName(a), key: "ABC"[key] || "", placement: parse(latestBrief(a.id)?.read, {}).placement || "", at: r.created_at };
  });
  const next = new Date(); next.setUTCMonth(next.getUTCMonth() + 1, 1);
  return { limit: t.usage_limit ?? null, month: rows.filter((r) => r.at.startsWith(month)).length, reset: next.toISOString().slice(0, 10), videos: rows };
}

/** /api/creator/*. Returns the answer, or { __file } / { __image } for the server to stream. */
export async function creatorApi(req, url, body) {
  const p = url.pathname.slice("/api/creator".length), M = req.method;
  // ----- open (no session): the invite landing and asking for a code -----
  let m = p.match(/^\/invite\/([a-z0-9-]{6,40})$/);
  if (m && M === "GET") {
    const r = one("SELECT * FROM creator_invites WHERE code=?", m[1]);
    const t = r && one("SELECT * FROM talents WHERE id=?", r.talent_id);
    if (!r || !canSignIn(t)) throw E(404, "c.err.noInvite", {}, "This invite link doesn't work any more. Ask your agency for a new one.");
    if (!r.opened_at) update("creator_invites", r.id, { opened_at: now() });
    return { name: first(t.name), email: t.email, by: initials(r.by_email), agency: agencyName() };
  }
  if (p === "/sign-in/code" && M === "POST") return sendCreatorCode(req, body);

  // ----- signed in as a creator -----
  const who = await creatorSessionOf(req);
  if (!who) throw E(401, "err.signIn", {}, "Sign in first.");
  const t = who.talent, lang = langOfT(t), L = LANGS[lang || "en"];
  const push = pushApi("creator", t.id, M, p, body, req.headers["user-agent"]); // her devices, inbox and mute settings (server/push.js)
  if (push !== undefined) return push;
  if (p === "/me" && M === "GET") {
    const hold = holdOf(t.id);
    return { id: t.id, name: t.name, first: first(t.name), email: t.email, lang, photo: herPhoto(t),
      consent: hold ? hold.created_at : null, setupDone: !!t.setup_done_at, twin: !!t.avatar_image_id && readiness(t).avatar.ok, waiting: approvals(t).length,
      step: nextStep(t, !!hold), photosDone: !!t.photos_done_at };
  }
  if (p === "/me" && M === "PUT") {
    if (!LANGS[body?.lang]) throw E(400, "err.lang", {}, "Pick English or Romanian.");
    setSetting(`creator_lang:${t.id}`, body.lang);
    return { lang: body.lang };
  }
  if (p === "/consent" && M === "POST") { // C1.08: held to the end; recorded with the date, the method and what the screen said
    if (holdOf(t.id)) return { ok: true, already: true };
    const c = insert("consents", { id: newId("con"), talent_id: t.id, granted_by: `${t.name} (in the Nodd app)`, purpose: PROMISES.join(" "), providers: JSON.stringify(HOLD_PROVIDERS), until: null,
      document: null, created_at: now(), method: "hold", promises: JSON.stringify(PROMISES) });
    // she holds the rights to her own face: her consent in the app is what lets her photos go to the providers it names
    if (!t.rights_held) update("talents", t.id, { rights_held: 1, updated_at: now() });
    logEvent(t.id, "consent.hold", { id: c.id, providers: HOLD_PROVIDERS }); // the owner (2026-12-13): the hold grants the default providers and ElevenLabs, named on the screen
    return { ok: true, at: c.created_at };
  }
  if (p === "/consent" && M === "GET") { // C3.07
    const cs = consentsOf(t.id).filter((c) => c.method === "hold");
    const c = cs.filter((x) => x.active).at(-1) || null;
    const photos = one("SELECT COUNT(*) n FROM images WHERE talent_id=? AND source='upload'", t.id).n;
    const voices = one("SELECT COUNT(*) n FROM talent_voices WHERE talent_id=? AND recording IS NOT NULL", t.id).n;
    return { consent: c ? { at: c.created_at, method: c.method, promises: parse(c.promises, PROMISES) } : null, photos, recordings: voices };
  }
  const setup = await setupApi(req, t, M, p, body, url, holdOf(t.id));
  if (setup !== undefined) return setup;
  if (p === "/rules" && M === "GET") return rulesView(t);
  if (p === "/rules/category" && M === "PUT") { // C3.08 / C3.09: a switch, applied at once
    const c = CATEGORIES.find((x) => x === body?.key);
    if (!c) throw E(400, "c.err.category", {}, "No such category.");
    const on = one("SELECT * FROM banned WHERE talent_id=? AND kind='topic' AND lower(text)=lower(?) AND deleted_at IS NULL", t.id, c);
    if (body.refused && !on) { insert("banned", { id: newId("ban"), talent_id: t.id, kind: "topic", text: c, created_at: now() }); logEvent(t.id, "rules.banned.added", { kind: "topic", text: c, by: "creator" }); }
    if (!body.refused && on) { update("banned", on.id, { deleted_at: now() }); logEvent(t.id, "rules.banned.removed", { kind: "topic", text: c, by: "creator" }); }
    return rulesView(one("SELECT * FROM talents WHERE id=?", t.id));
  }
  if (p === "/rules/limit" && M === "PUT") {
    const n = body?.limit == null ? null : Number(body.limit);
    if (n != null && !(Number.isInteger(n) && n >= 1 && n <= 100)) throw E(400, "c.err.limit", {}, "Pick a number of videos a month.");
    update("talents", t.id, { usage_limit: n, updated_at: now() });
    logEvent(t.id, "rules.limit", { limit: n, by: "creator" });
    return rulesView(one("SELECT * FROM talents WHERE id=?", t.id));
  }
  if (p === "/rules/finish" && M === "POST") { // C1.20 "Finish setup"
    if (!t.setup_done_at) { update("talents", t.id, { setup_done_at: now(), updated_at: now() }); logEvent(t.id, "creator.setup_done", {}); }
    return { ok: true };
  }
  if (p === "/approvals" && M === "GET") return { items: approvals(t), approvedThisMonth: approvedThisMonth(t) };
  m = p.match(/^\/approvals\/((?:inv|scr|vid)_[\w-]+)$/);
  if (m && M === "GET") return itemView(t, m[1], L);
  m = p.match(/^\/approvals\/inv_([\w-]+)\/(accept|decline)$/);
  if (m && M === "POST") {
    const inv = one("SELECT * FROM campaign_invites WHERE id=? AND talent_id=?", m[1], t.id);
    if (!inv || inv.status !== "waiting") throw E(409, "c.err.noItem", {}, "That isn't waiting for you.");
    const a = one("SELECT * FROM activations WHERE id=?", inv.activation_id);
    if (m[2] === "accept") accept(a, inv);
    else {
      const reasons = cleanReasons(body?.reasons, "decline");
      if (!reasons.length) throw E(400, "c.err.why", {}, "Pick a reason.");
      update("campaign_invites", inv.id, { status: "declined", reasons: JSON.stringify(reasons), note: cleanNote(body?.note), answered_at: now() });
    }
    N.inviteAnswered(inv); // a push to the agency
    return { ok: true };
  }
  m = p.match(/^\/approvals\/scr_([\w-]+)\/answer$/);
  if (m && M === "POST") {
    const a = myCampaigns(t).find((x) => x.id === m[1]);
    if (!a) throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
    return answerScript(t, a, body);
  }
  m = p.match(/^\/approvals\/vid_([\w-]+)\/answer$/);
  if (m && M === "POST") {
    const r = one("SELECT * FROM producer_runs WHERE id=?", m[1]);
    const a = r && myCampaigns(t).find((x) => x.id === r.activation_id);
    if (!a) throw E(404, "c.err.noItem", {}, "That isn't waiting for you.");
    return answerVideo(t, a, { ...body, run: r.id });
  }
  if (p === "/twin" && M === "GET") { // C3.01: her twin's sheet (a still), her looks (one sheet per outfit, server/looks.js), her voice
    const r = readiness(t), sv = setupView(t), vo = autoVoiceOf(t.id);
    return { name: first(t.name), sheet: t.avatar_image_id && r.avatar.ok ? `/api/creator/media/${t.avatar_image_id}` : null,
      frames: t.avatar_image_id && r.avatar.ok ? framesView(t.avatar_image_id, (img) => `/api/creator/media/${img}`) : null, // the main twin's profile, front, back (server/frames.js)
      looks: looksView(t, (img) => `/api/creator/media/${img}`), maxLooks: MAX_LOOKS, front: sv.face.front?.url || null, recording: sv.voice, progress: t.photos_done_at ? progressOf(t) : null,
      voice: vo ? { state: vo.state, why: vo.why } : null, redraw: redrawView(t), // "Edit my twin" going on (server/redraw.js)
      sample: vo?.sample ? { state: vo.sample.state, url: vo.sample.audio ? "/api/creator/voice-sample" : null, seconds: vo.sample.seconds ?? null } : null, madeThisWeek: all("SELECT created_at FROM creator_answers WHERE talent_id=? AND kind='video' AND answer='approve'", t.id).filter((x) => Date.now() - Date.parse(x.created_at) < 7 * 864e5).length };
  }
  if (p === "/usage" && M === "GET") return usageView(t);
  const redraw = await redrawApi(req, t, M, p, url, holdOf(t.id)); // "Edit my twin": new face photos or voice, then the twin redrawn (server/redraw.js)
  if (redraw !== undefined) return redraw;
  const looks = await looksApi(req, t, M, p, url, holdOf(t.id)); // her looks: see, add, remove (C3.01, C3.04–C3.06)
  if (looks !== undefined) return looks;
  // her own pictures, and the films sent to her (not public URLs: the session is checked on every request)
  m = p.match(/^\/media\/(img_[a-f0-9]+)$/);
  if (m && M === "GET") {
    const img = one("SELECT * FROM images WHERE id=? AND talent_id=?", m[1], t.id);
    const ok = (id) => [t.avatar_image_id, t.profile_image_id].includes(id) || isHerUpload(t.id, id) || isHerLookSheet(t.id, id);
    if (!img || !(ok(img.id) || (img.kind === "frame" && ok(img.parent_id)))) throw E(404, "c.err.noFile", {}, "Not yours."); // a frame of one of her sheets (server/frames.js) too
    const { buf } = readVerified(img);
    return { __image: { mime: img.mime, buf } };
  }
  m = p.match(/^\/films\/(exp_[a-f0-9]+)(?:\/still\/(\d+))?$/);
  if (m && M === "GET") {
    const ok = myCampaigns(t).some((a) => sentVideos(a).some((v) => v.film.id === m[1]) || one("SELECT 1 FROM creator_answers WHERE activation_id=? AND kind='video' AND version_id=?", a.id, m[1]));
    if (!ok) throw E(404, "c.err.noFile", {}, "Not yours.");
    if (m[2] != null) { const { exportExtra } = await import("./edits.js"); return { __file: exportExtra(m[1], "still", m[2]) }; }
    return { __file: exportFile(m[1]) };
  }
  throw E(404, "err.noRoute", {}, "No such route.");
}

// The code for a creator: only to an email on the roster (C1.07 otherwise), at most once a minute per email (decision 13).
const lastCode = new Map();
async function sendCreatorCode(req, body) {
  const email = String(body?.email || "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw E(400, "err.email", {}, "That email doesn't look right.");
  const t = creatorByEmail(email);
  if (!t) throw E(404, "c.err.notFound", {}, "We don't know this email. Use the one your invite came to.");
  const wait = 60 - Math.floor((Date.now() - (lastCode.get(email) || 0)) / 1000);
  if (wait > 0) throw E(429, "c.err.wait", { s: wait }, `Wait ${wait} s before asking for a new code.`);
  lastCode.set(email, Date.now());
  await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" }, headers: fromNodeHeaders(req.headers) });
  return { sent: true, wait: 60 };
}

// ---------- the agency's side (mounted from server/agency.js) ----------
/** /roster/:id/invite… for the agency. Returns undefined when the path isn't these. */
export function rosterInviteApi(M, p, body, s, lang) {
  const m = p.match(/^\/roster\/([\w-]+)\/invite(?:\/(send|remind))?$/);
  if (!m) return undefined;
  const t = one("SELECT * FROM talents WHERE id=?", m[1]);
  if (!t) throw E(404, "err.noCreator", {}, "No such creator.");
  if (!canSignIn(t)) throw E(409, "c.err.noEmail", { name: first(t.name) }, `${first(t.name)} needs an email on the roster first.`);
  if (M === "GET" && !m[2]) { const r = ensureInvite(t, s.user.email); return { invite: inviteView(t, r), email: t.email, preview: inviteMail(t, r, lang), setup: creatorSetup(t) }; }
  if (M !== "POST") return undefined;
  const r = ensureInvite(t, s.user.email);
  if (m[2] === "send") { // 2.07: the email goes once; sending again is "Remind"
    if (r.sent_at) throw E(409, "c.err.sent", {}, "The invite was already sent; remind them instead.");
    sendMail({ to: t.email, ...inviteMail(t, r, lang), tag: "creator invite" });
    update("creator_invites", r.id, { sent_at: now() });
    logEvent(t.id, "creator.invited", { by: s.user.email });
  } else if (m[2] === "remind") { // 2.03: once per 24 hours
    const v = inviteView(t, r);
    if (!r.sent_at) throw E(409, "c.err.notSent", {}, "Send the invite first.");
    if (Date.now() < Date.parse(v.remind_after)) throw E(429, "c.err.remindLater", { at: v.remind_after }, "You can remind them again 24 hours after the last time.");
    sendMail({ to: t.email, ...inviteMail(t, r, lang, true), tag: "creator invite reminder" });
    const at = now();
    update("creator_invites", r.id, { reminders: JSON.stringify([...parse(r.reminders, []), at]) });
    N.joinReminder(t, r, at); // and a push, if she already has the app
  }
  const r2 = inviteRow(t.id);
  return { invite: inviteView(t, r2), email: t.email, preview: inviteMail(t, r2, lang), setup: creatorSetup(one("SELECT * FROM talents WHERE id=?", t.id)) };
}

/** /campaigns/:id/creator, /invite/(withdraw|remind), /scripts/send, /scripts/:conv/send for the agency. Undefined when not these. */
export function campaignCreatorApi(a, M, rest, body) {
  if (M === "GET" && rest === "/creator") return creatorStatus(a);
  if (M === "POST" && rest === "/invite/withdraw") { // 4.01 "Pick another creator": back to the shortlist
    const inv = campaignInviteOf(a.id);
    if (!inv || inv.status !== "waiting") throw E(409, "c.err.noInviteWaiting", {}, "No invite is waiting.");
    update("campaign_invites", inv.id, { status: "withdrawn", answered_at: now() });
    return { ok: true };
  }
  if (M === "POST" && rest === "/invite/remind") {
    const v = campaignInviteView(a.id);
    if (!v || v.status !== "waiting") throw E(409, "c.err.noInviteWaiting", {}, "No invite is waiting.");
    if (Date.now() < Date.parse(v.remind_after)) throw E(429, "c.err.remindLater", { at: v.remind_after }, "You can remind them again 24 hours after the last time.");
    const at = now();
    update("campaign_invites", v.id, { reminders: JSON.stringify([...v.reminders, at]) }); // no email (not built): a push to her
    N.inviteReminder(one("SELECT * FROM campaign_invites WHERE id=?", v.id), at);
    return { ok: true };
  }
  if (M === "POST" && rest === "/scripts/send") { // 4.08: every script the agency approved, in one request
    const t = creatorOf(a);
    if (!canSignIn(t)) throw E(409, "c.err.noCreatorApp", {}, "This creator doesn't use the creator app.");
    const sc = scriptsOf(a);
    // the owner (2026-12-13): each approved script can go to the creator without waiting for the others; rejected ones never go
    const list = (sc?.scripts || []).filter((s) => s.conversation && s.approved);
    if (!list.length) throw E(409, "c.err.answerAll", {}, "Approve a script first.");
    const sends = [];
    for (const s of list) {
      const last = lastSend(s.conversation);
      if (last?.treatment_id === s.approved.id) continue;
      sends.push(insert("script_sends", { id: newId("ssend"), activation_id: a.id, conversation_id: s.conversation, treatment_id: s.approved.id, created_at: now() }));
    }
    const n = sends.length;
    if (!n) throw E(409, "c.err.alreadySent", {}, "These versions were already sent.");
    N.scriptsSent(a.id, sends); // one push to her for the whole request
    return { ok: true, sent: n };
  }
  const m = rest.match(/^\/scripts\/([\w-]+)\/send$/);
  if (m && M === "POST") { // 4.12: a revised version goes back to her; sending counts as the agency's approval
    const t = creatorOf(a);
    if (!canSignIn(t)) throw E(409, "c.err.noCreatorApp", {}, "This creator doesn't use the creator app.");
    const sc = scriptsOf(a), s = sc?.scripts.find((x) => x.conversation === m[1]);
    if (!s) throw E(404, "err.noScript", {}, "That isn't one of this campaign's scripts.");
    if (!s.versions.some((v) => v.id === body?.treatment_id)) throw E(400, "err.noVersion", {}, "That isn't a version of this script.");
    if (lastSend(s.conversation)?.treatment_id === body.treatment_id) throw E(409, "c.err.alreadySent", {}, "This version was already sent.");
    if (s.approved?.id !== body.treatment_id) insert("script_answers", { id: newId("ans"), activation_id: a.id, conversation_id: s.conversation, treatment_id: body.treatment_id, created_at: now() });
    const send = insert("script_sends", { id: newId("ssend"), activation_id: a.id, conversation_id: s.conversation, treatment_id: body.treatment_id, created_at: now() });
    N.scriptRevised(a.id, send, versionNo(s.conversation, body.treatment_id)); // a push to her: "Script C v2 is ready, with your change"
    return { ok: true };
  }
  return undefined;
}
const creatorOf = (a) => one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
/** What the agency sees of the creator on a campaign: whether she uses the app, each script as sent and her answer, each video's answer. */
export function creatorStatus(a) {
  const t = creatorOf(a);
  return { app: canSignIn(t), name: t ? first(t.name) : "", invite: campaignInviteView(a.id),
    scripts: sentScripts(a), videos: sentVideos(a).map(({ film, ...v }) => ({ ...v, export_id: film.id })) };
}
/** For the campaign list and Review: what the creator's side adds (a waiting invite, her requests, scripts or videos waiting on her). */
export function creatorStage(a) {
  const inv = campaignInviteView(a.id);
  if (inv?.status === "waiting") {
    const remind = Date.now() >= Date.parse(inv.remind_after);
    return { stage: "Match", detail: T("st.inviteWaiting", { name: first(inv.creator?.name) }), status: "waiting", task: remind ? T("task.remindInvite", { name: first(inv.creator?.name) }) : null };
  }
  if (inv?.status === "declined" && !creatorOf(a)) return { stage: "Match", detail: T("st.declined", { name: first(inv.creator?.name) }), status: "pick", task: T("task.pick") };
  const t = creatorOf(a);
  if (!canSignIn(t)) return null;
  const sc = sentScripts(a), vs = sentVideos(a);
  const asked = [...sc.filter((s) => s.answer?.answer === "changes" && lastSend(s.conversation)?.treatment_id === s.treatment_id).map((s) => T("task.herScript", { name: first(t.name), key: s.key })),
    ...vs.filter((v) => v.answer?.answer === "changes").map((v) => T("task.herVideo", { name: first(t.name), key: v.key }))];
  if (asked.length) return { detail: T("st.herRequest", { name: first(t.name) }), status: "review", task: asked[0] };
  const waitingScripts = sc.filter((s) => !s.answer).length, waitingVideos = vs.filter((v) => !v.answer).length;
  if (waitingScripts || waitingVideos) return { detail: T("st.waitingOn", { name: first(t.name) }), status: "waiting", task: null, onlyIfIdle: true };
  return null;
}
