// Pictures are stored once, named by id, with their SHA-256. A file whose bytes changed is refused.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { MEDIA } from "./env.js";
import { insert, newId, now, one } from "./db.js";

const verified = new Map(); // file -> {mtimeMs, size, ok}

export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

function sniffMime(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return ["image/png", "png"];
  if (buf[0] === 0xff && buf[1] === 0xd8) return ["image/jpeg", "jpg"];
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return ["image/webp", "webp"];
  return null;
}

export function storeImage(buf, fields) {
  const kind = sniffMime(buf);
  if (!kind) throw httpError(400, "Only PNG, JPEG or WebP pictures are accepted.");
  const id = newId("img");
  const file = `${id}.${kind[1]}`;
  fs.writeFileSync(path.join(MEDIA, file), buf, { flag: "wx", mode: 0o444 }); // never overwrite
  return insert("images", { id, file, mime: kind[0], bytes: buf.length, sha256: sha256(buf), created_at: now(), ...fields });
}

export function imagePath(img) {
  return path.join(MEDIA, img.file);
}

/** Returns {ok, reason}. Re-hashes when size or mtime moved. */
export function checkImage(img) {
  const p = imagePath(img);
  let st;
  try { st = fs.statSync(p); } catch { return { ok: false, reason: "picture file is missing" }; }
  const c = verified.get(img.file);
  if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.result;
  const ok = sha256(fs.readFileSync(p)) === img.sha256;
  const result = ok ? { ok: true } : { ok: false, reason: "picture file has changed since it was stored (hash mismatch) — refused" };
  verified.set(img.file, { mtimeMs: st.mtimeMs, size: st.size, result });
  return result;
}

/** Reads a picture only if its hash still matches. */
export function readVerified(imgOrId) {
  const img = typeof imgOrId === "string" ? one("SELECT * FROM images WHERE id=?", imgOrId) : imgOrId;
  if (!img) throw httpError(404, "No such picture.");
  const c = checkImage(img);
  if (!c.ok) throw httpError(409, `Picture ${img.id}: ${c.reason}`);
  return { img, buf: fs.readFileSync(imagePath(img)) };
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

// ---- other files (activation uploads): same rule, stored once with a hash, refused if changed ----
export function storeFile(buf, name, fields) {
  const id = newId("file");
  return insert("files", { id, ...writeBlob(buf, name, id), name: String(name || id).slice(0, 200), created_at: now(), ...fields });
}
/** The bytes of an uploaded file, written once (read-only) under data/files; the row that points to it is the caller's. */
export function writeBlob(buf, name, id) {
  const ext = (path.extname(name || "").toLowerCase().replace(/[^.a-z0-9]/g, "") || ".bin").slice(0, 8);
  const file = `${id}${ext}`;
  fs.mkdirSync(path.join(MEDIA, "..", "files"), { recursive: true });
  fs.writeFileSync(path.join(MEDIA, "..", "files", file), buf, { flag: "wx", mode: 0o444 });
  return { file, bytes: buf.length, sha256: sha256(buf) };
}
export function readVerifiedFile(f) {
  const p = path.join(MEDIA, "..", "files", f.file);
  if (!fs.existsSync(p)) throw httpError(409, `File ${f.name} is missing.`);
  const buf = fs.readFileSync(p);
  if (sha256(buf) !== f.sha256) throw httpError(409, `File ${f.name} has changed since it was stored (hash mismatch) — refused.`);
  return buf;
}
