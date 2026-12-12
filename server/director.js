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
import { DEFAULTS, OFFERED, clipView, dryBuild, jpegFor, limits, makeCard, models, priceOf } from "./clips.js";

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
const filmPictures = (activationId) => all("SELECT * FROM film_pictures WHERE activation_id=? AND deleted_at IS NULL ORDER BY sort, created_at", activationId);
function assertPictureName(activationId, name, except) {
  if (!name) throw httpError(400, "A film picture needs a name; the director uses it to list pictures.");
  if (/[,\n]/.test(name)) throw httpError(400, "A picture's name can't contain a comma or a line break (the director lists names separated by commas).");
  if (filmPictures(activationId).some((p) => p.id !== except && p.name.toLowerCase() === name.toLowerCase())) throw httpError(409, `There is already a picture called “${name}”.`);
}
on("POST", "/api/activations/:id/film/pictures", ({ params, body }) => {
  const a = live("activations", params.id);
  const img = live("images", String(body.image_id));
  if (!talentsOf(a.id).some((t) => t.id === img.talent_id)) throw httpError(400, "Only pictures of this activation's talents can be chosen for now.");
  const name = String(body.name ?? "").trim();
  assertPictureName(a.id, name);
  readVerified(img);
  const sort = (one("SELECT MAX(sort) s FROM film_pictures WHERE activation_id=?", a.id).s ?? 0) + 1;
  if (body.avatar) run("UPDATE film_pictures SET avatar=0 WHERE activation_id=?", a.id);
  return insert("film_pictures", { id: newId("fpic"), activation_id: a.id, image_id: img.id, name, note: String(body.note ?? "").trim() || null,
    avatar: body.avatar ? 1 : 0, stand_in: body.stand_in ? 1 : 0, sort, created_at: now() });
});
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
function talentForDirector(t) {
  const L = [`${t.name || "(unnamed)"}${t.handle ? ` (${t.handle})` : ""}: ${t.kind || "kind not set"}${t.category ? `, ${t.category}` : ""}.`];
  if (t.origin === "synthetic") L.push(`An invented person, not a real human being.${t.invented_note ? ` ${t.invented_note}` : ""}`);
  if (t.origin === "real") L.push("A real person, filmed with written consent.");
  if (t.life) L.push(`\n${t.life}`);
  const lines = all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL AND status='confirmed' ORDER BY created_at", t.id);
  if (lines.length) {
    L.push("\nTheir DNA:");
    for (const [k, label] of Object.entries(SECTIONS)) {
      const ls = lines.filter((l) => l.section === k);
      if (ls.length) L.push(`${label}:\n${ls.map((l) => `- ${l.text}`).join("\n")}`);
    }
  }
  return L.join("\n");
}
/** The video model's facts, plain: seconds, shapes, resolutions, picture limit, sound, price a second. */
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
  // 5. What was wanted and doesn't exist.
  blocks.push({ type: "text", text: `WANTED AND DOESN'T EXIST:\n${film.missing.length ? film.missing.map((x) => `- ${x}`).join("\n") : "(nothing listed)"}` });
  // 6. The video model's facts.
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

on("POST", "/api/activations/:id/director", async ({ params, body }) => {
  const a = live("activations", params.id);
  assertCanCreate(a.id);
  const t = live("treatments", String(body.treatment_id));
  if (t.activation_id !== a.id) throw httpError(400, "That treatment belongs to another activation.");
  const film = filmOf(a);
  const m = (await models()).find((x) => x.id === film.model);
  if (!m) throw httpError(502, `${film.model} isn't in OpenRouter's model list right now.`);
  const content = await openingMessage(a, t, film, m);
  const conv = newConversation({ activation_id: a.id, kind: "director", brief_id: t.brief_id, system: DIRECTOR_SYSTEM,
    extra: { treatment_id: t.id, treatment_version: t.version, model: m.id, film } });
  addMessage(conv.id, "user", content);
  return { conversation: conv.id, job: jobView(enqueue("director", null, { conversationId: conv.id, fromSeq: 0 }, a.id)) };
});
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
const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
/** Builds every request dry and prices it; returns the prices and anything real the director should know. */
export async function dryRun(conv, filmJSON) {
  const a = live("activations", conv.activation_id);
  const ex = JSON.parse(conv.extra || "{}");
  const film = ex.film || filmOf(a);
  const pics = filmPictures(a.id);
  const shots = currentShots(conv.id);
  const order = (Array.isArray(filmJSON?.order) && filmJSON.order.length ? filmJSON.order.map(cleanName) : [...shots.values()].map((s) => s.name));
  const issues = [], priced = [], requests = [];
  for (const n of order) {
    const shot = shots.get(n.toLowerCase());
    if (!shot) { issues.push(`"order" names “${n}”, but no @@SHOOT has that name.`); continue; }
    const { unknown, spec } = resolve(shot, film, pics);
    const probs = [];
    if (unknown.length) probs.push(`no picture is called ${unknown.map((x) => `“${x}”`).join(", ")} (the pictures are ${pics.map((p) => `“${p.name}”`).join(", ") || "none"})`);
    if (typeof shot.settings.seconds === "string") probs.push(`“seconds: ${shot.settings.seconds}” isn't a whole number`);
    if (typeof shot.settings.sound === "string") probs.push(`“sound: ${shot.settings.sound}” should be on or off`);
    if (film.aspect_ratio && spec.aspect_ratio !== film.aspect_ratio) probs.push(`the owner fixed the shape at ${film.aspect_ratio}, and this says ${spec.aspect_ratio}`);
    for (const p of spec.pictures) { try { await jpegFor(p.image_id); } catch (e) { probs.push(`picture “${p.name}” can't be sent: ${e.message}`); } }
    const d = await dryBuild(ex.model, { ...spec, duration: typeof spec.duration === "number" ? spec.duration : null });
    probs.push(...d.problems);
    requests.push({ name: shot.name, seq: shot.seq, spec, problems: probs, price: d.price });
    if (d.price) priced.push(`${shot.name}: ${spec.duration} s, ${spec.resolution}, ${spec.aspect_ratio}, sound ${spec.sound ? "on" : "off"}, ${spec.pictures.length} picture${spec.pictures.length === 1 ? "" : "s"}${spec.pictures.length ? ` (${spec.pictures.map((p) => p.name).join(", ")})` : ""}: about $${d.price.usd.toFixed(2)}`);
    for (const p of probs) issues.push(`In @@SHOOT ${shot.name}: ${p}.`);
    const words = String(spec.prompt || "").split(/\s+/).filter(Boolean).length;
    if (words > 900) issues.push(`The prompt for ${shot.name} is ${words} words; the note says past about 900, cut.`);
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
    const pics = filmPictures(conv.activation_id);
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
        if (s.settings.seconds == null) answer.push(`@@SHOOT ${s.name} has no seconds. How many? They set the price, so I won't choose.`);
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
  let f = one("SELECT * FROM films WHERE conversation_id=?", conv.id);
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
  const talents = talentsOf(a.id).map((t) => ({ id: t.id, name: t.name, images: all("SELECT id, kind, created_at FROM images WHERE talent_id=? ORDER BY created_at DESC", t.id) }));
  const cost = (id) => one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id=?", id).usd;
  const conversations = all("SELECT * FROM conversations WHERE activation_id=? AND kind='director' ORDER BY created_at DESC", a.id).map((c) => ({ ...convView(c), usd: cost(c.id) }));
  const films = all("SELECT * FROM films WHERE activation_id=? ORDER BY created_at DESC", a.id).map((f) => ({
    ...f, film: f.film ? JSON.parse(f.film) : null, shots: JSON.parse(f.shots), issues: JSON.parse(f.issues || "[]"),
    cards: all("SELECT * FROM clips WHERE film_id=? ORDER BY created_at", f.id).map(clipView) }));
  const jobs = all("SELECT * FROM jobs WHERE activation_id=? AND kind='director' ORDER BY created_at DESC LIMIT 20", a.id).map(jobView);
  return { film: filmOf(a), defaults: DEFAULTS, pictures: filmPictures(a.id), talents, offered, modelError, conversations, films, jobs,
    keySet: !!process.env.OPENROUTER_API_KEY, notes: craftNotes(NOTES_DIR).map((n) => n.title) };
});
