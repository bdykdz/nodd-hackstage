import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { HOST, PORT, ROOT } from "./env.js";
import { one } from "./db.js";
import { handleApi } from "./api.js";
import "./activations.js";
import "./craft.js";
import { readVerified } from "./media.js";
import { startWorker } from "./jobs.js";

const PUBLIC = path.join(ROOT, "public");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 40 * 1024 * 1024) throw Object.assign(new Error("Body too large."), { status: 413 });
    chunks.push(c);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  try {
    if (url.pathname.startsWith("/api/")) {
      const body = ["POST", "PATCH", "PUT"].includes(req.method) ? await readBody(req) : {};
      return send(res, 200, await handleApi(req, url, body));
    }
    const m = url.pathname.match(/^\/media\/(img_[a-f0-9]+)$/);
    if (m) {
      const { img, buf } = readVerified(m[1]); // refuses a picture whose hash changed
      res.writeHead(200, { "content-type": img.mime, "cache-control": "private, max-age=31536000, immutable" });
      return res.end(buf);
    }
    let file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, "index.html");
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || "application/octet-stream");
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Nodd running at http://${HOST}:${PORT}  (talents: ${one("SELECT COUNT(*) n FROM talents").n})`);
  startWorker();
});
