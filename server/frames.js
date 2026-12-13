// The three frames of every twin sheet (the owner, 2026-12-13): each sheet (the main twin, and each look's) is one image with
// a face close-up, the full body from the front and from the back side by side. server/sheet-split.js finds them; here they
// are stored as pictures of their own (images: kind 'frame', source 'derived', tool 'split', parent_id the sheet) and
// recorded in sheet_frames. For display only: the sheet itself stays as it was and is what the video pipeline reads.
//
// New sheets are split within seconds of being stored; at start the server splits every sheet that has no frames yet
// (logged; local and free). A sheet that can't be split is recorded with why and not tried again.
//
// The agency's picture of a creator (profileFrame): once their vault setup is done, frame 1 (the face) of their main twin;
// before that, the photo shown until now (facePhoto). The creator app keeps its own photo routes (/api/creator/media/...).
import { all, db, insert, logEvent, now, one } from "./db.js";
import { checkImage, imagePath, storeImage } from "./media.js";
import { facePhoto, readiness } from "./talents.js";
import { FRAME_NAMES, splitSheet } from "./sheet-split.js";

db.exec(`
CREATE TABLE IF NOT EXISTS sheet_frames(   -- a sheet's three frames (profile, front, back), cut out for display; the sheet is untouched
  sheet_image_id TEXT PRIMARY KEY, talent_id TEXT, frames TEXT, method TEXT, rects TEXT, error TEXT, created_at TEXT NOT NULL);
`);

const image = (id) => (id ? one("SELECT * FROM images WHERE id=?", id) : null);
/** The sheet's three frame ids [profile, front, back], or null (not split yet, couldn't be split, or a file changed). */
export function framesOf(sheetId) {
  const r = sheetId && one("SELECT frames FROM sheet_frames WHERE sheet_image_id=? AND error IS NULL", sheetId);
  if (!r) return null;
  const ids = JSON.parse(r.frames || "[]");
  return ids.length === 3 && ids.every((id) => { const i = image(id); return i && checkImage(i).ok; }) ? ids : null;
}
/** The three frames' URLs (`media`: an id → its URL), or null. A sheet with no frames yet is split now (in the background). */
export function framesView(sheetId, media) {
  if (!sheetId) return null;
  const f = framesOf(sheetId);
  if (!f && !one("SELECT 1 FROM sheet_frames WHERE sheet_image_id=?", sheetId)) ensureFrames(sheetId).catch(() => {});
  return f ? f.map(media) : null;
}
/** Is this picture a frame of one of these sheets? */
export const isFrameOf = (imageId, sheetIds) => { const i = image(imageId); return !!i && i.kind === "frame" && sheetIds.filter(Boolean).includes(i.parent_id); };

const busy = new Set();
/** Splits one sheet (once): the three frames stored, or the reason it couldn't be done. */
export async function ensureFrames(sheetId) {
  if (one("SELECT 1 FROM sheet_frames WHERE sheet_image_id=?", sheetId) || busy.has(sheetId)) return framesOf(sheetId);
  busy.add(sheetId);
  const img = image(sheetId);
  try {
    if (!img) throw new Error("no such picture");
    const c = checkImage(img);
    if (!c.ok) throw new Error(c.reason);
    const s = await splitSheet(imagePath(img));
    const ids = s.frames.map((buf, i) => storeImage(buf, { talent_id: img.talent_id, source: "derived", tool: "split", kind: "frame", parent_id: img.id,
      note: `Frame ${i + 1} of 3 (${FRAME_NAMES[i]}) of the sheet ${img.id}, cut out for display only (method: ${s.method}).` }).id);
    insert("sheet_frames", { sheet_image_id: img.id, talent_id: img.talent_id, frames: JSON.stringify(ids), method: s.method, rects: JSON.stringify(s.rects), error: null, created_at: now() });
    logEvent(img.talent_id, "sheet.frames", { sheet: img.id, frames: ids, method: s.method });
    return ids;
  } catch (e) {
    insert("sheet_frames", { sheet_image_id: sheetId, talent_id: img?.talent_id || null, frames: null, method: null, rects: null, error: String(e.message).slice(0, 300), created_at: now() });
    if (img) logEvent(img.talent_id, "sheet.frames_failed", { sheet: sheetId, why: String(e.message).slice(0, 300) });
    return null;
  } finally { busy.delete(sheetId); }
}

const waiting = () => all("SELECT i.id FROM images i WHERE i.kind='sheet' AND NOT EXISTS (SELECT 1 FROM sheet_frames f WHERE f.sheet_image_id=i.id) ORDER BY i.created_at DESC");
let sweeping = false;
async function sweep() {
  if (sweeping) return { ok: 0, failed: 0 };
  sweeping = true;
  let ok = 0, failed = 0;
  try {
    for (const r of waiting()) {
      (await ensureFrames(r.id)) ? ok++ : failed++;
      await new Promise((res) => setTimeout(res, 20)); // let requests through between sheets
    }
  } catch (e) { console.error(`frames: ${e.message}`); } finally { sweeping = false; }
  return { ok, failed };
}
/** Started by the server (index.js), never by a module imported elsewhere (the smoke test imports some in its own process). */
export function startFrames() {
  setTimeout(async () => {
    const n = waiting().length;
    if (!n) { console.log("frames: at start, every twin sheet already has its three frames (nothing to split)."); }
    else {
      console.log(`frames: at start (backfill), ${n} twin sheet(s) to split into their three frames (profile, front, back): local and free.`);
      const t0 = Date.now(), r = await sweep();
      console.log(`frames: backfill done in ${Math.round((Date.now() - t0) / 1000)} s: ${r.ok} split, ${r.failed} couldn't be split (kept with why, not tried again).`);
    }
  }, 800).unref();
  setInterval(() => { sweep(); }, 3000).unref();
}

/** The creator finished their vault setup: in the app (setup done), or Ready another way. */
export const vaulted = (t) => !!t.setup_done_at || readiness(t).usable;
/**
 * The agency's picture of a creator (roster row, creator page, campaign pages): once their vault setup is done, frame 1
 * (the face) of the twin made from their first look (the main twin, talents.avatar_image_id); before that, or while that
 * sheet has no frames, what was shown until now (facePhoto: their profile photo, else the twin).
 */
export function profileFrame(t) {
  if (t?.avatar_image_id && vaulted(t)) { const f = framesOf(t.avatar_image_id); if (f) return `/media/${f[0]}`; }
  return facePhoto(t);
}
