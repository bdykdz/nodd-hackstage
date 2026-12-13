// The director (docs/craft/director.md): a treatment and pictures become one or more requests to a video model.
// Its system prompt is the user's, exactly (server/prompts.js). Its craft notes are in docs/craft/director-notes,
// opened by title with @@READ, never pasted into its instructions. Nothing is bought here: the hand-over becomes
// cards, and only the user's click on a card buys anything (server/clips.js).
import { all, insert, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { converse, craftNoteByTitle, craftNotes, imageBlock } from "./claude.js";
import { httpError, readVerified } from "./media.js";
import { today } from "./dates.js";
import { musicForDirector, musicIssues } from "./music.js";
import { SECTIONS, assertPictureAllowed, loadTalent } from "./talents.js";
import { DIRECTOR_SYSTEM } from "./prompts.js";
import { assertCanCreate, briefView, latestBrief, talentsOf } from "./activations.js";
import { addMessage, apiMessages, convView, messagesOf, newConversation, touch } from "./craft.js";
import { DEFAULTS, OFFERED, providerOf, clipView, dryBuild, faceProblems, jpegFor, limits, makeCard, models, priceOf } from "./clips.js";
import { paceText, talentPace } from "./pace.js";

const NOTES_DIR = "docs/craft/director-notes";
const MAX_REPLIES = 16;
const DEFAULT_MODEL = "bytedance/seedance-2.5";
const live = (table, id) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, "Not found."); return r; };

// ---------- per-film settings and pictures (on the activation) ----------
/** The owner's settings for this film. Empty means "the default" (9:16, 720p, sound on, no seed), or for seconds "the director decides". */
export function filmOf(a) {
  const f = JSON.parse(a.film || "{}");
  return { model: f.model || DEFAULT_MODEL, seconds: f.seconds ?? null, aspect_ratio: f.aspect_ratio ?? null, resolution: f.resolution ?? null,
    sound: f.sound ?? null, seed: f.seed ?? null, missing: f.missing || [] };
}
on("PUT", "/api/activations/:id/film", async ({ params, body }) => {
  const a = live("activations", params.id);
  const f = filmOf(a);
  const m = (await models()).find((x) => x.id === (body.model ?? f.model));
  if (!m) throw httpError(400, `Choose one of: ${OFFERED.join(", ")}.`);
  const L = limits(m);
  const blank = (v) => v === "" || v == null;
  const next = { model: m.id,
    seconds: blank(body.seconds) ? null : Number(body.seconds), aspect_ratio: blank(body.aspect_ratio) ? null : String(body.aspect_ratio),
    resolution: blank(body.resolution) ? null : String(body.resolution), sound: blank(body.sound) ? null : body.sound === true || body.sound === "true",
    seed: blank(body.seed) ? null : Number(body.seed),
    missing: (Array.isArray(body.missing) ? body.missing : String(body.missing ?? f.missing.join("\n")).split("\n")).map((x) => String(x)).filter((x) => x.trim()) };
  if (next.seconds != null && !L.durations.includes(next.seconds)) throw httpError(400, `${m.id} makes ${L.durations[0]}–${L.durations.at(-1)} s.`);
  if (next.aspect_ratio && !L.aspect_ratios.includes(next.aspect_ratio)) throw httpError(400, `${m.id} shapes: ${L.aspect_ratios.join(", ")}.`);
  if (next.resolution && !L.resolutions.includes(next.resolution)) throw httpError(400, `${m.id} resolutions: ${L.resolutions.join(", ")}.`);
  if (next.sound === false && L.sound === "always") throw httpError(400, `${m.id} always makes sound.`);
  if (next.seed != null && (!Number.isInteger(next.seed) || !L.seed)) throw httpError(400, L.seed ? "The seed is a whole number." : `${m.id} takes no seed.`);
  update("activations", a.id, { film: JSON.stringify(next), updated_at: now() });
  return filmOf(live("activations", a.id));
});
/** A conversation's pictures: a film's (on its activation), or the ones given with a single card. */
const picsOf = (conv) => { const ex = JSON.parse(conv.extra || "{}"); return ex.card ? ex.card.pictures : filmPictures(conv.activation_id); };
const filmPictures = (activationId) => all("SELECT * FROM film_pictures WHERE activation_id=? AND deleted_at IS NULL ORDER BY sort, created_at", activationId);
function assertPictureName(activationId, name, except) {
  if (!name) throw httpError(400, "A film picture needs a name; the director uses it to list pictures.");
  if (/[,\n]/.test(name)) throw httpError(400, "A picture's name can't contain a comma or a line break (the director lists names separated by commas).");
  if (filmPictures(activationId).some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase())) throw httpError(409, `There is already a picture called “${name}”.`);
}
on("POST", "/api/activations/:id/film/pictures", ({ params, body }) => addFilmPicture(live("activations", params.id), body));
/** A picture chosen for the film (by the user, from a talent's pictures or from the picture preparer's versions). */
export function addFilmPicture(a, body) {
  const img = live("images", String(body.image_id));
  if (!talentsOf(a.id).some((t) => t.id === img.talent_id)) throw httpError(400, "Only pictures of this activation's talents can be chosen for now.");
  const name = String(body.name ?? "").trim();
  assertPictureName(a.id, name);
  readVerified(img);
  const sort = (one("SELECT MAX(sort) s FROM film_pictures WHERE activation_id=?", a.id).s ?? 0) + 1;
  if (body.avatar) run("UPDATE film_pictures SET avatar=0 WHERE activation_id=?", a.id);
  return insert("film_pictures", { id: newId("fpic"), activation_id: a.id, image_id: img.id, name, note: String(body.note ?? "").trim() || null,
    avatar: body.avatar ? 1 : 0, stand_in: body.stand_in ? 1 : 0, sort, created_at: now(), prep_id: body.prep_id || null });
}
on("PATCH", "/api/film/pictures/:id", ({ params, body }) => {
  const p = live("film_pictures", params.id);
  const f = {};
  if ("name" in body) { f.name = String(body.name ?? "").trim(); assertPictureName(p.activation_id, f.name, p.id); }
  if ("note" in body) f.note = String(body.note ?? "").trim() || null;
  if ("stand_in" in body) f.stand_in = body.stand_in ? 1 : 0;
  if ("avatar" in body) { if (body.avatar) run("UPDATE film_pictures SET avatar=0 WHERE activation_id=?", p.activation_id); f.avatar = body.avatar ? 1 : 0; }
  if ("sort" in body) f.sort = Number(body.sort);
  update("film_pictures", p.id, f);
  return live("film_pictures", p.id);
});
on("DELETE", "/api/film/pictures/:id", ({ params }) => {
  const p = live("film_pictures", params.id);
  update("film_pictures", p.id, { deleted_at: now() }); // kept; earlier requests still name it
  return { ok: true };
});

// ---------- the opening message ----------
const titleOf = (text) => (String(text).split("\n").find((l) => l.trim()) || "").replace(/^[\s#*_]+|[\s#*_]+$/g, "");
export function talentForDirector(t) {
  const L = [`${t.name || "(unnamed)"}${t.handle ? ` (${t.handle})` : ""}: ${t.kind || "kind not set"}${t.category ? `, ${t.category}` : ""}.`];
  if (t.origin === "synthetic") L.push(`An invented person, not a real human being.${t.invented_note ? ` ${t.invented_note}` : ""}`);
  if (t.origin === "real") L.push("A real person, filmed with written consent.");
  if (t.life) L.push(`\n${t.life}`);
  const lines = all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL AND status IN ('confirmed','proposed') ORDER BY created_at", t.id);
  for (const [status, head] of [["confirmed", "Their DNA:"], ["proposed", "Their DNA, proposed and not yet confirmed by the owner:"]]) {
    const st = lines.filter((l) => l.status === status);
    if (!st.length) continue;
    L.push(`\n${head}`);
    for (const [k, label] of Object.entries(SECTIONS)) {
      const ls = st.filter((l) => l.section === k);
      if (ls.length) L.push(`${label}:\n${ls.map((l) => `- ${l.text}`).join("\n")}`);
    }
  }
  return L.join("\n");
}
/** The video model's facts, plain: seconds, shapes, resolutions, picture limit, sound, price a second. */
// A production fact (docs/craft/director-notes/time.md and spoken-romanian.md), measured on the voice test of 2026-12-12.
export const LINES_FACT = `HOW THE SPOKEN LINES ARE MADE: no voice file goes with the request. The video model speaks the lines you write, in a voice of its own; afterwards each line is replaced, one by one, with the talent's own reading in their voice (ElevenLabs v4), laid on their mouth: it starts where the mouth opens and has to end where the mouth closes, and it can be sped up only a little. A natural reading in Romanian runs about 5.3 to 5.5 syllables a second (Tudor's voice: "Mai e o horă." about 0.9 s; "Mereu mai e o horă." about 1.3 s). In the last film the model gave each line only about two thirds to three quarters of that time, and the readings didn't fit his mouth. So give each line clearly more time than a natural reading of it takes, with a clear pause between lines, and in TIME say how long each line lasts.`;
function modelFacts(m, shape) {
  const L = limits(m);
  const ar = L.aspect_ratios.includes(shape) ? shape : L.aspect_ratios[0];
  const per = L.resolutions.map((r) => { try { return `${r} ${ar}: $${priceOf(m, { resolution: r, aspect_ratio: ar, duration: 1, sound: true }).usd.toFixed(4)}`; } catch { return null; } }).filter(Boolean);
  return [`THE VIDEO MODEL: ${m.id}`,
    `- Seconds: ${L.durations[0]} to ${L.durations.at(-1)}, whole seconds, in one request.`,
    `- Shapes: ${L.aspect_ratios.join(", ")}.`,
    `- Resolutions: ${L.resolutions.join(", ")}.`,
    `- Pictures: up to ${L.refLimit} reference pictures.`,
    `- Sound: ${L.sound === "choice" ? "on or off" : L.sound === "always" ? "always on" : "none"}.`,
    `- Price a second${L.sound === "choice" ? ", with sound" : ""}: ${per.join("; ")}.`].join("\n");
}
/** The note's text as saved in docs/craft/director-notes (without its title line), refused if it isn't the doc's own. */
function shapeNote() {
  const n = craftNoteByTitle("A shape that has worked", NOTES_DIR);
  const body = n ? n.text.split("\n").slice(1).join("\n").trim() : "";
  if (!body.startsWith("Write in this shape unless the film clearly needs another")) throw httpError(500, "The note “A shape that has worked” isn't the version in docs/craft/director.md.");
  return body;
}
async function openingMessage(a, t, film, m) {
  const b = briefView(latestBrief(a.id));
  const talents = talentsOf(a.id);
  const pics = filmPictures(a.id);
  const blocks = [{ type: "text", text: `Today's date is ${today()}.` }];
  // 1. The treatment, verbatim, under its title.
  blocks.push({ type: "text", text: `THE TREATMENT: ${titleOf(t.text)}\n\n${t.text}` });
  // 2. The client's required words.
  blocks.push({ type: "text", text: `REQUIRED, exactly as the client wrote them:\n${b.required.length ? b.required.map((x) => `- ${x}`).join("\n") : "(none)"}` });
  // 3. The cast talent.
  talents.forEach((x, i) => blocks.push({ type: "text", text: `${talents.length > 1 ? `THE TALENT, ${i + 1} OF ${talents.length}` : "THE TALENT"}:\n${talentForDirector(x)}` }));
  // 4. Each picture, as an image, with its name and what the preparer says it is for.
  if (pics.length) blocks.push({ type: "text", text: "THE PICTURES:" });
  for (const p of pics) {
    const img = live("images", p.image_id);
    const owner = img.talent_id ? loadTalent(img.talent_id) : null;
    if (owner) assertPictureAllowed(owner, "anthropic");
    const { buf } = readVerified(img);
    const marks = [p.avatar ? `the talent's avatar for this film${owner ? ` (${owner.name})` : ""}` : null, p.stand_in ? "a stand-in, not the client's product" : null].filter(Boolean);
    blocks.push({ type: "text", text: `Picture “${p.name}”${marks.length ? `: ${marks.join("; ")}` : ""}.\nWhat the preparer says it is for: ${p.note || "(nothing)"}` });
    blocks.push({ ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: owner?.id } });
  }
  if (!pics.length) blocks.push({ type: "text", text: "THE PICTURES: none." });
  // What the picture preparer added for the director, with the pictures chosen from its work (docs/craft/pictures.md).
  for (const id of [...new Set(pics.map((p) => p.prep_id).filter(Boolean))]) {
    const notes = JSON.parse(one("SELECT extra FROM conversations WHERE id=?", id)?.extra || "{}").package?.notes;
    if (notes && String(notes).trim()) blocks.push({ type: "text", text: `WHAT THE PICTURE PREPARER ADDS:\n${typeof notes === "string" ? notes : JSON.stringify(notes, null, 2)}` });
  }
  // 5. What was wanted and doesn't exist.
  blocks.push({ type: "text", text: `WANTED AND DOESN'T EXIST:\n${film.missing.length ? film.missing.map((x) => `- ${x}`).join("\n") : "(nothing listed)"}` });
  // 6. The video model's facts.
  blocks.push({ type: "text", text: LINES_FACT });
  if (talents.length) blocks.push({ type: "text", text: `THE TALENT'S OWN READING VOICE, MEASURED:\n${talents.map((x) => paceText(x, talentPace(x.id))).join("\n")}` });
  blocks.push({ type: "text", text: modelFacts(m, film.aspect_ratio || DEFAULTS.aspect_ratio) });
  // The user's addition: the note "A shape that has worked", in full, right after the model's facts (it stays openable too).
  blocks.push({ type: "text", text: `THE SHAPE TO WRITE IN\n\n${shapeNote()}` });
  // 7. The craft notes it may open.
  blocks.push({ type: "text", text: `The craft notes you can open with @@READ:\n${craftNotes(NOTES_DIR).map((n) => `- ${n.title}`).join("\n")}` });
  // What the owner has fixed, as facts.
  const fixed = [];
  const len = film.seconds ?? b.length_s;
  if (len != null) fixed.push(`The owner has fixed the length: ${len} seconds.`);
  if (film.aspect_ratio) fixed.push(`The owner has fixed the shape: ${film.aspect_ratio}.`);
  if (film.resolution) fixed.push(`For this film the owner has set the resolution: ${film.resolution}.`);
  if (film.sound != null) fixed.push(`For this film the owner has set the sound: ${film.sound ? "on" : "off"}.`);
  fixed.push(musicForDirector(a.id));
  if (fixed.length) blocks.push({ type: "text", text: fixed.join("\n") });
  return blocks;
}

on("POST", "/api/activations/:id/director", async ({ params, body }) => startDirector(live("activations", params.id), live("treatments", String(body.treatment_id))));
/** The director, for a treatment. Also the producer's step. */
export async function startDirector(a, t) {
  assertCanCreate(a.id);
  if (t.activation_id !== a.id) throw httpError(400, "That treatment belongs to another activation.");
  const film = filmOf(a);
  const m = (await models()).find((x) => x.id === film.model);
  if (!m) throw httpError(502, `${film.model} isn't in OpenRouter's model list right now.`);
  const content = await openingMessage(a, t, film, m);
  const conv = newConversation({ activation_id: a.id, kind: "director", brief_id: t.brief_id, system: DIRECTOR_SYSTEM,
    extra: { treatment_id: t.id, treatment_version: t.version, model: m.id, film } });
  addMessage(conv.id, "user", content);
  return { conversation: conv.id, job: jobView(enqueue("director", null, { conversationId: conv.id, fromSeq: 0 }, a.id)) };
}
/** What the director would be given, without calling it (pictures shown as their names). */
on("GET", "/api/activations/:id/director/preview", async ({ params, query }) => {
  const a = live("activations", params.id);
  const t = live("treatments", String(query.treatment_id));
  if (t.activation_id !== a.id) throw httpError(400, "That treatment belongs to another activation.");
  const film = filmOf(a);
  const m = (await models()).find((x) => x.id === film.model);
  if (!m) throw httpError(502, `${film.model} isn't in OpenRouter's model list right now.`);
  const blocks = await openingMessage(a, t, film, m);
  return { text: blocks.map((x) => (x.type === "text" ? x.text : `[picture ${x._ref?.image}]`)).join("\n\n") };
});
on("POST", "/api/director/:id/reply", ({ params, body }) => {
  const c = live("conversations", params.id);
  if (c.kind !== "director") throw httpError(400, "Not a director conversation.");
  if (!["questions", "unfinished"].includes(c.status)) throw httpError(409, c.status === "running" ? "It's still working." : "This conversation has finished.");
  const text = String(body.text ?? "");
  if (!text.trim()) throw httpError(400, "Write an answer first.");
  const seq = addMessage(c.id, "user", text, { note: "user" });
  touch(c.id, "running");
  return { job: jobView(enqueue("director", null, { conversationId: c.id, fromSeq: seq }, c.activation_id)) };
});

// ---------- reading its replies ----------
const MOVE = /^[ \t*`]*@@(SHOOT|SEE|READ|QUESTIONS|FILM)\b/;
/** Each move runs to the next move. */
export function parseMoves(text) {
  const ls = String(text || "").split("\n");
  const moves = [];
  ls.forEach((l, i) => { const m = l.match(MOVE); if (m) moves.push({ kind: m[1], line: i, head: l.slice(m[0].length) }); });
  return moves.map((mv, k) => ({ kind: mv.kind, head: mv.head.replace(/[*`]+\s*$/, "").trim(), body: ls.slice(mv.line + 1, k + 1 < moves.length ? moves[k + 1].line : ls.length) }));
}
const SETTING = /^[ \t]*[*`-]*[ \t]*(seconds|shape|resolution|sound|pictures)[ \t]*[*`]*[ \t]*:[ \t]*(.*?)[ \t*`]*$/i;
const cleanName = (s) => String(s).trim().replace(/^[“"'`*]+|[”"'`*.]+$/g, "").trim();
/** @@SHOOT: setting lines until the first line that isn't one; the rest is the prompt, verbatim. */
export function parseShoot(mv) {
  const name = cleanName(mv.head.split(/\s+/).join(" "));
  const body = [...mv.body];
  while (body.length && !body[0].trim()) body.shift();
  const settings = {}, raw = {};
  let i = 0;
  for (; i < body.length; i++) {
    const s = body[i].match(SETTING);
    if (!s) break;
    const k = s[1].toLowerCase(), v = s[2].trim();
    raw[k] = v;
    if (k === "seconds") settings.seconds = /^\d+$/.test(v) ? Number(v) : v;
    else if (k === "sound") settings.sound = /^(on|true|yes)$/i.test(v) ? true : /^(off|false|no|none)$/i.test(v) ? false : v;
    else if (k === "pictures") settings.pictures = v.split(",").map(cleanName).filter(Boolean);
    else if (k === "shape") settings.shape = v;
    else settings.resolution = v;
  }
  const rest = body.slice(i);
  while (rest.length && !rest[0].trim()) rest.shift();
  return { name, settings, raw, prompt: rest.join("\n").replace(/\s+$/, "") };
}
function parseFilmJSON(head, body) {
  const text = [head, ...body].join("\n");
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("there is no JSON after it");
  return JSON.parse(text.slice(a, b + 1));
}

/** The requests as they stand: the latest @@SHOOT of each name. */
const currentShots = (convId) => {
  const by = new Map();
  for (const s of all("SELECT * FROM shots WHERE conversation_id=? ORDER BY seq, created_at", convId)) by.set(s.name.toLowerCase(), { ...s, settings: JSON.parse(s.settings), pictures: JSON.parse(s.pictures) });
  return by;
};
/** What a request will be: its settings, or else the owner's for this film, or else the defaults. */
function resolve(shot, film, pics) {
  const s = shot.settings;
  const byName = new Map(pics.map((p) => [p.name.toLowerCase(), p]));
  const names = s.pictures || [];
  return {
    unknown: names.filter((n) => !byName.has(n.toLowerCase())),
    spec: { prompt: shot.prompt, duration: s.seconds ?? null, resolution: s.resolution || film.resolution || DEFAULTS.resolution, aspect_ratio: s.shape || film.aspect_ratio || DEFAULTS.aspect_ratio,
      sound: typeof s.sound === "boolean" ? s.sound : film.sound ?? DEFAULTS.sound, seed: film.seed,
      pictures: names.filter((n) => byName.has(n.toLowerCase())).map((n) => ({ image_id: byName.get(n.toLowerCase()).image_id, name: byName.get(n.toLowerCase()).name })) },
  };
}
/** Which parts of the note "A shape that has worked" a Seedance prompt doesn't have (told once, as a note; never required). */
export function shapeMissing(prompt, { seconds = 0, pictures = 0 } = {}) {
  const p = String(prompt || "");
  const paras = p.split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
  const HEADS = /^(THE PICTURES?|WHAT HAPPENS|TIME|SOUND|NEVER)\b/;
  const head = (re) => new RegExp(`^[ \\t]*${re}\\b`, "m").test(p);
  const miss = [];
  if (!paras.length || HEADS.test(paras[0])) miss.push("the opening paragraph (what kind of film, its length, its tone)");
  if (!/Framing(,| and) movement( and cuts)? are yours/i.test(p)) miss.push("“Framing and movement are yours” (or “Framing, movement and cuts are yours…”)");
  if (pictures && !head("THE PICTURES?")) miss.push("THE PICTURES");
  if (!head("WHAT HAPPENS")) miss.push("WHAT HAPPENS");
  if (seconds > 8 && !head("TIME")) miss.push("TIME (the film is longer than 8 seconds)");
  if (!head("SOUND")) miss.push("SOUND");
  if (!head("NEVER") && !/\bnever\b|^no\b/i.test(paras.at(-1) || "")) miss.push("the last paragraph: what must never happen");
  return miss;
}
const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
/** Builds every request dry and prices it; returns the prices and anything real the director should know. */
export async function dryRun(conv, filmJSON) {
  const ex = JSON.parse(conv.extra || "{}");
  const card = ex.card || null;
  const a = card ? null : live("activations", conv.activation_id);
  const film = card ? card.fixed : ex.film || filmOf(a);
  const pics = picsOf(conv);
  const shots = currentShots(conv.id);
  const order = (Array.isArray(filmJSON?.order) && filmJSON.order.length ? filmJSON.order.map(cleanName) : [...shots.values()].map((s) => s.name));
  const issues = [], priced = [], requests = [];
  for (const n of order) {
    const shot = shots.get(n.toLowerCase());
    if (!shot) { issues.push(`"order" names “${n}”, but no @@SHOOT has that name.`); continue; }
    const { unknown, spec } = resolve(shot, film, pics);
    if (card) { // the owner fixed these for the card
      spec.duration ??= card.fixed.seconds; spec.resolution = card.fixed.resolution; spec.aspect_ratio = card.fixed.aspect_ratio; spec.sound = card.fixed.sound; spec.seed = card.fixed.seed;
    }
    const probs = [];
    if (card) for (const [k, v, mine] of [["shape", shot.settings.shape, card.fixed.aspect_ratio], ["resolution", shot.settings.resolution, card.fixed.resolution], ["sound", shot.settings.sound, card.fixed.sound]])
      if (v != null && v !== mine) issues.push(`In @@SHOOT ${shot.name}: the owner fixed the ${k} at ${typeof mine === "boolean" ? (mine ? "on" : "off") : mine}, and this says ${typeof v === "boolean" ? (v ? "on" : "off") : v}; the card keeps the owner's.`);
    if (unknown.length) probs.push(`no picture is called ${unknown.map((x) => `“${x}”`).join(", ")} (the pictures are ${pics.map((p) => `“${p.name}”`).join(", ") || "none"})`);
    if (typeof shot.settings.seconds === "string") probs.push(`“seconds: ${shot.settings.seconds}” isn't a whole number`);
    if (typeof shot.settings.sound === "string") probs.push(`“sound: ${shot.settings.sound}” should be on or off`);
    if (film.aspect_ratio && spec.aspect_ratio !== film.aspect_ratio) probs.push(`the owner fixed the shape at ${film.aspect_ratio}, and this says ${spec.aspect_ratio}`);
    for (const p of spec.pictures) { try { await jpegFor(p.image_id, providerOf(ex.model)); } catch (e) { probs.push(`picture “${p.name}” can't be sent: ${e.message}`); } }
    probs.push(...faceProblems(ex.model, spec.pictures, pics.filter((p) => p.avatar).map((p) => p.image_id)));
    const d = await dryBuild(ex.model, { ...spec, duration: typeof spec.duration === "number" ? spec.duration : null });
    probs.push(...d.problems);
    requests.push({ name: shot.name, seq: shot.seq, spec, problems: probs, price: d.price });
    if (d.price) priced.push(`${shot.name}: ${spec.duration} s, ${spec.resolution}, ${spec.aspect_ratio}, sound ${spec.sound ? "on" : "off"}, ${spec.pictures.length} picture${spec.pictures.length === 1 ? "" : "s"}${spec.pictures.length ? ` (${spec.pictures.map((p) => p.name).join(", ")})` : ""}: about $${d.price.usd.toFixed(2)}`);
    for (const p of probs) issues.push(`In @@SHOOT ${shot.name}: ${p}.`);
    const words = String(spec.prompt || "").split(/\s+/).filter(Boolean).length;
    if (words > 900) issues.push(`The prompt for ${shot.name} is ${words} words; the note says past about 900, cut.`);
    if (/seedance/i.test(ex.model || "")) {
      const miss = shapeMissing(spec.prompt, { seconds: spec.duration || 0, pictures: spec.pictures.length });
      if (miss.length) issues.push(`The prompt for ${shot.name} doesn't have these parts of “A shape that has worked”: ${miss.join("; ")}.`);
    }
  }
  if (card) {
    const total = requests.reduce((s, r) => s + (typeof r.spec.duration === "number" ? r.spec.duration : 0), 0);
    if (requests.length !== 1) issues.push(`This is one card: one request. There are ${requests.length}.`);
    else if (total !== card.fixed.seconds) issues.push(`The owner fixed the length at ${card.fixed.seconds} seconds; the request says ${total}.`);
    return { requests, issues, priced, film };
  }
  const b = briefView(latestBrief(a.id));
  const len = film.seconds ?? b.length_s;
  const total = requests.reduce((s, r) => s + (typeof r.spec.duration === "number" ? r.spec.duration : 0), 0);
  if (len != null && requests.length && total !== len) issues.push(`The owner fixed the length at ${len} seconds; the requests add up to ${total}.`);
  const prompts = requests.map((r) => squash(r.spec.prompt));
  for (const line of Array.isArray(filmJSON?.script) ? filmJSON.script : []) {
    const l = squash(line?.line);
    if (l && !prompts.some((p) => p.includes(l))) issues.push(`The script line “${line.line}”${line.who ? ` (${line.who})` : ""} is in no prompt word for word.`);
  }
  for (const r of b.required) if (!prompts.some((p) => p.includes(squash(r)))) issues.push(`The required wording “${r}” is in no prompt.`);
  issues.push(...musicIssues(a.id, requests));
  return { requests, issues, priced, film };
}

// ---------- the loop ----------
registerHandler("director", async (payload, job) => {
  try { return await direct(payload, job); }
  catch (e) { touch(payload.conversationId, "failed"); throw e; }
});
async function direct({ conversationId, fromSeq = 0 }, job) {
  const conv = live("conversations", conversationId);
  const ctx = { jobId: job.id, activationId: conv.activation_id, conversationId: conv.id };
  let usd = 0;
  touch(conv.id, "running");
  for (;;) {
    const msgs = messagesOf(conv.id);
    const last = msgs.at(-1);
    const replies = msgs.filter((m) => m.role === "assistant").length;
    if (last.role === "user") {
      if (replies >= MAX_REPLIES) { touch(conv.id, "unfinished"); return { unfinished: true, usd }; }
      setLive(job.id, `director, reply ${replies + 1}`);
      const r = await converse({ system: DIRECTOR_SYSTEM, messages: apiMessages(conv.id), purpose: "director", ...ctx, effort: "high" });
      usd += r.usd;
      addMessage(conv.id, "assistant", r.msg.content, { text: r.text, marker: parseMoves(r.text).map((x) => x.kind).join(" ") || "?" });
      continue;
    }
    // The last message is the director's: act on its moves.
    const moves = parseMoves(last.text);
    const pics = picsOf(conv);
    const card = JSON.parse(conv.extra || "{}").card || null;
    const answer = [], see = [];
    let film = null, filmError = null;
    for (const mv of moves) {
      if (mv.kind === "SHOOT") {
        const s = parseShoot(mv);
        if (!s.name) { answer.push("A @@SHOOT needs a short name on its line."); continue; }
        run("INSERT OR IGNORE INTO shots(id,conversation_id,seq,name,settings,pictures,prompt,raw,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
          newId("shot"), conv.id, last.seq, s.name, JSON.stringify(s.settings), JSON.stringify(s.settings.pictures || []), s.prompt, [`@@SHOOT ${mv.head}`, ...mv.body].join("\n"), now());
        const unknown = (s.settings.pictures || []).filter((n) => !pics.some((p) => p.name.toLowerCase() === n.toLowerCase()));
        if (unknown.length) answer.push(`In @@SHOOT ${s.name}: there's no picture called ${unknown.map((x) => `“${x}”`).join(", ")}. The pictures are: ${pics.map((p) => `“${p.name}”`).join(", ") || "none"}.`);
        if (s.settings.seconds == null && !card) answer.push(`@@SHOOT ${s.name} has no seconds. How many? They set the price, so I won't choose.`);
        if (!s.prompt.trim()) answer.push(`@@SHOOT ${s.name} has no prompt after its settings.`);
      } else if (mv.kind === "SEE") {
        const names = [mv.head, ...mv.body].join(",").split(",").map(cleanName).filter(Boolean);
        for (const n of names) {
          const p = pics.find((x) => x.name.toLowerCase() === n.toLowerCase());
          if (!p) { answer.push(`There's no picture called “${n}”.`); continue; }
          const img = live("images", p.image_id);
          const owner = img.talent_id ? loadTalent(img.talent_id) : null;
          if (owner) assertPictureAllowed(owner, "anthropic");
          const { buf } = readVerified(img);
          see.push({ type: "text", text: `Picture “${p.name}”:` }, { ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: owner?.id } });
        }
      } else if (mv.kind === "READ") {
        const n = craftNoteByTitle([mv.head, ...mv.body].join("\n"), NOTES_DIR);
        answer.push(n ? n.text : `There's no note called “${mv.head}”. The notes are:\n${craftNotes(NOTES_DIR).map((x) => `- ${x.title}`).join("\n")}`);
      } else if (mv.kind === "FILM") {
        try { film = parseFilmJSON(mv.head, mv.body); } catch (e) { filmError = e.message; }
      }
    }
    if (moves.some((x) => x.kind === "QUESTIONS")) { touch(conv.id, "questions"); return { questions: true, usd }; }
    if (film) {
      const ex = JSON.parse(one("SELECT extra FROM conversations WHERE id=?", conv.id).extra || "{}");
      setLive(job.id, "building the requests dry and pricing them");
      const dry = await dryRun(conv, film);
      if (dry.issues.length && !ex.told) {
        // Told once, in one message; if it then hands over as it stands, that is accepted.
        const msg = [
          "I built your requests dry and priced them:", ...dry.priced.map((x) => `- ${x}`), "",
          "What you should know:", ...dry.issues.map((x) => `- ${x}`), "",
          "Change what you want and end with @@FILM again, or hand it over as it stands with @@FILM.",
        ].join("\n");
        update("conversations", conv.id, { extra: JSON.stringify({ ...ex, told: { seq: last.seq + 1, issues: dry.issues } }) });
        addMessage(conv.id, "user", msg, { note: "issues" });
        continue;
      }
      if (card) { const cards = await handOverCard(conv, last, dry); touch(conv.id, "done"); return { cards, usd }; }
      const filmId = await handOver(conv, last, film, dry);
      touch(conv.id, "done");
      return { film: filmId, usd };
    }
    let reply = [filmError ? `The JSON after @@FILM didn't read (${filmError}). Send @@FILM again with the JSON.` : null, ...answer].filter(Boolean).join("\n\n");
    if (!moves.length) reply = "End with one or more of the moves (@@SHOOT, @@SEE, @@READ, @@QUESTIONS, @@FILM), each starting on a line of its own.";
    else if (!reply && !see.length) reply = `Noted: ${moves.filter((x) => x.kind === "SHOOT").map((x) => parseShoot(x).name).join(", ")}. End with @@FILM when you're done.`;
    if (replies >= MAX_REPLIES) { touch(conv.id, "unfinished"); return { unfinished: true, usd }; }
    if (replies === MAX_REPLIES - 1) reply = `${reply ? `${reply}\n\n` : ""}That was your fifteenth reply; the next is the last one here. Please hand over with @@FILM.`;
    const content = [...see, ...(reply ? [{ type: "text", text: reply }] : [])];
    addMessage(conv.id, "user", content, { note: see.length ? "see" : moves.some((x) => x.kind === "READ") ? "read" : "nodd" });
  }
}

/** The hand-over: stored once, then a card per request (nothing approved, nothing sent). */
async function handOver(conv, last, film, dry) {
  let f = one("SELECT * FROM films WHERE conversation_id=? AND raw=?", conv.id, last.text); // a later @@FILM in the same conversation (asked again) is a new film
  if (!f) {
    const ex = JSON.parse(conv.extra || "{}");
    f = insert("films", { id: newId("film"), activation_id: conv.activation_id, conversation_id: conv.id, treatment_id: ex.treatment_id || null, model: ex.model,
      film: JSON.stringify(film), raw: last.text, shots: JSON.stringify(dry.requests), issues: JSON.stringify(dry.issues), created_at: now() });
  }
  const shots = JSON.parse(f.shots);
  for (const r of shots) {
    if (r.problems.length || one("SELECT 1 FROM clips WHERE film_id=? AND shot_name=?", f.id, r.name)) continue;
    try { await makeCard({ mode: "real", model: f.model, ...r.spec, film_id: f.id, shot_name: r.name }); }
    catch (e) { r.card_error = e.message; }
  }
  update("films", f.id, { shots: JSON.stringify(shots) });
  return f.id;
}

// ---------- the director for one card (a test, a card with a voice file): no activation, no treatment ----------
/** The hand-over of a single card: the request as written, made into a card (not approved, nothing sent). */
async function handOverCard(conv, last, dry) {
  const ex = JSON.parse(one("SELECT extra FROM conversations WHERE id=?", conv.id).extra || "{}");
  if (ex.handed) return ex.handed.cards;
  const handed = { seq: last.seq, raw: last.text, requests: dry.requests, issues: dry.issues, cards: [], errors: [] };
  for (const r of dry.requests) {
    if (r.problems.length) { handed.errors.push(`${r.name}: ${r.problems.join("; ")}`); continue; }
    try {
      const c = await makeCard({ mode: ex.card.mode, model: ex.model, ...r.spec, take: ex.card.take, scenario: ex.card.scenario, director_id: conv.id, shot_name: r.name });
      handed.cards.push(c.id);
    } catch (e) { handed.errors.push(`${r.name}: ${e.message}`); }
  }
  update("conversations", conv.id, { extra: JSON.stringify({ ...ex, handed }) });
  return handed.cards;
}
async function cardOpening(card, m) {
  const blocks = [{ type: "text", text: `Today's date is ${today()}.` }];
  blocks.push({ type: "text", text: `WHAT THE OWNER WANTS, in their words:\n\n${card.ask}` });
  blocks.push({ type: "text", text: "This is one card: one request (one @@SHOOT), then @@FILM (its JSON may be {}). Even as a test it is a short film in its own right: write it in the same shape, just shorter." });
  const talents = [...new Set(card.pictures.map((p) => one("SELECT talent_id FROM images WHERE id=?", p.image_id)?.talent_id).filter(Boolean))].map(loadTalent);
  talents.forEach((x, i) => blocks.push({ type: "text", text: `${talents.length > 1 ? `THE TALENT, ${i + 1} OF ${talents.length}` : "THE TALENT"}:\n${talentForDirector(x)}` }));
  blocks.push({ type: "text", text: card.pictures.length ? "THE PICTURES:" : "THE PICTURES: none." });
  for (const p of card.pictures) {
    const img = live("images", p.image_id);
    const owner = img.talent_id ? loadTalent(img.talent_id) : null;
    if (owner) assertPictureAllowed(owner, "anthropic");
    const { buf } = readVerified(img);
    blocks.push({ type: "text", text: `Picture “${p.name}”${owner ? `: ${owner.name}` : ""}.\nWhat the owner says it is for: ${p.note || "(nothing)"}` });
    blocks.push({ ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: owner?.id } });
  }
  blocks.push({ type: "text", text: LINES_FACT });
  if (talents.length) blocks.push({ type: "text", text: `THE TALENT'S OWN READING VOICE, MEASURED:\n${talents.map((x) => paceText(x, talentPace(x.id))).join("\n")}` });
  blocks.push({ type: "text", text: modelFacts(m, card.fixed.aspect_ratio) });
  blocks.push({ type: "text", text: `THE SHAPE TO WRITE IN\n\n${shapeNote()}` });
  blocks.push({ type: "text", text: `The craft notes you can open with @@READ:\n${craftNotes(NOTES_DIR).map((n) => `- ${n.title}`).join("\n")}` });
  const f = card.fixed;
  blocks.push({ type: "text", text: [`The owner has fixed the length: ${f.seconds} seconds.`, `The owner has fixed the shape: ${f.aspect_ratio}.`, `For this card the owner has set the resolution: ${f.resolution}.`,
    `For this card the owner has set the sound: ${f.sound ? "on" : "off"}.`].join("\n") });
  return blocks;
}
/** The owner's card, as given: what they want (their words), pictures with names, voice files, and the fixed settings. */
async function cardFrom(body) {
  const m = (await models()).find((x) => x.id === String(body.model || DEFAULT_MODEL));
  if (!m) throw httpError(400, `Choose one of: ${OFFERED.join(", ")}.`);
  const L = limits(m);
  const ask = String(body.ask ?? "").trim();
  if (!ask) throw httpError(400, "Say what you want; the director writes the request from it.");
  const pictures = (body.pictures || []).map((p, i) => ({ image_id: String(p.image_id || p), name: String(p.name || `Image ${i + 1}`).trim(), note: p.note ? String(p.note).trim() : null }));
  if (new Set(pictures.map((p) => p.name.toLowerCase())).size !== pictures.length || pictures.some((p) => !p.name || /[,\n]/.test(p.name))) throw httpError(400, "Each picture needs its own name, without commas.");
  for (const p of pictures) { const img = live("images", p.image_id); if (img.talent_id) { assertPictureAllowed(loadTalent(img.talent_id), "anthropic"); assertPictureAllowed(loadTalent(img.talent_id), providerOf(m.id)); } readVerified(img); }
  if ((body.audios || []).length) throw httpError(400, "No voice files go with a film request: the video model made its own voice anyway. The director writes the lines; they're repaired afterwards with the talent's own v4 readings, line by line.");
  const seconds = Number(body.seconds ?? body.duration);
  if (!L.durations.includes(seconds)) throw httpError(400, `Fix the seconds (${L.durations[0]}–${L.durations.at(-1)}); they set the price.`);
  const fixed = { seconds, resolution: body.resolution || DEFAULTS.resolution, aspect_ratio: body.aspect_ratio || DEFAULTS.aspect_ratio,
    sound: L.sound === "always" ? true : L.sound === "none" ? false : !(body.sound === false || body.sound === "false"),
    seed: body.seed === "" || body.seed == null ? null : Number(body.seed) };
  const d = await dryBuild(m.id, { prompt: "x", duration: seconds, resolution: fixed.resolution, aspect_ratio: fixed.aspect_ratio, sound: fixed.sound, seed: fixed.seed }); // the settings only: the pictures are checked per shot
  if (d.problems.length) throw httpError(400, d.problems.join("; "));
  return { m, card: { ask, pictures, audios: [], fixed, mode: body.mode === "test" ? "test" : "real", take: Math.max(1, Math.floor(Number(body.take) || 1)), scenario: body.scenario || null } };
}
on("POST", "/api/clips/director", async ({ body }) => {
  const { m, card } = await cardFrom(body);
  const content = await cardOpening(card, m);
  const conv = newConversation({ activation_id: null, kind: "director", system: DIRECTOR_SYSTEM, extra: { model: m.id, card } });
  addMessage(conv.id, "user", content);
  return { conversation: conv.id, job: jobView(enqueue("director", null, { conversationId: conv.id, fromSeq: 0 })) };
});
on("POST", "/api/clips/director/preview", async ({ body }) => {
  const { m, card } = await cardFrom(body);
  return { text: (await cardOpening(card, m)).map((x) => (x.type === "text" ? x.text : `[picture ${x._ref?.image}]`)).join("\n\n") };
});
on("GET", "/api/clips/director", () => {
  const cost = (id) => one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id=?", id).usd;
  return all("SELECT * FROM conversations WHERE kind='director' AND activation_id IS NULL ORDER BY created_at DESC LIMIT 20").map((c) => {
    const job = one("SELECT * FROM jobs WHERE kind='director' AND json_extract(payload,'$.conversationId')=? ORDER BY created_at DESC LIMIT 1", c.id);
    return { ...convView(c), usd: cost(c.id), job: job ? jobView(job) : null };
  });
});

/** A new card for a request, e.g. with the prompt edited by the user, or as another take. Nothing is sent. */
on("POST", "/api/films/:id/cards", async ({ params, body }) => {
  const f = live("films", params.id);
  const r = JSON.parse(f.shots).find((x) => x.name === body.shot_name);
  if (!r) throw httpError(404, "No such request in this film.");
  const spec = { ...r.spec };
  for (const k of ["prompt", "duration", "resolution", "aspect_ratio", "sound", "seed"]) if (k in body && body[k] !== undefined) spec[k] = body[k];
  return makeCard({ mode: body.mode === "test" ? "test" : "real", model: f.model, ...spec, take: body.take, scenario: body.scenario, film_id: f.id, shot_name: r.name });
});

// ---------- what the activation page sees ----------
on("GET", "/api/activations/:id/film", async ({ params }) => {
  const a = live("activations", params.id);
  let offered = [], modelError = null;
  try { offered = (await models()).map(limits); } catch (e) { modelError = e.message; }
  const talents = talentsOf(a.id).map((t) => ({ id: t.id, name: t.name, images: all("SELECT id, kind, created_at FROM images WHERE talent_id=? AND kind IS NOT 'frame' ORDER BY created_at DESC", t.id) }));
  const cost = (id) => one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id=?", id).usd;
  const conversations = all("SELECT * FROM conversations WHERE activation_id=? AND kind='director' ORDER BY created_at DESC", a.id).map((c) => ({ ...convView(c), usd: cost(c.id) }));
  const films = all("SELECT * FROM films WHERE activation_id=? ORDER BY created_at DESC", a.id).map((f) => ({
    ...f, film: f.film ? JSON.parse(f.film) : null, shots: JSON.parse(f.shots), issues: JSON.parse(f.issues || "[]"),
    cards: all("SELECT * FROM clips WHERE film_id=? ORDER BY created_at", f.id).map(clipView) }));
  const jobs = all("SELECT * FROM jobs WHERE activation_id=? AND kind='director' ORDER BY created_at DESC LIMIT 20", a.id).map(jobView);
  return { film: filmOf(a), defaults: DEFAULTS, pictures: filmPictures(a.id), talents, offered, modelError, conversations, films, jobs,
    keySet: !!process.env.HIGGSFIELD_API_KEY, notes: craftNotes(NOTES_DIR).map((n) => n.title) };
});
