// The twin is made by itself once a real creator has photos (the owner, 2026-12-13: "it has to happen automatically when
// they have photos"). A real talent with uploaded photos, no twin yet, and an active consent naming Anthropic and OpenAI:
// a minute after the last photo (more may be coming), Claude fills the owner's sheet prompt looking at the front photo
// (sheet_fill, the same job as the old app's button), then Codex draws two sheets from it with every uploaded photo as a
// reference (draw, kind 'sheet'). The first sheet back becomes the twin; the agency can pick the other or redo it.
// Once per talent: a failed step is logged and left for a person, never retried by itself.
import { all, getSetting, insert, logEvent, newId, now, one, setSetting, update } from "./db.js";
import { enqueue } from "./jobs.js";
import { checkImage } from "./media.js";
import { consentsOf, loadTalent } from "./talents.js";

const QUIET_MS = 60_000, SHEETS = 2;
const key = (tid) => `autotwin:${tid}`;
const allowed = (tid, p) => consentsOf(tid).some((c) => c.active && c.providers.includes(p));
const uploads = (tid) => all("SELECT id, created_at FROM images WHERE talent_id=? AND source='upload' ORDER BY created_at", tid);
const jobOf = (id) => (id ? one("SELECT status, result, error FROM jobs WHERE id=?", id) : null);

/** Starts the twin for a talent now (once per talent). `face`: the photo Claude reads; `refs`: the photos Codex draws from.
 * Returns null when started, else why not (already started, a twin exists, or the consent doesn't name both). */
export function startAutoTwin(tid, { face, refs, why = "Made by itself once the creator had photos." } = {}) {
  const t = loadTalent(tid);
  if (getSetting(key(t.id))) return "already";
  if (t.avatar_image_id) return "has_twin";
  if (t.origin !== "real" || t.withdrawn_at) return "not_real";
  if (!allowed(t.id, "anthropic") || !allowed(t.id, "openai")) return "consent"; // the consent decides; nothing is sent without it
  const row = insert("image_prompts", { id: newId("ipr"), talent_id: t.id, kind: "sheet", face_id: face, notes: why, created_at: now() });
  const job = enqueue("sheet_fill", t.id, { promptId: row.id, notes: row.notes });
  update("image_prompts", row.id, { job_id: job.id });
  setSetting(key(t.id), { state: "prompt", prompt: row.id, job: job.id, refs, at: now() });
  logEvent(t.id, "autotwin.started", { photos: refs.length, face, job: job.id });
  return null;
}
/** A creator in the middle of her own photos in the creator app: her twin starts when she says she's done, not before. */
const midSetup = (tid) => { try { return !!one("SELECT 1 FROM creator_uploads u JOIN talents t ON t.id=u.talent_id WHERE u.talent_id=? AND u.removed_at IS NULL AND t.photos_done_at IS NULL LIMIT 1", tid); } catch { return false; } };

function step() {
  // start: real creators with photos and no twin, a quiet minute after the last photo (photos given to the agency)
  for (const t of all("SELECT * FROM talents WHERE origin='real' AND withdrawn_at IS NULL AND avatar_image_id IS NULL")) {
    if (getSetting(key(t.id))) continue;
    const ups = uploads(t.id);
    if (!ups.length || Date.now() - Date.parse(ups.at(-1).created_at) < QUIET_MS) continue;
    if (midSetup(t.id)) continue;
    const face = (t.profile_image_id && ups.find((u) => u.id === t.profile_image_id)?.id) || ups.at(-1).id;
    startAutoTwin(t.id, { face, refs: ups.map((u) => u.id).slice(-4) });
  }
  // go on: the prompt written → draw; a sheet back → the twin
  for (const s of all("SELECT key, value FROM settings WHERE key LIKE 'autotwin:%'")) {
    const tid = s.key.slice(9), st = JSON.parse(s.value);
    if (st.state === "prompt") {
      const j = jobOf(st.job);
      if (j?.status === "failed") { setSetting(s.key, { ...st, state: "failed", why: j.error }); logEvent(tid, "autotwin.failed", { step: "prompt", why: j.error }); continue; }
      if (j?.status !== "done") continue;
      const text = one("SELECT text FROM image_prompts WHERE id=?", st.prompt)?.text;
      if (!text) { setSetting(s.key, { ...st, state: "failed", why: "no prompt" }); continue; }
      const jobs = Array.from({ length: SHEETS }, () => enqueue("draw", tid, { prompt: text, refs: st.refs, tool: "codex", kind: "sheet", instruction: "The twin, made by itself from the creator's photos" }).id);
      setSetting(s.key, { ...st, state: "drawing", draws: jobs });
      logEvent(tid, "autotwin.drawing", { jobs });
    } else if (st.state === "drawing") {
      const t = loadTalent(tid), js = st.draws.map(jobOf);
      if (!t.avatar_image_id) for (const j of js) {
        if (j?.status !== "done") continue;
        const img = (JSON.parse(j.result || "{}").images || []).map((id) => one("SELECT * FROM images WHERE id=?", id)).find((i) => i && checkImage(i).ok);
        if (img) { update("talents", tid, { avatar_image_id: img.id, updated_at: now() }); logEvent(tid, "avatar.chosen", { image: img.id, previous: null, by: "autotwin" }); break; }
      }
      if (js.every((j) => j && ["done", "failed"].includes(j.status))) {
        const done = !!loadTalent(tid).avatar_image_id;
        setSetting(s.key, { ...st, state: done ? "done" : "failed", why: done ? null : js.map((j) => j.error).filter(Boolean).join("; ") || "no sheet" });
        logEvent(tid, done ? "autotwin.done" : "autotwin.failed", { step: "draw" });
      }
    }
  }
}

/** For the creator page: where the automatic twin is. */
export function autoTwinOf(tid) {
  const st = getSetting(key(tid));
  if (!st) return null;
  const draws = (st.draws || []).map(jobOf);
  return { state: st.state, at: st.at, why: st.why || null, drawn: draws.filter((j) => j?.status === "done").length, of: SHEETS };
}

setInterval(() => { try { step(); } catch (e) { console.error(`autotwin: ${e.message}`); } }, 15_000).unref();
