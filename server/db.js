import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import path from "node:path";
import { DATA } from "./env.js";

export const db = new DatabaseSync(path.join(DATA, "nodd.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS talents(
  id TEXT PRIMARY KEY, name TEXT, handle TEXT, kind TEXT, category TEXT,
  origin TEXT,                 -- 'real' | 'synthetic' | NULL (not said yet)
  rights_held INTEGER NOT NULL DEFAULT 0,
  invented_note TEXT,
  life TEXT,
  avatar_image_id TEXT,
  consent_level INTEGER, approver TEXT,
  withdrawn_at TEXT, withdrawn_reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS consents(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  granted_by TEXT NOT NULL, purpose TEXT NOT NULL, providers TEXT NOT NULL, until TEXT,
  document TEXT, created_at TEXT NOT NULL, revoked_at TEXT);
CREATE TABLE IF NOT EXISTS images(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  sha256 TEXT NOT NULL, file TEXT NOT NULL, mime TEXT NOT NULL, bytes INTEGER,
  source TEXT NOT NULL,        -- 'codex' | 'upload'
  prompt TEXT, instruction TEXT, parent_id TEXT, refs TEXT, job_id TEXT, note TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS dna(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  section TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, source TEXT NOT NULL,
  job_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS banned(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  kind TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS exclusivities(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  brand TEXT, category TEXT, until TEXT, note TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS proposals(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  brief TEXT NOT NULL, options TEXT, chosen INTEGER, job_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS image_prompts(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL REFERENCES talents(id),
  layout TEXT, notes TEXT, text TEXT, job_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, talent_id TEXT, payload TEXT NOT NULL,
  status TEXT NOT NULL,        -- queued | running | done | failed
  result TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
CREATE TABLE IF NOT EXISTS costs(
  id TEXT PRIMARY KEY, at TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, purpose TEXT,
  talent_id TEXT, job_id TEXT, input_tokens INTEGER, output_tokens INTEGER,
  cache_read INTEGER, cache_write INTEGER, usd REAL NOT NULL DEFAULT 0, note TEXT);
CREATE TABLE IF NOT EXISTS brands(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT, products TEXT, restrictions TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS activations(
  id TEXT PRIMARY KEY, brand_id TEXT NOT NULL REFERENCES brands(id), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activation_talents(
  activation_id TEXT NOT NULL REFERENCES activations(id), talent_id TEXT NOT NULL REFERENCES talents(id), position INTEGER NOT NULL,
  PRIMARY KEY(activation_id, talent_id));
CREATE TABLE IF NOT EXISTS briefs(          -- every save is a new version
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL REFERENCES activations(id), version INTEGER NOT NULL,
  text TEXT NOT NULL, required TEXT NOT NULL, allowed TEXT NOT NULL, not_claimed TEXT NOT NULL,
  brand_snapshot TEXT NOT NULL, check_status TEXT NOT NULL, check_result TEXT, check_basis TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS wishes(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL REFERENCES activations(id), text TEXT NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS files(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL REFERENCES activations(id), name TEXT NOT NULL, mime TEXT NOT NULL,
  file TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS ideas(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL REFERENCES activations(id), brief_id TEXT NOT NULL, run_id TEXT NOT NULL,
  job_id TEXT, text TEXT NOT NULL, dna_used TEXT, sort REAL NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS treatments(      -- every save is a new version
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL REFERENCES activations(id), brief_id TEXT, version INTEGER NOT NULL,
  text TEXT NOT NULL, source TEXT NOT NULL, idea_id TEXT, parent_id TEXT, used TEXT, job_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT, at TEXT);
CREATE TABLE IF NOT EXISTS events(
  id TEXT PRIMARY KEY, talent_id TEXT, at TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT);
`);

// Columns added after piece 1.
function addColumn(table, col, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn("images", "kind", "TEXT");   // face | sheet | free | upload (edits keep their parent's kind)
addColumn("images", "tool", "TEXT");   // codex | agy | upload
addColumn("image_prompts", "kind", "TEXT");     // face | sheet
addColumn("image_prompts", "fills", "TEXT");    // the bracket values Claude filled (sheet)
addColumn("image_prompts", "face_id", "TEXT");  // picked face the sheet is built from
addColumn("costs", "activation_id", "TEXT");
addColumn("jobs", "activation_id", "TEXT");
// docs/craft/ideas.md: the brief as passed on, and every message of every conversation kept.
addColumn("briefs", "language", "TEXT");      // null reads as Romanian
addColumn("briefs", "length_s", "INTEGER");   // null: the idea decides
addColumn("briefs", "assumed", "TEXT");       // JSON list: things we guessed, to confirm
addColumn("ideas", "conversation_id", "TEXT");
addColumn("treatments", "conversation_id", "TEXT");
addColumn("costs", "conversation_id", "TEXT");
db.exec(`
CREATE TABLE IF NOT EXISTS clips(            -- a card, then (after one click) at most one purchase
  id TEXT PRIMARY KEY, mode TEXT NOT NULL,   -- 'real' | 'test' (test never touches the cap or the ledger)
  status TEXT NOT NULL, model TEXT NOT NULL, request TEXT NOT NULL, display TEXT NOT NULL, card_hash TEXT NOT NULL,
  estimate_usd REAL NOT NULL, max_usd REAL NOT NULL, price_basis TEXT NOT NULL, rates TEXT, size TEXT, scenario TEXT,
  or_id TEXT, polling_url TEXT, content_url TEXT, cost_usd REAL, cost_note TEXT, ledger_id TEXT, error TEXT,
  file TEXT, sha256 TEXT, mime TEXT, bytes INTEGER, talent_ids TEXT, log TEXT,
  created_at TEXT NOT NULL, approved_at TEXT, submitted_at TEXT, finished_at TEXT);
CREATE TABLE IF NOT EXISTS conversations(
  id TEXT PRIMARY KEY, activation_id TEXT, kind TEXT NOT NULL, parent_id TEXT, parent_seq INTEGER,
  brief_id TEXT, idea_id TEXT, run_id TEXT, extra TEXT, system TEXT, status TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id), seq INTEGER NOT NULL,
  role TEXT NOT NULL, content TEXT NOT NULL, text TEXT, marker TEXT, note TEXT, created_at TEXT NOT NULL,
  UNIQUE(conversation_id, seq));
`);
addColumn("clips", "probe", "TEXT");          // what arrived: seconds, width, height, sound (ffprobe)
// docs/craft/video-api.md: references only, JPEG q96, an approval code over the exact body, takes, held money.
for (const [c, t] of [["take", "INTEGER"], ["body_sha256", "TEXT"], ["send_key", "TEXT"], ["approval_code", "TEXT"], ["sent", "TEXT"],
  ["film_id", "TEXT"], ["shot_name", "TEXT"], ["record_usd", "REAL"], ["record", "TEXT"], ["settled_by", "TEXT"]]) addColumn("clips", c, t);
// docs/craft/director.md: per-film settings and pictures, the director's requests and its hand-over.
addColumn("activations", "film", "TEXT");
addColumn("activations", "title", "TEXT");          // the campaign's short name, as read from the brief (agency app)
addColumn("activations", "due", "TEXT");            // YYYY-MM-DD: when the videos must be ready
addColumn("activations", "audience", "TEXT");       // JSON {country, age, gender}
addColumn("activations", "named_talent_id", "TEXT"); // the creator the brand named, checked first at matching
addColumn("briefs", "brand_rules", "TEXT");          // JSON list, the brand's rules as typed
addColumn("briefs", "read", "TEXT");                 // JSON {product, category, goal, placement, summary}: what Nodd read from the brief     // JSON {model, seconds, aspect_ratio, resolution, sound, seed, missing}
db.exec(`
CREATE TABLE IF NOT EXISTS sent_pictures(     -- the JPEG (q96) a picture is sent as, stored once with its hash
  image_id TEXT NOT NULL, image_sha256 TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL,
  width INTEGER, height INTEGER, created_at TEXT NOT NULL, PRIMARY KEY(image_id, image_sha256));
CREATE TABLE IF NOT EXISTS film_pictures(     -- pictures chosen for a film: name, the preparer's note, avatar, stand-in
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, image_id TEXT NOT NULL, name TEXT NOT NULL, note TEXT,
  avatar INTEGER NOT NULL DEFAULT 0, stand_in INTEGER NOT NULL DEFAULT 0, sort REAL NOT NULL, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS shots(             -- each @@SHOOT, as the director wrote it (same name later replaces it)
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, seq INTEGER NOT NULL, name TEXT NOT NULL, settings TEXT NOT NULL,
  pictures TEXT NOT NULL, prompt TEXT NOT NULL, raw TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(conversation_id, seq, name));
CREATE TABLE IF NOT EXISTS films(             -- a director's hand-over (@@FILM): its JSON and the requests as they stood
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT, model TEXT NOT NULL,
  film TEXT, raw TEXT NOT NULL, shots TEXT NOT NULL, issues TEXT, created_at TEXT NOT NULL);
`);
// A director conversation can hand over more than once (the critic's rounds ask it again): the old UNIQUE on
// conversation_id made the second @@FILM fail ("UNIQUE constraint failed: films.conversation_id"). Rebuild without it, once.
if (/conversation_id TEXT NOT NULL UNIQUE/.test(db.prepare("SELECT sql FROM sqlite_master WHERE name='films'").get()?.sql || "")) {
  db.exec(`BEGIN;
CREATE TABLE films_new(id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, conversation_id TEXT NOT NULL, treatment_id TEXT, model TEXT NOT NULL,
  film TEXT, raw TEXT NOT NULL, shots TEXT NOT NULL, issues TEXT, created_at TEXT NOT NULL);
INSERT INTO films_new SELECT id, activation_id, conversation_id, treatment_id, model, film, raw, shots, issues, created_at FROM films;
DROP TABLE films; ALTER TABLE films_new RENAME TO films;
CREATE INDEX IF NOT EXISTS films_conv ON films(conversation_id);
COMMIT;`);
}
// Editing (trim, order, join, text on screen, MP4) and the talent's approval with a rights register.
db.exec(`
CREATE TABLE IF NOT EXISTS videos(            -- uploaded clips, stored once with their hash
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, name TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL,
  bytes INTEGER NOT NULL, probe TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS edits(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS edit_versions(     -- every save is a new version; nothing is overwritten
  id TEXT PRIMARY KEY, edit_id TEXT NOT NULL, version INTEGER NOT NULL, spec TEXT NOT NULL, note TEXT,
  source TEXT NOT NULL, approval_id TEXT, created_at TEXT NOT NULL, UNIQUE(edit_id, version));
CREATE TABLE IF NOT EXISTS exports(           -- every export is a new file (write-once, hashed)
  id TEXT PRIMARY KEY, edit_id TEXT NOT NULL, version_id TEXT NOT NULL, activation_id TEXT NOT NULL, spec TEXT NOT NULL,
  labels TEXT NOT NULL, approved_from TEXT, status TEXT NOT NULL, error TEXT, file TEXT, sha256 TEXT, bytes INTEGER,
  probe TEXT, created_at TEXT NOT NULL, finished_at TEXT);
CREATE TABLE IF NOT EXISTS approvals(         -- one per talent per export, opened by its token
  id TEXT PRIMARY KEY, export_id TEXT NOT NULL, activation_id TEXT NOT NULL, talent_id TEXT NOT NULL, approver TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE, treatment_id TEXT NOT NULL, dna_used TEXT, dna_error TEXT, status TEXT NOT NULL,
  words TEXT, decided_at TEXT, new_version_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rights_register(   -- one line per approval, never changed
  id TEXT PRIMARY KEY, at TEXT NOT NULL, approval_id TEXT NOT NULL UNIQUE, talent_id TEXT NOT NULL, talent_name TEXT,
  activation_id TEXT NOT NULL, brand TEXT, film TEXT NOT NULL, export_id TEXT NOT NULL, export_sha256 TEXT NOT NULL,
  date TEXT NOT NULL, approver TEXT NOT NULL, providers TEXT NOT NULL, method TEXT NOT NULL);
`);
// docs/craft/editing.md: derived clips (word repair, sound put back), audio uploads, edit.json files, export checks.
for (const [c, t] of [["kind", "TEXT"], ["origin", "TEXT"], ["parent", "TEXT"], ["params", "TEXT"], ["report", "TEXT"], ["check_file", "TEXT"]]) addColumn("videos", c, t);
addColumn("edit_versions", "notices", "TEXT");
for (const [c, t] of [["edit_json", "TEXT"], ["edit_json_sha256", "TEXT"], ["report", "TEXT"], ["checks", "TEXT"]]) addColumn("exports", c, t);
// The edit made by itself from the director's hand-over: the take chosen per request, the film an edit is for, its readable list.
addColumn("clips", "chosen_at", "TEXT");
addColumn("edits", "film_id", "TEXT");
addColumn("edit_versions", "summary", "TEXT");
// Music, chosen per film at the brief (Seedance makes picture, voices, sounds and music in one track; its music can't be
// taken out afterwards). Every change is a new row; the latest is the choice. Locked once a video for the film is bought.
db.exec(`CREATE TABLE IF NOT EXISTS music_choices(
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, version INTEGER NOT NULL,
  kind TEXT NOT NULL,          -- none | scene | client
  note TEXT,                   -- scene: what is played or sung (optional)
  song_id TEXT,                -- client: the uploaded file (a videos row, kind audio, origin song)
  start_s REAL, end_s REAL, tempo_bpm REAL, title TEXT,
  rights_confirmed INTEGER, confirmed_by TEXT, created_at TEXT NOT NULL, UNIQUE(activation_id, version))`);
addColumn("clips", "music", "TEXT");          // the card's line on sound, as it stood when the card was made
addColumn("clips", "director_id", "TEXT");    // the director conversation that wrote a card made without an activation
addColumn("clips", "provider", "TEXT");        // higgsfield | openrouter (null: an OpenRouter clip made before Higgsfield)
addColumn("clips", "idempotency_key", "TEXT"); // Higgsfield: the card's key; the same key and text never charge twice
addColumn("clips", "uploads", "TEXT");         // Higgsfield: each picture's hash and the URL it was uploaded to at send time
addColumn("clips", "chosen_version", "TEXT"); // JSON: a version made from the film (data/clips/versions) chosen as its result; the film stays
// docs/craft/pictures.md: the picture preparer's versions (name-1, name-2 …), one row per draw and per picture it returned.
db.exec(`CREATE TABLE IF NOT EXISTS prep_pictures(
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, seq INTEGER NOT NULL, idx INTEGER NOT NULL, name TEXT NOT NULL,
  from_names TEXT, from_ids TEXT, prompt TEXT NOT NULL, job_id TEXT, image_id TEXT, version INTEGER, label TEXT, error TEXT, created_at TEXT NOT NULL)`);
addColumn("film_pictures", "prep_id", "TEXT");
addColumn("prep_pictures", "card_id", "TEXT"); // a paid Seedream picture asked for by @@MAKE (tool: seedream): the card waiting for the owner's click
addColumn("prep_pictures", "shown", "INTEGER"); // a card's result has been shown to the preparer // the preparer conversation a chosen picture came from
for (const [c, t] of [["music", "TEXT"], ["clean_file", "TEXT"], ["clean_sha256", "TEXT"], ["clean_bytes", "INTEGER"], ["clean_note", "TEXT"]]) addColumn("exports", c, t);
addColumn("rights_register", "music", "TEXT");
// Audio references for a video request (Seedance takes audio only from a public https URL). Each file is kept once
// with its hash; a card publishes a copy at /pub/<token>/<name> only while its request is pending, then it's deleted.
db.exec(`CREATE TABLE IF NOT EXISTS audio_refs(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, file TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, probe TEXT, created_at TEXT NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS pub_files(
  token TEXT PRIMARY KEY, clip_id TEXT, audio_id TEXT NOT NULL, name TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, mime TEXT NOT NULL,
  status TEXT NOT NULL,        -- waiting (card not approved: not served) | closed (deleted)
  fetches TEXT, created_at TEXT NOT NULL, closed_at TEXT, closed_why TEXT)`);
db.exec("UPDATE images SET tool = CASE source WHEN 'upload' THEN 'upload' ELSE 'codex' END WHERE tool IS NULL");
db.exec("UPDATE images SET kind = CASE source WHEN 'upload' THEN 'upload' ELSE 'sheet' END WHERE kind IS NULL");
db.exec("UPDATE image_prompts SET kind = 'free' WHERE kind IS NULL");

export const now = () => new Date().toISOString();
export const newId = (p) => `${p}_${crypto.randomBytes(6).toString("hex")}`;

export const one = (sql, ...a) => db.prepare(sql).get(...a);
export const all = (sql, ...a) => db.prepare(sql).all(...a);
export const run = (sql, ...a) => db.prepare(sql).run(...a);

export function insert(table, row) {
  const keys = Object.keys(row);
  run(`INSERT INTO ${table}(${keys.join(",")}) VALUES(${keys.map(() => "?").join(",")})`,
    ...keys.map((k) => (row[k] === undefined ? null : row[k])));
  return row;
}
export function update(table, id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  run(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(",")} WHERE id=?`,
    ...keys.map((k) => (fields[k] === undefined ? null : fields[k])), id);
}
const eventHooks = [];
/** Code that wants to know when something is logged (server/notify.js: push notifications). A hook never breaks the caller. */
export const onEvent = (fn) => { eventHooks.push(fn); };
export function logEvent(talentId, kind, detail = {}) {
  insert("events", { id: newId("ev"), talent_id: talentId, at: now(), kind, detail: JSON.stringify(detail) });
  for (const f of eventHooks) try { f(talentId, kind, detail); } catch (e) { console.error(`event hook (${kind}): ${e.message}`); }
}

export const getSetting = (key) => { const r = one("SELECT value FROM settings WHERE key=?", key); return r ? JSON.parse(r.value) : null; };
export const setSetting = (key, value) => run("INSERT INTO settings(key,value,at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, at=excluded.at", key, JSON.stringify(value), now());
// Voices (ElevenLabs). A talent's voice: every change is a new version; the latest is the voice. A voice made from a
// recording of a real person carries that person's written consent; "allowed in advertising" is your tick, with who confirmed it.
db.exec(`CREATE TABLE IF NOT EXISTS talent_voices(
  id TEXT PRIMARY KEY, talent_id TEXT NOT NULL, version INTEGER NOT NULL,
  how TEXT NOT NULL,           -- account (a voice already in the ElevenLabs account) | made (from a recording, here) | none
  voice_id TEXT, voice_name TEXT, category TEXT,
  owner TEXT,                  -- whose voice it is (a person, or where a synthetic voice came from)
  real_person INTEGER, consent_by TEXT, consent_document TEXT, consent_until TEXT,
  terms TEXT, ads_allowed INTEGER, confirmed_by TEXT, recording TEXT, card_id TEXT, note TEXT,
  created_at TEXT NOT NULL, UNIQUE(talent_id, version))`);
// A voice card: the exact ElevenLabs requests (several readings of one line, or isolate + make a voice), sent once after
// your click. Characters (ElevenLabs credits) are held at the card's maximum until measured on the account.
db.exec(`CREATE TABLE IF NOT EXISTS voice_cards(
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
  activation_id TEXT, talent_id TEXT, display TEXT NOT NULL, request TEXT NOT NULL, approval_code TEXT NOT NULL,
  credits_est INTEGER NOT NULL, credits_max INTEGER NOT NULL, credits_used INTEGER, used_note TEXT,
  results TEXT, error TEXT, log TEXT, created_at TEXT NOT NULL, approved_at TEXT, sent_at TEXT, finished_at TEXT)`);
// Notes in the rights register that aren't an approval of a film, e.g. whose voice a talent speaks with. Never changed.
db.exec(`CREATE TABLE IF NOT EXISTS rights_notes(
  id TEXT PRIMARY KEY, at TEXT NOT NULL, talent_id TEXT NOT NULL, talent_name TEXT, kind TEXT NOT NULL, text TEXT NOT NULL,
  document TEXT, document_sha256 TEXT, ref TEXT)`);
addColumn("rights_register", "voice", "TEXT"); // whose voice the talent spoke with, as it stood at the approval
addColumn("talent_voices", "consent_sha256", "TEXT");
addColumn("talents", "profile_image_id", "TEXT");
for (const c of ["email", "rate", "past_brands"]) addColumn("talents", c, "TEXT"); // from "Add creator" (2.04): the invite email, the usual rate, brands they worked with before Nodd // the face shown in lists (the roster, a campaign); the twin is the avatar (its character sheet)
