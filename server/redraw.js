// "Edit my twin" (the owner, 2026-12-13): in the creator app she can change her face photos (front, left, right: the
// references her twin is drawn from) and her voice, not only her outfits. New photos and a new recording are first kept as
// drafts (creator_uploads slots edit_face_front / edit_face_left / edit_face_right / edit_voice), so nothing changes until
// she confirms. Her one confirm click (POST /api/creator/twin/edit/confirm) then, the same way as onboarding:
//  - new photos: Claude fills the owner's sheet prompt from her new front photo (sheet_fill, ~$0.07), Codex draws 2 sheets
//    from her face photos and her first outfit (the owner's ChatGPT plan); the first good one becomes her twin
//    (talents.avatar_image_id). Then every other look of hers is drawn again from the new main sheet (server/looks.js: one
//    Claude call ~$0.07 and one Codex drawing each), by putting it back in the queue. Her first look is the main twin.
//  - a new recording: a new instant clone (voice.js autoVoice, again: no characters, one more ElevenLabs voice slot), then
//    the short sample line in it (~99 characters of the voice allowance).
// Old sheets stay recorded (images, and each look's `history`); the new ones are shown and used for videos from now on;
// videos already made keep the pictures they were made with. Nothing is retried by itself: a failed step is kept, the old
// twin stays. One redraw at a time, and none while her twin or a look is still being made. Her consent must name Anthropic
// and OpenAI for photos, ElevenLabs for the voice (and every call checks it again: assertPictureAllowed).
import path from "node:path";
import { DATA } from "./env.js";
import { all, db, getSetting, insert, logEvent, newId, now, one, setSetting, update } from "./db.js";
import { E } from "./i18n.js";
import { enqueue } from "./jobs.js";
import { checkImage } from "./media.js";
import { loadTalent, readiness } from "./talents.js";
import { autoTwinOf } from "./autotwin.js";
import { FACE, takePhoto, takeVoice } from "./onboarding.js";
import { SAMPLE_LINE, autoVoice, autoVoiceOf } from "./voice.js";

const SHEETS = 2, CLAUDE_USD = 0.07;
const key = (tid) => `redraw:${tid}`;
const addColumn = (table, col, def) => { if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`); };
try { addColumn("talent_looks", "history", "TEXT"); } catch { /* the looks table is made by looks.js */ }

const DRAFT = { face_front: "edit_face_front", face_left: "edit_face_left", face_right: "edit_face_right", voice: "edit_voice" };
const live = (tid, slot) => one("SELECT * FROM creator_uploads WHERE talent_id=? AND slot=? AND removed_at IS NULL ORDER BY created_at DESC LIMIT 1", tid, slot);
const jobOf = (id) => (id ? one("SELECT status, result, error FROM jobs WHERE id=?", id) : null);
const good = (id) => { const i = id && one("SELECT * FROM images WHERE id=?", id); return !!i && checkImage(i).ok; };
const allowed = (hold, p) => !!hold?.providers?.includes(p);
/** Her looks drawn from the main sheet (not the first look, which is the main twin): the ones a redraw draws again. */
const otherLooks = (tid) => { try { return all("SELECT * FROM talent_looks WHERE talent_id=? AND removed_at IS NULL AND main=0 AND outfit_image_id IS NOT NULL ORDER BY created_at", tid); } catch { return []; } };

/** Is a redraw going on (her twin being drawn again, her looks after it, or her new voice)? */
function running(tid) {
  const st = getSetting(key(tid));
  if (st?.twin && ["prompt", "drawing", "looks"].includes(st.twin.state)) return true;
  return !!st?.voice && autoVoiceOf(tid)?.state === "making";
}
/** Why she can't start one now, or null. */
function blocked(t) {
  if (running(t.id)) return { k: "c.err.redrawRunning", en: "Your twin is already being redrawn." };
  const at = autoTwinOf(t.id);
  if (!t.avatar_image_id || !readiness(t).avatar.ok || (at && ["prompt", "drawing"].includes(at.state))) return { k: "c.err.twinNotReady", en: "Your twin isn't ready yet; you can change it once it is." };
  try { if (one("SELECT 1 FROM talent_looks WHERE talent_id=? AND removed_at IS NULL AND state IN ('queued','prompt','drawing')", t.id)) return { k: "c.err.lookMaking", en: "A look is still being made; you can change your twin once it's ready." }; } catch { /* no looks table */ }
  return null;
}

/** What one confirm would do and cost, for the screen before it. */
function quoteOf(t, photos, voice) {
  const looks = photos ? otherLooks(t.id).length : 0;
  return { photos, voice, looks, claude: photos ? 1 + looks : 0, usd: photos ? Math.round((1 + looks) * CLAUDE_USD * 100) / 100 : 0, perSheet: CLAUDE_USD,
    drawings: photos ? SHEETS + looks : 0, sampleChars: voice ? SAMPLE_LINE.length : 0 };
}

/** The progress she sees (C1.16's shape: face, voice, sheet, ready), plus her looks drawn again (n of m). */
function progressOf(t) {
  const st = getSetting(key(t.id));
  if (!st) return null;
  const tw = st.twin, vo = st.voice ? autoVoiceOf(t.id) : null;
  const face = !tw ? "done" : tw.state === "prompt" ? "working" : tw.state === "failed" && tw.step === "prompt" ? "failed" : "done";
  const sheet = !tw ? "done" : tw.state === "drawing" ? "working" : tw.state === "prompt" ? "waiting" : tw.state === "failed" ? "failed" : "done";
  const voice = !vo ? "done" : vo.state === "making" ? "working" : vo.state === "failed" ? "failed" : "done";
  const ls = (tw?.looks || []).map((id) => one("SELECT state, removed_at FROM talent_looks WHERE id=?", id)).filter(Boolean);
  const looksDone = ls.filter((l) => l.removed_at || ["ready", "failed"].includes(l.state)).length, looksFailed = ls.filter((l) => !l.removed_at && l.state === "failed").length;
  const drawn = tw?.draws ? tw.draws.map(jobOf).filter((j) => j?.status === "done").length : 0;
  const twinDone = !tw || ["done", "failed"].includes(tw.state);
  const ready = twinDone && voice !== "working";
  const pct = Math.round((face === "done" ? 20 : face === "working" ? 8 : 0) + (sheet === "done" ? 35 : sheet === "working" ? 8 + 25 * drawn / SHEETS : 0)
    + (tw?.state === "looks" || tw?.state === "done" ? 25 * (ls.length ? looksDone / ls.length : 1) : !tw ? 25 : 0) + (voice === "done" ? 20 : voice === "working" ? 8 : 0));
  const left = ready ? 0 : (face === "done" ? 0 : 1.5) + (sheet === "done" ? 0 : 5) + (tw && tw.state !== "done" && tw.state !== "failed" ? 4 * Math.max(0, (tw.looks?.length ?? otherLooks(t.id).length) - looksDone) / 2 : 0);
  return { ready, face, voice, sheet, drawn: sheet === "done" ? SHEETS : drawn, of: SHEETS, percent: ready ? 100 : Math.min(99, pct), minutesLeft: Math.ceil(left),
    twinWhy: tw?.state === "failed" ? tw.why || "failed" : null, voiceWhy: vo?.state === "failed" ? vo.why : null,
    looks: tw ? { done: looksDone, of: tw.looks ? ls.length : otherLooks(t.id).length, failed: looksFailed } : null,
    changed: { photos: !!tw, voice: !!st.voice }, at: st.at };
}
/** For the agency's creator page and her My twin: is her twin being redrawn, and how far. */
export function redrawView(t) {
  const st = getSetting(key(t.id));
  if (!st) return null;
  const p = progressOf(t);
  return { running: running(t.id), at: st.at, photos: !!st.twin, voice: !!st.voice, twin: st.twin?.state || null, why: st.twin?.why || null,
    voiceState: p.changed.voice ? (p.voice === "working" ? "making" : p.voice === "failed" ? "failed" : "done") : null, looks: p.looks, percent: p.percent };
}

// ---------- the steps (started by the server: startRedraws) ----------
function requeueLooks(tid) {
  const ids = [];
  for (const l of otherLooks(tid)) {
    if (!["ready", "failed"].includes(l.state)) continue;
    let h = []; try { h = JSON.parse(l.history || "[]"); } catch { /* none */ }
    h.push({ sheet: l.sheet_image_id, state: l.state, why: l.why, prompt: l.prompt_id, until: now() });
    update("talent_looks", l.id, { state: "queued", sheet_image_id: null, prompt_id: null, fill_job: null, draw_job: null, why: null, ready_at: null, history: JSON.stringify(h), updated_at: now() });
    ids.push(l.id);
  }
  return ids;
}
function step() {
  for (const s of all("SELECT key, value FROM settings WHERE key LIKE 'redraw:%'")) {
    const tid = s.key.slice(7), st = JSON.parse(s.value), tw = st.twin;
    if (!tw) continue;
    try {
      if (tw.state === "prompt") {
        const j = jobOf(tw.job);
        if (!j || j.status === "failed") { setSetting(s.key, { ...st, twin: { ...tw, state: "failed", step: "prompt", why: j?.error || "its job is gone" } }); logEvent(tid, "redraw.failed", { step: "prompt", why: j?.error || null }); continue; }
        if (j.status !== "done") continue;
        const text = one("SELECT text FROM image_prompts WHERE id=?", tw.prompt)?.text;
        if (!text) { setSetting(s.key, { ...st, twin: { ...tw, state: "failed", step: "prompt", why: "no prompt came back" } }); continue; }
        const draws = Array.from({ length: SHEETS }, () => enqueue("draw", tid, { prompt: text, refs: tw.refs, tool: "codex", kind: "sheet", instruction: "The twin, drawn again from the creator's new photos (Edit my twin)" }).id);
        setSetting(s.key, { ...st, twin: { ...tw, state: "drawing", draws } });
        logEvent(tid, "redraw.drawing", { jobs: draws });
      } else if (tw.state === "drawing") {
        const js = tw.draws.map(jobOf);
        let sheet = tw.sheet || null;
        if (!sheet) for (const j of js) {
          if (j?.status !== "done") continue;
          const id = (JSON.parse(j.result || "{}").images || []).find(good);
          if (id) {
            const t = loadTalent(tid);
            update("talents", tid, { avatar_image_id: id, updated_at: now() });
            try { db.prepare("UPDATE talent_looks SET sheet_image_id=?, updated_at=? WHERE talent_id=? AND main=1 AND removed_at IS NULL").run(id, now(), tid); } catch { /* no looks */ }
            logEvent(tid, "avatar.chosen", { image: id, previous: t.avatar_image_id, by: "redraw (Edit my twin)" });
            sheet = id;
            setSetting(s.key, { ...st, twin: { ...tw, sheet, previous: t.avatar_image_id } });
            break;
          }
        }
        if (js.every((j) => j && ["done", "failed"].includes(j.status))) {
          const cur = getSetting(s.key);
          if (sheet) {
            const looks = requeueLooks(tid); // each look drawn again from the new main sheet (server/looks.js does it, once each)
            setSetting(s.key, { ...cur, twin: { ...cur.twin, state: looks.length ? "looks" : "done", looks } });
            logEvent(tid, "redraw.twin_done", { sheet, looks });
          } else {
            setSetting(s.key, { ...cur, twin: { ...cur.twin, state: "failed", step: "draw", why: js.map((j) => j?.error).filter(Boolean).join("; ") || "no sheet came back" } });
            logEvent(tid, "redraw.failed", { step: "draw" });
          }
        }
      } else if (tw.state === "looks") {
        const ls = (tw.looks || []).map((id) => one("SELECT state, removed_at FROM talent_looks WHERE id=?", id)).filter(Boolean);
        if (ls.every((l) => l.removed_at || ["ready", "failed"].includes(l.state))) { setSetting(s.key, { ...st, twin: { ...tw, state: "done" } }); logEvent(tid, "redraw.done", { looks: ls.length }); }
      }
    } catch (e) { console.error(`redraw ${tid}: ${e.message}`); }
  }
}
/** Started by the server (index.js), never by a module imported elsewhere (the smoke test imports some in its own process). */
export function startRedraws() { setInterval(() => { try { step(); } catch (e) { console.error(`redraw: ${e.message}`); } }, 4000).unref(); }

// ---------- the creator app: /api/creator/twin/edit… ----------
function editView(t, hold) {
  const photo = (slot) => {
    const d = live(t.id, DRAFT[slot]), u = d || live(t.id, slot);
    return u?.image_id ? { id: u.id, image: u.image_id, url: `/api/creator/media/${u.image_id}`, name: null, changed: !!d } : null;
  };
  const dv = live(t.id, DRAFT.voice), v = dv || live(t.id, "voice"), a = v && one("SELECT id, probe FROM audio_refs WHERE id=?", v.audio_id);
  const pr = a ? JSON.parse(a.probe || "{}") : {};
  const changed = { front: !!live(t.id, DRAFT.face_front), left: !!live(t.id, DRAFT.face_left), right: !!live(t.id, DRAFT.face_right), voice: !!dv };
  const photos = changed.front || changed.left || changed.right, b = blocked(t);
  return {
    face: { front: photo("face_front"), left: photo("face_left"), right: photo("face_right") }, looks: [],
    voice: a ? { id: v.id, url: dv ? "/api/creator/twin/edit/recording" : "/api/creator/recording", seconds: pr.seconds ?? null, from: pr.from || "recorded", trimmedFrom: pr.trimmed_from ?? null, changed: !!dv } : null,
    done: null, notify: null, changed, quote: quoteOf(t, photos, changed.voice), blocked: b ? b.k : null,
    consent: { photos: allowed(hold, "anthropic") && allowed(hold, "openai"), voice: allowed(hold, "elevenlabs") },
    progress: progressOf(t), redraw: redrawView(t),
  };
}
function dropDrafts(tid) { db.prepare(`UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot IN (${Object.values(DRAFT).map(() => "?").join(",")}) AND removed_at IS NULL`).run(now(), tid, ...Object.values(DRAFT)); }

/** "Edit my twin". Undefined when the path isn't these. `hold`: her active consent held in the app. */
export async function redrawApi(req, t, M, p, url, hold) {
  if (!/^\/twin\/edit(\/|$)/.test(p)) return undefined;
  if (p === "/twin/edit" && M === "GET") return editView(t, hold);
  if (p === "/twin/edit/recording" && M === "GET") { // her new recording, before she confirms
    const d = live(t.id, DRAFT.voice), a = d && one("SELECT * FROM audio_refs WHERE id=?", d.audio_id);
    if (!a) throw E(404, "c.err.noFile", {}, "Not yours.");
    return { __file: { path: path.join(DATA, "media", "audio", a.file), mime: "audio/mpeg" } };
  }
  if (!hold) throw E(403, "c.err.consentFirst", {}, "Give your consent first.");
  if (p === "/twin/edit" && M === "DELETE") { dropDrafts(t.id); return editView(t, hold); } // she changed her mind: nothing kept, nothing started
  const b = blocked(t);
  if (p === "/twin/edit/photo" && M === "POST") {
    if (b) throw E(409, b.k, {}, b.en);
    const slot = String(url.searchParams.get("slot") || "");
    if (!FACE.includes(slot)) throw E(400, "c.err.slot", {}, "No such photo.");
    const img = await takePhoto(req, t, `${t.name}'s new ${slot.replace("face_", "")} face photo, from the creator app (Edit my twin; used once she confirms)`);
    db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot=? AND removed_at IS NULL").run(now(), t.id, DRAFT[slot]);
    insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot: DRAFT[slot], image_id: img.id, created_at: now() });
    logEvent(t.id, "image.uploaded", { image: img.id, sha256: img.sha256, by: "creator", slot: DRAFT[slot] });
    return editView(t, hold);
  }
  if (p === "/twin/edit/voice" && M === "POST") {
    if (b) throw E(409, b.k, {}, b.en);
    const from = url.searchParams.get("from") === "upload" ? "upload" : "recorded";
    const { aud, seconds, trimmedFrom } = await takeVoice(req, t, from);
    db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot=? AND removed_at IS NULL").run(now(), t.id, DRAFT.voice);
    insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot: DRAFT.voice, audio_id: aud.id, created_at: now() });
    logEvent(t.id, "voice.recorded", { audio: aud.id, seconds, from, trimmed_from: trimmedFrom, by: "creator", for: "edit my twin" });
    return editView(t, hold);
  }
  if (p === "/twin/edit/confirm" && M === "POST") { // her one click: what she changed is used, and her twin (and/or voice) is made again
    if (b) throw E(409, b.k, {}, b.en);
    const drafts = Object.fromEntries(Object.entries(DRAFT).map(([k, d]) => [k, live(t.id, d)]).filter(([, u]) => u));
    const photos = FACE.some((s) => drafts[s]), voice = !!drafts.voice;
    if (!photos && !voice) throw E(400, "c.err.nothingChanged", {}, "Change a photo or your voice first.");
    if (photos && !(allowed(hold, "anthropic") && allowed(hold, "openai"))) throw E(403, "c.err.consentPhotos", {}, "Your consent doesn't cover redrawing your twin (Claude and Codex).");
    if (voice && !allowed(hold, "elevenlabs")) throw E(403, "c.err.consentVoice", {}, "Your consent doesn't cover making your voice (ElevenLabs).");
    const at = now(), prev = getSetting(key(t.id));
    for (const [slot, d] of Object.entries(drafts)) { // the drafts become her photos / recording; the old ones stay recorded, replaced
      db.prepare("UPDATE creator_uploads SET removed_at=? WHERE talent_id=? AND slot=? AND removed_at IS NULL").run(at, t.id, slot);
      insert("creator_uploads", { id: newId("cup"), talent_id: t.id, slot, image_id: d.image_id || null, audio_id: d.audio_id || null, created_at: at });
      update("creator_uploads", d.id, { removed_at: at });
      if (slot === "face_front") update("talents", t.id, { profile_image_id: d.image_id, updated_at: at }); // her face in lists, as in onboarding
    }
    const st = { at, by: "creator", before: prev ? [...(prev.before || []), { ...prev, before: undefined }] : undefined, twin: null, voice: null };
    if (photos) {
      const face = live(t.id, "face_front").image_id;
      const firstOutfit = (() => { try { return one("SELECT outfit_image_id FROM talent_looks WHERE talent_id=? AND main=1 AND removed_at IS NULL", t.id)?.outfit_image_id; } catch { return null; } })()
        || one("SELECT image_id FROM creator_uploads WHERE talent_id=? AND slot='look' AND removed_at IS NULL ORDER BY created_at LIMIT 1", t.id)?.image_id;
      const refs = [...FACE.map((s) => live(t.id, s)?.image_id), firstOutfit].filter((id, i, a) => id && a.indexOf(id) === i && good(id));
      const row = insert("image_prompts", { id: newId("ipr"), talent_id: t.id, kind: "sheet", face_id: face, notes: "Drawn again by itself after the creator changed her photos in the app (Edit my twin).", created_at: at });
      const job = enqueue("sheet_fill", t.id, { promptId: row.id, notes: row.notes, extra: { purpose: "redraw sheet prompt" } }); // the same sheet prompt as onboarding, from her new front photo
      update("image_prompts", row.id, { job_id: job.id });
      st.twin = { state: "prompt", prompt: row.id, job: job.id, refs, from: t.avatar_image_id };
    }
    if (voice) st.voice = { recording: drafts.voice.audio_id };
    setSetting(key(t.id), st);
    logEvent(t.id, "redraw.started", { photos, voice, looks: photos ? otherLooks(t.id).length : 0, by: "creator" });
    if (voice) {
      const r = await autoVoice(loadTalent(t.id), drafts.voice.audio_id, hold, { again: true });
      if (r) logEvent(t.id, "redraw.voice", { result: r });
    }
    return editView(loadTalent(t.id), hold);
  }
  return undefined;
}
