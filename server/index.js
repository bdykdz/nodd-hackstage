import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { ALLOWED_ORIGINS, HOST, LOCAL_URL, PORT, PUBLIC_URL, ROOT } from "./env.js";
import { one } from "./db.js";
import { handleApi } from "./api.js";
import "./autotwin.js";
import "./activations.js";
import "./craft.js";
import "./director.js";
import "./autoedit.js";
import "./music.js";
import "./voice.js";
import "./linefix.js";
import "./voicefirst.js";
import "./imagecards.js";
import "./pictures.js";
import "./producer.js";
import "./scripts.js";
import { approvalFile, exportExtra, exportFile, uploadVideo, videoFile } from "./edits.js";
import { audioRefFile, chosenVersionFile, clipFile, pubFile, uploadAudioRef } from "./clips.js";
import { readVerified } from "./media.js";
import { fileForServe } from "./agency-brands.js";
import { sessionOf } from "./auth.js";
import { startWorker } from "./jobs.js";
import { startLooks } from "./looks.js";
import { startFrames } from "./frames.js";
import { startRedraws } from "./redraw.js";
import { agencyApi } from "./agency.js";
import { authHandler } from "./auth.js";
import { creatorApi } from "./creator.js";
import { liveStream, startLive } from "./live.js";

const PUBLIC = path.join(ROOT, "public");
const WEB = path.join(ROOT, "web", "dist"); // the agency app (npm run build in web/), served at /app
const WEB_C = path.join(ROOT, "web", "dist-c"); // the creator app (built with it), served at /c, open past Cloudflare Access
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".ico": "image/x-icon" };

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

function sendFile(req, res, { path: p, mime }, downloadName = null) {
  const size = fs.statSync(p).size;
  const extra = downloadName ? { "content-disposition": `attachment; filename="${downloadName}"` } : {};
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range) {
    const start = range[1] ? Number(range[1]) : size - Number(range[2]);
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (!(start >= 0 && start <= end)) { res.writeHead(416, { "content-range": `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { "content-type": mime, "content-range": `bytes ${start}-${end}/${size}`, "accept-ranges": "bytes", "content-length": end - start + 1, "cache-control": "private", ...extra });
    return fs.createReadStream(p, { start, end }).pipe(res);
  }
  res.writeHead(200, { "content-type": mime, "accept-ranges": "bytes", "content-length": size, "cache-control": "private", ...extra });
  return fs.createReadStream(p).pipe(res);
}

/**
 * Trust proxy: cloudflared reaches us from 127.0.0.1 and says the browser used https (X-Forwarded-Proto)
 * and which host it asked for. Those headers are believed only from a loopback address.
 */
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
function requestOrigin(req) {
  const fromProxy = LOOPBACK.has(req.socket.remoteAddress);
  const proto = (fromProxy && String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim()) || "http";
  const host = (fromProxy && String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()) || req.headers.host || `${HOST}:${PORT}`;
  return { proto, host, secure: proto === "https", origin: `${proto}://${host}` };
}

const FILES = /^\/(media|clips|audio|videos|exports|files)\//;
const fromTunnel = (req) => !LOOPBACK.has(req.socket.remoteAddress) || !!(req.headers["cf-ray"] || req.headers["cf-connecting-ip"] || req.headers["x-forwarded-for"]);
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://local");
  Object.assign(req, requestOrigin(req));
  try {
    if (url.pathname.startsWith("/api/")) {
      // Trusted origins: a browser may change things only from the public address or the local one.
      // (Requests with no Origin header, like curl or the smoke test, aren't from a browser page.)
      const origin = req.headers.origin;
      if (req.method !== "GET" && origin && !ALLOWED_ORIGINS.has(origin)) return send(res, 403, { error: `Requests from ${origin} aren't allowed.` });
      if (url.pathname.startsWith("/api/auth/")) return authHandler(req, res); // Better Auth reads its own body
      // the jury demo (NODD_DEMO=1): the sign-in pages show how to get in
      if (req.method === "GET" && url.pathname === "/api/demo") return send(res, 200, process.env.NODD_DEMO === "1" && process.env.NODD_DEMO_CODE
        ? { demo: true, code: process.env.NODD_DEMO_CODE, creators: ["alex@demo.nodd", "andrei@demo.nodd"] } : { demo: false });
      // live updates (server/live.js): the agency's stream, and hers (only her own talent and campaigns)
      if (req.method === "GET" && url.pathname === "/api/events") return await liveStream(req, res, "agency");
      if (req.method === "GET" && url.pathname === "/api/creator/events") return await liveStream(req, res, "creator");
      if (req.method === "POST" && url.pathname === "/api/clips/audio") return send(res, 200, await uploadAudioRef(req, url.searchParams.get("name"))); // raw bytes
      const up = req.method === "POST" && url.pathname.match(/^\/api\/activations\/([^/]+)\/videos$/);
      if (up) return send(res, 200, await uploadVideo(req, up[1], url.searchParams.get("name"), url.searchParams.get("song") ? "song" : "upload")); // raw bytes, streamed to disk
      if (req.method === "POST" && /^\/api\/creator\/(setup\/(photo|voice)|looks|twin\/edit\/(photo|voice))$/.test(url.pathname)) return send(res, 200, await creatorApi(req, url, null)); // her photo, her recording, a new look's outfit photo, or a new photo or recording for "Edit my twin": raw bytes
      const body = ["POST", "PATCH", "PUT"].includes(req.method) ? await readBody(req) : {};
      if (url.pathname.startsWith("/api/creator/")) { // the creator app: her session only, her own data only (server/creator.js)
        const out = await creatorApi(req, url, body);
        if (out?.__file) return sendFile(req, res, out.__file);
        if (out?.__image) { res.writeHead(200, { "content-type": out.__image.mime, "cache-control": "private, max-age=3600" }); return res.end(out.__image.buf); }
        return send(res, 200, out);
      }
      if (await agencyApi(req, res, url, body, send)) return;
      return send(res, 200, await handleApi(req, url, body));
    }
    // Pictures, clips, audio, uploads and exports: from outside (through the tunnel) only with the agency's session.
    // Local requests (the server's own jobs, the tests) have no tunnel headers. /pub/ and the approver's /a/ link stay as they are.
    if (FILES.test(url.pathname) && fromTunnel(req) && !(await sessionOf(req))) return send(res, 401, { error: "Sign in first.", key: "err.signIn", vars: {} });
    const m = url.pathname.match(/^\/media\/(img_[a-f0-9]+)$/);
    if (m) {
      const { img, buf } = readVerified(m[1]); // refuses a picture whose hash changed
      res.writeHead(200, { "content-type": img.mime, "cache-control": "private, max-age=31536000, immutable" });
      return res.end(buf);
    }
    const fo = url.pathname.match(/^\/fonts\/((?:SourceSans3|Liberation[A-Za-z]*)-[A-Za-z]+\.ttf)$/); // the overlay fonts (video editor): the same files for the preview and the render
    if (fo) {
      const f = path.join(fo[1].startsWith("SourceSans3") ? path.join(ROOT, "assets/fonts") : "/usr/share/fonts/truetype/liberation", fo[1]);
      if (!fs.existsSync(f)) return send(res, 404, { error: "No such font." });
      res.writeHead(200, { "content-type": "font/ttf", "cache-control": "public, max-age=86400" });
      return res.end(fs.readFileSync(f));
    }
    const fm = url.pathname.match(/^\/files\/((?:file|bas)_[a-f0-9]+)$/); // brand assets and campaign files (agency app)
    if (fm) {
      const { f, buf } = fileForServe(fm[1]);
      res.writeHead(200, { "content-type": f.mime, "cache-control": "private, max-age=31536000, immutable", "content-disposition": `inline; filename="${encodeURIComponent(f.name)}"` });
      return res.end(buf);
    }
    // films, hash-checked, with byte ranges so the player can seek
    const cm = url.pathname.match(/^\/clips\/(clip_[a-f0-9]+)$/);
    if (cm) return sendFile(req, res, clipFile(cm[1]));
    const cv = url.pathname.match(/^\/clips\/(clip_[a-f0-9]+)\/chosen$/);
    if (cv) return sendFile(req, res, chosenVersionFile(cv[1]));
    const aud = url.pathname.match(/^\/audio\/(aud_[a-f0-9]+)$/);
    if (aud) return sendFile(req, res, audioRefFile(aud[1]));
    const pm = url.pathname.match(/^\/pub\/([^/]+)\/([^/]+)$/); // public (Cloudflare Access bypass): an audio reference, only while its request is pending
    if (pm) return sendFile(req, res, pubFile(pm[1], pm[2], req));
    const vm = url.pathname.match(/^\/videos\/(vid_[a-f0-9]+)(?:\/(check))?$/);
    if (vm) return sendFile(req, res, videoFile(vm[1], vm[2]));
    const xe = url.pathname.match(/^\/exports\/(exp_[a-f0-9]+)\/(edit\.json|stills\/(\d+))$/);
    if (xe) return sendFile(req, res, exportExtra(xe[1], xe[2] === "edit.json" ? "edit.json" : "still", xe[3]));
    const xm = url.pathname.match(/^\/exports\/(exp_[a-f0-9]+)(\/clean)?$/);
    if (xm) return sendFile(req, res, exportFile(xm[1], !!xm[2]), url.searchParams.has("download") ? `nodd-${xm[1]}${xm[2] ? "-clean" : ""}.mp4` : null);
    // the approver's page (a link with a token): the page itself, its film, and the approved copy
    const am = url.pathname.match(/^\/a\/([a-f0-9]{48})(?:\/(film|approved))?$/);
    if (am && am[2]) return sendFile(req, res, approvalFile(am[1], am[2]));
    if (am) return send(res, 200, fs.readFileSync(path.join(PUBLIC, "approve.html")), TYPES[".html"]);
    // the creator app at /c (open past Cloudflare Access: the creators' bypass) and the agency app at /app: their files, else index.html (client-side routes)
    const appRoot = url.pathname === "/c" || url.pathname.startsWith("/c/") ? WEB_C : url.pathname === "/app" || url.pathname.startsWith("/app/") ? WEB : null;
    if (appRoot) {
      const prefix = appRoot === WEB_C ? 2 : 4;
      let f = path.normalize(path.join(appRoot, url.pathname.slice(prefix) || "/"));
      if (!(f === appRoot || f.startsWith(appRoot + path.sep)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(appRoot, "index.html");
      if (!fs.existsSync(f)) return send(res, 503, "The app isn't built yet (cd web && npx vite build).", "text/plain; charset=utf-8");
      const hashed = /\/assets\/.+-[A-Za-z0-9_-]{8,}\.(js|css)$/.test(f);
      res.writeHead(200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream", "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-store" });
      return res.end(fs.readFileSync(f));
    }
    let file = path.normalize(path.join(PUBLIC, url.pathname === "/" ? "index.html" : url.pathname));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, "index.html");
    send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || "application/octet-stream");
  } catch (e) {
    if (!e.status) console.error(e);
    send(res, e.status || 500, { error: e.message, ...(e.key ? { key: e.key, vars: e.vars || {} } : {}) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Nodd running at ${PUBLIC_URL}${PUBLIC_URL !== LOCAL_URL ? `  (local: ${LOCAL_URL})` : ""}  (talents: ${one("SELECT COUNT(*) n FROM talents").n})`);
  startLive(); // after every module made its tables: the triggers that tell open pages what changed
  startWorker();
  startLooks(); // the looks made by themselves, and the backfill at start (server/looks.js)
  startFrames(); // every twin sheet split into its three frames for display, and the backfill at start (server/frames.js)
  startRedraws(); // "Edit my twin": the twin redrawn from her new photos, step by step (server/redraw.js)
});
