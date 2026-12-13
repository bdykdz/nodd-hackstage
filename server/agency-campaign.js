// The campaign page (4.01–4.08) and the script editor, read from what the pipeline already keeps:
// the three scripts run (server/scripts.js), each script's author conversation and its versions (server/craft.js).
// New here: the agency's answer on each script (script_answers) and the change requests it typed (script_requests).
import { all, db, insert, newId, now, one } from "./db.js";
import { E, T } from "./i18n.js";
import { briefJSON, latestBrief } from "./activations.js";
import { conversationOf, messagesOf, parseMove, replyTo, sendToAuthor } from "./craft.js";
import { startScripts } from "./scripts.js";
import { enqueue, jobView, registerHandler } from "./jobs.js";
import { askJSON } from "./claude.js";
import { liveCode, scriptsProgress } from "./eta.js";
import { scriptLookView } from "./looks.js";

/** The look Nodd chose for a version (server/looks.js), with its why in the agency's language. */
const lookOf = (treatmentId, L) => scriptLookView(treatmentId, L === "Romanian" ? "ro" : "en", (id) => `/media/${id}`);

db.exec(`
CREATE TABLE IF NOT EXISTS script_answers(   -- every approval; the latest per script counts
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS script_cards(     -- the 4.04 fields of one version, read from it, in the agency's language
  treatment_id TEXT NOT NULL, lang TEXT NOT NULL, status TEXT NOT NULL, card TEXT, job_id TEXT, error TEXT, created_at TEXT NOT NULL,
  PRIMARY KEY(treatment_id, lang));
CREATE TABLE IF NOT EXISTS script_requests(  -- what the agency asked the author to change, as typed
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT, seq INTEGER NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL);
`);

const first = (n) => String(n || "").split(" ")[0];
const clean = (l) => l.replace(/\*\*|__|^#+\s*/g, "").replace(/^\*(.*)\*$/, "$1").trim();
/** A script's title (its first line) and the first lines of prose after it, for lists. */
function headOf(text) {
  const ls = String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const title = clean(ls[0] || "");
  // the first line of prose: not a heading, a rule, the length line, or a rights/consent section the author put on top
  const body = [], skip = { on: false };
  for (const l of ls.slice(1)) {
    const head = /^#{1,6}\s/.test(l) || /^\*\*[^*]+\*\*:?$/.test(l);
    if (head) { skip.on = /cons[iî]m[tț][aă]m|consent|acordul|drepturi|rights/i.test(l); continue; }
    if (!skip.on) body.push(l);
  }
  const prose = body.find((l) => !/^-{3,}$/.test(l) && l.length > 40 && !/^[>*-]/.test(l) && !/^\d+\s*(s|sec|secunde|seconds)\b/i.test(l)) || "";
  return { title, line: clean(prose) };
}

/** Every version of one script: the author's, and the agency's own edits made from them. Numbered v1, v2… per script. */
function versionsOf(convId) {
  const all_ = all("SELECT * FROM treatments WHERE activation_id=(SELECT activation_id FROM conversations WHERE id=?) ORDER BY created_at", convId);
  const mine = all_.filter((t) => conversationOf(t)?.id === convId);
  return mine.map((t, i) => ({ id: t.id, n: i + 1, source: t.source === "me" ? "you" : "nodd", at: t.created_at, text: t.text, ...headOf(t.text) }));
}
// ---------- the card beside a script (4.04; decided 2026-12-12) ----------
// The author writes the script as it likes (its prompt is the user's, untouched). A reader then fills the design's fields
// from what that version says: angle, hook, format, emotion, persona, look, the claims on screen, the product moment,
// placement and length. Nothing is chosen from a list; a field the script doesn't say stays empty. Once per version and
// language, never again by itself.
const CARD_SYSTEM = (L) => `An agency reviews a short-ad script. Fill the card shown beside it, from the script itself (and, for placement, the brief):
angle (the idea's angle), hook (how it opens), format (the kind of video, in the script's own terms), emotion, persona (who the creator plays), look (what the creator wears or how they look, if the script says), claims (each claim shown on screen, word for word), product (the moment the product appears), placement (where it runs), length (about how long).
Use only what the script and the brief say; leave a field empty when they don't say it. Each value is a few words, written in ${L}; claims stay word for word as in the script.`;
const S_ = { type: "string" };
const CARD_SCHEMA = { type: "object", additionalProperties: false, required: ["angle", "hook", "format", "emotion", "persona", "look", "claims", "product", "placement", "length"],
  properties: { angle: S_, hook: S_, format: S_, emotion: S_, persona: S_, look: S_, claims: { type: "array", items: S_ }, product: S_, placement: S_, length: S_ } };

/** The card of one version in this language: done (its fields), running, failed, or started now if it was never asked for. */
export function cardOf(treatmentId, L) {
  const r = one("SELECT * FROM script_cards WHERE treatment_id=? AND lang=?", treatmentId, L);
  if (r) return r.status === "done" ? { status: "done", ...JSON.parse(r.card) } : { status: r.status };
  const t = one("SELECT activation_id FROM treatments WHERE id=?", treatmentId);
  if (!t) return null;
  const j = enqueue("script_card", null, { treatmentId, L }, t.activation_id);
  db.prepare("INSERT OR IGNORE INTO script_cards(treatment_id, lang, status, job_id, created_at) VALUES(?,?,?,?,?)").run(treatmentId, L, "running", j.id, now());
  return { status: "running" };
}
registerHandler("script_card", async ({ treatmentId, L }, job) => {
  const t = one("SELECT * FROM treatments WHERE id=?", treatmentId);
  const b = one("SELECT * FROM briefs WHERE id=?", t.brief_id);
  try {
    const r = await askJSON({ system: CARD_SYSTEM(L), purpose: "script card", jobId: job.id, activationId: t.activation_id, effort: "low", schema: CARD_SCHEMA,
      content: [{ type: "text", text: `THE BRIEF\n\n${b ? briefJSON(b) : "(none)"}\n\n---\n\nTHE SCRIPT\n\n${t.text}` }] });
    db.prepare("UPDATE script_cards SET status='done', card=? WHERE treatment_id=? AND lang=?").run(JSON.stringify(r.data), treatmentId, L);
    return { usd: r.usd };
  } catch (e) {
    db.prepare("UPDATE script_cards SET status='failed', error=? WHERE treatment_id=? AND lang=?").run(e.message, treatmentId, L);
    throw e;
  }
});

if (!db.prepare("PRAGMA table_info(script_answers)").all().some((c) => c.name === "rejected")) db.exec("ALTER TABLE script_answers ADD COLUMN rejected INTEGER"); // the agency dropped the script (the owner, 2026-12-13); a later approval brings it back
const answerOf = (convId) => one("SELECT * FROM script_answers WHERE conversation_id=? ORDER BY created_at DESC LIMIT 1", convId);

/** The scripts of a campaign. With a language, each finished script carries the card of its latest version. */
export function scriptsOf(a, L = null) {
  const r = one("SELECT * FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  if (!r) return null;
  const S = JSON.parse(r.state || "{}");
  const job = one("SELECT * FROM jobs WHERE kind='three_scripts' AND json_extract(payload,'$.runId')=? ORDER BY created_at DESC LIMIT 1", r.id);
  const talent = one("SELECT t.name FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", a.id);
  const brand = one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name || "";
  const who = first(talent?.name) || "";
  const begun = !!S.picks || !!S.beginnings && (S.beginnings.reused || (S.beginnings.jobs || []).every((id) => one("SELECT status FROM jobs WHERE id=?", id)?.status === "done"));
  const scripts = (S.picks || []).map((p, i) => {
    const c = p.conversation ? one("SELECT status FROM conversations WHERE id=?", p.conversation) : null;
    const vs = p.conversation ? versionsOf(p.conversation) : [];
    const ans = p.conversation && answerOf(p.conversation);
    const approved = ans && !ans.rejected && vs.find((v) => v.id === ans.treatment_id);
    const latest = vs.at(-1);
    if (L && latest && c?.status !== "running") { latest.card = cardOf(latest.id, L); latest.look = lookOf(latest.id, L); }
    return { key: "ABC"[i] || String(i + 1), conversation: p.conversation || null, differs: p.differs, idea: headOf(one("SELECT text FROM ideas WHERE id=?", p.idea)?.text).line,
      status: c?.status || "queued", versions: vs.map(({ text, ...v }) => v), latest: latest || null, approved: approved ? { id: approved.id, n: approved.n } : null, rejected: !!ans?.rejected };
  });
  const written = r.status === "ready";
  const steps = [
    { ...T("s.read", { brand }), state: "done" },
    { ...T("s.beginnings", { name: who }), state: begun ? "done" : "now" },
    { ...T("s.keeping"), state: S.picks ? "done" : begun ? "now" : "todo" },
    { ...T("s.writing", { name: who }), state: written ? "done" : S.picks ? "now" : "todo" },
  ];
  const live = job ? jobView(job).live : null;
  return { run: r.id, status: r.status, error: r.error, steps, live, liveCode: liveCode(live), progress: scriptsProgress(r), scripts,
    answered: scripts.filter((s) => s.approved || s.rejected).length };
}

function scriptIn(a, convId) {
  const c = one("SELECT * FROM conversations WHERE id=? AND activation_id=? AND kind='treatment'", convId, a.id);
  const r = one("SELECT * FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", a.id);
  const picks = JSON.parse(r?.state || "{}").picks || [];
  if (!c || !picks.some((p) => p.conversation === convId)) throw E(404, "err.noScript", {}, "That isn't one of this campaign's scripts.");
  return c;
}

/** The editor: every version in full, and the changes asked of Nodd with its answers. */
export function scriptView(a, convId, L = "English") {
  const c = scriptIn(a, convId);
  const all_ = scriptsOf(a);
  const s = all_.scripts.find((x) => x.conversation === convId);
  const versions = versionsOf(convId).map((v) => ({ ...v, card: cardOf(v.id, L), look: lookOf(v.id, L) }));
  const msgs = messagesOf(convId);
  const reqs = all("SELECT * FROM script_requests WHERE conversation_id=? ORDER BY seq", convId);
  const bySeq = new Map(all("SELECT id, json_extract(used,'$.seq') seq FROM treatments WHERE conversation_id=?", convId).map((t) => [t.seq, t.id]));
  const chat = [];
  reqs.forEach((q, i) => {
    chat.push({ who: "you", text: q.text, at: q.created_at, on: versions.find((v) => v.id === q.treatment_id)?.n ?? null });
    const end = reqs[i + 1]?.seq ?? Infinity;
    for (const m of msgs.filter((m) => m.role === "assistant" && m.seq > q.seq && m.seq < end)) {
      const mv = parseMove(m.text);
      const lines = String(m.text || "").split("\n");
      const at = lines.findIndex((l) => /^@@[A-Z]+/.test(l.trim()));
      const prose = (at >= 0 ? lines.slice(0, at) : lines).join("\n").trim();
      const tid = mv.kind === "TREATMENT" ? bySeq.get(m.seq) : null;
      if (mv.kind === "TREATMENT" && !tid) continue;
      if (!prose && !tid && mv.kind !== "QUESTIONS") continue;
      chat.push({ who: "nodd", text: prose, at: m.created_at, version: tid ? versions.find((v) => v.id === tid)?.n ?? null : null, questions: mv.kind === "QUESTIONS" ? mv.payload : null });
    }
  });
  const job = one("SELECT * FROM jobs WHERE kind='treatment' AND json_extract(payload,'$.conversationId')=? ORDER BY created_at DESC LIMIT 1", convId);
  return { key: s.key, status: c.status, live: c.status === "running" && job ? jobView(job).live : null, versions, approved: s.approved, chat };
}

export function campaignApi(a, M, rest, body, L = "English") {
  if (M === "POST" && rest === "/scripts") { if (!one("SELECT 1 FROM activation_talents WHERE activation_id=?", a.id)) throw E(409, "err.pickFirst", {}, "Pick a creator first."); return startScripts(a.id); }
  const m = rest.match(/^\/scripts\/([\w-]+)(?:\/(approve|reject|change|edit))?$/);
  if (!m) return undefined;
  const c = scriptIn(a, m[1]);
  if (M === "GET" && !m[2]) return scriptView(a, c.id, L);
  if (M !== "POST") return undefined;
  const vs = versionsOf(c.id);
  if (m[2] === "approve") {
    const v = vs.find((x) => x.id === body?.treatment_id);
    if (!v) throw E(400, "err.noVersion", {}, "That isn't a version of this script.");
    insert("script_answers", { id: newId("ans"), activation_id: a.id, conversation_id: c.id, treatment_id: v.id, created_at: now() });
    return { ok: true, approved: v.n };
  }
  if (m[2] === "reject") { // dropped: never sent, no video; a script already sent to the creator stays with them
    if (one("SELECT 1 FROM script_sends WHERE conversation_id=?", c.id)) throw E(409, "err.rejectSent", {}, "This script was already sent to the creator.");
    const v = vs.at(-1);
    if (!v) throw E(409, "err.working", {}, "Nodd is still working on this script.");
    insert("script_answers", { id: newId("ans"), activation_id: a.id, conversation_id: c.id, treatment_id: v.id, rejected: 1, created_at: now() });
    return { ok: true, rejected: true };
  }
  if (m[2] === "change") {
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (!text) throw E(400, "err.tellNodd", {}, "Tell Nodd what to change.");
    if (c.status === "running") throw E(409, "err.working", {}, "Nodd is still working on this script.");
    const v = vs.find((x) => x.id === body?.treatment_id) || vs.at(-1);
    // The agency reads the author's answers in its own language; the script stays in the ad's language.
    const said = `${text}\n\n(Talk to me in ${L}. The script itself stays in the language of the ad.)`;
    const r = c.status === "questions" || c.status === "unfinished" ? replyTo(c, { text: said }) : sendToAuthor(one("SELECT * FROM treatments WHERE id=?", v.id), { note: said });
    insert("script_requests", { id: newId("req"), activation_id: a.id, conversation_id: c.id, treatment_id: v?.id || null, seq: r.seq, text, created_at: now() });
    return { ok: true };
  }
  if (m[2] === "edit") { // the agency's own words become a new version beside the one it edited
    const parent = vs.find((x) => x.id === body?.parent_id);
    const text = typeof body?.text === "string" ? body.text : "";
    if (!parent) throw E(400, "err.editVersion", {}, "Edit a version of this script.");
    if (!text.trim() || text === parent.text) throw E(400, "err.changeText", {}, "Change the text first.");
    const p = one("SELECT * FROM treatments WHERE id=?", parent.id);
    const prev = one("SELECT MAX(version) v FROM treatments WHERE activation_id=?", a.id).v || 0;
    insert("treatments", { id: newId("trt"), activation_id: a.id, brief_id: latestBrief(a.id)?.id, version: prev + 1, text, source: "me",
      idea_id: p.idea_id, parent_id: p.id, used: "{}", created_at: now() });
    return { ok: true };
  }
  return undefined;
}
