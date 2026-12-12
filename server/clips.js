// A prompt becomes a video clip through OpenRouter's video API (POST /api/v1/videos, poll, fetch /content).
//
// Money rules (the user's):
//  - A card shows exactly what will be sent and the maximum price. One click approves that card and nothing else;
//    a card never changes (any change is a new card).
//  - Sent at most once, never retried. An unclear answer (timeout, server error, no id) counts as bought.
//    A restart collects a film that is still running; it never sends again.
//  - A total spending cap, set by the user, is shown on every card; a card that would go over it can't be approved.
//  - Test mode returns a local clip through a fake transport and never touches the cap or the ledger.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { DATA, ROOT } from "./env.js";
import { all, getSetting, insert, logEvent, newId, now, one, run, setSetting, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError, readVerified } from "./media.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";

export const OFFERED = ["google/gemini-omni-1.2-flash", "bytedance/seedance-2.5"];
const ORIGIN = "https://openrouter.ai";
const VIDEO_HOSTS = ["https://openrouter.ai", "https://eu.openrouter.ai", "https://us.openrouter.ai"];
const MARGIN = 1.2; // the maximum on a card: the listed-rate estimate + 20%, rounded up to the cent
const CLIP_DIRS = { real: path.join(DATA, "clips"), test: path.join(DATA, "test-clips") };
for (const d of Object.values(CLIP_DIRS)) fs.mkdirSync(d, { recursive: true });
const TEST_CLIP = path.join(ROOT, "test/fixtures/test-clip.mp4");
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const cents = (x) => Math.ceil(x * 100 - 1e-9) / 100;
const live = (id) => { const c = one("SELECT * FROM clips WHERE id=?", id); if (!c) throw httpError(404, "No such clip."); return c; };
const log = (c, line) => update("clips", c.id, { log: `${one("SELECT log FROM clips WHERE id=?", c.id)?.log || ""}${now()} ${line}\n` });

// ---------- the models, their limits and prices (live from OpenRouter, no key needed) ----------
let modelCache = null;
async function models() {
  if (modelCache && Date.now() - modelCache.at < 10 * 60 * 1000) return modelCache.data;
  let all;
  if (process.env.NODD_VIDEO_MODELS) all = JSON.parse(fs.readFileSync(path.resolve(ROOT, process.env.NODD_VIDEO_MODELS), "utf8")).data; // tests only
  else {
    const r = await fetch(`${ORIGIN}/api/v1/videos/models`, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw httpError(502, `OpenRouter's model list answered ${r.status}; can't price a card without it.`);
    all = (await r.json()).data || [];
  }
  const data = OFFERED.map((id) => all.find((m) => m.id === id)).filter(Boolean);
  modelCache = { at: Date.now(), data };
  return data;
}
const soundToggle = (m) => !!m.output_modalities?.[0]?.supported_parameters?.generate_audio;
function limits(m) {
  return {
    id: m.id, name: m.name, resolutions: [...(m.supported_resolutions || [])].sort((a, b) => (a.toUpperCase() === "4K" ? 2160 : parseInt(a)) - (b.toUpperCase() === "4K" ? 2160 : parseInt(b))), aspect_ratios: m.supported_aspect_ratios || [],
    durations: (m.supported_durations || []).filter((d) => d > 0), frames: m.supported_frame_images || [],
    sound: soundToggle(m) ? "choice" : m.generate_audio === true ? "always" : "none", skus: m.pricing_skus || {},
  };
}
/** The pixel size billed for a resolution and shape, from the model's own size list. */
function sizeFor(m, res, ar) {
  const [aw, ah] = ar.split(":").map(Number);
  const target = res.toUpperCase() === "4K" ? 2160 : parseInt(res, 10);
  const cands = (m.supported_sizes || []).map((s) => s.split("x").map(Number)).filter(([w, h]) => Math.abs(w / h - aw / ah) / (aw / ah) < 0.03);
  cands.sort((a, b) => Math.abs(Math.min(...a) - target) - Math.abs(Math.min(...b) - target));
  return cands[0] ? { w: cands[0][0], h: cands[0][1] } : null;
}
/** Estimate from OpenRouter's listed rates (pricing_skus), with the arithmetic written out. */
export function priceOf(m, { resolution, aspect_ratio, duration, sound }) {
  const skus = m.pricing_skus || {};
  const size = sizeFor(m, resolution, aspect_ratio);
  if (!size) throw httpError(400, `No ${resolution} ${aspect_ratio} size in ${m.id}'s list.`);
  if (skus.video_tokens) { // tokens = width × height × seconds × 24 / 1024 (OpenRouter's formula for Seedance)
    const key = resolution === "1080p" && skus.video_tokens_1080p ? "video_tokens_1080p" : sound === false && skus.video_tokens_without_audio ? "video_tokens_without_audio" : "video_tokens";
    const tokens = (size.w * size.h * duration * 24) / 1024;
    const usd = tokens * Number(skus[key]);
    return { usd, size, basis: `${size.w}×${size.h} × ${duration} s × 24 / 1024 = ${Math.round(tokens).toLocaleString("en")} video tokens × $${skus[key]} (${key}) = $${usd.toFixed(4)}` };
  }
  const base = Object.keys(skus).find((k) => k.startsWith("duration_seconds") && !/_(\d+p|4k|1k|2k)$/i.test(k));
  if (!base) throw httpError(400, `${m.id} has no price I can read.`);
  const key = skus[`${base}_${resolution.toLowerCase()}`] ? `${base}_${resolution.toLowerCase()}` : base;
  const usd = Number(skus[key]) * duration;
  return { usd, size, basis: `$${skus[key]} per second (${key}) × ${duration} s = $${usd.toFixed(4)}` };
}

// ---------- the cap (real money only) ----------
const RESERVING = ["approved", "submitting", "running", "unknown", "completed", "collect_failed"];
export function committed() {
  return all("SELECT status, cost_usd, max_usd FROM clips WHERE mode='real'")
    .reduce((s, c) => s + (c.cost_usd != null ? c.cost_usd : RESERVING.includes(c.status) ? c.max_usd : 0), 0);
}
const capOf = () => getSetting("video.cap_usd");
function capLine(maxUsd) {
  const cap = capOf(), used = committed();
  if (cap == null) return { cap: null, used, after: used + maxUsd, over: true, text: "No spending cap set yet. Set one before buying." };
  const after = used + maxUsd;
  return { cap, used, after, over: after > cap + 1e-9, text: after > cap + 1e-9
    ? `This card would go over your cap: $${used.toFixed(2)} already spent or held + at most $${maxUsd.toFixed(2)} = $${after.toFixed(2)}, cap $${cap.toFixed(2)}.`
    : `Cap $${cap.toFixed(2)} · $${used.toFixed(2)} already spent or held · this card at most $${maxUsd.toFixed(2)} → at most $${after.toFixed(2)}.` };
}
on("PUT", "/api/clips/cap", ({ body }) => {
  const usd = Number(body.usd);
  if (!Number.isFinite(usd) || usd < 0) throw httpError(400, "The cap is an amount in US dollars.");
  setSetting("video.cap_usd", Math.round(usd * 100) / 100);
  return { cap: capOf() };
});

// ---------- cards ----------
/** A picture for the request: hash-checked, and a talent's picture only if consent covers OpenRouter. */
function pictureFor(imageId) {
  const img = one("SELECT * FROM images WHERE id=?", imageId);
  if (!img) throw httpError(404, "No such picture.");
  const t = img.talent_id ? loadTalent(img.talent_id) : null;
  if (t) assertPictureAllowed(t, "openrouter");
  const { buf } = readVerified(img);
  return { img, t, buf };
}
const placeholder = (img) => `<picture ${img.id} · ${img.mime} · ${Math.round(img.bytes / 1024)} KB · sha256 ${img.sha256} · sent as a base64 data URL>`;

on("POST", "/api/clips/cards", async ({ body }) => {
  const mode = body.mode === "test" ? "test" : "real";
  const m = (await models()).find((x) => x.id === body.model);
  if (!m) throw httpError(400, `Choose one of: ${OFFERED.join(", ")}.`);
  const L = limits(m);
  const prompt = String(body.prompt ?? "");
  if (!prompt.trim()) throw httpError(400, "Write the prompt.");
  const duration = Number(body.duration);
  if (!L.durations.includes(duration)) throw httpError(400, `${m.id} makes ${L.durations[0]}–${L.durations.at(-1)} s clips.`);
  if (!L.resolutions.includes(body.resolution)) throw httpError(400, `${m.id} resolutions: ${L.resolutions.join(", ")}.`);
  if (!L.aspect_ratios.includes(body.aspect_ratio)) throw httpError(400, `${m.id} shapes: ${L.aspect_ratios.join(", ")}.`);
  const sound = body.sound === false || body.sound === "false" ? false : true;
  if (L.sound === "always" && !sound) throw httpError(400, `${m.id} always makes sound; it can't make a silent clip.`);
  if (L.sound === "none" && sound) throw httpError(400, `${m.id} doesn't make sound.`);
  const pics = (body.pictures || []).map((p) => ({ image_id: String(p.image_id), role: p.role }));
  for (const p of pics) {
    if (!["reference", "first_frame", "last_frame"].includes(p.role)) throw httpError(400, "A picture is a reference, the first frame or the last frame.");
    if (p.role !== "reference" && !L.frames.includes(p.role)) throw httpError(400, `${m.id} doesn't take a ${p.role.replace("_", " ")}.`);
  }
  for (const r of ["first_frame", "last_frame"]) if (pics.filter((p) => p.role === r).length > 1) throw httpError(400, `Only one ${r.replace("_", " ")}.`);
  const loaded = pics.map((p) => ({ ...p, ...pictureFor(p.image_id) }));

  // Exactly what will be sent (pictures shown as placeholders; the request stores them by id and hash).
  const request = { model: m.id, prompt, duration, resolution: body.resolution, aspect_ratio: body.aspect_ratio };
  if (L.sound === "choice") request.generate_audio = sound;
  const refs = loaded.filter((p) => p.role === "reference"), frames = loaded.filter((p) => p.role !== "reference");
  const display = { ...request };
  if (frames.length) display.frame_images = frames.map((p) => ({ type: "image_url", image_url: { url: placeholder(p.img) }, frame_type: p.role }));
  if (refs.length) display.input_references = refs.map((p) => ({ type: "image_url", image_url: { url: placeholder(p.img) } }));
  const price = priceOf(m, { ...request, sound });
  const max = cents(price.usd * MARGIN);
  const stored = { ...request, pictures: loaded.map((p) => ({ image_id: p.img.id, sha256: p.img.sha256, role: p.role })) };
  const card = {
    id: newId("clip"), mode, status: "card", model: m.id, request: JSON.stringify(stored), display: JSON.stringify(display, null, 2),
    estimate_usd: price.usd, max_usd: max, price_basis: price.basis, rates: JSON.stringify(m.pricing_skus), size: `${price.size.w}x${price.size.h}`,
    scenario: mode === "test" ? (["ok", "timeout", "server_error", "no_id", "face", "job_failed"].includes(body.scenario) ? body.scenario : "ok") : null,
    talent_ids: JSON.stringify([...new Set(loaded.map((p) => p.t?.id).filter(Boolean))]), created_at: now(),
  };
  card.card_hash = sha256(JSON.stringify({ mode: card.mode, display: card.display, max: card.max_usd, scenario: card.scenario }));
  insert("clips", card);
  return clipView(one("SELECT * FROM clips WHERE id=?", card.id));
});

// ---------- one click ----------
on("POST", "/api/clips/:id/approve", ({ params, body }) => {
  const c = live(params.id);
  if (c.status !== "card") throw httpError(409, "This card was already approved. To buy again, make a new card.");
  if (body.card_hash !== c.card_hash) throw httpError(409, "That isn't the card you were shown. Look at it again.");
  if (c.mode === "real") {
    if (!process.env.OPENROUTER_API_KEY) throw httpError(400, "OPENROUTER_API_KEY isn't set in .env, so nothing can be bought. Nothing was sent.");
    const cap = capLine(c.max_usd);
    if (cap.over) throw httpError(409, `${cap.text} Nothing was sent.`);
  }
  // Check the pictures again (consent and hash) before taking the click.
  for (const p of JSON.parse(c.request).pictures) { const { img } = pictureFor(p.image_id); if (img.sha256 !== p.sha256) throw httpError(409, "A picture on this card changed. Make a new card."); }
  const claimed = run("UPDATE clips SET status='approved', approved_at=? WHERE id=? AND status='card' AND card_hash=?", now(), c.id, c.card_hash).changes;
  if (!claimed) throw httpError(409, "This card was already approved.");
  log(c, c.mode === "real" ? `approved by click, at most $${c.max_usd.toFixed(2)}` : "test approved (nothing bought)");
  return { job: jobView(enqueue("clip_submit", null, { clipId: c.id })) };
});

// ---------- transports: the real OpenRouter, and the fake one for test mode ----------
function checkUrl(u) {
  if (typeof u !== "string" || !VIDEO_HOSTS.some((h) => u.startsWith(`${h}/api/v1/videos/`))) throw new Error(`Unexpected OpenRouter URL: ${u}`);
  return u;
}
const real = {
  async submit(body) {
    const r = await fetch(`${ORIGIN}/api/v1/videos`, { method: "POST", redirect: "error", signal: AbortSignal.timeout(120000),
      headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, text: await r.text() };
  },
  async poll(c) {
    const r = await fetch(checkUrl(c.polling_url), { redirect: "error", signal: AbortSignal.timeout(60000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
    return { status: r.status, text: await r.text() };
  },
  async content(c) {
    const r = await fetch(checkUrl(c.content_url), { redirect: "error", signal: AbortSignal.timeout(300000), headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } });
    return { status: r.status, mime: r.headers.get("content-type") || "video/mp4", buf: r.ok ? Buffer.from(await r.arrayBuffer()) : null, text: r.ok ? "" : await r.text() };
  },
};
const fake = { // never leaves this machine; its job state comes from the clip's times, so it survives a restart too
  async submit(body, c) {
    await new Promise((r) => setTimeout(r, 800));
    const s = c.scenario;
    if (s === "timeout") { const e = new Error("The operation was aborted due to timeout"); e.name = "TimeoutError"; throw e; }
    if (s === "server_error") return { status: 502, text: '{"error":{"code":502,"message":"Bad gateway (test)"}}' };
    if (s === "no_id") return { status: 200, text: '{"status":"pending"}' };
    if (s === "face") return { status: 400, text: `{"error":{"code":400,"message":"The request failed because the input image 'content[1]' may contain real person (test)"}}` };
    const id = `test-vid-${c.id}`;
    return { status: 200, text: JSON.stringify({ id, polling_url: `test://videos/${id}`, status: "pending" }) };
  },
  async poll(c) {
    const t = (Date.now() - Date.parse(c.submitted_at)) / 1000;
    if (c.scenario === "job_failed" && t > 4) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "failed", error: "Generated video rejected by content moderation. (test)" }) };
    if (t < 3) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "pending", status_detail: "queued_at_provider" }) };
    if (t < 7) return { status: 200, text: JSON.stringify({ id: c.or_id, status: "in_progress", status_detail: "generating", progress: Math.round(((t - 3) / 4) * 100) }) };
    return { status: 200, text: JSON.stringify({ id: c.or_id, status: "completed", unsigned_urls: [`test://videos/${c.or_id}/content?index=0`], usage: { cost: Number(c.estimate_usd.toFixed(4)) } }) };
  },
  async content() { return { status: 200, mime: "video/mp4", buf: fs.readFileSync(TEST_CLIP) }; },
};
const transport = (c) => (c.mode === "test" ? fake : real);
const FACE = /real person|\bfaces?\b|likeness|celebrit/i;
const errText = (t) => { try { const j = JSON.parse(t); return j.error?.message || j.error || t; } catch { return t; } };

/** Writes the real cost to the ledger once (test clips never do). */
function settle(c, usd, note) {
  if (c.mode !== "real" || c.ledger_id) return;
  const id = newId("cost");
  insert("costs", { id, at: now(), provider: "openrouter", model: c.model, purpose: `video clip${note ? ` (${note})` : ""}`, usd });
  update("clips", c.id, { cost_usd: usd, cost_note: note || null, ledger_id: id });
}

// ---------- send at most once ----------
registerHandler("clip_submit", async ({ clipId }, job) => {
  let c = live(clipId);
  if (c.status === "submitting") { // the server stopped while sending: the answer is unknown, so it counts as bought
    update("clips", c.id, { status: "unknown", error: "The server stopped while sending; I can't tell whether OpenRouter started the film. Counted as bought.", finished_at: now() });
    settle(live(c.id), c.max_usd, "outcome unknown: counted at the card's maximum");
    log(c, "restart during send: counted as bought");
    return { status: "unknown" };
  }
  if (c.status !== "approved") return { status: c.status, note: "not sent again" };
  // Build the exact body; the pictures are checked once more (hash and consent). Failing here sends nothing.
  let body;
  try {
    const req = JSON.parse(c.request);
    body = { model: req.model, prompt: req.prompt, duration: req.duration, resolution: req.resolution, aspect_ratio: req.aspect_ratio };
    if ("generate_audio" in req) body.generate_audio = req.generate_audio;
    const pics = req.pictures.map((p) => { const { img, buf } = pictureFor(p.image_id); if (img.sha256 !== p.sha256) throw new Error("a picture changed since the card"); return { ...p, url: `data:${img.mime};base64,${buf.toString("base64")}` }; });
    const frames = pics.filter((p) => p.role !== "reference"), refs = pics.filter((p) => p.role === "reference");
    if (frames.length) body.frame_images = frames.map((p) => ({ type: "image_url", image_url: { url: p.url }, frame_type: p.role }));
    if (refs.length) body.input_references = refs.map((p) => ({ type: "image_url", image_url: { url: p.url } }));
  } catch (e) {
    update("clips", c.id, { status: "not_sent", error: `Not sent: ${e.message}`, finished_at: now() });
    return { status: "not_sent" };
  }
  update("clips", c.id, { status: "submitting", submitted_at: now() }); // recorded before anything leaves
  c = live(c.id);
  setLive(job.id, "sending (once)");
  log(c, c.mode === "real" ? "sending to OpenRouter (once)" : "sending to the test transport");
  let res;
  try { res = await transport(c).submit(body, c); }
  catch (e) {
    update("clips", c.id, { status: "unknown", error: `No clear answer (${e.name === "TimeoutError" ? "timed out" : e.message}). Counted as bought; not sent again.`, finished_at: now() });
    settle(live(c.id), c.max_usd, "outcome unknown: counted at the card's maximum");
    return { status: "unknown" };
  }
  let json = null; try { json = JSON.parse(res.text); } catch {}
  if (res.status >= 200 && res.status < 300 && json?.id) {
    update("clips", c.id, { status: "running", or_id: json.id, polling_url: json.polling_url || `${ORIGIN}/api/v1/videos/${json.id}` });
    log(c, `accepted as ${json.id}`);
    enqueue("clip_poll", null, { clipId: c.id });
    return { status: "running", id: json.id };
  }
  if (res.status >= 400 && res.status < 500) { // refused before a job was created: not billed (OpenRouter's docs)
    const msg = errText(res.text);
    const face = FACE.test(msg);
    update("clips", c.id, { status: face ? "refused_face" : "refused", error: face ? `The provider refused a face: ${msg}. Stopped; nothing was worked around.` : `Refused (${res.status}): ${msg}`, finished_at: now() });
    return { status: face ? "refused_face" : "refused" };
  }
  update("clips", c.id, { status: "unknown", error: `No clear answer (HTTP ${res.status}${json && !json.id ? ", no id" : ""}: ${String(errText(res.text)).slice(0, 300)}). Counted as bought; not sent again.`, finished_at: now() });
  settle(live(c.id), c.max_usd, "outcome unknown: counted at the card's maximum");
  return { status: "unknown" };
});

// ---------- collect (polling and downloading are only reads; a restart picks them up) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
registerHandler("clip_poll", async ({ clipId }, job) => {
  const deadline = Date.now() + 3 * 3600 * 1000;
  for (;;) {
    const c = live(clipId);
    if (c.status !== "running" && c.status !== "collect_failed") return { status: c.status };
    if (!c.content_url) {
      let r; try { r = await transport(c).poll(c); } catch (e) { setLive(job.id, `poll failed (${e.message}); trying again`); await sleep(15000); continue; }
      if (r.status === 429 || r.status >= 500) { await sleep(30000); continue; }
      let j = null; try { j = JSON.parse(r.text); } catch {}
      if (!j) { await sleep(15000); continue; }
      setLive(job.id, `${j.status}${j.status_detail ? ` · ${j.status_detail}` : ""}${j.progress != null ? ` · ${Math.round(j.progress)}%` : ""}`);
      if (["failed", "cancelled", "expired"].includes(j.status)) {
        const msg = j.error || j.status;
        const face = FACE.test(msg);
        update("clips", c.id, { status: face ? "refused_face" : "failed", error: face ? `The provider refused a face: ${msg}. Stopped; nothing was worked around.` : `${j.status}: ${msg}`, finished_at: now() });
        const cost = Number(j.usage?.cost);
        if (cost > 0) settle(live(c.id), cost, `${j.status}, billed by OpenRouter`); else if (c.mode === "real") update("clips", c.id, { cost_usd: 0, cost_note: "not billed" });
        return { status: j.status };
      }
      if (j.status !== "completed") { if (Date.now() > deadline) { setLive(job.id, "still running after 3 h; will keep collecting after a restart"); return { status: "running" }; } await sleep(c.mode === "test" ? 1500 : 15000); continue; }
      const url = j.unsigned_urls?.[0];
      if (!url) { await sleep(15000); continue; }
      if (c.mode === "real") checkUrl(url);
      update("clips", c.id, { content_url: url });
      const cost = Number(j.usage?.cost);
      if (Number.isFinite(cost) && j.usage?.cost != null) settle(live(c.id), cost, "");
      else settle(live(c.id), c.max_usd, "OpenRouter gave no cost: counted at the card's maximum");
      log(c, `completed${j.usage?.cost != null ? `, cost $${cost}` : ""}`);
      continue;
    }
    // download into our own storage, once, write-protected, with its hash
    let d; try { d = await transport(c).content(c); } catch (e) { d = { status: 0, text: e.message }; }
    if (d.buf) {
      const ext = /webm/.test(d.mime) ? "webm" : "mp4";
      const file = `${c.id}.${ext}`;
      const p = path.join(CLIP_DIRS[c.mode], file);
      if (!fs.existsSync(p)) fs.writeFileSync(p, d.buf, { flag: "wx", mode: 0o444 });
      update("clips", c.id, { status: "completed", file, sha256: sha256(fs.readFileSync(p)), mime: /webm/.test(d.mime) ? "video/webm" : "video/mp4", bytes: d.buf.length, finished_at: now(), error: null,
        probe: JSON.stringify(await probe(p)) });
      for (const t of JSON.parse(c.talent_ids || "[]")) logEvent(t, c.mode === "real" ? "clip.bought" : "clip.test", { clip: c.id, model: c.model });
      return { status: "completed" };
    }
    if (d.status === 410 || Date.now() > deadline) {
      update("clips", c.id, { status: "collect_failed", error: `Bought, but the film couldn't be downloaded (${d.status}: ${String(d.text).slice(0, 200)}). Use "Collect again".` });
      return { status: "collect_failed" };
    }
    setLive(job.id, `download failed (${d.status}); trying again`);
    await sleep(20000);
  }
});
/** What actually arrived (ffprobe): length, pixel size, whether there is sound. */
function probe(p) {
  return new Promise((resolve) => execFile("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration", "-of", "json", p], { timeout: 30000 }, (err, out) => {
    if (err) return resolve({ error: `ffprobe: ${err.message}` });
    try {
      const j = JSON.parse(out); const v = j.streams.find((s) => s.codec_type === "video");
      resolve({ seconds: Number(Number(j.format?.duration).toFixed(2)), width: v?.width ?? null, height: v?.height ?? null, sound: j.streams.some((s) => s.codec_type === "audio") });
    } catch (e) { resolve({ error: `ffprobe: ${e.message}` }); }
  }));
}
/** Collecting again only reads what was already bought. */
on("POST", "/api/clips/:id/collect", ({ params }) => {
  const c = live(params.id);
  if (!["running", "collect_failed"].includes(c.status)) throw httpError(400, "Nothing to collect for this clip.");
  if (c.status === "collect_failed") update("clips", c.id, { status: "running" });
  return { job: jobView(enqueue("clip_poll", null, { clipId: c.id })) };
});

// ---------- the page ----------
export function clipFile(id) {
  const c = one("SELECT * FROM clips WHERE id=?", id);
  if (!c?.file) throw httpError(404, "No film for this clip.");
  const p = path.join(CLIP_DIRS[c.mode], c.file);
  if (!fs.existsSync(p)) throw httpError(409, "The film file is missing.");
  if (sha256(fs.readFileSync(p)) !== c.sha256) throw httpError(409, "The film file changed since it was stored (hash mismatch) — refused.");
  return { path: p, mime: c.mime };
}
function clipView(c) {
  const job = one("SELECT * FROM jobs WHERE kind IN ('clip_submit','clip_poll') AND json_extract(payload,'$.clipId')=? ORDER BY created_at DESC LIMIT 1", c.id);
  return { ...c, request: JSON.parse(c.request), probe: c.probe ? JSON.parse(c.probe) : null, talent_ids: JSON.parse(c.talent_ids || "[]"), cap: c.mode === "real" && c.status === "card" ? capLine(c.max_usd) : null,
    job: job ? jobView(job) : null };
}
on("GET", "/api/clips", async () => {
  let offered = [], modelError = null;
  try { offered = (await models()).map(limits); } catch (e) { modelError = e.message; }
  const talents = all("SELECT id, name, origin FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map((t) => ({
    ...t, images: all("SELECT id, kind, created_at FROM images WHERE talent_id=? ORDER BY created_at DESC", t.id) }));
  return {
    offered, modelError, keySet: !!process.env.OPENROUTER_API_KEY, cap: capOf(), committed: committed(),
    spent: one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE provider='openrouter'").usd,
    real: all("SELECT * FROM clips WHERE mode='real' ORDER BY created_at DESC").map(clipView),
    test: all("SELECT * FROM clips WHERE mode='test' ORDER BY created_at DESC LIMIT 40").map(clipView),
    talents,
  };
});
