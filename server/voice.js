// Voices, through ElevenLabs (in Romanian):
//  - a talent's voice: one already in the ElevenLabs account, or one made here from a recording (isolate the voice, then
//    an instant clone, named). A recording of a real person needs that person's written consent, recorded first; a voice
//    is used for ads only if you ticked that its terms allow advertising (with who confirmed it);
//  - readings of a line: several readings of the same text to choose from. The talent's lines are read in the talent's
//    voice whenever they have a usable one;
//  - the money rule, as for video: a card shows the exact requests and the most characters (ElevenLabs credits) they can
//    use; your click approves that card and nothing else; each request is sent once and never retried; an unclear answer
//    counts as used. Everything comes out of a character allowance you set. The account's own count is read (free)
//    before and after, so the card shows what was really used.
// Free reads (models, voices, the account's count) need no card. Test mode never leaves the machine (local Piper voice).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { CACHE, DATA, ROOT } from "./env.js";
import { all, db, getSetting, insert, logEvent, newId, now, one, run, setSetting, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError } from "./media.js";
import { consentsOf, loadTalent } from "./talents.js";
import { talentsOf } from "./activations.js";
import { audioRefFile } from "./clips.js";
import { VIDEO_DIR, probe, storeOnce } from "./edits.js";
import { isPast, today } from "./dates.js";

const EL = "https://api.elevenlabs.io";
// A voice made from the creator's own recording in the creator app points at her consent record (held in the app, no end
// date): the voice can be used while that consent is active, and stops when she withdraws it.
if (!db.prepare("PRAGMA table_info(talent_voices)").all().some((c) => c.name === "consent_id")) { try { db.exec("ALTER TABLE talent_voices ADD COLUMN consent_id TEXT"); } catch {} }
const VOICE_DIR = path.join(DATA, "media", "voice");
fs.mkdirSync(VOICE_DIR, { recursive: true });
const OUTPUT_FORMAT = "mp3_44100_192"; // Creator tier and above (the docs); the account is Creator
const ISOLATE_PER_MIN = 1000;          // "Voice Changer and Voice Isolator use 1,000 [credits] per minute" (ElevenLabs FAQ, read 2026-12-12)
const PRICE_PER_1K = { 1: 0.08, 0.5: 0.04 }; // published API rate by cost multiplier (elevenlabs.io/pricing/api, read 2026-12-12)
const FAKE_ALL = !!process.env.NODD_FAKE_ELEVENLABS; // the smoke test only: real cards go to the fake transport too
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const CEDILLA = { "ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț" };
const str = (v, n) => String(v ?? "").normalize("NFC").trim().slice(0, n);
const chars = (t) => [...t].length;
const live = (id) => { const c = one("SELECT * FROM voice_cards WHERE id=?", id); if (!c) throw httpError(404, "No such voice card."); return c; };
const log = (c, line) => { const L = JSON.parse(one("SELECT log FROM voice_cards WHERE id=?", c.id)?.log || "[]"); L.push({ at: now(), line }); update("voice_cards", c.id, { log: JSON.stringify(L) }); };

// ---------- transports ----------
const key = () => process.env.ELEVENLABS_API_KEY;
const real = {
  async get(p) {
    const r = await fetch(`${EL}${p}`, { redirect: "error", signal: AbortSignal.timeout(30000), headers: { "xi-api-key": key() } });
    const text = await r.text();
    if (!r.ok) throw new Error(`ElevenLabs ${p}: HTTP ${r.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  },
  async send(step, files) { // one request, exactly as on the card
    const headers = { "xi-api-key": key() };
    let body;
    if (step.json) { headers["content-type"] = "application/json"; body = step.body_text; }
    else {
      body = new FormData();
      for (const [k, v] of Object.entries(step.form)) body.append(k, v);
      for (const f of step.files) body.append(f.field, new Blob([files[f.sha256]], { type: f.mime }), f.name);
    }
    const r = await fetch(`${EL}${step.path}`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(300000), headers, body });
    const hdr = {};
    for (const h of ["request-id", "history-item-id", "character-cost", "x-character-count", "content-type"]) if (r.headers.get(h)) hdr[h] = r.headers.get(h);
    const buf = Buffer.from(await r.arrayBuffer());
    return { status: r.status, headers: hdr, buf };
  },
};
const PIPER = { py: path.join(CACHE, "tts"), model: path.join(CACHE, "tts-voices", "ro_RO-mihai-medium.onnx") };
const runP = (cmd, args, input) => new Promise((res, rej) => { const p = execFile(cmd, args, { env: { ...process.env, PYTHONPATH: PIPER.py }, timeout: 120000, maxBuffer: 1 << 28, encoding: "buffer" }, (e, out, err) => (e ? rej(new Error(String(err || e.message).slice(-300))) : res(out))); if (input != null) { p.stdin.end(input); } });
const fake = { // never leaves the machine: readings are the local Piper voice, isolation is a copy, a "voice" is a made-up id
  async get(p) {
    if (p.startsWith("/v1/user/subscription")) return { tier: "test", character_count: getSetting("voice.fake_count") || 0, character_limit: 100000, status: "active", next_character_count_reset_unix: 0 };
    if (p.startsWith("/v1/models")) return [{ model_id: "eleven_v4", name: "Eleven v4 (test)", can_do_text_to_speech: true, languages: [{ language_id: "ro" }], model_rates: { character_cost_multiplier: 1 }, maximum_text_length_per_request: 5000 },
      { model_id: "eleven_v3", name: "Eleven v3 (test)", can_do_text_to_speech: true, languages: [{ language_id: "ro" }], model_rates: { character_cost_multiplier: 1 }, maximum_text_length_per_request: 5000 },
      { model_id: "eleven_multilingual_v2", name: "Multilingual v2 (test)", can_do_text_to_speech: true, languages: [{ language_id: "ro" }], model_rates: { character_cost_multiplier: 1 }, maximum_text_length_per_request: 10000 }];
    if (p.startsWith("/v1/shared-voices")) return { voices: [ // two made-up library voices that speak Romanian
      { public_owner_id: "test-owner", voice_id: "test-lib-bunica", name: "Test Bunica (library)", gender: "female", age: "old", accent: "standard", descriptive: "warm", use_case: "characters_animation", language: "ro", description: "A warm Romanian grandmother.", verified_languages: [{ language: "ro", model_id: "eleven_v4" }], free_users_allowed: true, fiat_rate: null },
      { public_owner_id: "test-owner", voice_id: "test-lib-barbat", name: "Test Bărbat (library)", gender: "male", age: "middle_aged", accent: "standard", descriptive: "calm", use_case: "conversational", language: "ro", description: "A calm Romanian man.", verified_languages: [{ language: "ro", model_id: "eleven_v4" }], free_users_allowed: true, fiat_rate: null }] };
    if (p.startsWith("/v2/voices")) return { voices: [{ voice_id: "test-voice-ro", name: "Test RO voice", category: "premade", labels: { language: "ro", gender: "male" } },
      ...(getSetting("voice.fake_added") || []).map((v) => ({ voice_id: v.id, name: v.name, category: "professional", labels: { language: "ro" }, sharing: { status: "copied", name: v.name } })),
      ...all("SELECT DISTINCT voice_id, voice_name FROM talent_voices WHERE voice_id LIKE 'test-%'").map((v) => ({ voice_id: v.voice_id, name: v.voice_name, category: "cloned", labels: { language: "ro" } }))] };
    throw new Error(`fake: ${p}`);
  },
  async send(step, files, c, n) {
    await new Promise((r) => setTimeout(r, 300));
    if (c.scenario === "timeout") { const e = new Error("The operation was aborted due to timeout"); e.name = "TimeoutError"; throw e; }
    if (c.scenario === "server_error") return { status: 500, headers: {}, buf: Buffer.from('{"detail":"test"}') };
    const bump = (k) => setSetting("voice.fake_count", (getSetting("voice.fake_count") || 0) + k);
    if (step.what === "reading") {
      const text = JSON.parse(step.body_text).text;
      let wav;
      try { wav = await runP("python3", ["-m", "piper", "-m", PIPER.model, "--length-scale", String([1, 0.92, 1.1, 0.97, 1.05][(n - 1) % 5]), "-f", "-"], text); }
      catch { wav = await runP("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", `sine=frequency=${180 + 20 * n}:duration=${Math.max(1, chars(text) / 14)}`, "-f", "wav", "-"]); }
      const mp3 = await new Promise((res, rej) => { const p = execFile("ffmpeg", ["-v", "error", "-i", "pipe:0", "-ar", "44100", "-b:a", "192k", "-f", "mp3", "pipe:1"], { encoding: "buffer", maxBuffer: 1 << 28 }, (e, out) => (e ? rej(e) : res(out))); p.stdin.end(wav); });
      bump(step.credits);
      return { status: 200, headers: { "request-id": `test-${c.id}-${n}`, "content-type": "audio/mpeg" }, buf: mp3 };
    }
    if (step.what === "isolate") { bump(step.credits); return { status: 200, headers: { "content-type": "audio/mpeg" }, buf: files[step.files[0].sha256] }; }
    if (step.what === "change") { bump(step.credits); return { status: 200, headers: { "content-type": "audio/mpeg" }, buf: files[step.files[0].sha256] }; }
    if (step.what === "add_voice") return { status: 200, headers: {}, buf: Buffer.from(JSON.stringify({ voice_id: `test-${c.id.slice(4)}`, requires_verification: false })) };
    if (step.what === "add_library_voice") { const id = step.path.split("/").at(-1); setSetting("voice.fake_added", [...(getSetting("voice.fake_added") || []), { id, name: JSON.parse(step.body_text).new_name }]); return { status: 200, headers: {}, buf: Buffer.from(JSON.stringify({ voice_id: id })) }; }
    throw new Error("fake: unknown step");
  },
};
const transport = (mode) => (mode === "test" || FAKE_ALL ? fake : real);

// ---------- free reads (cached briefly) ----------
const memo = new Map();
async function cached(mode, p, ms) {
  const k = `${mode === "test" || FAKE_ALL ? "fake" : "real"}:${p}`, m = memo.get(k);
  if (m && Date.now() - m.at < ms) return m.v;
  if (!(mode === "test" || FAKE_ALL) && !key()) throw httpError(400, "ELEVENLABS_API_KEY isn't set in .env.");
  const v = await transport(mode).get(p);
  memo.set(k, { at: Date.now(), v });
  return v;
}
async function roModels(mode) {
  return (await cached(mode, "/v1/models", 10 * 60000)).filter((m) => m.can_do_text_to_speech && (m.languages || []).some((l) => (l.language_id || l) === "ro"))
    .map((m) => ({ id: m.model_id, name: m.name, multiplier: m.model_rates?.character_cost_multiplier ?? 1, max_chars: m.maximum_text_length_per_request, language_code: m.model_id !== "eleven_multilingual_v2" }));
}
async function accountVoices(mode, fresh = false) {
  const v = await cached(mode, "/v2/voices?page_size=100", fresh ? 0 : 60000);
  return (v.voices || []).map((x) => ({ id: x.voice_id, name: x.name, category: x.category, language: x.labels?.language || null, gender: x.labels?.gender || null, use_case: x.labels?.use_case || null,
    library: x.sharing?.status === "copied" ? { notice_period_days: x.sharing.notice_period ?? null, original_name: x.sharing.name || null } : null,
    requires_verification: !!x.voice_verification?.requires_verification && !x.voice_verification?.is_verified }));
}
/** A voice in the account (a test card may also name a real one: the local voice reads it anyway). */
async function findVoice(mode, id, fresh = false) {
  let v = (await accountVoices(mode, fresh)).find((x) => x.id === id);
  if (!v && mode === "test" && key() && !FAKE_ALL) v = (await accountVoices("real", fresh)).find((x) => x.id === id);
  return v || null;
}
async function subscription(mode) {
  const s = await transport(mode).get("/v1/user/subscription");
  return { tier: s.tier, used: s.character_count, limit: s.character_limit, left: s.character_limit - s.character_count,
    resets: s.next_character_count_reset_unix ? new Date(s.next_character_count_reset_unix * 1000).toISOString().slice(0, 10) : null, status: s.status };
}

// ---------- the allowance (real cards only) ----------
const allowanceOf = () => getSetting("voice.allowance_chars");
export function voiceCommitted() {
  return one("SELECT COALESCE(SUM(COALESCE(credits_used, credits_max)),0) n FROM voice_cards WHERE mode='real' AND approved_at IS NOT NULL").n;
}
function allowanceLine(max) {
  const a = allowanceOf(), used = voiceCommitted(), after = used + max;
  if (a == null) return { over: true, text: "No character allowance set yet. Set one before using ElevenLabs." };
  return { over: after > a, allowance: a, used, after, text: after > a
    ? `This card would go over your allowance: ${used.toLocaleString("en")} characters already used or held + at most ${max.toLocaleString("en")} = ${after.toLocaleString("en")}, allowance ${a.toLocaleString("en")}.`
    : `Allowance ${a.toLocaleString("en")} characters · ${used.toLocaleString("en")} already used or held · this card at most ${max.toLocaleString("en")} → at most ${after.toLocaleString("en")}.` };
}
on("PUT", "/api/voice/allowance", ({ body }) => {
  const n = Math.round(Number(body.chars));
  if (!Number.isFinite(n) || n < 0) throw httpError(400, "The allowance is a number of characters.");
  setSetting("voice.allowance_chars", n);
  return { allowance: n };
});
on("GET", "/api/voice/account", async ({ query }) => { // free reads, for the panels
  const mode = query?.mode === "test" ? "test" : "real";
  const out = { key: !!key() || FAKE_ALL, allowance: allowanceOf(), committed: voiceCommitted(), output_format: OUTPUT_FORMAT };
  try {
    const [models, voices, sub] = await Promise.all([roModels(mode), accountVoices(mode, !!query?.fresh), subscription(mode)]);
    Object.assign(out, { models, voices, subscription: sub });
  } catch (e) { out.error = e.message; }
  return out;
});

// ---------- a talent's voice ----------
const madeByTest = (voiceId) => !!one("SELECT 1 FROM talent_voices tv JOIN voice_cards vc ON vc.id = tv.card_id WHERE tv.voice_id=? AND vc.mode='test'", voiceId);
export function voiceOf(talentId) { return one("SELECT * FROM talent_voices WHERE talent_id=? ORDER BY version DESC LIMIT 1", talentId) || null; }
/** Why this talent's voice can't be used in an ad (null = it can). */
export function voiceProblem(t, v = voiceOf(t.id)) {
  if (!v || v.how === "none") return `${t.name || "This talent"} has no voice.`;
  if (v.real_person) {
    if (!v.consent_by || !v.consent_document || (!v.consent_until && !v.consent_id)) return `${t.name}'s voice is a real person's (${v.owner}): their written consent isn't recorded.`;
    if (v.consent_until && isPast(v.consent_until)) return `${t.name}'s voice: ${v.consent_by}'s consent ENDED on ${v.consent_until} (today is ${today()}).`;
    if (v.consent_id && !consentsOf(t.id).some((c) => c.id === v.consent_id && c.active)) return `${t.name}'s voice: the consent it was made under (${v.consent_id}) is no longer active.`;
  }
  if (t.origin === "real" && !consentsOf(t.id).some((c) => c.active && c.providers.includes("elevenlabs"))) return `${t.name} is a real person and no active consent names ElevenLabs.`;
  if (!v.ads_allowed) return `${t.name}'s voice: its terms, as recorded, don't allow advertising.`;
  if (!v.confirmed_by) return `${t.name}'s voice: nobody is recorded as having confirmed its terms.`;
  return null;
}
const CONSENT_DIR = path.join(DATA, "consents");
fs.mkdirSync(CONSENT_DIR, { recursive: true });
/** A written consent given as text (e.g. a message): kept write-once under its hash; the voice record points at it. */
function consentDocument(text, by) {
  const t = String(text || "").normalize("NFC").trim();
  if (!t) return null;
  const body = `${t}\n\n— recorded in Nodd on ${new Date().toISOString()} as the written consent of ${by}\n`;
  const sha = sha256(Buffer.from(body)), file = path.join(CONSENT_DIR, `${sha}.txt`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, body, { flag: "wx", mode: 0o444 });
  return { doc: `the text of ${by}'s written consent, kept as ${path.relative(DATA, file)} (sha256 ${sha})`, sha, file: path.relative(DATA, file) };
}
/** A line in the rights register saying whose voice the talent speaks with. Real voices only; never changed. */
function rightsNote(t, v, ref) {
  const text = `${t.name}'s voice is ${v.real_person ? `${v.owner}'s` : `not a real person's (${v.owner})`}: “${v.voice_name}” (ElevenLabs ${v.voice_id})${v.real_person ? `, by written consent of ${v.consent_by} ${v.consent_until ? `until ${v.consent_until}` : `while consent record ${v.consent_id} stays active`}` : ""}; advertising ${v.ads_allowed ? `allowed (confirmed by ${v.confirmed_by})` : "not allowed"}.`;
  insert("rights_notes", { id: newId("rn"), at: now(), talent_id: t.id, talent_name: t.name, kind: "voice", text, document: v.consent_document || null, document_sha256: v.consent_sha256 || null, ref });
}
function voiceFields(b, t) {
  const cd = b.consent_text ? consentDocument(b.consent_text, str(b.consent_by, 200) || "the owner") : null;
  const f = { owner: str(b.owner, 200), real_person: b.real_person ? 1 : 0, consent_by: str(b.consent_by, 200) || null, consent_document: cd ? cd.doc : str(b.consent_document, 1000) || null, consent_sha256: cd ? cd.sha : null,
    consent_until: str(b.consent_until, 10) || null, terms: str(b.terms, 4000) || null, ads_allowed: b.ads_allowed ? 1 : 0, confirmed_by: str(b.confirmed_by, 200) || null, note: str(b.note, 1000) || null };
  if (!f.owner) throw httpError(400, "Say whose voice it is (a person, or where a synthetic voice came from).");
  if (f.consent_until && !/^\d{4}-\d{2}-\d{2}$/.test(f.consent_until)) throw httpError(400, "Consent until is a date (YYYY-MM-DD).");
  if (f.real_person) {
    if (!f.consent_by || !f.consent_document || !f.consent_until) throw httpError(400, "A real person's voice needs their written consent: who gave it, where the signed document is, and until when.");
    if (isPast(f.consent_until)) throw httpError(400, `That consent ENDED on ${f.consent_until}.`);
    if (t.origin === "real" && !consentsOf(t.id).some((c) => c.active && c.providers.includes("elevenlabs"))) throw httpError(403, `${t.name} is a real person: add a consent record that names ElevenLabs (Who → Consent records) first.`);
  }
  if (f.ads_allowed && !f.confirmed_by) throw httpError(400, "Say who confirmed that the terms allow advertising.");
  return f;
}
const nextVersion = (tid) => (one("SELECT MAX(version) v FROM talent_voices WHERE talent_id=?", tid)?.v || 0) + 1;
on("GET", "/api/talents/:id/voice", ({ params }) => {
  const t = loadTalent(params.id);
  const v = voiceOf(t.id);
  return { voice: v && v.how !== "none" ? { ...v, recording: JSON.parse(v.recording || "null") } : null, problem: v && v.how !== "none" ? voiceProblem(t, v) : null,
    history: all("SELECT * FROM talent_voices WHERE talent_id=? ORDER BY version DESC", t.id),
    cards: all("SELECT * FROM voice_cards WHERE talent_id=? AND activation_id IS NULL ORDER BY created_at DESC", t.id).map(cardView),
    rights_notes: all("SELECT * FROM rights_notes WHERE talent_id=? ORDER BY at DESC", t.id),
    recordings: all("SELECT id, name, sha256, bytes, probe, created_at FROM audio_refs ORDER BY created_at DESC LIMIT 40").map((a) => ({ ...a, probe: JSON.parse(a.probe || "{}") })) };
});
on("PUT", "/api/talents/:id/voice", async ({ params, body }) => { // a voice already in the account
  const t = loadTalent(params.id);
  const mode = body.mode === "test" ? "test" : "real";
  const av = await findVoice(mode, body.voice_id, true);
  if (!av) throw httpError(400, "That voice isn't in the ElevenLabs account.");
  if (mode === "real" && madeByTest(av.id)) throw httpError(400, "That voice was made by a test card.");
  const f = voiceFields(body, t);
  const row = insert("talent_voices", { id: newId("tvo"), talent_id: t.id, version: nextVersion(t.id), how: "account", voice_id: av.id, voice_name: av.name, category: av.category, ...f, created_at: now() });
  if (mode === "real") rightsNote(t, row, row.id);
  logEvent(t.id, "voice.set", { voice: av.name, ads_allowed: !!f.ads_allowed });
  return { ok: true };
});
on("DELETE", "/api/talents/:id/voice", ({ params }) => {
  const t = loadTalent(params.id);
  insert("talent_voices", { id: newId("tvo"), talent_id: t.id, version: nextVersion(t.id), how: "none", created_at: now() });
  logEvent(t.id, "voice.removed", {});
  return { ok: true };
});

// ---------- cards ----------
const codeOf = (kind, mode, steps, max) => sha256(JSON.stringify({ kind, mode, steps: steps.map((s) => ({ path: s.path, body_text: s.body_text, form: s.form, files: s.files })), max })).slice(0, 24);
function cardView(c) {
  return { ...c, display: JSON.parse(c.display), request: JSON.parse(c.request), results: JSON.parse(c.results || "[]"), log: JSON.parse(c.log || "[]"),
    allowance: c.mode === "real" && c.status === "card" ? allowanceLine(c.credits_max) : null };
}
/** The voice a line is read in: the talent's own whenever they have one (and it may be used), else the one you chose. */
async function voiceForLine(mode, talent, chosenId) {
  if (talent) {
    const v = voiceOf(talent.id);
    if (v && v.how !== "none") {
      const p = voiceProblem(talent, v);
      if (p) throw httpError(403, `${p} Their lines aren't read in another voice by default; fix the voice (talent → Rules → Voice) or read the line as someone else.`);
      if (mode === "real" && madeByTest(v.voice_id)) throw httpError(400, `${talent.name}'s current voice was made by a test card (${v.voice_name}); make or choose a real one first.`);
      return { id: v.voice_id, name: v.voice_name, whose: `${talent.name}'s voice (v${v.version}${v.real_person ? `, ${v.owner}, consent until ${v.consent_until}` : ""})`, talent_voice: v.id };
    }
  }
  const av = await findVoice(mode, chosenId);
  if (!av) throw httpError(400, talent ? `${talent.name} has no voice yet: choose one from the account (it will be marked as not theirs).` : "Choose a voice from the account.");
  return { id: av.id, name: av.name, whose: `${av.name} (${av.category}${av.library ? ", from the ElevenLabs library" : ""})${talent ? ` — not ${talent.name}'s own voice` : ""}`, talent_voice: null, library: av.library };
}
on("POST", "/api/activations/:id/voice-cards", async ({ params, body }) => {
  const a = one("SELECT * FROM activations WHERE id=?", params.id);
  if (!a) throw httpError(404, "No such activation.");
  const talent = body.talent_id ? talentsOf(a.id).find((t) => t.id === body.talent_id) : null;
  if (body.talent_id && !talent) throw httpError(400, "That talent isn't in this activation.");
  return readingCard(a.id, talent, body);
});
/** Readings for a talent outside any activation (e.g. an audio reference for a video card): kept as audio files. */
on("POST", "/api/talents/:id/reading-cards", async ({ params, body }) => readingCard(null, loadTalent(params.id), body));
export async function readingCard(aid, talent, body) {
  const mode = body.mode === "test" ? "test" : "real";
  if (mode === "real" && !key() && !FAKE_ALL) throw httpError(400, "ELEVENLABS_API_KEY isn't set in .env.");
  let text = str(body.text, 2000);
  const notices = [];
  if (/[şţŞŢ]/.test(text)) { text = text.replace(/[şţŞŢ]/g, (c) => CEDILLA[c]); notices.push("ş/ţ (cedilla) turned into ș/ț (comma below)."); }
  if (!text) throw httpError(400, "Write the line.");
  const model = (await roModels(mode)).find((m) => m.id === body.model_id);
  if (!model) throw httpError(400, "Choose a model that speaks Romanian.");
  if (chars(text) > model.max_chars) throw httpError(400, `${model.id} takes at most ${model.max_chars} characters a request.`);
  const readings = Math.round(Number(body.readings) || 3);
  if (!(readings >= 1 && readings <= 6)) throw httpError(400, "1 to 6 readings.");
  const voice = await voiceForLine(mode, talent, body.voice_id);
  // optional voice settings (e.g. speed for a short mouth window: turbo/flash v2.5 and multilingual v2 take 0.7–1.2; v3 takes stability 0, 0.5 or 1)
  const vs = {};
  for (const [k, lo, hi] of [["speed", 0.7, 1.2], ["stability", 0, 1], ["similarity_boost", 0, 1], ["style", 0, 1]]) {
    const v = body.voice_settings?.[k];
    if (v === undefined || v === null || v === "") continue;
    if (!(Number(v) >= lo && Number(v) <= hi)) throw httpError(400, `voice_settings.${k} is ${lo} to ${hi}.`);
    vs[k] = Number(v);
  }
  if (vs.speed != null && /^eleven_v[34]/.test(model.id)) throw httpError(400, `${model.id} takes no speed; use eleven_turbo_v2_5 or eleven_flash_v2_5 for a faster reading.`);
  const req = { text, model_id: model.id, ...(model.language_code ? { language_code: "ro" } : {}), ...(Object.keys(vs).length ? { voice_settings: vs } : {}) };
  const body_text = JSON.stringify(req);
  const each = Math.ceil(chars(text) * model.multiplier);
  const steps = Array.from({ length: readings }, (_, i) => ({ what: "reading", n: i + 1, json: true, path: `/v1/text-to-speech/${voice.id}?output_format=${OUTPUT_FORMAT}`, body_text, credits: each }));
  const max = each * readings;
  const display = { line: text, speaker: talent ? talent.name : str(body.speaker, 120) || "someone else", voice, model: model.id, ...(Object.keys(vs).length ? { voice_settings: vs } : {}), multiplier: model.multiplier, readings, chars: chars(text), each, notices,
    usd: Math.round(max / 1000 * (PRICE_PER_1K[model.multiplier] ?? 0.08) * 1000) / 1000,
    note: "No seed, so each reading comes out differently. Each request is sent once, in order; nothing is retried." };
  const c = { id: newId("vc"), kind: "reading", mode, status: "card", activation_id: aid, talent_id: talent?.id || null, display: JSON.stringify(display),
    request: JSON.stringify({ address: EL, steps, voice_id: voice.id, talent_voice: voice.talent_voice }), approval_code: codeOf("reading", mode, steps, max), credits_est: max, credits_max: max, created_at: now() };
  insert("voice_cards", c);
  return { card: cardView(live(c.id)), notices };
}

// ---------- voices for characters who aren't talents (the owner, 2026-12-13; server/cast.js picks among these) ----------
/** Every talent's voice, ever: never used for anyone else. */
export const talentVoiceIds = () => new Set(all("SELECT DISTINCT voice_id FROM talent_voices WHERE voice_id IS NOT NULL").map((r) => r.voice_id));
/** The voices a character who isn't a talent may be read in: the account's own non-cloned voices (premade, and library
 * voices already added), and the ElevenLabs voice library's Romanian voices (free read). Never a clone, never a talent's
 * voice; library voices with a price of their own (fiat_rate) are left out. */
export async function castCandidates(mode) {
  const mine = talentVoiceIds();
  const acc = ((await cached(mode, "/v2/voices?page_size=100", 60000)).voices || []).filter((v) => v.category !== "cloned" && !mine.has(v.voice_id));
  const langs = (v) => [...new Set((v.verified_languages || []).map((l) => l.language))];
  const out = acc.map((v) => ({ id: v.voice_id, name: v.name, source: "account", gender: v.labels?.gender || null, age: v.labels?.age || null, accent: v.labels?.accent || null, descriptive: v.labels?.descriptive || null,
    use_case: v.labels?.use_case || null, language: v.labels?.language || null, languages: langs(v), v4_ro: (v.verified_languages || []).some((l) => l.language === "ro" && /eleven_v4/.test(l.model_id || "")), description: String(v.description || "").slice(0, 240) || null }));
  let lib = [];
  try { lib = (await cached(mode, "/v1/shared-voices?page_size=100&language=ro", 10 * 60000)).voices || []; } catch (e) { out.library_error = e.message; }
  for (const v of lib) {
    if (v.fiat_rate != null || mine.has(v.voice_id) || out.some((x) => x.id === v.voice_id)) continue;
    out.push({ id: v.voice_id, owner: v.public_owner_id, name: v.name, source: "library", gender: v.gender || null, age: v.age || null, accent: v.accent || null, descriptive: v.descriptive || null, use_case: v.use_case || null,
      language: v.language || null, languages: langs(v), v4_ro: (v.verified_languages || []).some((l) => l.language === "ro" && /eleven_v4/.test(l.model_id || "")), description: String(v.description || "").slice(0, 240) || null });
  }
  return out;
}
/** A library voice added to the account so it can read (free, no characters; one voice slot). Sent once. */
export async function addLibraryVoice(mode, v, name) {
  if (talentVoiceIds().has(v.id)) throw new Error("that is a talent's voice");
  const T = transport(mode);
  const step = { what: "add_library_voice", json: true, path: `/v1/voices/add/${encodeURIComponent(v.owner)}/${encodeURIComponent(v.id)}`, body_text: JSON.stringify({ new_name: name.slice(0, 100) }) };
  const r = await T.send(step, {}, { id: "cast", scenario: null }, 1);
  let j = null; try { j = JSON.parse(r.buf.toString("utf8")); } catch {}
  if (r.status < 200 || r.status >= 300 || !j?.voice_id) throw new Error(`ElevenLabs didn't add the library voice (HTTP ${r.status}): ${r.buf.toString("utf8").slice(0, 200)}`);
  await accountVoices(mode, true); // so the reading card finds it
  return j.voice_id;
}

/** A voice from a recording: trimmed here (mp3 192 kbps), optionally isolated by ElevenLabs (paid), then an instant clone. */
on("POST", "/api/talents/:id/voice-cards", async ({ params, body }) => {
  const t = loadTalent(params.id);
  return makeVoiceCard(t, body, voiceFields({ ...body, real_person: body.real_person !== false }, t));
});
async function makeVoiceCard(t, body, f) {
  const mode = body.mode === "test" ? "test" : "real";
  if (mode === "real" && !key() && !FAKE_ALL) throw httpError(400, "ELEVENLABS_API_KEY isn't set in .env.");
  const ref = one("SELECT * FROM audio_refs WHERE id=?", body.recording_id);
  if (!ref) throw httpError(400, "Upload the recording first.");
  if (!f.ads_allowed) throw httpError(400, "Tick whether the voice may be used in advertising (and who confirmed it): a voice made here is for the talent's ads.");
  const name = str(body.name, 100);
  if (!name) throw httpError(400, "Name the voice (as it will appear in ElevenLabs).");
  const src = audioRefFile(ref.id).path; // hash-checked
  const pr = JSON.parse(ref.probe || "{}");
  const from = Math.max(0, Number(body.from) || 0), to = body.to === "" || body.to == null ? pr.seconds : Math.min(pr.seconds, Number(body.to));
  const secs = Math.round((to - from) * 100) / 100;
  if (!(secs >= 10)) throw httpError(400, "At least 10 seconds of the recording (ElevenLabs: 1–2 minutes is best).");
  const notices = secs > 180 ? ["ElevenLabs advises at most 3 minutes for an instant clone (more can make it worse)."] : [];
  // the exact file that will be sent: trimmed and encoded here, kept write-once under its hash
  const tmp = path.join(VOICE_DIR, `.trim-${newId("t")}.mp3`);
  await new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-y", "-ss", String(from), "-t", String(secs), "-i", src, "-vn", "-ac", "1", "-ar", "44100", "-b:a", "192k", tmp], (e) => (e ? rej(e) : res())));
  const buf = fs.readFileSync(tmp), sha = sha256(buf), file = `${sha}.mp3`;
  if (!fs.existsSync(path.join(VOICE_DIR, file))) fs.renameSync(tmp, path.join(VOICE_DIR, file)); else fs.rmSync(tmp);
  const sent = { field: "audio", name: `${name.replace(/[^\w-]+/g, "-")}.mp3`, mime: "audio/mpeg", sha256: sha, bytes: buf.length, file, seconds: secs };
  const steps = [];
  const isolate = !!body.isolate;
  const isoEst = Math.ceil(secs / 60 * ISOLATE_PER_MIN), isoMax = Math.ceil(secs / 60) * ISOLATE_PER_MIN;
  if (isolate) steps.push({ what: "isolate", path: "/v1/audio-isolation", form: {}, files: [sent], credits: isoMax });
  const labels = JSON.stringify({ language: "ro", ...(body.gender ? { gender: str(body.gender, 20) } : {}) });
  steps.push({ what: "add_voice", path: "/v1/voices/add", form: { name, description: str(body.description, 500) || `Nodd: ${t.name}'s voice`, labels, remove_background_noise: "false" },
    files: isolate ? [{ field: "files", from_step: 0, name: sent.name, mime: "audio/mpeg" }] : [{ ...sent, field: "files" }], credits: 0 });
  const max = isolate ? isoMax : 0;
  const display = { talent: t.name, name, recording: { id: ref.id, name: ref.name, from, to, seconds: secs, sha256: sha }, isolate, voice: { ...f }, notices,
    usd: isolate ? Math.round(secs / 60 * 0.12 * 1000) / 1000 : 0,
    credits_note: isolate ? `Isolation: about ${isoEst.toLocaleString("en")} characters (1,000 a minute); at most ${isoMax.toLocaleString("en")} if ElevenLabs counts whole minutes. Making the voice: ElevenLabs documents no charge; it takes one voice slot.`
      : "Making the voice: ElevenLabs documents no charge; it takes one voice slot. Nothing else is used." };
  const c = { id: newId("vc"), kind: "make_voice", mode, status: "card", activation_id: null, talent_id: t.id, display: JSON.stringify(display),
    request: JSON.stringify({ address: EL, steps }), approval_code: codeOf("make_voice", mode, steps, max), credits_est: isolate ? isoEst : 0, credits_max: max, created_at: now() };
  insert("voice_cards", c);
  return { card: cardView(live(c.id)), notices };
}

/** The creator's voice, made by itself from the recording she gave in the creator app (the owner, 2026-12-13: "make an
 * instant voice clone automatically"). An instant clone without isolation: ElevenLabs documents no charge (0 characters
 * on the card; it takes one voice slot). Her consent record must name ElevenLabs; advertising is allowed by her own
 * consent, confirmed by her in the app. Once per talent: a failure is shown and left for a person, never retried. */
const AUTO = (tid) => `autovoice:${tid}`;
export async function autoVoice(t, recordingId, consent, { again = false } = {}) {
  // again: "Edit my twin" (server/redraw.js), her new recording made into a new voice once more; the earlier rounds are kept in `before`
  const prev = getSetting(AUTO(t.id));
  if (prev && !again) return "already";
  if (prev && again && autoVoiceOf(t.id)?.state === "making") return "running";
  const before = prev ? [...(prev.before || []), { ...prev, before: undefined }] : undefined;
  if (!consent?.active || !consent.providers.includes("elevenlabs")) return "consent";
  const day = consent.created_at.slice(0, 10);
  const f = { owner: t.name, real_person: 1, consent_by: `${t.name} (held to agree in the Nodd app)`, consent_document: `Nodd consent record ${consent.id}, given by ${t.name} in the creator app on ${day}; it names ElevenLabs`,
    consent_sha256: null, consent_until: null, consent_id: consent.id, terms: "Her own voice, from the recording she made in the Nodd app; used only for videos she approves, one by one (her consent).",
    ads_allowed: 1, confirmed_by: `${t.name} (the creator, in the Nodd app: her own consent)`, note: "Made by itself from the creator's recording (instant clone, no isolation)." };
  setSetting(AUTO(t.id), { state: "making", recording: recordingId, at: now(), before });
  try {
    const { card } = await makeVoiceCard(t, { mode: "real", recording_id: recordingId, name: `Nodd · ${t.name}`.slice(0, 100), description: `Nodd: ${t.name}'s own voice, from the creator app` }, f);
    if (card.credits_max !== 0) throw new Error("the card would use characters"); // never: no isolation step
    await approveVoiceCard(card.id, card.approval_code, "by itself (the creator's recording in the Nodd app; an instant clone uses no characters)");
    setSetting(AUTO(t.id), { state: "making", recording: recordingId, card: card.id, at: now(), before });
    logEvent(t.id, "autovoice.started", { card: card.id, recording: recordingId });
    return null;
  } catch (e) {
    setSetting(AUTO(t.id), { state: "failed", recording: recordingId, why: e.message, at: now(), before });
    logEvent(t.id, "autovoice.failed", { why: e.message });
    return "failed";
  }
}
/** Where the automatic voice is: making | done | failed (with why), the voice made, and the sample in it. */
export function autoVoiceOf(tid) {
  const st = getSetting(AUTO(tid));
  if (!st) return null;
  if (st.state === "failed" || !st.card) return { state: st.state, why: st.why || null, at: st.at, recording: st.recording, sample: null };
  const c = one("SELECT status, error, results FROM voice_cards WHERE id=?", st.card);
  const v = one("SELECT voice_name, voice_id FROM talent_voices WHERE card_id=?", st.card);
  const state = v ? "done" : !c || ["card", "approved", "sending"].includes(c.status) ? "making" : "failed";
  return { state, why: state === "failed" ? c?.error || c?.status || "no card" : null, at: st.at, recording: st.recording, card: st.card, voice: v ? v.voice_name : null, sample: sampleOf(st) };
}

/** A short line in her new voice, made by itself right after the voice (the owner, 2026-12-13: "yes to an automatic
 * sample in her cloned voice"), so "Tap to hear your voice" plays her twin's voice rather than her recording. One reading
 * of ~100 characters with eleven_v4; it counts against the character allowance like any reading (refused, not sent, if
 * it would go over). Once per talent: the card is written down before it's approved, so it is never made or sent twice;
 * an unclear answer counts as used (voice_send). */
export const SAMPLE_LINE = "Bună! Așa sună vocea mea în Nodd. Seamănă cu mine, nu? Abia aștept să facem împreună primele filme.";
async function autoSample(tid, voiceCardId) {
  const st = getSetting(AUTO(tid));
  if (!st || st.card !== voiceCardId || st.sample) return; // only after her automatic voice, and only once
  const t = loadTalent(tid);
  setSetting(AUTO(tid), { ...st, sample: { state: "making", at: now() } });
  try {
    const { card } = await readingCard(null, t, { mode: "real", text: SAMPLE_LINE, model_id: "eleven_v4", readings: 1 });
    setSetting(AUTO(tid), { ...st, sample: { state: "making", card: card.id, at: now() } });
    await approveVoiceCard(card.id, card.approval_code, "by itself (a short sample in the creator's new voice; the owner allowed it, 2026-12-13)");
    logEvent(tid, "autovoice.sample", { card: card.id, chars: card.credits_max });
  } catch (e) {
    const cur = getSetting(AUTO(tid));
    setSetting(AUTO(tid), { ...cur, sample: { ...(cur.sample || {}), state: "failed", why: e.message, at: now() } });
    logEvent(tid, "autovoice.sample_failed", { why: e.message });
  }
}
function sampleOf(st) {
  const s = st.sample;
  if (!s) return null;
  if (!s.card) return { state: s.state, why: s.why || null, audio: null };
  const c = one("SELECT status, error, results FROM voice_cards WHERE id=?", s.card);
  const audio = c?.status === "done" ? JSON.parse(c.results || "[]").find((r) => r.audio)?.audio || null : null;
  const state = audio ? "done" : s.state === "failed" ? "failed" : !c || ["card", "approved", "sending"].includes(c.status) ? "making" : "failed";
  return { state, why: state === "failed" ? s.why || c?.error || c?.status || null : null, audio, card: s.card, seconds: audio ? JSON.parse(one("SELECT probe FROM audio_refs WHERE id=?", audio)?.probe || "{}").seconds ?? null : null };
}
/** The sample's audio file id, once made. */
export function voiceSampleOf(tid) { const st = getSetting(AUTO(tid)); return st ? sampleOf(st)?.audio || null : null; }

/** A film's own voice, changed into the talent's voice (timing and pauses kept): the film's sound is isolated by
 * ElevenLabs, then the isolated voice goes through the Voice Changer with the talent's voice. Two paid calls, each once.
 * Laying it back over the room sound is local and free (afterwards); the film itself is never changed. */
const CHANGE_MODEL = "eleven_voice_changer_v2"; // the newest voice-changer model; /v1/models lists no v4 voice changer
on("POST", "/api/clips/:id/voice-change-cards", async ({ params, body }) => {
  const clip = one("SELECT * FROM clips WHERE id=?", params.id);
  if (!clip || clip.status !== "completed" || !clip.file) throw httpError(400, "Only a finished film with sound.");
  const t = loadTalent(String(body.talent_id || JSON.parse(clip.talent_ids || "[]")[0] || ""));
  const mode = body.mode === "test" ? "test" : "real";
  if (mode === "real" && !key() && !FAKE_ALL) throw httpError(400, "ELEVENLABS_API_KEY isn't set in .env.");
  const v = voiceOf(t.id);
  if (!v || v.how === "none") throw httpError(400, `${t.name} has no voice.`);
  const prob = voiceProblem(t, v); if (prob) throw httpError(409, prob);
  if (mode === "real" && madeByTest(v.voice_id)) throw httpError(409, "That voice was made by a test card.");
  const src = path.join(DATA, clip.mode === "test" ? "test-clips" : "clips", clip.file);
  const tmp = path.join(VOICE_DIR, `.film-${newId("t")}.wav`);
  // the exact file sent: the film's whole sound, mono, 16-bit WAV at 44.1 kHz (no lossy step before ElevenLabs); optionally
  // with silence added at the end (ElevenLabs refuses less than 4.6 s), which moves nothing in the film's own seconds
  const pad = Math.max(0, Math.min(5, Number(body.pad_s) || 0));
  await new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-y", "-i", src, "-vn", "-ac", "1", "-ar", "44100", ...(pad ? ["-af", `apad=pad_dur=${pad}`] : []), "-c:a", "pcm_s16le", tmp], (e) => (e ? rej(e) : res())));
  const buf = fs.readFileSync(tmp), sha = sha256(buf), file = `${sha}.wav`;
  if (!fs.existsSync(path.join(VOICE_DIR, file))) fs.renameSync(tmp, path.join(VOICE_DIR, file)); else fs.rmSync(tmp);
  const secs = Math.round((await probe(path.join(VOICE_DIR, file))).seconds * 100) / 100;
  const sent = { field: "audio", name: `${clip.id}-sound.wav`, mime: "audio/wav", sha256: sha, bytes: buf.length, file, seconds: secs };
  const est = Math.ceil(secs / 60 * ISOLATE_PER_MIN), mx = Math.ceil(secs / 60) * ISOLATE_PER_MIN;
  const steps = [
    { what: "isolate", path: "/v1/audio-isolation", form: {}, files: [sent], credits: mx },
    { what: "change", path: `/v1/voice-changer/${v.voice_id}?output_format=${OUTPUT_FORMAT}`, form: { model_id: CHANGE_MODEL, remove_background_noise: "false" },
      files: [{ field: "audio", from_step: 0, name: `${clip.id}-voice.mp3`, mime: "audio/mpeg" }], credits: mx },
  ];
  const max = 2 * mx;
  if (secs < 4.6) throw httpError(400, `${secs} s is below ElevenLabs' minimum of 4.6 s for isolation; add silence at the end (pad_s).`);
  const display = { talent: t.name, clip: clip.id, film: { file: clip.file, sha256: clip.sha256, seconds: secs, padded_s: pad || null }, sent: { name: sent.name, bytes: sent.bytes, sha256: sha },
    voice: { name: v.voice_name, id: v.voice_id, version: v.version, owner: v.owner }, model: CHANGE_MODEL,
    credits_note: `Isolation and the Voice Changer each use 1,000 a minute (ElevenLabs): about ${est} each for ${secs} s, ${2 * est} in all; at most ${mx.toLocaleString("en")} each (${max.toLocaleString("en")}) if ElevenLabs counts whole minutes.`,
    after: "Then, here and free: his changed voice laid back over the film's room sound at a normal speaking level, as a new version of the film. The film itself stays as it is." };
  const c = { id: newId("vc"), kind: "change_voice", mode, status: "card", activation_id: null, talent_id: t.id, display: JSON.stringify(display),
    request: JSON.stringify({ address: EL, steps, talent_voice: v.id }), approval_code: codeOf("change_voice", mode, steps, max), credits_est: 2 * est, credits_max: max, created_at: now() };
  insert("voice_cards", c);
  return { card: cardView(live(c.id)) };
});

/** Everything a card depends on, checked again at the click and before sending. Throws with the reason. */
async function recheck(c) {
  const R = JSON.parse(c.request);
  if (c.kind === "change_voice") {
    const t = loadTalent(c.talent_id), v = voiceOf(t.id);
    if (v?.id !== R.talent_voice) throw new Error(`${t.name}'s voice changed since the card was made`);
    const p = voiceProblem(t, v); if (p) throw new Error(p);
    for (const s of R.steps) for (const f of s.files || []) if (f.file && sha256(fs.readFileSync(path.join(VOICE_DIR, f.file))) !== f.sha256) throw new Error("the film's sound to send changed since the card was made");
  } else if (c.kind === "reading") {
    const talent = c.talent_id ? loadTalent(c.talent_id) : null;
    if (talent) {
      const v = voiceOf(talent.id);
      if ((v && v.how !== "none" ? v.id : null) !== R.talent_voice) throw new Error(`${talent.name}'s voice changed since the card was made`);
      if (R.talent_voice) { const p = voiceProblem(talent, v); if (p) throw new Error(p); }
    }
  } else {
    const t = loadTalent(c.talent_id), D = JSON.parse(c.display);
    if (D.voice.real_person && D.voice.consent_until && isPast(D.voice.consent_until)) throw new Error(`${D.voice.consent_by}'s consent ENDED on ${D.voice.consent_until}`);
    if (D.voice.consent_id && !consentsOf(t.id).some((x) => x.id === D.voice.consent_id && x.active)) throw new Error(`the consent record ${D.voice.consent_id} is no longer active`);
    if (t.origin === "real" && !consentsOf(t.id).some((x) => x.active && x.providers.includes("elevenlabs"))) throw new Error(`no active consent of ${t.name} names ElevenLabs`);
    for (const s of R.steps) for (const f of s.files || []) if (f.file && sha256(fs.readFileSync(path.join(VOICE_DIR, f.file))) !== f.sha256) throw new Error("the recording to send changed since the card was made");
  }
  if (codeOf(c.kind, c.mode, R.steps, c.credits_max) !== c.approval_code) throw new Error("the requests aren't the ones on the card");
}
on("POST", "/api/voice-cards/:id/approve", async ({ params, body }) => approveVoiceCard(params.id, body.code ?? "", null));
/** Approve one voice card with its code. `by`: whose click it is, when it isn't a click on this card itself. */
export async function approveVoiceCard(id, code, by) {
  let c = live(id);
  if (c.status !== "card") throw httpError(409, "This card was already approved. To send again, make a new card.");
  if (code !== c.approval_code) throw httpError(409, "That isn't the card you were shown (the code doesn't fit). Look at it again.");
  try { await recheck(c); } catch (e) { throw httpError(409, `${e.message}. Make a new card. Nothing was sent.`); }
  if (c.mode === "real" && !key() && !FAKE_ALL) throw httpError(400, "ELEVENLABS_API_KEY isn't set in .env. Nothing was sent.");
  db.exec("BEGIN IMMEDIATE");
  try {
    c = live(c.id);
    if (c.status !== "card") throw httpError(409, "This card was already approved.");
    if (c.mode === "real" && c.credits_max > 0) { const L = allowanceLine(c.credits_max); if (L.over) throw httpError(409, `${L.text} Nothing was sent.`); } // a card that uses no characters can't go over it
    run("UPDATE voice_cards SET status='approved', approved_at=?, used_note=? WHERE id=? AND status='card'", now(), c.mode === "real" ? "held at the card's maximum until measured" : null, c.id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  log(c, c.mode === "real" ? `approved ${by || "by click"} (code ${c.approval_code.slice(0, 12)}), at most ${c.credits_max} characters held` : "test approved (nothing leaves the machine)");
  return { job: jobView(enqueue("voice_send", c.talent_id, { cardId: c.id }, c.activation_id)) };
}
on("POST", "/api/voice-cards/:id/settle", ({ params, body }) => { // an unclear card: you set what it used, from the account
  const c = live(params.id);
  if (c.mode !== "real" || !["unknown", "partial"].includes(c.status)) throw httpError(409, "Only an unclear real card is settled by hand.");
  const n = Math.round(Number(body.chars));
  if (!(n >= 0)) throw httpError(400, "A number of characters.");
  update("voice_cards", c.id, { credits_used: n, used_note: `settled by hand at ${n}` });
  log(c, `settled by hand at ${n} characters`);
  return { ok: true };
});
on("GET", "/api/activations/:id/voice", ({ params }) => ({
  cards: all("SELECT * FROM voice_cards WHERE activation_id=? ORDER BY created_at DESC LIMIT 40", params.id).map(cardView),
  talents: talentsOf(params.id).map((t) => { const v = voiceOf(t.id); return { id: t.id, name: t.name, voice: v && v.how !== "none" ? { name: v.voice_name, version: v.version, owner: v.owner } : null, problem: v && v.how !== "none" ? voiceProblem(t, v) : null }; }),
  allowance: allowanceOf(), committed: voiceCommitted(),
}));

// ---------- send at most once ----------
const UNCLEAR = "No clear answer: counted as used (held at the card's maximum); not sent again.";
registerHandler("voice_send", async ({ cardId }, job) => {
  let c = live(cardId);
  if (c.status === "sending") { // stopped while sending: unknown, counts as used
    update("voice_cards", c.id, { status: "unknown", error: `The server stopped while sending. ${UNCLEAR}`, finished_at: now() });
    log(c, "restart during send: counted as used");
    return { status: "unknown" };
  }
  if (c.status !== "approved") return { status: c.status, note: "not sent again" };
  try { await recheck(c); } catch (e) {
    update("voice_cards", c.id, { status: "not_sent", error: `Not sent: ${e.message}.`, credits_used: 0, used_note: "not sent", finished_at: now() });
    return { status: "not_sent" };
  }
  const R = JSON.parse(c.request), D = JSON.parse(c.display), T = transport(c.mode);
  let before = null; try { before = (await subscription(c.mode)).used; } catch {}
  update("voice_cards", c.id, { status: "sending", sent_at: now() }); // recorded before anything leaves
  c = live(c.id);
  const results = [], files = {}, outBufs = [];
  for (const s of R.steps) for (const f of s.files || []) if (f.file) files[f.sha256] = fs.readFileSync(path.join(VOICE_DIR, f.file));
  let status = "done", error = null;
  for (let i = 0; i < R.steps.length; i++) {
    const s = R.steps[i];
    if (s.files?.some((f) => f.from_step != null)) { // a file made by an earlier step (the isolated voice)
      const prev = outBufs[s.files[0].from_step];
      s.files = s.files.map((f) => (f.from_step != null ? { ...f, sha256: prev.sha256 } : f));
      files[prev.sha256] = prev.buf;
    }
    setLive(job.id, `${s.what === "reading" ? `reading ${s.n} of ${R.steps.length}` : s.what === "isolate" ? "isolating the voice" : s.what === "change" ? "changing the voice" : "making the voice"} (sent once)`);
    log(c, `sending ${s.what}${s.n ? ` ${s.n}` : ""} (once)`);
    let res;
    try { res = await T.send(s, files, c, s.n || i + 1); }
    catch (e) { results.push({ step: i, what: s.what, n: s.n, status: "unknown", error: e.name === "TimeoutError" ? "timed out" : e.message }); status = "unknown"; error = `${s.what} ${s.n || ""}: ${e.name === "TimeoutError" ? "timed out" : e.message}. ${UNCLEAR}`; break; }
    const ok = res.status >= 200 && res.status < 300;
    if (!ok) {
      const msg = res.buf.toString("utf8").slice(0, 400);
      if (res.status >= 400 && res.status < 500) { results.push({ step: i, what: s.what, n: s.n, status: "refused", http: res.status, error: msg }); status = results.some((r) => r.status === "done") ? "partial" : "refused"; error = `Refused (${res.status}): ${msg}. The rest wasn't sent.`; }
      else { results.push({ step: i, what: s.what, n: s.n, status: "unknown", http: res.status, error: msg }); status = "unknown"; error = `HTTP ${res.status}. ${UNCLEAR}`; }
      break;
    }
    if (s.what === "reading" && !c.activation_id) { // outside an activation: an audio file, usable as an audio reference
      const sha = sha256(res.buf), file = `${sha}.mp3`, p = path.join(DATA, "media", "audio", file);
      if (!fs.existsSync(p)) fs.writeFileSync(p, res.buf, { flag: "wx", mode: 0o444 });
      const pr = await probe(p), id = newId("aud");
      const name = `${(D.speaker || "voice").replace(/[^\p{L}\p{N}]+/gu, "-")}-${D.line.slice(0, 30).replace(/[^\p{L}\p{N}]+/gu, "-")}-take-${s.n}${c.mode === "test" ? "-TEST" : ""}.mp3`.replace(/-+/g, "-");
      insert("audio_refs", { id, name, file, sha256: sha, bytes: res.buf.length, probe: JSON.stringify({ seconds: pr.seconds, codec: "mp3", sample_rate: 44100, channels: null }), created_at: now() });
      results.push({ step: i, what: "reading", n: s.n, status: "done", audio: id, seconds: pr.seconds, headers: res.headers });
    } else if (s.what === "reading") {
      const id = newId("vid"), tmp = path.join(VIDEO_DIR, `.vc-${id}.mp3`);
      fs.writeFileSync(tmp, res.buf, { flag: "wx" });
      const pr = await probe(tmp), sha = sha256(res.buf), file = `${id}.mp3`;
      storeOnce(tmp, path.join(VIDEO_DIR, file));
      insert("videos", { id, activation_id: c.activation_id, name: `“${D.line.slice(0, 50)}${D.line.length > 50 ? "…" : ""}” · ${D.voice.name} · reading ${s.n}${c.mode === "test" ? " · TEST" : ""}`,
        file, sha256: sha, bytes: res.buf.length, probe: JSON.stringify(pr), kind: "audio", origin: "voice", params: JSON.stringify({ card: c.id, n: s.n, headers: res.headers }), created_at: now() });
      results.push({ step: i, what: "reading", n: s.n, status: "done", video: id, seconds: pr.seconds, headers: res.headers });
    } else if (s.what === "isolate") {
      const sha = sha256(res.buf), file = `${sha}.isolated.mp3`;
      if (!fs.existsSync(path.join(VOICE_DIR, file))) fs.writeFileSync(path.join(VOICE_DIR, file), res.buf, { flag: "wx", mode: 0o444 });
      outBufs[i] = { sha256: sha, buf: res.buf };
      results.push({ step: i, what: "isolate", status: "done", file, sha256: sha, bytes: res.buf.length, headers: res.headers });
    } else if (s.what === "change") { // the talent's voice, as returned: kept write-once, and as an audio file
      const sha = sha256(res.buf), file = `${sha}.mp3`, p = path.join(DATA, "media", "audio", file);
      if (!fs.existsSync(p)) fs.writeFileSync(p, res.buf, { flag: "wx", mode: 0o444 });
      const pr = await probe(p), id = newId("aud");
      insert("audio_refs", { id, name: `${D.clip}-voice-changed-${(D.voice.name || "voice").replace(/[^\p{L}\p{N}]+/gu, "-")}${c.mode === "test" ? "-TEST" : ""}.mp3`.replace(/-+/g, "-"), file, sha256: sha, bytes: res.buf.length,
        probe: JSON.stringify({ seconds: pr.seconds, codec: "mp3", sample_rate: 44100, channels: null }), created_at: now() });
      results.push({ step: i, what: "change", status: "done", audio: id, sha256: sha, seconds: pr.seconds, headers: res.headers });
    } else {
      let j = null; try { j = JSON.parse(res.buf.toString("utf8")); } catch {}
      if (!j?.voice_id) { results.push({ step: i, what: "add_voice", status: "unknown", error: "no voice id in the answer" }); status = "unknown"; error = `Making the voice: no voice id in the answer. ${UNCLEAR}`; break; }
      const t = loadTalent(c.talent_id), v = D.voice;
      const row = insert("talent_voices", { id: newId("tvo"), talent_id: t.id, version: nextVersion(t.id), how: "made", voice_id: j.voice_id, voice_name: s.form.name, category: "cloned",
        owner: v.owner, real_person: v.real_person, consent_by: v.consent_by, consent_document: v.consent_document, consent_sha256: v.consent_sha256, consent_until: v.consent_until, terms: v.terms, ads_allowed: v.ads_allowed,
        confirmed_by: v.confirmed_by, note: v.note, card_id: c.id, created_at: now(), ...(v.consent_id ? { consent_id: v.consent_id } : {}),
        recording: JSON.stringify({ ...D.recording, isolated: D.isolate ? results.find((r) => r.what === "isolate")?.sha256 : null }) });
      if (c.mode === "real") rightsNote(t, row, c.id);
      logEvent(t.id, "voice.made", { name: s.form.name, voice_id: j.voice_id, card: c.id });
      results.push({ step: i, what: "add_voice", status: "done", voice_id: j.voice_id, requires_verification: !!j.requires_verification, library_voice_match: j.library_voice_match || null });
      if (j.requires_verification) error = "ElevenLabs says this voice requires verification before use.";
    }
  }
  let after = null; try { after = (await subscription(c.mode)).used; } catch {}
  const measured = before != null && after != null && after >= before ? after - before : null;
  // ElevenLabs also states a cost per answer (header "character-cost"); the account's count can lag or not move
  // (isolation: 1,320 stated, the count unchanged). The larger of the two is written down.
  const stated = results.reduce((n, r) => n + (Number(r.headers?.["character-cost"]) || 0), 0);
  const f = { status, results: JSON.stringify(results), error, finished_at: now() };
  if (c.mode === "real") {
    if (status === "unknown") Object.assign(f, { used_note: `held at the card's maximum (${c.credits_max}): an answer was unclear${measured != null ? `; the account moved by ${measured} meanwhile` : ""}` });
    else if (measured != null || stated) {
      const used = Math.max(measured ?? 0, stated);
      Object.assign(f, { credits_used: used, used_note: `${used === stated && stated ? `stated by ElevenLabs (character-cost ${stated})` : "measured on the account"}; the account's count ${before} → ${after}` });
    }
    else Object.assign(f, { used_note: "held at the card's maximum: the account's count couldn't be read" });
  } else if (measured != null) f.used_note = `test: ${measured} (made-up count)`;
  update("voice_cards", c.id, f);
  log(c, `finished: ${status}${measured != null ? ` · account ${before} → ${after}` : ""}`);
  if (c.kind === "make_voice" && status === "done" && c.talent_id) await autoSample(c.talent_id, c.id).catch(() => {}); // her automatic voice: the sample, once
  return { status };
});

export { cardView as voiceCardView };
