// Paid pictures through OpenRouter's images API (POST /api/v1/images), from text only, or (edit_of) Seedream editing one
// of its own pictures of the same talent: that picture, and nothing else, goes out as the one reference, byte for byte.
// Same money rules as clips: the card shows the exact body and its maximum; only the user's click on that card
// (with its code) buys it, under the cap's lock; it is sent at most once and never retried; an unclear answer
// counts as bought and stays held at the maximum. The returned bytes are saved exactly as they came (no crop,
// no resize, no re-encoding) as a picture of the talent, so a JPEG goes on to Seedance byte for byte.
import { execFileSync } from "node:child_process";
import { all, db, getSetting, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError, readVerified, sha256, storeImage } from "./media.js";
import { loadTalent } from "./talents.js";
import { committed } from "./clips.js";

db.exec(`CREATE TABLE IF NOT EXISTS image_cards(
  id TEXT PRIMARY KEY, mode TEXT NOT NULL, status TEXT NOT NULL, talent_id TEXT NOT NULL, model TEXT NOT NULL,
  body TEXT NOT NULL, body_sha256 TEXT NOT NULL, approval_code TEXT NOT NULL, estimate_usd REAL NOT NULL, max_usd REAL NOT NULL,
  price_basis TEXT NOT NULL, ledger_id TEXT, cost_usd REAL, cost_note TEXT, image_id TEXT, answer TEXT, error TEXT, log TEXT,
  created_at TEXT NOT NULL, approved_at TEXT, sent_at TEXT, finished_at TEXT)`);

try { db.exec("ALTER TABLE image_cards ADD COLUMN refs TEXT"); } catch {}
// One card, several pictures: the model makes one picture a request, so the same exact body is sent `count` times, each once, in order.
for (const col of ["count INTEGER", "sent_count INTEGER", "image_ids TEXT", "answers TEXT"]) { try { db.exec(`ALTER TABLE image_cards ADD COLUMN ${col}`); } catch {} } // JSON [{image_id, sha256, bytes}]: the picture an edit is made from

// The body as shown keeps the reference as a name; the exact body puts the picture's checked bytes in its place.
const refName = (r) => `<${r.image_id} · image/jpeg · ${r.bytes.toLocaleString("en")} bytes · sha256 ${r.sha256}>`;
function refsOf(c) { return c.refs ? JSON.parse(c.refs) : []; }
function exactText(c) {
  const refs = refsOf(c);
  if (!refs.length) return c.body;
  const b = JSON.parse(c.body);
  b.input_references = refs.map((r) => {
    const { img, buf } = readVerified(r.image_id); // refused if the picture changed
    if (img.sha256 !== r.sha256) throw httpError(409, `The reference ${r.image_id} isn't the picture the card was made with. Nothing was sent.`);
    return { type: "image_url", image_url: { url: `data:${img.mime};base64,${buf.toString("base64")}` } };
  });
  return JSON.stringify(b);
}
const ORIGIN = "https://openrouter.ai";
const ADDRESS = "POST https://openrouter.ai/api/v1/images";
const MARGIN = 1.2;
const cents = (x) => Math.ceil(x * 100 - 1e-9) / 100;
const FAKE_ALL = !!process.env.NODD_FAKE_OPENROUTER && !!process.env.NODD_VIDEO_MODELS; // the smoke test only
const key = () => process.env.OPENROUTER_API_KEY;
const live = (id) => { const c = one("SELECT * FROM image_cards WHERE id=?", id); if (!c) throw httpError(404, "No such image card."); return c; };
const log = (c, line) => run("UPDATE image_cards SET log=COALESCE(log,'')||? WHERE id=?", `${now()} ${line}\n`, c.id);
const codeOf = (model, bodySha, max, count = 1) => sha256(Buffer.from(JSON.stringify(count > 1 ? [ADDRESS, model, bodySha, max.toFixed(2), count] : [ADDRESS, model, bodySha, max.toFixed(2)])));
const countOf = (c) => c.count || 1;

/** The model's parameters and prices, read from OpenRouter (free). */
async function modelInfo(id) {
  if (FAKE_ALL || process.env.NODD_FAKE_IMAGES) return { params: { aspect_ratio: { values: ["1:1", "3:2", "2:3"] }, output_format: { values: ["png", "jpeg"] }, n: { min: 1, max: 1 } },
    pricing: [{ billable: "output_image", unit: "image", cost_usd: 0.02 }, { billable: "output_image", unit: "image", cost_usd: 0.035, variant: "high_resolution" }] };
  const h = { Authorization: `Bearer ${key()}` };
  const r = await fetch(`${ORIGIN}/api/v1/images/models/${id}/endpoints`, { headers: h, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw httpError(502, `OpenRouter doesn't list ${id} as an image model (${r.status}).`);
  const j = await r.json(); const ep = (j.data?.endpoints || j.endpoints)?.[0]; // the images endpoint list is at the top level
  if (!ep) throw httpError(502, `${id} has no endpoint on OpenRouter right now.`);
  return { params: ep.supported_parameters || {}, pricing: ep.pricing || [] };
}

function view(c) {
  const cap = getSetting("video.cap_usd"), used = committed();
  const after = used + c.max_usd;
  return { ...c, body: JSON.parse(c.body), refs: refsOf(c), count: countOf(c), image_ids: c.image_ids ? JSON.parse(c.image_ids) : (c.image_id ? [c.image_id] : []), answers: c.answers ? JSON.parse(c.answers) : null, answer: c.answer ? JSON.parse(c.answer) : null, code: c.approval_code.slice(0, 12), address: ADDRESS,
    cap: c.mode === "real" && c.status === "card" ? { cap, used, after, over: cap == null || after > cap + 1e-9,
      text: cap == null ? "No spending cap set yet." : after > cap + 1e-9 ? `This card would go over your cap: $${used.toFixed(2)} + at most $${c.max_usd.toFixed(2)} = $${after.toFixed(2)}, cap $${cap.toFixed(2)}.`
        : `Cap $${cap.toFixed(2)} · $${used.toFixed(2)} already spent or held · this card at most $${c.max_usd.toFixed(2)} → at most $${after.toFixed(2)}.` } : null };
}

try { db.exec("ALTER TABLE image_cards ADD COLUMN prep TEXT"); } catch {} // JSON {conversation, row}: asked for by the picture preparer's @@MAKE
/** Told whenever a card is settled (completed, refused, unknown or withdrawn); the picture preparer listens. */
export const settledHooks = [];
const notify = (id) => { for (const f of settledHooks) { try { f(live(id)); } catch (e) { console.error(`after card ${id}:`, e.message); } } };
export const cardView = (c) => view(c);

/** A card: the exact body, its price and maximum. Text only. Nothing is sent. */
on("POST", "/api/talents/:id/image-cards", async ({ params, body }) => makeImageCard(loadTalent(params.id), body));
export async function makeImageCard(t, body, { prep = null } = {}) {
  const mode = body.mode === "test" ? "test" : "real";
  const model = String(body.model || "");
  const prompt = String(body.prompt ?? "").trim();
  if (!prompt) throw httpError(400, "The prompt is empty.");
  if (body.input_references?.length || body.refs?.length) throw httpError(400, "Image cards are text only: no reference picture is sent (except edit_of: Seedream editing its own picture).");
  // the one route to a film's own clothes being tested: Seedream editing a Seedream picture of the same talent, sent as it was returned
  let refs = [];
  if (body.edit_of) {
    const { img, buf } = readVerified(String(body.edit_of));
    if (img.talent_id !== t.id) throw httpError(400, "That picture belongs to another talent.");
    if (!(img.tool === "seedream" && img.source === "openrouter" && img.mime === "image/jpeg")) throw httpError(400, "Only a Seedream picture bought here (a JPEG, as returned) can be edited this way.");
    if (!/seedream/i.test(String(body.model || ""))) throw httpError(400, "A Seedream picture is edited by Seedream.");
    refs = [{ image_id: img.id, sha256: img.sha256, bytes: buf.length }];
  }
  const info = await modelInfo(model);
  const P = info.params;
  const req = { model, prompt, n: 1 };
  if (refs.length && P.input_references && refs.length > (P.input_references.max ?? 0)) throw httpError(400, `${model} takes no reference picture.`);
  if (body.aspect_ratio) { if (P.aspect_ratio?.values && !P.aspect_ratio.values.includes(body.aspect_ratio)) throw httpError(400, `${model} shapes: ${P.aspect_ratio.values.join(", ")}.`); req.aspect_ratio = String(body.aspect_ratio); }
  if (body.resolution) { if (P.resolution?.values && !P.resolution.values.includes(body.resolution)) throw httpError(400, `${model} resolutions: ${P.resolution.values.join(", ")}.`); req.resolution = String(body.resolution); }
  if (body.output_format) { if (P.output_format?.values && !P.output_format.values.includes(body.output_format)) throw httpError(400, `${model} formats: ${P.output_format.values.join(", ")}.`); req.output_format = String(body.output_format); }
  const outs = info.pricing.filter((p) => p.billable === "output_image" && p.unit === "image");
  if (!outs.length || info.pricing.some((p) => p.billable !== "output_image" && p.billable !== "input_image")) throw httpError(502, `I can't read ${model}'s price per picture; no card.`);
  const top = Math.max(...outs.map((p) => Number(p.cost_usd)));
  const ins = info.pricing.filter((p) => p.billable === "input_image");
  const inTop = ins.length ? Math.max(...ins.map((p) => Number(p.cost_usd))) : 0;
  const count = Math.max(1, Math.min(4, Math.floor(Number(body.count) || 1)));
  const each = top + refs.length * inTop, est = each * count;
  const basis = `${outs.map((p) => `$${Number(p.cost_usd).toFixed(3)} a picture${p.variant ? ` (${p.variant.replace(/_/g, " ")})` : ""}`).join(" or ")}; `
    + (refs.length ? `${refs.length} picture sent in at $${inTop.toFixed(3)}${ins.length ? "" : " (no input charge listed)"}. One picture out, priced at the highest, plus the input: $${each.toFixed(3)}.` : `no picture is sent in, so no input charge. One picture, priced at the highest: $${top.toFixed(3)}.`)
    + (count > 1 ? ` ${count} pictures: the model makes one a request, so this exact body is sent ${count} times, each once, in order: $${est.toFixed(3)}.` : "");
  const shown = refs.length ? { ...req, input_references: refs.map((r) => ({ type: "image_url", image_url: { url: refName(r) } })) } : req;
  const draft = { body: JSON.stringify(shown), refs: refs.length ? JSON.stringify(refs) : null };
  const text = exactText(draft);
  const bodySha = sha256(Buffer.from(text));
  const max = cents(est * MARGIN);
  const c = insert("image_cards", { id: newId("imc"), mode, status: "card", talent_id: t.id, model, body: draft.body, refs: draft.refs, count, body_sha256: bodySha, approval_code: codeOf(model, bodySha, max, count),
    estimate_usd: est, max_usd: max, price_basis: basis, created_at: now(), prep: prep ? JSON.stringify(prep) : null });
  log(c, prep ? "card made for the picture preparer (nothing sent)" : "card made (nothing sent)");
  return view(live(c.id));
}
on("GET", "/api/image-cards", () => ({ cards: all("SELECT * FROM image_cards ORDER BY created_at DESC LIMIT 40").map(view) }));
on("GET", "/api/image-cards/:id", ({ params }) => view(live(params.id)));
on("POST", "/api/image-cards/:id/withdraw", ({ params }) => {
  const c = live(params.id);
  if (!run("UPDATE image_cards SET status='withdrawn', finished_at=? WHERE id=? AND status='card'", now(), c.id).changes) throw httpError(409, "Only an unsent card can be withdrawn.");
  log(c, "withdrawn (never sent)");
  notify(c.id);
  return { ok: true };
});

/** One click, under the cap's lock: the maximum is written down as spent, then it is sent once. */
on("POST", "/api/image-cards/:id/approve", ({ params, body }) => {
  let c = live(params.id);
  if (c.status !== "card") throw httpError(409, c.status === "withdrawn" ? "This card was withdrawn; it can't be approved." : "This card was already approved. To buy again, make a new card.");
  if (String(body.code ?? "") !== c.approval_code) throw httpError(409, "That isn't the card you were shown (the code doesn't fit).");
  if (sha256(Buffer.from(exactText(c))) !== c.body_sha256 || codeOf(c.model, c.body_sha256, c.max_usd, countOf(c)) !== c.approval_code) throw httpError(409, "Something in this request changed since the card was made. Nothing was sent.");
  if (c.mode === "real" && !key()) throw httpError(400, "OPENROUTER_API_KEY isn't set in .env. Nothing was sent.");
  db.exec("BEGIN IMMEDIATE");
  try {
    c = live(c.id);
    if (c.status !== "card") throw httpError(409, "This card was already approved.");
    if (c.mode === "real") {
      const cap = getSetting("video.cap_usd"), used = committed();
      if (cap == null || used + c.max_usd > cap + 1e-9) throw httpError(409, `Over the cap ($${used.toFixed(2)} + $${c.max_usd.toFixed(2)}, cap ${cap == null ? "not set" : `$${cap.toFixed(2)}`}). Nothing was sent.`);
      const id = newId("cost");
      insert("costs", { id, at: now(), provider: "openrouter", model: c.model, purpose: `picture ${c.id} (held at the card's maximum until the real price is known)`, usd: c.max_usd });
      update("image_cards", c.id, { ledger_id: id, cost_note: "held at the card's maximum until the real price is known" });
    }
    run("UPDATE image_cards SET status='approved', approved_at=? WHERE id=? AND status='card'", now(), c.id);
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  log(c, c.mode === "real" ? `approved by click (code ${c.approval_code.slice(0, 12)}), $${c.max_usd.toFixed(2)} written down as spent` : "test approved (nothing bought)");
  return { job: jobView(enqueue("image_send", c.talent_id, { cardId: c.id })) };
});

function settle(c, usd, note) {
  if (c.mode !== "real" || !c.ledger_id) return;
  run("UPDATE costs SET usd=?, purpose=? WHERE id=?", usd, `picture ${c.id} (${note})`, c.ledger_id);
  update("image_cards", c.id, { cost_usd: usd, cost_note: note });
}
const fakeJpeg = () => execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=gray:s=48x32", "-frames:v", "1", "-f", "mjpeg", "-"]);
async function send(c) {
  if (c.mode === "test" || FAKE_ALL) return { status: 200, text: JSON.stringify({ created: 1, data: [{ b64_json: fakeJpeg().toString("base64"), media_type: "image/jpeg" }], usage: { cost: c.mode === "test" ? null : 0.02 } }) };
  const text = exactText(c);
  if (sha256(Buffer.from(text)) !== c.body_sha256) throw new Error("the exact body changed since approval"); // checked at the click too
  const r = await fetch(`${ORIGIN}/api/v1/images`, { method: "POST", headers: { Authorization: `Bearer ${key()}`, "Content-Type": "application/json" }, body: text, signal: AbortSignal.timeout(300000) });
  return { status: r.status, text: await r.text() };
}
registerHandler("image_send", async (payload, job) => {
  try { return await sendCard(payload, job); } finally { notify(payload.cardId); }
});
async function sendCard({ cardId }, job) {
  let c = live(cardId);
  const n = countOf(c);
  const done = () => (c.image_ids ? JSON.parse(c.image_ids) : []);
  const answers = () => (c.answers ? JSON.parse(c.answers) : []);
  const unknown = (why) => { update("image_cards", c.id, { status: "unknown", error: `${why} Counted as bought (held at the card's maximum); not sent again.${done().length ? ` Saved before that: ${done().join(", ")}.` : ""}`, finished_at: now() }); log(c, `unknown: ${why}`); return { status: "unknown" }; };
  if (c.status === "sending") return unknown("The server stopped while sending; I can't tell whether a picture was made.");
  if (c.status !== "approved") return { status: c.status, note: "not sent again" };
  update("image_cards", c.id, { status: "sending", sent_at: now(), sent_count: 0 }); // recorded before anything leaves
  for (let k = 0; k < n; k++) {
    c = live(c.id);
    update("image_cards", c.id, { sent_count: k + 1 }); // each request counted before it leaves
    setLive(job.id, n > 1 ? `sending ${k + 1} of ${n} (each once)` : "sending (once)");
    log(c, `${c.mode === "real" ? "sending to OpenRouter" : "sending to the test transport"} (request ${k + 1} of ${n}, once)`);
    let res;
    try { res = await send(c); } catch (e) { return unknown(`No clear answer to request ${k + 1} of ${n} (${e.name === "TimeoutError" ? "timed out" : e.message}).`); }
    let j = null; try { j = JSON.parse(res.text); } catch {}
    if (res.status >= 400 && res.status < 500) {
      const msg = j?.error?.message || res.text.slice(0, 500);
      log(c, `request ${k + 1} refused ${res.status}`);
      if (!done().length) { // nothing made: not billed; the rest is not sent
        update("image_cards", c.id, { status: "refused", error: `Refused (${res.status}): ${msg}${n > 1 && k + 1 < n ? ` The other ${n - k - 1} requests were not sent.` : ""}`, finished_at: now() });
        settle(c, 0, `refused with ${res.status}: not billed`);
        return { status: "refused" };
      }
      update("image_cards", c.id, { error: `Request ${k + 1} of ${n} refused (${res.status}): ${msg}. The rest were not sent.` });
      break;
    }
    const item = j?.data?.[0];
    if (res.status !== 200 || !item?.b64_json) return unknown(`OpenRouter answered request ${k + 1} of ${n} with ${res.status} and no picture: ${res.text.slice(0, 300)}`);
    const buf = Buffer.from(item.b64_json, "base64"); // the bytes exactly as returned
    const answer = { created: j.created, media_type: item.media_type || null, bytes: buf.length, sha256: sha256(buf), usage: j.usage || null, pictures_returned: j.data.length };
    let img;
    try {
      const refs = refsOf(c);
      img = storeImage(buf, { talent_id: c.talent_id, source: "openrouter", tool: "seedream", kind: "sheet", prompt: JSON.parse(c.body).prompt, job_id: job.id,
        ...(refs.length ? { parent_id: refs[0].image_id, refs: JSON.stringify(refs.map((r) => r.image_id)) } : {}),
        note: `Made by ${c.model} ${refs.length ? `editing its own picture ${refs[0].image_id}` : "from text alone"} (card ${c.id}${n > 1 ? `, picture ${k + 1} of ${n}` : ""}); saved byte for byte as returned (sha256 ${answer.sha256}), never cropped, resized or re-encoded.` });
    } catch (e) { update("image_cards", c.id, { answers: JSON.stringify([...answers(), answer]) }); c = live(c.id); return unknown(`A picture came back but couldn't be saved: ${e.message}.`); }
    if (img.sha256 !== answer.sha256) throw new Error("the saved picture isn't the returned bytes");
    const ids = [...done(), img.id], ans = [...answers(), answer];
    update("image_cards", c.id, { image_id: ids[0], image_ids: JSON.stringify(ids), answers: JSON.stringify(ans), answer: JSON.stringify(ans[0]) });
    logEvent(c.talent_id, "image.bought", { card: c.id, image: img.id, model: c.model, sha256: answer.sha256 });
    log(c, `picture ${img.id} saved (${buf.length} bytes, ${answer.media_type}), price ${typeof answer.usage?.cost === "number" ? `$${answer.usage.cost}` : "not given"}`);
  }
  c = live(c.id);
  update("image_cards", c.id, { status: "completed", finished_at: now() });
  c = live(c.id);
  const costs = answers().map((a) => a.usage?.cost);
  if (costs.length && costs.every((x) => typeof x === "number")) settle(c, Math.round(costs.reduce((a, b) => a + b, 0) * 1e6) / 1e6, costs.length > 1 ? `OpenRouter's prices in the answers (${costs.map((x) => `$${x}`).join(" + ")})` : "OpenRouter's price in the answer");
  else if (c.mode === "real") update("image_cards", c.id, { cost_note: "a price missing from an answer: held at the card's maximum until settled" });
  return { status: "completed", images: done() };
}
