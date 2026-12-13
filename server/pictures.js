// The picture preparer (docs/craft/pictures.md): a treatment and the cast talent become the pictures the director should have.
// Its system prompt is the user's, exactly (server/prompts.js), with [N] (the video model's picture limit) and [M] (the
// allowance) filled in. Its craft notes are docs/craft/picture-notes and the sections of docs/craft/avatars.md, opened by
// title with @@READ. It draws with Codex (free), several at once in the background; nothing is bought here.
import fs from "node:fs";
import path from "node:path";
import { all, insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { converse, craftNotes, imageBlock } from "./claude.js";
import { ROOT } from "./env.js";
import { httpError, readVerified, readVerifiedFile, storeImage } from "./media.js";
import { today } from "./dates.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import { PICTURES_SYSTEM } from "./prompts.js";
import { assertCanCreate, briefView, latestBrief, talentsOf, ROLE_TEXT } from "./activations.js";
import { addMessage, apiMessages, convView, messagesOf, newConversation, touch } from "./craft.js";
import { addFilmPicture, filmOf, talentForDirector } from "./director.js";
import { REDRAWN_FACE, REF_LIMIT, models, sheetAncestor } from "./clips.js";
import { cardView, makeImageCard, settledHooks } from "./imagecards.js";
import { isTalentSheet, sheetFor } from "./looks.js";

const NOTES_DIR = "docs/craft/picture-notes";
const AVATAR_NOTES = "docs/craft/avatars.md";
const MAX_REPLIES = 24;
const SEEDREAM = "bytedance-seed/seedream-5-5";
const PENDING = ["card", "approved", "sending"];
/** Your decision (2026-12-12, for the test with Tudor alone): people other than the talent aren't drawn and nothing waits for a click;
 *  the video model makes them from the director's words. (The Seedream card route below stays in the code, unused.) */
export const OTHER_PEOPLE_FACT = `OTHER PEOPLE: the owner has decided that people other than the talent are not drawn for this film. The video model makes them from the director's words. So draw no other person with a face, and ask for no Seedream picture; say in your hand-over who they are, for the director.`;
const SEEDREAM_PEOPLE = false;
export const DEFAULT_ALLOWANCE = 16;
const live = (table, id) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, "Not found."); return r; };
const titleOf = (text) => (String(text).split("\n").find((l) => l.trim()) || "").replace(/^[\s#*_]+|[\s#*_]+$/g, "");
const cleanName = (s) => String(s).trim().replace(/^[“"'`*]+|[”"'`*.:]+$/g, "").trim();
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** The system prompt as written, with the two numbers filled in. */
export const picturesSystem = (n, m) => PICTURES_SYSTEM.replace("[N]", String(n)).replace("[M]", String(m));

// ---------- the craft notes: its own, and the avatar notes from before ----------
/** Every note it can open: docs/craft/picture-notes, then each "##" section of avatars.md under its own title. */
export function pictureNotes() {
  const own = craftNotes(NOTES_DIR);
  const av = fs.readFileSync(path.join(ROOT, AVATAR_NOTES), "utf8").split(/\n(?=## )/).filter((s) => s.startsWith("## "))
    .map((s) => { const title = s.split("\n")[0].replace(/^#+\s*/, "").trim(); return { file: AVATAR_NOTES, title, text: `### ${title}\n${s.split("\n").slice(1).join("\n").trim()}\n` }; });
  return [...own, ...av];
}
const loose = (s) => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
export function pictureNoteByTitle(title) {
  const want = loose(String(title || "").split("\n").find((l) => l.trim()) || "");
  const notes = pictureNotes();
  return notes.find((n) => loose(n.title) === want) || notes.find((n) => want && (want.includes(loose(n.title)) || loose(n.title).includes(want))) || null;
}

// ---------- the pictures it is given, by name ----------
/** The talent's sheet and the client's own pictures, each under a name it can use in from: and @@SEE. The talent's sheet is
 *  the one of the look Nodd chose for this script version (server/looks.js sheetFor), else their first sheet (the main twin). */
function givenPictures(activationId, treatmentId = null) {
  const out = [];
  for (const t of talentsOf(activationId)) {
    if (!t.avatar_image_id) continue;
    const first = String(t.name || "talent").split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9ăâîșțşţ-]+/g, "");
    const s = sheetFor(t, treatmentId);
    out.push({ name: `${first || "talent"}-sheet`, image_id: s.image_id, talent: t, look: s.look,
      what: s.look ? `${t.name}'s sheet in the look “${s.look.name}”: the outfit Nodd chose for this script` : `${t.name}'s first sheet: their avatar` });
  }
  for (const f of all("SELECT * FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", activationId)) {
    if (!/^image\/(png|jpeg|webp)$/.test(f.mime)) continue;
    out.push({ name: String(f.name).replace(/[,\n]+/g, " ").trim(), file: f, what: `the client's own picture, uploaded as “${f.name}”${f.role && ROLE_TEXT[f.role] ? ` (${ROLE_TEXT[f.role]})` : ""}` });
  }
  return out;
}
const lead = (activationId) => talentsOf(activationId)[0];
/** A given picture as a Claude image block (consent and hash checked). */
function givenBlock(g) {
  if (g.file) { const buf = readVerifiedFile(g.file); return { ...imageBlock(buf, g.file.mime), _ref: { file: g.file.id } }; }
  assertPictureAllowed(g.talent, "anthropic");
  const { img, buf } = readVerified(g.image_id);
  return { ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: g.talent.id } };
}
/** A given picture as an image the drawing tool can take. A client's file is kept once as a picture (never overwritten). */
/** The script version a picture preparer conversation works from (its talent's sheet follows that version's look). */
const treatmentOf = (conv) => { try { return JSON.parse(conv.extra || "{}").treatment_id || null; } catch { return null; } };
function givenImageId(conv, g) {
  if (g.image_id) return g.image_id;
  const ex = JSON.parse(one("SELECT extra FROM conversations WHERE id=?", conv.id).extra || "{}");
  const kept = (ex.file_images || {})[g.file.id];
  if (kept) return kept;
  const buf = readVerifiedFile(g.file);
  const img = storeImage(buf, { talent_id: lead(conv.activation_id).id, source: "upload", tool: "upload", kind: "upload", note: `The client's file “${g.file.name}” (${g.file.id}), given to the picture preparer.` });
  update("conversations", conv.id, { extra: JSON.stringify({ ...ex, file_images: { ...(ex.file_images || {}), [g.file.id]: img.id } }) });
  return img.id;
}
const versionsOf = (convId) => all("SELECT * FROM prep_pictures WHERE conversation_id=? ORDER BY created_at, idx", convId);
/** A name it used: a given picture, a version (kitchen-2), or a name it made (its latest version). */
function findPicture(conv, name) {
  const g = givenPictures(conv.activation_id, treatmentOf(conv)).find((x) => same(x.name, name));
  if (g) return { given: g, label: g.name };
  const vs = versionsOf(conv.id).filter((v) => v.image_id);
  const v = vs.find((x) => same(x.label, name)) || vs.filter((x) => same(x.name, name)).sort((a, b) => b.version - a.version)[0];
  return v ? { version: v, label: v.label } : null;
}
function pictureBlock(conv, found) {
  if (found.given) return givenBlock(found.given);
  const img = live("images", found.version.image_id);
  const owner = loadTalent(img.talent_id);
  assertPictureAllowed(owner, "anthropic");
  const { buf } = readVerified(img);
  return { ...imageBlock(buf, img.mime), _ref: { image: img.id, talent: owner.id } };
}

// ---------- the opening message (docs/craft/pictures.md, "The program's part") ----------
async function openingMessage(a, t, model) {
  const b = briefView(latestBrief(a.id));
  const blocks = [{ type: "text", text: `Today's date is ${today()}.` }];
  blocks.push({ type: "text", text: `THE TREATMENT: ${titleOf(t.text)}\n\n${t.text}` });
  blocks.push({ type: "text", text: `REQUIRED, exactly as the client wrote them:\n${b.required.length ? b.required.map((x) => `- ${x}`).join("\n") : "(none)"}` });
  const talents = talentsOf(a.id);
  const given = givenPictures(a.id, t.id);
  talents.forEach((x, i) => {
    blocks.push({ type: "text", text: `${talents.length > 1 ? `THE TALENT, ${i + 1} OF ${talents.length}` : "THE TALENT"}:\n${talentForDirector(x)}` });
    const g = given.find((p) => p.talent?.id === x.id);
    if (g) blocks.push({ type: "text", text: g.look ? `Their sheet in the look “${g.look.name}” (the outfit Nodd chose for this script), the picture “${g.name}”:` : `Their first sheet, the picture “${g.name}”:` }, givenBlock(g));
    else blocks.push({ type: "text", text: "They have no sheet yet." });
  });
  const client = given.filter((g) => g.file);
  blocks.push({ type: "text", text: client.length ? "THE CLIENT'S OWN PICTURES:" : "THE CLIENT'S OWN PICTURES: none." });
  for (const g of client) blocks.push({ type: "text", text: `Picture “${g.name}”: ${g.what}.` }, givenBlock(g));
  blocks.push({ type: "text", text: `THE VIDEO MODEL: ${model}.` });
  blocks.push({ type: "text", text: OTHER_PEOPLE_FACT });
  blocks.push({ type: "text", text: `The craft notes you can open with @@READ:\n${pictureNotes().map((n) => `- ${n.title}`).join("\n")}` });
  return blocks;
}

// ---------- reading its replies ----------
const MOVE = /^[ \t*`]*@@(MAKE|SEE|READ|QUESTIONS|PACKAGE)\b/;
export function parseMoves(text) {
  const moves = [];
  for (const line of String(text || "").split("\n")) {
    const m = line.match(MOVE);
    if (m) moves.push({ kind: m[1], head: line.slice(line.indexOf(m[1]) + m[1].length).replace(/^[ \t*`:]+|[ \t*`]+$/g, ""), body: [] });
    else if (moves.length) moves.at(-1).body.push(line);
  }
  return moves;
}
/** @@MAKE name / from: a, b / tool: seedream / shape: 2:3 (any of them, in any order) / the prompt. */
export function parseMake(mv) {
  const lines = [...mv.body];
  let from = [], tool = "codex", shape = null;
  for (;;) {
    while (lines.length && !lines[0].trim()) lines.shift();
    const f = lines[0]?.match(/^[ \t*`-]*(from|tool|shape)[ \t*`]*:[ \t]*(.*?)[ \t*`]*$/i);
    if (!f) break;
    const k = f[1].toLowerCase();
    if (k === "from") from = f[2].split(",").map(cleanName).filter((x) => x && !/^(none|nothing|-)$/i.test(x));
    else if (k === "tool") tool = cleanName(f[2]).toLowerCase();
    else shape = cleanName(f[2]) || null;
    lines.shift();
  }
  return { name: cleanName(mv.head.split(/\s/)[0] || ""), from, tool, shape, prompt: lines.join("\n").trim() };
}
export function parsePackage(mv) {
  const raw = [mv.head, ...mv.body].join("\n");
  const s = raw.indexOf("{"), e = raw.lastIndexOf("}");
  if (s < 0 || e < s) throw new Error("no JSON object after @@PACKAGE");
  const j = JSON.parse(raw.slice(s, e + 1));
  if (!Array.isArray(j.assets)) throw new Error("“assets” isn't a list");
  return j;
}

// ---------- the loop ----------
registerHandler("pictures", async (payload, job) => {
  try { return await prepare(payload, job); }
  catch (e) { touch(payload.conversationId, "failed"); throw e; }
});
const extraOf = (id) => JSON.parse(one("SELECT extra FROM conversations WHERE id=?", id).extra || "{}");
async function prepare({ conversationId }, job) {
  const conv = live("conversations", conversationId);
  const ex0 = extraOf(conv.id);
  const ctx = { jobId: job.id, activationId: conv.activation_id, conversationId: conv.id };
  const system = picturesSystem(ex0.limit, ex0.allowance);
  let usd = 0;
  touch(conv.id, "running");
  for (;;) {
    const msgs = messagesOf(conv.id);
    const last = msgs.at(-1);
    const replies = msgs.filter((m) => m.role === "assistant").length;
    if (last.role === "user") {
      if (replies >= MAX_REPLIES) { touch(conv.id, "unfinished"); return { unfinished: true, usd }; }
      setLive(job.id, `picture preparer, reply ${replies + 1}`);
      const r = await converse({ system, messages: apiMessages(conv.id), purpose: "picture preparer", ...ctx, effort: "high" });
      usd += r.usd;
      addMessage(conv.id, "assistant", r.msg.content, { text: r.text, marker: parseMoves(r.text).map((x) => x.kind).join(" ") || "?" });
      continue;
    }
    // The last message is the preparer's: act on its moves.
    const moves = parseMoves(last.text);
    const out = []; // content blocks, in the order of its moves
    const say = (text) => out.push({ type: "text", text });
    let pkg = null, pkgError = null;
    // 1. Every @@MAKE goes to Codex first, so the pictures are drawn while the rest is answered.
    const makes = [];
    for (const [idx, mv] of moves.entries()) {
      if (mv.kind !== "MAKE") continue;
      const m = parseMake(mv);
      const done = one("SELECT * FROM prep_pictures WHERE conversation_id=? AND seq=? AND idx=? LIMIT 1", conv.id, last.seq, idx);
      if (done) { makes.push({ ...m, idx, job_id: done.job_id, error: done.card_id || done.job_id ? null : done.error || "not made" }); continue; } // after a restart: not drawn twice
      const err = (() => {
        if (!m.name || /[,]/.test(m.name)) return "A @@MAKE needs a short name on its line (no commas).";
        if (/-\d+$/.test(m.name)) return `“${m.name}” ends like a version number; versions are numbered for you (${m.name}-1, …). Give it a name without a number at the end.`;
        if (givenPictures(conv.activation_id, treatmentOf(conv)).some((g) => same(g.name, m.name))) return `“${m.name}” is already the name of a picture you were given; choose another.`;
        if (!m.prompt) return `@@MAKE ${m.name} has no prompt.`;
        if (!["codex", "seedream"].includes(m.tool)) return `@@MAKE ${m.name}: the tool is codex (the default) or seedream, not “${m.tool}”.`;
        if (m.tool === "seedream" && !SEEDREAM_PEOPLE) return `@@MAKE ${m.name} wasn't asked for: the owner has decided that other people aren't drawn for this film; the video model makes them from the director's words. Say who they are in your hand-over.`;
        if (m.tool === "seedream" && m.from.length) return `@@MAKE ${m.name} wasn't asked for: a Seedream picture is drawn from the prompt alone, with no “from:”.`;
        const used = one("SELECT COUNT(*) n FROM prep_pictures WHERE conversation_id=? AND error IS NULL", conv.id).n;
        if (used >= ex0.allowance) return `@@MAKE ${m.name} wasn't drawn: you have made ${used} pictures, the whole allowance of ${ex0.allowance}.`;
        return null;
      })();
      if (err) { makes.push({ ...m, idx, error: err }); continue; }
      if (m.tool === "seedream") { // a paid picture: a card for the owner, nothing bought here
        const row = insert("prep_pictures", { id: newId("prep"), conversation_id: conv.id, seq: last.seq, idx, name: m.name, from_names: "[]", from_ids: "[]", prompt: m.prompt, created_at: now() });
        try {
          const card = await makeImageCard(lead(conv.activation_id), { model: SEEDREAM, prompt: m.prompt, ...(m.shape ? { aspect_ratio: m.shape } : {}) }, { prep: { conversation: conv.id, row: row.id } });
          update("prep_pictures", row.id, { card_id: card.id });
        } catch (e) { update("prep_pictures", row.id, { error: `the card couldn't be made: ${e.message}` }); }
        makes.push({ ...m, idx });
        continue;
      }
      const refs = [], unknown = [];
      for (const n of m.from) { const f = findPicture(conv, n); if (!f) unknown.push(n); else refs.push({ n, f }); }
      if (unknown.length) { makes.push({ ...m, idx, error: `@@MAKE ${m.name} wasn't drawn: there's no picture called ${unknown.map((x) => `“${x}”`).join(", ")}. The pictures are: ${[...givenPictures(conv.activation_id, treatmentOf(conv)).map((g) => g.name), ...versionsOf(conv.id).filter((v) => v.label).map((v) => v.label)].map((x) => `“${x}”`).join(", ")}.` }); continue; }
      const ids = refs.map((r) => (r.f.given ? givenImageId(conv, r.f.given) : r.f.version.image_id));
      if (/seedance/i.test(ex0.model || "")) { // for a film made with Seedance, Codex never redraws the talent from their sheet
        const sheetRef = refs.find((r) => r.f.given?.talent || (r.f.version && (sheetAncestor(r.f.version.image_id) || isTalentSheet(r.f.version.image_id))));
        if (sheetRef) { makes.push({ ...m, idx, error: `@@MAKE ${m.name} wasn't drawn: it works from “${sheetRef.f.label}”, ${sheetRef.f.given ? "the talent's sheet" : "a picture drawn from the talent's sheet"}. ${REDRAWN_FACE}.` }); continue; }
      }
      const j = enqueue("draw", lead(conv.activation_id).id, { prompt: m.prompt, refs: ids, tool: "codex", kind: "free", instruction: `The picture preparer's @@MAKE ${m.name} (${conv.id})` }, conv.activation_id);
      insert("prep_pictures", { id: newId("prep"), conversation_id: conv.id, seq: last.seq, idx, name: m.name, from_names: JSON.stringify(refs.map((r) => r.f.label)),
        from_ids: JSON.stringify(ids), prompt: m.prompt, job_id: j.id, created_at: now() });
      makes.push({ ...m, idx, job_id: j.id });
    }
    // 2. Wait for the drawings, then number each result as a new version of its name.
    const waiting = makes.filter((m) => m.job_id);
    while (waiting.length) {
      const jobs = waiting.map((m) => one("SELECT * FROM jobs WHERE id=?", m.job_id));
      const open = jobs.filter((j) => j.status === "queued" || j.status === "running").length;
      if (!open) break;
      setLive(job.id, `Codex drawing ${open} of ${waiting.length}: ${waiting.map((m) => m.name).join(", ")}`);
      await new Promise((r) => setTimeout(r, 3000));
    }
    for (const m of makes.filter((x) => x.job_id).sort((a, b) => a.idx - b.idx)) {
      const rows = all("SELECT * FROM prep_pictures WHERE conversation_id=? AND seq=? AND idx=? ORDER BY created_at", conv.id, last.seq, m.idx);
      if (rows.some((r) => r.label || r.error)) continue; // already numbered
      const j = one("SELECT * FROM jobs WHERE id=?", m.job_id);
      if (j.status !== "done") { update("prep_pictures", rows[0].id, { error: j.error || "the drawing failed" }); continue; }
      const imgs = JSON.parse(j.result || "{}").images || [];
      if (!imgs.length) { update("prep_pictures", rows[0].id, { error: "Codex returned no picture" }); continue; }
      imgs.forEach((imageId, i) => {
        const version = (one("SELECT MAX(version) v FROM prep_pictures WHERE conversation_id=? AND name=? COLLATE NOCASE", conv.id, m.name).v ?? 0) + 1;
        const f = { image_id: imageId, version, label: `${m.name}-${version}` };
        if (i === 0) update("prep_pictures", rows[0].id, f);
        else insert("prep_pictures", { ...rows[0], id: newId("prep"), created_at: now(), ...f });
      });
    }
    // 3. Answer every move, in order.
    for (const [idx, mv] of moves.entries()) {
      if (mv.kind === "MAKE") {
        const m = makes.find((x) => x.idx === idx);
        const rows = all("SELECT * FROM prep_pictures WHERE conversation_id=? AND seq=? AND idx=? ORDER BY version", conv.id, last.seq, idx);
        if (m.error || !rows.length) { say(m.error || `@@MAKE ${m.name} wasn't drawn.`); continue; }
        for (const r of rows) {
          if (r.card_id && !r.image_id && !r.error) {
            const c = cardView(one("SELECT * FROM image_cards WHERE id=?", r.card_id));
            say(`@@MAKE ${r.name}: a text-only Seedream picture is paid, so it went to the owner as a card (estimate $${c.estimate_usd.toFixed(3)}, at most $${c.max_usd.toFixed(2)}). It is made only if they approve it; you'll be shown it here under its name when it is, or told if it isn't.`);
            continue;
          }
          if (r.error) { say(`@@MAKE ${r.name} failed: ${r.error}`); continue; }
          say(`@@MAKE ${r.name}${JSON.parse(r.from_names || "[]").length ? ` (from ${JSON.parse(r.from_names).join(", ")})` : ""}: this is “${r.label}”, at full size.`);
          out.push(pictureBlock(conv, { version: r }));
        }
      } else if (mv.kind === "SEE") {
        for (const n of [mv.head, ...mv.body].join(",").split(",").map(cleanName).filter(Boolean)) {
          const f = findPicture(conv, n);
          if (!f) { say(`There's no picture called “${n}”.`); continue; }
          say(`Picture “${f.label}”:`);
          out.push(pictureBlock(conv, f));
        }
      } else if (mv.kind === "READ") {
        const n = pictureNoteByTitle([mv.head, ...mv.body].join("\n"));
        say(n ? n.text : `There's no note called “${mv.head}”. The notes are:\n${pictureNotes().map((x) => `- ${x.title}`).join("\n")}`);
      } else if (mv.kind === "PACKAGE") {
        try { pkg = parsePackage(mv); } catch (e) { pkgError = e.message; }
      }
    }
    out.push(...cardResults(conv.id)); // paid pictures settled since it last heard
    if (moves.some((x) => x.kind === "QUESTIONS")) {
      if (out.length) addMessage(conv.id, "user", out, { note: "nodd" }); // its pictures wait for it with the answer
      touch(conv.id, "questions");
      return { questions: true, usd };
    }
    if (pkg) {
      const ex = extraOf(conv.id);
      const unknown = pkg.assets.filter((x) => x && x.file && !findPicture(conv, x.file)).map((x) => x.file);
      if (unknown.length && !ex.told_package) {
        update("conversations", conv.id, { extra: JSON.stringify({ ...ex, told_package: last.seq }) });
        say(`In your @@PACKAGE there's no picture called ${unknown.map((x) => `“${x}”`).join(", ")}. Use the names of the versions (like “${versionsOf(conv.id).find((v) => v.label)?.label || "name-1"}”), and send @@PACKAGE again; or send it as it stands.`);
        addMessage(conv.id, "user", out, { note: "nodd" });
        continue;
      }
      const assets = pkg.assets.map((x) => { const f = x?.file ? findPicture(conv, x.file) : null; return { ...x, label: f?.label || null, image_id: f ? (f.given ? givenImageId(conv, f.given) : f.version.image_id) : null }; });
      update("conversations", conv.id, { extra: JSON.stringify({ ...extraOf(conv.id), package: { ...pkg, assets, seq: last.seq, at: now() } }) });
      if (out.length) addMessage(conv.id, "user", out, { note: "nodd" }); // what it made in the same reply, kept for the record
      touch(conv.id, "done");
      return { package: true, usd };
    }
    if (pkgError) say(`The JSON after @@PACKAGE didn't read (${pkgError}). Send @@PACKAGE again with the JSON.`);
    if (!moves.length) say("End with one or more of the moves (@@MAKE, @@SEE, @@READ, @@QUESTIONS, @@PACKAGE), each starting on a line of its own.");
    if (replies >= MAX_REPLIES) { touch(conv.id, "unfinished"); return { unfinished: true, usd }; }
    if (replies === MAX_REPLIES - 1) say(`That was your ${MAX_REPLIES - 1}rd reply; the next is the last one here. Please hand over with @@PACKAGE.`);
    if (pendingCards(conv.id).length) { // nothing bought without the owner's click: it waits for them, then goes on
      say(`Waiting for the owner to decide on the paid ${pendingCards(conv.id).length > 1 ? "pictures" : "picture"} (${pendingCards(conv.id).map((r) => r.name).join(", ")}). You'll hear back when ${pendingCards(conv.id).length > 1 ? "they are" : "it is"} settled.`);
      addMessage(conv.id, "user", out, { note: "nodd" });
      touch(conv.id, "waiting");
      return { waiting: true, usd };
    }
    if (!out.length) say("Noted.");
    addMessage(conv.id, "user", out, { note: out.some((x) => x.type === "image") || out.some((x) => x._ref) ? "pictures" : moves.some((x) => x.kind === "READ") ? "read" : "nodd" });
  }
}

// ---------- paid Seedream pictures: cards waiting for the owner's click ----------
const pendingCards = (convId) => all(`SELECT p.* FROM prep_pictures p JOIN image_cards c ON c.id=p.card_id WHERE p.conversation_id=? AND p.image_id IS NULL AND p.error IS NULL AND c.status IN (${PENDING.map(() => "?").join(",")})`, convId, ...PENDING);
/** Card results it hasn't been shown yet, as content blocks (each shown once). */
function cardResults(convId) {
  const conv = live("conversations", convId);
  const out = [];
  for (const r of all("SELECT * FROM prep_pictures WHERE conversation_id=? AND card_id IS NOT NULL AND shown IS NULL AND (image_id IS NOT NULL OR error IS NOT NULL) ORDER BY created_at", convId)) {
    if (r.error) out.push({ type: "text", text: `@@MAKE ${r.name} (Seedream): ${r.error}` });
    else { out.push({ type: "text", text: `@@MAKE ${r.name} (Seedream, from text alone, as returned): this is “${r.label}”, at full size.` }); out.push(pictureBlock(conv, { version: r })); }
    update("prep_pictures", r.id, { shown: 1 });
  }
  return out;
}
settledHooks.push((c) => {
  if (!c.prep) return;
  const { conversation, row } = JSON.parse(c.prep);
  const r = one("SELECT * FROM prep_pictures WHERE id=?", row);
  if (!r || r.image_id || r.error || PENDING.includes(c.status)) return;
  if (c.status === "completed") {
    const ids = c.image_ids ? JSON.parse(c.image_ids) : [c.image_id];
    ids.filter(Boolean).forEach((imageId, i) => {
      const version = (one("SELECT MAX(version) v FROM prep_pictures WHERE conversation_id=? AND name=? COLLATE NOCASE", conversation, r.name).v ?? 0) + 1;
      const f = { image_id: imageId, version, label: `${r.name}-${version}` };
      if (i === 0) update("prep_pictures", r.id, f); else insert("prep_pictures", { ...r, id: newId("prep"), created_at: now(), ...f });
    });
  } else {
    update("prep_pictures", r.id, { error: c.status === "withdrawn" ? "the owner didn't approve it (the card was withdrawn); nothing was bought." : c.status === "refused" ? `Seedream refused it: ${c.error || "no reason given"}` : `it isn't known whether it was made: ${c.error || c.status}` });
  }
  const conv = one("SELECT * FROM conversations WHERE id=?", conversation);
  if (conv?.status === "waiting" && !pendingCards(conv.id).length) {
    addMessage(conv.id, "user", cardResults(conv.id), { note: "pictures" });
    touch(conv.id, "running");
    enqueue("pictures", null, { conversationId: conv.id }, conv.activation_id);
  }
});

// ---------- routes ----------
async function videoModel(a) {
  const film = filmOf(a);
  const m = (await models()).find((x) => x.id === film.model);
  if (!m) throw httpError(502, `${film.model} isn't in OpenRouter's model list right now.`);
  return { id: m.id, limit: REF_LIMIT[m.id] ?? 0 };
}
function startArgs(a, body) {
  const t = live("treatments", String(body.treatment_id));
  if (t.activation_id !== a.id) throw httpError(400, "That treatment belongs to another activation.");
  const allowance = body.allowance === "" || body.allowance == null ? DEFAULT_ALLOWANCE : Number(body.allowance);
  if (!Number.isInteger(allowance) || allowance < 0 || allowance > 60) throw httpError(400, "The picture allowance is a whole number from 0 to 60.");
  if (!lead(a.id)) throw httpError(400, "Cast a talent first: the pictures are kept with them.");
  return { t, allowance };
}
on("POST", "/api/activations/:id/pictures", async ({ params, body }) => startPictures(live("activations", params.id), body));
/** The picture preparer, for a treatment. Also the producer's step. */
export async function startPictures(a, body) {
  assertCanCreate(a.id);
  const { t, allowance } = startArgs(a, body);
  const m = await videoModel(a);
  if (!m.limit) throw httpError(400, `${m.id} takes no pictures.`);
  const content = await openingMessage(a, t, m.id);
  const conv = newConversation({ activation_id: a.id, kind: "pictures", brief_id: t.brief_id, system: picturesSystem(m.limit, allowance),
    extra: { treatment_id: t.id, treatment_version: t.version, model: m.id, limit: m.limit, allowance } });
  addMessage(conv.id, "user", content);
  return { conversation: conv.id, job: jobView(enqueue("pictures", null, { conversationId: conv.id }, a.id)) };
}
/** What it would be given, without calling it (pictures shown as their names). */
on("GET", "/api/activations/:id/pictures/preview", async ({ params, query }) => {
  const a = live("activations", params.id);
  const { t, allowance } = startArgs(a, query);
  const m = await videoModel(a);
  const blocks = await openingMessage(a, t, m.id);
  return { system: picturesSystem(m.limit, allowance), text: blocks.map((x) => (x.type === "text" ? x.text : `[picture ${x._ref?.image || x._ref?.file}]`)).join("\n\n") };
});
/** Your words, into the same conversation: an answer to its questions, or steering after it handed over. */
on("POST", "/api/pictures/:id/reply", ({ params, body }) => steerPictures(live("conversations", params.id), body.text));
export function steerPictures(c, words) {
  if (c.kind !== "pictures") throw httpError(400, "Not a picture preparer conversation.");
  if (c.status === "running") throw httpError(409, "It's still working.");
  const text = String(words ?? "");
  if (!text.trim()) throw httpError(400, "Write something first.");
  // A message of Nodd's it hasn't answered yet (pictures shown with its questions or its hand-over) stays before yours;
  // two user turns in a row are read by the API as one.
  const seq = addMessage(c.id, "user", text, { note: "user" });
  const ex = JSON.parse(c.extra || "{}");
  if (ex.package) update("conversations", c.id, { extra: JSON.stringify({ ...ex, package: null, earlier_packages: [...(ex.earlier_packages || []), ex.package] }) });
  touch(c.id, "running");
  return { job: jobView(enqueue("pictures", null, { conversationId: c.id, fromSeq: seq }, c.activation_id)) };
}
export { findPicture, givenImageId, versionsOf, givenPictures };
/** A version, chosen by you, goes to the director: a film picture with its name and the preparer's "for" as the note. */
on("POST", "/api/pictures/:id/choose", ({ params, body }) => {
  const c = live("conversations", params.id);
  if (c.kind !== "pictures") throw httpError(400, "Not a picture preparer conversation.");
  const a = live("activations", c.activation_id);
  const f = findPicture(c, String(body.label || ""));
  if (!f) throw httpError(404, `No picture called “${body.label}”.`);
  const image_id = f.given ? givenImageId(c, f.given) : f.version.image_id;
  const pkg = JSON.parse(c.extra || "{}").package;
  const asset = (pkg?.assets || []).find((x) => x.label && same(x.label, f.label));
  return addFilmPicture(a, { image_id, name: String(body.name ?? "").trim() || (f.version ? f.version.name : f.label),
    note: body.note ?? asset?.for ?? "", avatar: !!body.avatar, stand_in: !!body.stand_in, prep_id: c.id });
});
on("GET", "/api/activations/:id/pictures", ({ params }) => {
  const a = live("activations", params.id);
  const cost = (id) => one("SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id=?", id).usd;
  const conversations = all("SELECT * FROM conversations WHERE activation_id=? AND kind='pictures' ORDER BY created_at DESC", a.id).map((c) => ({
    ...convView(c), usd: cost(c.id), versions: versionsOf(c.id),
    cards: all("SELECT * FROM image_cards WHERE json_extract(prep,'$.conversation')=? ORDER BY created_at", c.id).map(cardView),
    given: givenPictures(a.id, treatmentOf(c)).map((g) => ({ name: g.name, what: g.what, image_id: g.image_id || JSON.parse(c.extra || "{}").file_images?.[g.file.id] || null, file_id: g.file?.id || null })) }));
  const jobs = all("SELECT * FROM jobs WHERE activation_id=? AND kind='pictures' ORDER BY created_at DESC LIMIT 20", a.id).map(jobView);
  return { conversations, jobs, allowance: DEFAULT_ALLOWANCE, notes: pictureNotes().map((n) => n.title) };
});
