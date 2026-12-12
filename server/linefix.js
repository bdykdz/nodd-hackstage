// Replacing a badly spoken line and keeping all the other sound (server/line.py does the sound):
//  - a stretch [from, to] of the clip's sound is removed and the hole filled with the quiet background from right next
//    to it, or — over music or noise — only the speech frequencies are lowered there;
//  - a recording (uploaded, or a reading made with ElevenLabs) is laid in, placed to a hundredth of a second, as loud as the
//    original speech, with a little of the room's echo if you ask for it;
//  - the picture is copied without re-encoding (its md5 is compared before and after), nothing outside the stretch is
//    changed (checked sample by sample before encoding; after encoding, the encoder's own loss is measured and shown);
//  - the result is a new clip with a before/after picture; the original stays.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { CACHE } from "./env.js";
import { insert, newId, now, one } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError, sha256 } from "./media.js";
import { VIDEO_DIR, hashFile, md5Picture, probe, py, runFile, sourcePath, sourceRow, storeOnce } from "./edits.js";

const r2 = (x) => Math.round(Number(x) * 100) / 100;
const r1 = (x) => Math.round(Number(x) * 10) / 10;
const num = (b, k, def) => { if (b[k] === "" || b[k] == null) { if (def !== undefined) return def; throw httpError(400, `Missing ${k}.`); } const v = Number(b[k]); if (!Number.isFinite(v)) throw httpError(400, `${k} isn't a number.`); return v; };

on("POST", "/api/activations/:id/line-fixes", ({ params, body }) => {
  const a = one("SELECT * FROM activations WHERE id=?", params.id);
  if (!a) throw httpError(404, "No such activation.");
  const src = sourceRow(body.clip || {}, a.id);
  if (src.kind === "audio") throw httpError(400, "Choose a clip with a picture.");
  if (!src.probe?.sound) throw httpError(400, "That clip has no sound.");
  const from = r2(num(body, "from")), to = r2(num(body, "to"));
  if (!(from >= 0 && to > from + 0.05 && to <= (src.probe.seconds || 0) + 0.01)) throw httpError(400, "The stretch must go from < to, inside the clip.");
  if (to - from > 20) throw httpError(400, "One line at a time: at most 20 s.");
  const mode = body.mode === "speech" ? "speech" : body.mode === "fill" ? "fill" : null;
  if (!mode) throw httpError(400, "Choose: fill with the background next to it, or lower only the speech frequencies (over music or noise).");
  const P = { activationId: a.id, clip: { source: src.source, id: src.id, label: src.label }, from, to, mode,
    fill_at: mode === "fill" && body.fill_at !== "" && body.fill_at != null ? r2(num(body, "fill_at")) : null,
    duck_db: mode === "speech" ? Math.max(-60, Math.min(-3, num(body, "duck_db", -24))) : null, rec: null };
  if (body.recording?.id) {
    const rs = sourceRow(body.recording, a.id);
    if (!rs.probe?.sound && rs.kind !== "audio") throw httpError(400, "That recording has no sound.");
    const at = r2(num(body.recording, "at")); // to a hundredth: the line has to end where the mouth closes
    const rf = r2(num(body.recording, "from", 0)), rt = body.recording.to === "" || body.recording.to == null ? null : r2(num(body.recording, "to"));
    const room = body.recording.room_db === "" || body.recording.room_db == null ? null : Math.max(-40, Math.min(-6, num(body.recording, "room_db")));
    P.rec = { source: rs.source, id: rs.id, label: rs.label, at, from: rf, to: rt, adjust_db: Math.max(-20, Math.min(20, r1(num(body.recording, "adjust_db", 0)))),
      room_db: room, room_s: room == null ? null : Math.max(0.15, Math.min(1.2, num(body.recording, "room_s", 0.35))) };
    const len = (rt ?? rs.probe?.seconds ?? 0) - rf;
    if (at < from || at + len > to + 0.01) throw httpError(400, `The recording (${len.toFixed(2)} s) placed at ${at.toFixed(2)} s ends at ${(at + len).toFixed(2)} s; it must lie inside the stretch ${from.toFixed(2)}–${to.toFixed(2)} s.`);
  }
  return { job: jobView(enqueue("line_fix", null, P, a.id)) };
});

registerHandler("line_fix", async (P, job) => {
  const done = one("SELECT id FROM videos WHERE json_extract(params,'$.job')=?", job.id);
  if (done) return { video: done.id };
  const srcPath = sourcePath(P.clip);
  const id = newId("vid");
  const wav = path.join(VIDEO_DIR, `.lf-${id}.wav`), sheet = path.join(VIDEO_DIR, `.lf-${id}.png`), tmp = path.join(VIDEO_DIR, `.lf-${id}.mp4`);
  try {
    setLive(job.id, "cutting the stretch and laying the recording in");
    const rep = await py("line.py", { job: "fix", src: srcPath, out_wav: wav, sheet, from: P.from, to: P.to, mode: P.mode, fill_at: P.fill_at, duck_db: P.duck_db,
      rec: P.rec ? { path: sourcePath(P.rec), at: P.rec.at, from: P.rec.from, to: P.rec.to, adjust_db: P.rec.adjust_db, room_db: P.rec.room_db, room_s: P.rec.room_s } : null }, 10 * 60 * 1000);
    setLive(job.id, "copying the picture, encoding the sound");
    await runFile("ffmpeg", ["-v", "error", "-y", "-i", srcPath, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", "-ar", String(rep.sample_rate),
      "-map_metadata", "0", "-movflags", "+faststart", tmp]);
    const before = await md5Picture(srcPath), after = await md5Picture(tmp);
    if (before !== after) throw new Error(`The picture changed (md5 ${before} → ${after}); nothing was kept.`);
    setLive(job.id, "measuring the sound outside the stretch");
    rep.encoded = await py("line.py", { job: "verify", src: srcPath, out: tmp, from: P.from, to: P.to }, 5 * 60 * 1000);
    Object.assign(rep, { picture_md5: before, picture_unchanged: true, check: `/videos/${id}/check` });
    const sha = hashFile(tmp), bytes = fs.statSync(tmp).size, outProbe = await probe(tmp);
    const file = `${id}.mp4`, check = `${id}.check.png`;
    storeOnce(tmp, path.join(VIDEO_DIR, file));
    storeOnce(sheet, path.join(VIDEO_DIR, check));
    insert("videos", { id, activation_id: P.activationId, name: `${P.clip.label} · line replaced ${P.from.toFixed(2)}–${P.to.toFixed(2)} s${P.rec ? ` with “${P.rec.label}”` : " (removed)"}`,
      file, sha256: sha, bytes, probe: JSON.stringify(outProbe), kind: "video", origin: "line", parent: JSON.stringify(P.clip), params: JSON.stringify({ ...P, job: job.id }),
      report: JSON.stringify(rep), check_file: check, created_at: now() });
    return { video: id, ...rep };
  } finally { for (const p of [wav, sheet, tmp]) fs.rmSync(p, { force: true }); }
});

/** Waveform peaks of any source's sound (a clip, an upload, a reading): 1000 buckets, cached by the file's hash. */
on("GET", "/api/activations/:id/peaks/:source/:sid", async ({ params }) => {
  const s = sourceRow({ source: params.source, id: params.sid }, params.id);
  const p = sourcePath(s);
  const sha = hashFile(p);
  const dir = path.join(CACHE, "peaks");
  fs.mkdirSync(dir, { recursive: true });
  const memo = path.join(dir, `${sha}.json`);
  if (fs.existsSync(memo)) return JSON.parse(fs.readFileSync(memo, "utf8"));
  const pcm = await new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-i", p, "-map", "0:a:0", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
    { encoding: "buffer", maxBuffer: 1 << 30 }, (e, out) => (e ? rej(httpError(400, "That file's sound can't be read.")) : res(out))));
  const n = Math.floor(pcm.length / 2), N = 1000, per = Math.max(1, Math.floor(n / N)), peaks = [];
  for (let i = 0; i < N && i * per < n; i++) { let m = 0; for (let j = i * per; j < Math.min(n, (i + 1) * per); j++) m = Math.max(m, Math.abs(pcm.readInt16LE(j * 2))); peaks.push(Math.round((m / 32768) * 1000) / 1000); }
  const out = { seconds: n / 4000, peaks };
  fs.writeFileSync(memo, JSON.stringify(out));
  return out;
});

// docs/craft/editing.md, "Laying a reading on a mouth": mouths are measured from frames, not from the sound. Every frame
// around a moment, each with its time, so that the end of a line can be put where the mouth closes.
on("GET", "/api/activations/:id/mouth/:source/:sid", async ({ params, query }) => {
  const s = sourceRow({ source: params.source, id: params.sid }, params.id);
  if (s.kind === "audio") throw httpError(400, "Choose a clip with a picture.");
  const p = sourcePath(s);
  const at = num(query, "at"), before = Math.max(0, Math.min(1.5, num(query, "before", 0.4))), after = Math.max(0, Math.min(1.5, num(query, "after", 0.4)));
  const from = Math.max(0, r2(at - before)), to = r2(at + after);
  if (!(to > from)) throw httpError(400, "Nothing to show there.");
  const fps = Number(String(s.probe?.fps || "24").split("/").reduce((a, b) => a / b)) || 24;
  const n = Math.max(1, Math.round((to - from) * fps)), cols = Math.min(8, n), rows = Math.ceil(n / cols);
  const memo = path.join(CACHE, "mouth", `${hashFile(p).slice(0, 16)}-${from}-${to}.png`);
  fs.mkdirSync(path.dirname(memo), { recursive: true });
  if (!fs.existsSync(memo)) {
    const tmp = `${memo}.${process.pid}.tmp.png`;
    await runFile("ffmpeg", ["-v", "error", "-y", "-i", p, "-vf",
      `trim=start=${from}:end=${to},scale=240:-2,drawtext=text='%{pts\\:hms}':x=6:y=6:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.65,tile=${cols}x${rows}:padding=4:color=white`,
      "-frames:v", "1", tmp]);
    fs.renameSync(tmp, memo);
  }
  const buf = fs.readFileSync(memo);
  return { from, to, frames: n, fps, sha256: sha256(buf), png: `data:image/png;base64,${buf.toString("base64")}` };
});
