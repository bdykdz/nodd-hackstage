// Higgsfield transport for Nodd: Seedance 2.5 (and Higgsfield image models) through https://api.higgsfield.ai.
// Self-contained: Node 18+ (global fetch), no dependencies, no database. The app keeps its own cards, ledger and click rule;
// this file only talks to Higgsfield. Docs: https://docs.higgsfield.ai (llms.txt index).
//
// Facts this file relies on (checked 2026-12-12, spike in ~/higgsfield-spike):
// - Auth: "Authorization: Key <HIGGSFIELD_API_KEY>" (the console gives one key; docs also show KEY_ID:KEY_SECRET, sent the same way).
//   A free probe (GET status of a random id) answers 404 with a good key, 401 with a bad one.
// - Pictures go by public URL only: POST /files/generate-upload-url -> PUT the bytes to upload_url with upload_headers
//   (never our credentials there) -> use public_url. asset:// references are rejected.
// - Seedance 2.5 reference-to-video: POST /bytedance/seedance-2.5/reference-to-video
//   {prompt, image_urls[<=30], audio_urls[<=10] (WAV only for uploads: audio/wav), duration 4..30, resolution 480p|720p|1080p, aspect_ratio 16:9|4:3|1:1|3:4|9:16|21:9, generate_audio, bitrate_mode}
// - Estimate (free): POST /estimate/<endpoint> with the same body. Image models answer {usd}; Seedance answers a rate table
//   ({type:"description", pricing_description:"Without video input: 480p: $0.1177; 720p: $0.2647; 1080p: $0.6518 ..."}): price = rate x seconds.
// - Async: submit -> {request_id, status_url}; GET /requests/{id}/status -> queued|in_progress|completed|failed|nsfw|canceled,
//   completed carries video.url or images[].url. failed and nsfw are not charged (reserved amount refunded).
// - Idempotency-Key header on submissions: the same key + same body returns the original request_id, never a second charge.
// - Files are kept 7 days after the request finishes; DELETE /requests/{id} removes inputs, outputs, prompt now (billing kept).
// - There is no balance/usage endpoint in the API and no history listing: the real price is read in Higgsfield's console.

import crypto from "node:crypto";

export const ORIGIN = "https://api.higgsfield.ai";
export const SEEDANCE_25_R2V = "bytedance/seedance-2.5/reference-to-video";
export const SEEDANCE_25 = {
  endpoint: SEEDANCE_25_R2V, minS: 4, maxS: 30, resolutions: ["480p", "720p", "1080p"],
  shapes: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"], maxImages: 30, sound: "choice",
};
const TERMINAL = ["completed", "failed", "nsfw", "canceled"];
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

function authHeader(env = process.env) {
  if (env.NODD_DEMO === "1") throw Object.assign(new Error("This is the demo: no video is bought here (the finished films show what comes out)."), { status: 400, refused: true });
  let k = (env.HIGGSFIELD_API_KEY || "").trim();
  if (!k) throw Object.assign(new Error("HIGGSFIELD_API_KEY isn't set in .env, so nothing can be sent."), { status: 400 });
  if (!k.includes(":") && env.HIGGSFIELD_API_SECRET) k = `${k}:${env.HIGGSFIELD_API_SECRET.trim()}`;
  return `Key ${k}`;
}

/** Every call to api.higgsfield.ai. Returns {status, json, text, correlationId}; never throws on HTTP errors; never logs the key. */
async function call(method, path, { body, headers, timeout = 60000, fetchImpl = fetch, env } = {}) {
  const url = path.startsWith("https://") ? path : `${ORIGIN}/${path.replace(/^\//, "")}`;
  if (!url.startsWith(`${ORIGIN}/`)) throw new Error(`Unexpected Higgsfield URL: ${url}`);
  const r = await fetchImpl(url, {
    method, redirect: "error", signal: AbortSignal.timeout(timeout),
    headers: { Authorization: authHeader(env), "content-type": "application/json", ...(headers || {}) },
    body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await r.text();
  let json = null; try { json = text ? JSON.parse(text) : {}; } catch { /* keep text */ }
  return { status: r.status, json, text, correlationId: r.headers.get("x-correlation-id") };
}

/** Free check that the key works: 404 on a random request id means accepted. */
export async function probeKey(opts) {
  const r = await call("GET", `requests/${crypto.randomUUID()}/status`, opts);
  return { ok: r.status === 404, status: r.status };
}

/** Uploads bytes to Higgsfield's storage (free). Returns {url, sha256, bytes, contentType}. Real people's photos may go only here. */
export async function uploadFile(buf, contentType = "image/jpeg", { fetchImpl = fetch, env } = {}) {
  const u = await call("POST", "files/generate-upload-url", { body: { content_type: contentType }, fetchImpl, env });
  if (u.status !== 200 || !u.json?.upload_url) throw new Error(`Higgsfield refused an upload URL (${u.status}): ${u.text.slice(0, 300)}`);
  const put = await fetchImpl(u.json.upload_url, { method: "PUT", body: buf, headers: u.json.upload_headers, redirect: "error", signal: AbortSignal.timeout(300000) });
  if (!put.ok) throw new Error(`Upload to Higgsfield storage failed (${put.status})`);
  return { url: u.json.public_url, sha256: sha256(buf), bytes: buf.length, contentType };
}

/**
 * The exact Seedance 2.5 body. `imageUrls` must already be Higgsfield public URLs, in the director's order (Image 1 first).
 * Throws on anything outside the model's limits, so a card never shows a request Higgsfield would reject.
 */
export function seedanceBody({ prompt, imageUrls = [], audioUrls = [], duration, resolution = "720p", aspect_ratio = "9:16", sound = true, bitrate_mode }) {
  const L = SEEDANCE_25, d = Number(duration);
  if (!String(prompt || "").trim()) throw new Error("The prompt is empty.");
  if (!Number.isInteger(d) || d < L.minS || d > L.maxS) throw new Error(`Seedance takes ${L.minS} to ${L.maxS} whole seconds, not ${duration}.`);
  if (!L.resolutions.includes(resolution)) throw new Error(`Resolution ${resolution} isn't offered (${L.resolutions.join(", ")}).`);
  if (!L.shapes.includes(aspect_ratio)) throw new Error(`Shape ${aspect_ratio} isn't offered (${L.shapes.join(", ")}).`);
  if (!imageUrls.length) throw new Error("Reference-to-video needs at least one picture.");
  if (imageUrls.length > L.maxImages) throw new Error(`At most ${L.maxImages} pictures.`);
  if (audioUrls.length > 10) throw new Error("At most 10 audio references.");
  const body = { prompt: String(prompt), image_urls: imageUrls, ...(audioUrls.length ? { audio_urls: audioUrls } : {}), duration: d, resolution, aspect_ratio, generate_audio: sound !== false };
  if (bitrate_mode) body.bitrate_mode = bitrate_mode;
  return body;
}

/** Reads the dollar price out of an /estimate answer: {usd} directly, or Seedance's rate table x seconds. */
export function priceFromEstimate(est, body) {
  if (est?.usd != null) return { usd: Number(est.usd), basis: "Higgsfield estimate" };
  const d = String(est?.pricing_description || "");
  const part = d.split("Without video input:")[1]?.split("\n")[0];
  const m = part && part.match(new RegExp(`${body.resolution}: \\$([0-9.]+)`));
  if (!m) throw new Error(`Couldn't read a ${body.resolution} rate from Higgsfield's estimate: ${d.slice(0, 200)}`);
  const rate = Number(m[1]);
  return { usd: rate * Number(body.duration), rate, basis: `Higgsfield rate ${body.resolution} $${rate}/s x ${body.duration} s (pictures only, no video input)` };
}

/** Free price check for any endpoint with the exact body that would be sent. */
export async function estimate(endpoint, body, opts) {
  const r = await call("POST", `estimate/${endpoint}`, { body, ...opts });
  if (r.status !== 200) throw new Error(`Higgsfield estimate refused (${r.status}): ${r.text.slice(0, 300)}`);
  return { ...priceFromEstimate(r.json, body), raw: r.json };
}

/**
 * PAID. Sends exactly `text` (the body the card's code was made from) once, with the card's Idempotency-Key.
 * The caller must already have written the card's maximum down as spent, under its lock. Never call this twice by itself:
 * a timeout or error counts as bought; only a person may decide to resend, and then with the SAME idempotencyKey and text.
 */
export async function submit(endpoint, text, idempotencyKey, opts) {
  if (!idempotencyKey) throw new Error("Every Higgsfield submission carries the card's Idempotency-Key.");
  return call("POST", endpoint, { body: text, headers: { "Idempotency-Key": idempotencyKey }, timeout: 120000, ...opts });
}

/** Free. Current state of a request; `done` once it can't change any more. */
export async function status(requestId, opts) {
  const r = await call("GET", `requests/${requestId}/status`, opts);
  const s = r.json?.status;
  return { ...r, state: s, done: TERMINAL.includes(s), videoUrl: r.json?.video?.url || null, imageUrls: (r.json?.images || []).map((i) => i.url), error: r.json?.error || null };
}

/** Downloads a finished output (CloudFront URL from status). Free. */
export async function download(url, { fetchImpl = fetch } = {}) {
  if (!/^https:\/\/[a-z0-9]+\.cloudfront\.net\//.test(url)) throw new Error(`Unexpected Higgsfield output URL: ${url}`);
  const r = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(300000) });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  const buf = Buffer.from(await r.arrayBuffer());
  return { buf, sha256: sha256(buf), mime: r.headers.get("content-type") || "video/mp4" };
}

/** Removes a finished request's inputs (the person's photos), outputs and prompt from Higgsfield now. Billing records stay. */
export async function deleteRequest(requestId, opts) {
  const r = await call("DELETE", `requests/${requestId}`, opts);
  return { ok: r.status >= 200 && r.status < 300, status: r.status };
}

/** Same shape as clips.js's transports (submit/poll/content), for dropping in next to the OpenRouter one. */
export const transport = {
  async submit(text, card) { const r = await submit(card.endpoint || SEEDANCE_25_R2V, text, card.idempotency_key); return { status: r.status, text: r.text }; },
  async poll(card) { const r = await status(card.request_id); return { status: r.status, text: r.text }; },
  async content(card) { const s = await status(card.request_id); const d = await download(s.videoUrl); return { status: 200, mime: d.mime, buf: d.buf, text: "" }; },
};
