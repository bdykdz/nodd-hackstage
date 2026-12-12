// Editing: from generated or uploaded clips, trim, order and join them with their sound, add text on screen, export MP4.
//  - Text is drawn as pictures (Pillow, Liberation Sans Bold: ă â î ș ț „ ”) and laid over the film by ffmpeg.
//  - "Generat cu AI" is in every exported film from the first frame (it isn't part of the edit; it can't be turned off).
//  - Clips may differ in size, frame rate or have no sound: everything is brought to the film's size at 30 fps,
//    48 kHz stereo; a clip without sound gets silence. A clip whose shape differs from the film's needs your choice:
//    crop or bars.
//  - Every save of an edit is a new version; every export is a new write-once file with its hash.
// Then the talent's approval: the approver named in the talent's rules opens a link (a phone page), sees the film, the
// treatment and what of the DNA was used, and approves or asks for changes in their own words (a new version of the
// edit). An approval writes a line in the rights register; when every talent has approved, a copy is rendered with
// "Aprobat de [name]" beside the AI label. Nothing is published from the app.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { DATA, PUBLIC_URL, ROOT } from "./env.js";
import { all, db, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError } from "./media.js";
import { clipFile } from "./clips.js";
import { askJSON } from "./claude.js";
import { PROVIDERS, SECTIONS, loadTalent, talentContext } from "./talents.js";
import { talentsOf } from "./activations.js";
import { today } from "./dates.js";

const VIDEO_DIR = path.join(DATA, "videos");
const EXPORT_DIR = path.join(DATA, "exports");
for (const d of [VIDEO_DIR, EXPORT_DIR]) fs.mkdirSync(d, { recursive: true });
export const FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf";
const PY = path.join(ROOT, ".cache/py");
export const AI_LABEL = "Generat cu AI";
export const SIZES = { "720x1280": "9:16 · 720×1280", "1080x1920": "9:16 · 1080×1920", "1080x1350": "4:5 · 1080×1350", "1080x1080": "1:1 · 1080×1080", "1280x720": "16:9 · 1280×720", "1920x1080": "16:9 · 1920×1080" };
const DEFAULT_SIZE = "720x1280"; // the user's default: 9:16, 720p
const FPS = 30;
const UPLOAD_LIMIT = 1024 * 1024 * 1024;
const VIDEO_EXT = [".mp4", ".mov", ".m4v", ".webm", ".mkv"];
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const live = (table, id, what) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, `No such ${what}.`); return r; };

// ---------- files: hashed once, refused if changed ----------
const verified = new Map();
function hashFile(p) { return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex"); }
function checked(p, sha, what) {
  let st;
  try { st = fs.statSync(p); } catch { throw httpError(409, `${what}: the file is missing.`); }
  const c = verified.get(p);
  if (c && c.m === st.mtimeMs && c.s === st.size) return p;
  if (hashFile(p) !== sha) throw httpError(409, `${what}: the file changed since it was stored (hash mismatch) — refused.`);
  verified.set(p, { m: st.mtimeMs, s: st.size });
  return p;
}
function storeOnce(tmp, final) { // never overwrite: link fails if the name exists
  fs.linkSync(tmp, final);
  fs.unlinkSync(tmp);
  fs.chmodSync(final, 0o444);
}

/** What a file is (ffprobe): seconds, the size it plays at (rotation applied), frame rate, whether it has sound. */
export function probe(p) {
  return new Promise((resolve) => execFile("ffprobe", ["-v", "error", "-show_entries",
    "stream=codec_type,width,height,r_frame_rate:stream_side_data=rotation:stream_tags=rotate:format=duration", "-of", "json", p], { timeout: 60000 }, (err, out) => {
    if (err) return resolve({ error: `ffprobe: ${String(err.message).slice(0, 300)}` });
    try {
      const j = JSON.parse(out);
      const v = j.streams.find((s) => s.codec_type === "video");
      if (!v) return resolve({ error: "no picture in this file" });
      const rot = Number(v.side_data_list?.find((d) => d.rotation != null)?.rotation ?? v.tags?.rotate ?? 0);
      const turn = Math.abs(rot) % 180 === 90;
      const [n, d] = String(v.r_frame_rate || "0/1").split("/").map(Number);
      resolve({ seconds: r2(j.format?.duration), width: turn ? v.height : v.width, height: turn ? v.width : v.height,
        fps: d ? Math.round((n / d) * 100) / 100 : null, sound: j.streams.some((s) => s.codec_type === "audio") });
    } catch (e) { resolve({ error: `ffprobe: ${e.message}` }); }
  }));
}

// ---------- uploads (raw body, streamed to disk) ----------
export async function uploadVideo(req, activationId, rawName) {
  live("activations", activationId, "activation");
  const name = String(rawName || "clip.mp4").replace(/[\u0000-\u001f]/g, "").slice(0, 200) || "clip.mp4";
  const ext = path.extname(name).toLowerCase();
  if (!VIDEO_EXT.includes(ext)) throw httpError(400, `I take ${VIDEO_EXT.join(", ")} files; ${ext || "this one"} isn't one of them.`);
  const id = newId("vid");
  const tmp = path.join(VIDEO_DIR, `.up-${id}`);
  const hash = crypto.createHash("sha256");
  let size = 0;
  try {
    await pipeline(req, async function* (src) {
      for await (const c of src) {
        size += c.length;
        if (size > UPLOAD_LIMIT) throw httpError(413, "That file is over 1 GB.");
        hash.update(c);
        yield c;
      }
    }, fs.createWriteStream(tmp, { flags: "wx", mode: 0o600 }));
    if (!size) throw httpError(400, "The file was empty.");
    const pr = await probe(tmp);
    if (pr.error || !(pr.seconds > 0)) throw httpError(400, `That doesn't play as a video (${pr.error || "no length"}).`);
    const file = `${id}${ext}`;
    storeOnce(tmp, path.join(VIDEO_DIR, file));
    return insert("videos", { id, activation_id: activationId, name, file, sha256: hash.digest("hex"), bytes: size, probe: JSON.stringify(pr), created_at: now() });
  } finally { fs.rmSync(tmp, { force: true }); }
}
on("DELETE", "/api/videos/:id", ({ params }) => { // hidden from the list; the file stays (an export may use it)
  update("videos", live("videos", params.id, "video").id, { deleted_at: now() });
  return { ok: true };
});

// ---------- sources ----------
function clipSource(c) {
  return { source: "clip", id: c.id, label: `${c.shot_name ? `“${c.shot_name}”` : "clip"}${c.take > 1 ? ` take ${c.take}` : ""} · ${c.model}${c.mode === "test" ? " · TEST" : ""}`,
    mode: c.mode, film_id: c.film_id, probe: c.probe ? JSON.parse(c.probe) : null, url: `/clips/${c.id}`, created_at: c.created_at, talent_ids: JSON.parse(c.talent_ids || "[]") };
}
function videoSource(v) {
  return { source: "video", id: v.id, label: v.name, probe: JSON.parse(v.probe || "null"), url: `/videos/${v.id}`, created_at: v.created_at, deleted: !!v.deleted_at };
}
function sourcesOf(aid) {
  const films = new Set(all("SELECT id FROM films WHERE activation_id=?", aid).map((f) => f.id));
  return {
    clips: all("SELECT * FROM clips WHERE status='completed' AND file IS NOT NULL ORDER BY created_at DESC").map(clipSource).map((c) => ({ ...c, here: films.has(c.film_id) })),
    videos: all("SELECT * FROM videos WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at DESC", aid).map(videoSource),
  };
}
function sourceRow(item, aid) {
  if (item.source === "clip") {
    const c = one("SELECT * FROM clips WHERE id=?", item.id);
    if (!c || c.status !== "completed" || !c.file) throw httpError(400, `Clip ${item.id} isn't a finished film.`);
    return clipSource(c);
  }
  if (item.source === "video") {
    const v = one("SELECT * FROM videos WHERE id=? AND activation_id=?", item.id, aid);
    if (!v) throw httpError(400, `No uploaded clip ${item.id} on this activation.`);
    return videoSource(v);
  }
  throw httpError(400, "A piece is a generated clip or an uploaded one.");
}
function sourcePath(item) {
  if (item.source === "clip") return clipFile(item.id).path; // hash-checked there
  const v = one("SELECT * FROM videos WHERE id=?", item.id);
  return checked(path.join(VIDEO_DIR, v.file), v.sha256, `Uploaded clip “${v.name}”`);
}

// ---------- the edit (spec) ----------
const shapeDiffers = (p, W, H) => p?.width && p?.height && Math.abs(p.width / p.height - W / H) / (W / H) > 0.01;
function cleanSpec(aid, s = {}) {
  const size = SIZES[s.size] ? s.size : DEFAULT_SIZE;
  const items = (Array.isArray(s.items) ? s.items : []).slice(0, 80).map((it, i) => {
    const src = sourceRow(it, aid);
    const len = src.probe?.seconds;
    const a = r2(Math.max(0, Number(it.in) || 0));
    const b = r2(it.out == null || it.out === "" ? len : Number(it.out));
    if (!Number.isFinite(b) || b <= a) throw httpError(400, `Piece ${i + 1}: the out point must come after the in point.`);
    if (len && b > len + 0.05) throw httpError(400, `Piece ${i + 1}: out at ${b} s, but the clip is ${len} s long.`);
    return { source: src.source, id: src.id, in: a, out: b, fit: ["crop", "bars"].includes(it.fit) ? it.fit : null };
  });
  const texts = (Array.isArray(s.texts) ? s.texts : []).slice(0, 60).map((t, i) => {
    const text = String(t.text ?? "").normalize("NFC").replace(/\r/g, "").trim().slice(0, 500);
    if (!text) throw httpError(400, `Text ${i + 1} is empty.`);
    const start = r2(Math.max(0, Number(t.start) || 0));
    const end = r2(Number(t.end));
    if (!Number.isFinite(end) || end <= start) throw httpError(400, `Text ${i + 1}: it must end after it starts.`);
    const size = Number(t.size) || 4.5;
    if (size < 1.5 || size > 15) throw httpError(400, `Text ${i + 1}: size is a share of the film's height, from 1.5 to 15 (%).`);
    const color = /^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color.toLowerCase() : "#ffffff";
    return { text, start, end, position: ["top", "middle", "bottom"].includes(t.position) ? t.position : "bottom", size, color, box: !!t.box };
  });
  let treatment_id = s.treatment_id || null;
  if (treatment_id && !one("SELECT 1 FROM treatments WHERE id=? AND activation_id=?", treatment_id, aid)) throw httpError(400, "That treatment isn't on this activation.");
  return { size, items, texts, treatment_id };
}
const total = (spec) => r2(spec.items.reduce((s, it) => s + (it.out - it.in), 0));
/** What stops an export (said plainly; nothing is chosen for you). */
function exportProblems(spec, aid) {
  const P = [];
  if (!spec.items.length) P.push("Add at least one clip.");
  const [W, H] = spec.size.split("x").map(Number);
  spec.items.forEach((it, i) => {
    let src;
    try { src = sourceRow(it, aid); } catch (e) { return P.push(`Piece ${i + 1}: ${e.message}`); }
    if (!it.fit && shapeDiffers(src.probe, W, H)) P.push(`Piece ${i + 1} (${src.label}) is ${src.probe.width}×${src.probe.height}, a different shape from the film (${W}×${H}): choose crop or bars.`);
  });
  const T = total(spec);
  spec.texts.forEach((t, i) => { if (t.start >= T) P.push(`Text ${i + 1} starts at ${t.start} s, after the film ends (${T} s).`); });
  return P;
}

function versionView(v) { return { ...v, spec: JSON.parse(v.spec) }; }
on("POST", "/api/activations/:id/edits", ({ params, body }) => {
  const a = live("activations", params.id, "activation");
  const n = one("SELECT COUNT(*) n FROM edits WHERE activation_id=?", a.id).n;
  const e = insert("edits", { id: newId("edit"), activation_id: a.id, name: String(body.name || "").trim().slice(0, 120) || `Edit ${n + 1}`, created_at: now(), updated_at: now() });
  const tr = one("SELECT id FROM treatments WHERE activation_id=? ORDER BY version DESC LIMIT 1", a.id);
  insert("edit_versions", { id: newId("ev"), edit_id: e.id, version: 1, spec: JSON.stringify(cleanSpec(a.id, { treatment_id: tr?.id })), note: null, source: "you", created_at: now() });
  return e;
});
on("POST", "/api/edits/:id/versions", ({ params, body }) => {
  const e = live("edits", params.id, "edit");
  const spec = cleanSpec(e.activation_id, body.spec);
  const v = (one("SELECT MAX(version) v FROM edit_versions WHERE edit_id=?", e.id).v || 0) + 1;
  const row = insert("edit_versions", { id: newId("ev"), edit_id: e.id, version: v, spec: JSON.stringify(spec), note: body.note ? String(body.note).slice(0, 2000) : null, source: "you", created_at: now() });
  update("edits", e.id, { updated_at: now(), ...(body.name ? { name: String(body.name).trim().slice(0, 120) } : {}) });
  return versionView(row);
});

// ---------- export ----------
function newExport(v, e, labels, approvedFrom = null) {
  const x = insert("exports", { id: newId("exp"), edit_id: e.id, version_id: v.id, activation_id: e.activation_id, spec: v.spec, labels: JSON.stringify(labels),
    approved_from: approvedFrom, status: "queued", created_at: now() });
  enqueue("export_render", null, { exportId: x.id }, e.activation_id);
  return x;
}
on("POST", "/api/edit-versions/:id/export", ({ params }) => {
  const v = live("edit_versions", params.id, "version");
  const e = live("edits", v.edit_id, "edit");
  const P = exportProblems(JSON.parse(v.spec), e.activation_id);
  if (P.length) throw httpError(400, P.join(" "));
  return newExport(v, e, [AI_LABEL]);
});
on("POST", "/api/exports/:id/again", ({ params }) => { // a failed render: run the same export again (nothing was written)
  const x = live("exports", params.id, "export");
  if (x.status !== "failed") throw httpError(400, "Only a failed export can be rendered again.");
  update("exports", x.id, { status: "queued", error: null });
  enqueue("export_render", null, { exportId: x.id }, x.activation_id);
  return { ok: true };
});

function runFile(cmd, args, timeout) {
  return new Promise((resolve, reject) => execFile(cmd, args, { timeout, maxBuffer: 16 * 1024 * 1024 }, (err, out, errOut) => {
    if (err) reject(new Error(`${path.basename(cmd)}: ${String(errOut || err.message).trim().slice(-800)}`)); else resolve(out);
  }));
}
/** The ffmpeg arguments for a spec (exported for the smoke test). */
export function ffmpegArgs(spec, inputs, overlays, labelsPng, out) {
  const [W, H] = spec.size.split("x").map(Number);
  const T = total(spec);
  const args = ["-y", "-v", "error"];
  const f = [];
  spec.items.forEach((it, i) => {
    const d = r2(it.out - it.in);
    args.push("-ss", String(it.in), "-t", String(d), "-i", inputs[i].path);
    const fit = it.fit === "bars"
      ? `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`
      : `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}`;
    f.push(`[${i}:v:0]${fit},setsar=1,fps=${FPS},tpad=stop_mode=clone:stop_duration=1,trim=duration=${d},setpts=PTS-STARTPTS,format=yuv420p[v${i}]`);
    f.push(inputs[i].probe.sound
      ? `[${i}:a:0]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${d},asetpts=PTS-STARTPTS[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${d},aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`);
  });
  const N = spec.items.length;
  f.push(`${spec.items.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${N}:v=1:a=1[vc][aout]`);
  let prev = "vc", k = N;
  overlays.forEach((o, j) => {
    args.push("-loop", "1", "-framerate", String(FPS), "-t", String(T), "-i", o.file);
    f.push(`[${prev}][${k}:v]overlay=0:0:enable='between(t,${o.start},${Math.min(o.end, T)})'[o${j}]`);
    prev = `o${j}`; k++;
  });
  args.push("-loop", "1", "-framerate", String(FPS), "-t", String(T), "-i", labelsPng);
  f.push(`[${prev}][${k}:v]overlay=0:0,format=yuv420p[vout]`); // the AI label: no enable, so from the first frame to the last
  args.push("-filter_complex", f.join(";"), "-map", "[vout]", "-map", "[aout]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(FPS),
    "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", "-t", String(T), out);
  return args;
}
registerHandler("export_render", async ({ exportId }, job) => {
  const x = live("exports", exportId, "export");
  if (x.status === "done") return { done: true };
  update("exports", x.id, { status: "rendering", error: null });
  const spec = JSON.parse(x.spec), labels = JSON.parse(x.labels);
  const [W, H] = spec.size.split("x").map(Number);
  const work = path.join(EXPORT_DIR, `.work-${x.id}`);
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work);
  try {
    setLive(job.id, "checking the clips");
    const inputs = [];
    for (const it of spec.items) {
      const p = sourcePath(it);
      const pr = await probe(p);
      if (pr.error) throw new Error(`${it.id}: ${pr.error}`);
      inputs.push({ path: p, probe: pr });
    }
    setLive(job.id, "drawing the text");
    const overlays = spec.texts.map((t, j) => ({ ...t, file: path.join(work, `text-${j}.png`) }));
    const labelsPng = path.join(work, "labels.png");
    const jobFile = path.join(work, "overlay.json");
    fs.writeFileSync(jobFile, JSON.stringify({ W, H, font: FONT, texts: overlays, labels: { texts: labels, file: labelsPng } }));
    await runFile("python3", ["-I", path.join(ROOT, "server/overlay.py"), PY, jobFile], 120000);
    setLive(job.id, `rendering ${total(spec)} s at ${W}×${H}`);
    const tmpOut = path.join(work, "out.mp4");
    await runFile("ffmpeg", ffmpegArgs(spec, inputs, overlays, labelsPng, tmpOut), 60 * 60 * 1000);
    const sha = hashFile(tmpOut), bytes = fs.statSync(tmpOut).size;
    const pr = await probe(tmpOut);
    const file = `${x.id}.mp4`;
    storeOnce(tmpOut, path.join(EXPORT_DIR, file));
    update("exports", x.id, { status: "done", file, sha256: sha, bytes, probe: JSON.stringify(pr), finished_at: now() });
    return { file, seconds: pr.seconds };
  } catch (e) {
    update("exports", x.id, { status: "failed", error: e.message, finished_at: now() });
    throw e;
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
});
export function exportFile(id) {
  const x = one("SELECT * FROM exports WHERE id=?", id);
  if (!x?.file) throw httpError(404, "No such film.");
  return { path: checked(path.join(EXPORT_DIR, x.file), x.sha256, "Exported film"), mime: "video/mp4" };
}
export function videoFile(id) {
  const v = one("SELECT * FROM videos WHERE id=?", id);
  if (!v) throw httpError(404, "No such clip.");
  const ext = path.extname(v.file);
  return { path: checked(path.join(VIDEO_DIR, v.file), v.sha256, `Uploaded clip “${v.name}”`), mime: ext === ".webm" ? "video/webm" : ext === ".mov" ? "video/quicktime" : ext === ".mkv" ? "video/x-matroska" : "video/mp4" };
}

// ---------- approval ----------
const DNA_SCHEMA = { type: "object", additionalProperties: false, required: ["used"], properties: { used: { type: "array", items: {
  type: "object", additionalProperties: false, required: ["id", "where"], properties: { id: { type: "string" }, where: { type: "string" } } } } } };
/** The material the approver judges: the treatment, the prompts its clips were made from, the text on screen. */
function filmMaterial(x) {
  const spec = JSON.parse(x.spec);
  const tr = one("SELECT * FROM treatments WHERE id=?", spec.treatment_id);
  const prompts = [...new Set(spec.items.filter((it) => it.source === "clip").map((it) => JSON.parse(one("SELECT request FROM clips WHERE id=?", it.id)?.request || "{}").prompt).filter(Boolean))];
  return { spec, tr, prompts };
}
registerHandler("dna_used", async ({ approvalId }, job) => {
  const ap = live("approvals", approvalId, "approval");
  if (ap.status !== "reading") return { skipped: ap.status };
  const t = loadTalent(ap.talent_id);
  const x = live("exports", ap.export_id, "export");
  const { spec, tr, prompts } = filmMaterial(x);
  const lines = all("SELECT id, section, text FROM dna WHERE talent_id=? AND status='confirmed' AND deleted_at IS NULL ORDER BY created_at", t.id);
  try {
    let used = [];
    if (lines.length) {
      const text = [
        `THE TREATMENT (version ${tr.version})\n\n${tr.text}`,
        prompts.length ? `THE PROMPTS THE VIDEO MODEL WAS GIVEN FOR THE CLIPS IN THIS FILM\n\n${prompts.map((p, i) => `${i + 1}.\n${p}`).join("\n\n")}` : "No generated clips in this film (only uploaded ones).",
        spec.texts.length ? `TEXT ON SCREEN\n\n${spec.texts.map((s) => `- ${s.text}`).join("\n")}` : "No text on screen.",
        `THE TALENT\n\n${talentContext(t, { withDna: false })}`,
        `THEIR CONFIRMED DNA (id: section: line)\n\n${lines.map((l) => `${l.id}: ${SECTIONS[l.section].split(" (")[0]}: ${l.text}`).join("\n")}`,
      ].join("\n\n---\n\n");
      const r = await askJSON({
        system: "You read what a finished short film was made from (its treatment, the prompts its clips were generated from and its text on screen) and say which of the talent's confirmed DNA lines it actually uses. List only lines that really show in it; for each, say in a few words where. The person who approves for the talent will read this to see what of them went into the film.",
        content: [{ type: "text", text }], schema: DNA_SCHEMA, purpose: "approval: DNA used", talentId: t.id, jobId: job.id, activationId: ap.activation_id, effort: "medium",
      });
      const byId = new Map(lines.map((l) => [l.id, l]));
      used = r.data.used.filter((u) => byId.has(u.id)).map((u) => ({ ...byId.get(u.id), where: String(u.where).slice(0, 400) }));
    }
    update("approvals", ap.id, { dna_used: JSON.stringify(used), dna_error: null, status: "waiting" });
    return { used: used.length };
  } catch (e) {
    update("approvals", ap.id, { dna_error: e.message });
    throw e;
  }
});
on("POST", "/api/exports/:id/approvals", ({ params }) => {
  const x = live("exports", params.id, "export");
  if (x.status !== "done") throw httpError(400, "The film isn't rendered yet.");
  if (x.approved_from) throw httpError(400, "This is already the approved copy.");
  if (one("SELECT 1 FROM approvals WHERE export_id=?", x.id)) throw httpError(409, "This film was already sent for approval.");
  const spec = JSON.parse(x.spec);
  if (!spec.treatment_id) throw httpError(400, "Choose the treatment this film comes from (in the edit), so the approver can read it.");
  const ts = talentsOf(x.activation_id);
  const missing = ts.filter((t) => !t.approver);
  if (missing.length) throw httpError(400, `No approver is named in the rules of ${missing.map((t) => t.name || "a talent").join(", ")}.`);
  const out = ts.map((t) => {
    const ap = insert("approvals", { id: newId("apr"), export_id: x.id, activation_id: x.activation_id, talent_id: t.id, approver: t.approver,
      token: crypto.randomBytes(24).toString("hex"), treatment_id: spec.treatment_id, status: "reading", created_at: now() });
    enqueue("dna_used", t.id, { approvalId: ap.id }, x.activation_id);
    logEvent(t.id, "approval.sent", { approval: ap.id, export: x.id, approver: t.approver });
    return ap.id;
  });
  return { approvals: out };
});
on("POST", "/api/approvals/:id/read-again", ({ params }) => {
  const ap = live("approvals", params.id, "approval");
  if (ap.status !== "reading") throw httpError(400, "Already read.");
  update("approvals", ap.id, { dna_error: null });
  enqueue("dna_used", ap.talent_id, { approvalId: ap.id }, ap.activation_id);
  return { ok: true };
});

/** Which providers have seen this talent's pictures, from Nodd's own records. Written into the register line. */
export const PROVIDERS_METHOD = "From Nodd's records up to the approval, over every picture of the talent: Anthropic if a stored conversation message carried one, or a finished job that sends one to Claude ran (face prompt with references, sheet fill, DNA proposal with an avatar set); OpenAI or Google if Codex or Nano Banana (agy) drew one; OpenRouter if a real video request was sent with one. Test clips never leave the machine; uploads alone reach no provider.";
export function providersFor(t) {
  const imgs = all("SELECT id, tool FROM images WHERE talent_id=?", t.id);
  const ids = new Set(imgs.map((i) => i.id));
  const out = [];
  const convs = new Set();
  for (const m of all("SELECT conversation_id, content FROM messages WHERE content LIKE '%nodd_ref%'")) {
    if (JSON.parse(m.content).some((b) => b.type === "nodd_ref" && (b.talent === t.id || ids.has(b.image)))) convs.add(m.conversation_id);
  }
  const jobs = all("SELECT kind, payload FROM jobs WHERE talent_id=? AND status='done' AND kind IN ('face_prompt','sheet_fill','propose_dna')", t.id)
    .filter((j) => j.kind !== "face_prompt" || (JSON.parse(j.payload).refs || []).length);
  if (convs.size || jobs.length) out.push({ provider: "anthropic", evidence: [convs.size ? `${convs.size} conversation(s) with their picture` : null, jobs.length ? `${jobs.length} picture-reading job(s)` : null].filter(Boolean).join("; ") });
  const codex = imgs.filter((i) => i.tool === "codex").length, agy = imgs.filter((i) => i.tool === "agy").length;
  if (codex) out.push({ provider: "openai", evidence: `${codex} picture(s) drawn by Codex` });
  if (agy) out.push({ provider: "google", evidence: `${agy} picture(s) drawn by Nano Banana` });
  const sent = all("SELECT talent_ids FROM clips WHERE mode='real' AND sent IS NOT NULL").filter((c) => JSON.parse(c.talent_ids || "[]").includes(t.id)).length;
  if (sent) out.push({ provider: "openrouter", evidence: `${sent} video request(s) sent with their picture` });
  return out.map((p) => ({ ...p, name: PROVIDERS[p.provider] }));
}

const byToken = (token) => {
  const ap = /^[a-f0-9]{48}$/.test(token || "") ? one("SELECT * FROM approvals WHERE token=?", token) : null;
  if (!ap) throw httpError(404, "This approval link isn't valid.");
  return ap;
};
function approvalPage(ap) {
  const x = one("SELECT * FROM exports WHERE id=?", ap.export_id);
  const e = one("SELECT * FROM edits WHERE id=?", x.edit_id);
  const v = one("SELECT version FROM edit_versions WHERE id=?", x.version_id);
  const t = loadTalent(ap.talent_id);
  const a = one("SELECT * FROM activations WHERE id=?", ap.activation_id);
  const brand = one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name;
  const tr = one("SELECT version, text FROM treatments WHERE id=?", ap.treatment_id);
  const copy = one("SELECT id, status FROM exports WHERE approved_from=? ORDER BY created_at DESC LIMIT 1", x.id);
  return { talent: t.name, approver: ap.approver, brand, film: `${e.name} v${v.version}`, seconds: JSON.parse(x.probe || "{}").seconds,
    status: ap.status, words: ap.words, decided_at: ap.decided_at, filmUrl: `/a/${ap.token}/film`, treatment: tr,
    dna: ap.dna_used ? JSON.parse(ap.dna_used) : null, sections: Object.fromEntries(Object.entries(SECTIONS).map(([k, l]) => [k, l.split(" (")[0]])),
    approvedCopy: copy?.status === "done" ? `/a/${ap.token}/approved` : copy ? "rendering" : null, today: today() };
}
on("GET", "/api/approve/:token", ({ params }) => approvalPage(byToken(params.token)));
on("POST", "/api/approve/:token", ({ params, body }) => {
  const ap0 = byToken(params.token);
  const words = String(body.words || "").trim().slice(0, 4000);
  if (!["approve", "changes"].includes(body.decision)) throw httpError(400, "Approve, or ask for changes.");
  if (body.decision === "changes" && !words) throw httpError(400, "Say what should change, in your own words.");
  db.exec("BEGIN IMMEDIATE");
  try {
    const ap = one("SELECT * FROM approvals WHERE id=?", ap0.id);
    if (ap.status !== "waiting") throw httpError(409, ap.status === "reading" ? "The page isn't ready yet." : "This film was already decided.");
    const x = one("SELECT * FROM exports WHERE id=?", ap.export_id);
    const e = one("SELECT * FROM edits WHERE id=?", x.edit_id);
    const v = one("SELECT * FROM edit_versions WHERE id=?", x.version_id);
    const t = loadTalent(ap.talent_id);
    if (body.decision === "changes") {
      const n = (one("SELECT MAX(version) v FROM edit_versions WHERE edit_id=?", e.id).v || 0) + 1;
      const nv = insert("edit_versions", { id: newId("ev"), edit_id: e.id, version: n, spec: v.spec, source: "approver", approval_id: ap.id, created_at: now(),
        note: `${ap.approver} asked for changes on v${v.version} (${today()}): ${words}` });
      update("approvals", ap.id, { status: "changes", words, decided_at: now(), new_version_id: nv.id });
      update("edits", e.id, { updated_at: now() });
      logEvent(t.id, "approval.changes", { approval: ap.id, export: x.id, version: n });
    } else {
      const a = one("SELECT * FROM activations WHERE id=?", ap.activation_id);
      update("approvals", ap.id, { status: "approved", words: words || null, decided_at: now() });
      insert("rights_register", { id: newId("reg"), at: now(), approval_id: ap.id, talent_id: t.id, talent_name: t.name, activation_id: a.id,
        brand: one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name || null, film: `${e.name} v${v.version}`, export_id: x.id, export_sha256: x.sha256,
        date: today(), approver: ap.approver, providers: JSON.stringify(providersFor(t)), method: PROVIDERS_METHOD });
      logEvent(t.id, "approval.approved", { approval: ap.id, export: x.id, approver: ap.approver });
      const aps = all("SELECT * FROM approvals WHERE export_id=? ORDER BY created_at", x.id);
      if (aps.every((p) => p.status === "approved") && !one("SELECT 1 FROM exports WHERE approved_from=?", x.id)) {
        newExport(v, e, [AI_LABEL, ...[...new Set(aps.map((p) => p.approver))].map((n) => `Aprobat de ${n}`)], x.id);
      }
    }
    db.exec("COMMIT");
  } catch (err) { db.exec("ROLLBACK"); throw err; }
  return approvalPage(one("SELECT * FROM approvals WHERE id=?", ap0.id));
});
/** The approver's page serves only its own film (and its approved copy). */
export function approvalFile(token, which) {
  const ap = byToken(token);
  if (which === "film") return exportFile(ap.export_id);
  const copy = one("SELECT id FROM exports WHERE approved_from=? AND status='done' ORDER BY created_at DESC LIMIT 1", ap.export_id);
  if (!copy) throw httpError(404, "The approved copy isn't ready.");
  return exportFile(copy.id);
}

// ---------- the activation's editing data ----------
on("GET", "/api/activations/:id/edits", ({ params }) => {
  const a = live("activations", params.id, "activation");
  const edits = all("SELECT * FROM edits WHERE activation_id=? ORDER BY created_at DESC", a.id).map((e) => ({
    ...e, versions: all("SELECT * FROM edit_versions WHERE edit_id=? ORDER BY version DESC", e.id).map(versionView) }));
  const exports = all("SELECT * FROM exports WHERE activation_id=? ORDER BY created_at DESC", a.id).map((x) => ({
    ...x, spec: JSON.parse(x.spec), labels: JSON.parse(x.labels), probe: x.probe ? JSON.parse(x.probe) : null,
    version: one("SELECT version FROM edit_versions WHERE id=?", x.version_id)?.version,
    approvals: all("SELECT * FROM approvals WHERE export_id=? ORDER BY created_at", x.id).map((ap) => ({
      ...ap, token: undefined, link: `${PUBLIC_URL}/a/${ap.token}`, dna_used: ap.dna_used ? JSON.parse(ap.dna_used) : null,
      talent: one("SELECT name FROM talents WHERE id=?", ap.talent_id)?.name })) }));
  return {
    sizes: SIZES, defaultSize: DEFAULT_SIZE, aiLabel: AI_LABEL, edits, exports, ...sourcesOf(a.id),
    register: all("SELECT * FROM rights_register WHERE activation_id=? ORDER BY at DESC", a.id).map((r) => ({ ...r, providers: JSON.parse(r.providers) })),
    jobs: all("SELECT * FROM jobs WHERE activation_id=? AND kind IN ('export_render','dna_used') ORDER BY created_at DESC LIMIT 30", a.id).map(jobView),
  };
});
on("GET", "/api/register", () => all("SELECT * FROM rights_register ORDER BY at DESC").map((r) => ({ ...r, providers: JSON.parse(r.providers) })));
