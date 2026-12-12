// How ideas and treatments are made (docs/craft/ideas.md). The prompts are the user's, word for word
// (server/prompts.js); craft notes are for the author to ask for (@@READ), never put in its instructions.
// Every message sent and received is stored, so a conversation survives a restart and can be read later.
import { all, insert, newId, now, one, run, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { converse, craftNoteByTitle, craftNotes, imageBlock } from "./claude.js";
import { httpError, readVerified } from "./media.js";
import { today } from "./dates.js";
import { musicForAuthor } from "./music.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import {
  BEGINNINGS_SYSTEM, COLLEAGUE_SYSTEM, CRITIC_SYSTEM, GO_ON, READERS_PREFIX, STARTING_POINTS_MINE, STARTING_POINTS_USER,
  STOPPED_AT, THE_ONE_TO_MAKE, TREATMENT_SYSTEM, VIEWER_COPY, VIEWER_SYSTEM, readersMessage, startingPoint,
} from "./prompts.js";
import {
  assertCanCreate, brandText, briefJSON, fileBlock, talentBlocks, talentsOf, viewExtras, wishesText,
} from "./activations.js";

const MAX_REPLIES = 12; // per run of the loop; at the last one the author is asked to finish, not cut off
const live = (table, id) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, id); if (!r) throw httpError(404, "Not found."); return r; };

// ---------- stored conversations ----------
export function newConversation(f) {
  return insert("conversations", { id: newId("conv"), status: "running", created_at: now(), updated_at: now(), ...f, extra: JSON.stringify(f.extra || {}) });
}
export const touch = (id, status) => update("conversations", id, { status, updated_at: now() });
export function addMessage(convId, role, content, { text, marker, note } = {}) {
  const seq = (one("SELECT MAX(seq) s FROM messages WHERE conversation_id=?", convId).s ?? -1) + 1;
  const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content;
  insert("messages", { id: newId("msg"), conversation_id: convId, seq, role, content: JSON.stringify(pack(blocks)),
    text: text ?? blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n\n"), marker, note, created_at: now() });
  update("conversations", convId, { updated_at: now() });
  return seq;
}
export const messagesOf = (convId) => all("SELECT * FROM messages WHERE conversation_id=? ORDER BY seq", convId);
/** Pictures and PDFs are stored as references, and read again (hash and consent checked) whenever they are sent. */
function pack(blocks) {
  return blocks.map((b) => (b._ref ? { type: "nodd_ref", ...b._ref } : b));
}
function unpack(blocks) {
  return blocks.flatMap((b) => {
    if (b.type !== "nodd_ref") return [b];
    if (b.image) {
      assertPictureAllowed(loadTalent(b.talent), "anthropic");
      const { img, buf } = readVerified(b.image);
      return [imageBlock(buf, img.mime)];
    }
    const f = one("SELECT * FROM files WHERE id=?", b.file);
    if (!f) throw httpError(409, "A file this conversation was given is gone.");
    return fileBlock(f).filter((x) => x._ref).map(({ _ref, ...x }) => x);
  });
}
export const apiMessages = (convId) => messagesOf(convId).map((m) => ({ role: m.role, content: unpack(JSON.parse(m.content)) }));

// ---------- what each call is given ----------
/** "THE BRIEF", an empty line, the brief; then the talent(s); then brand, wishes and files when there are any. */
function briefAndTalent(b) {
  const talents = talentsOf(b.activation_id);
  const blocks = [{ type: "text", text: `THE BRIEF\n\n${briefJSON(b)}` }, { type: "text", text: musicForAuthor(b.activation_id) }, ...talentBlocks(talents)];
  const brand = JSON.parse(b.brand_snapshot);
  blocks.push({ type: "text", text: `THE BRAND\n\n${brandText(brand)}` });
  const wishes = wishesText(b.activation_id);
  if (wishes) blocks.push({ type: "text", text: wishes });
  for (const f of all("SELECT * FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", b.activation_id)) blocks.push(...fileBlock(f));
  return blocks;
}
const dated = (s) => `Today's date is ${today()}.\n\n${s}`;

// ---------- 1. Beginnings ----------
on("POST", "/api/activations/:id/ideas", ({ params, body }) => {
  const a = live("activations", params.id);
  const { brief } = assertCanCreate(a.id);
  const runId = newId("run");
  // Optionally one of the three calls gets a starting point, picked at random from the user's list and mine.
  const pool = [...STARTING_POINTS_USER, ...STARTING_POINTS_MINE];
  const thing = body.start ? pool[Math.floor(Math.random() * pool.length)] : null;
  const which = thing ? Math.floor(Math.random() * 3) : -1;
  const jobs = [0, 1, 2].map((i) => jobView(enqueue("beginnings", null, { runId, briefId: brief.id, start: i === which ? thing : null }, a.id)));
  return { runId, jobs };
});

registerHandler("beginnings", async ({ runId, briefId, start }, job) => {
  const b = live("briefs", briefId);
  // After a restart, carry on with the conversation this job already began.
  let conv = one("SELECT * FROM conversations WHERE kind='beginnings' AND json_extract(extra,'$.jobId')=?", job.id);
  if (!conv) {
    conv = newConversation({ activation_id: b.activation_id, kind: "beginnings", brief_id: b.id, run_id: runId, system: BEGINNINGS_SYSTEM, extra: { jobId: job.id, start } });
    const content = briefAndTalent(b);
    if (start) content.push({ type: "text", text: startingPoint(start) });
    addMessage(conv.id, "user", content);
  }
  let reply = messagesOf(conv.id).find((m) => m.role === "assistant");
  let usd = 0;
  if (!reply) {
    setLive(job.id, "writing beginnings");
    const r = await converse({ system: BEGINNINGS_SYSTEM, messages: apiMessages(conv.id), purpose: "beginnings", jobId: job.id, activationId: b.activation_id, conversationId: conv.id, effort: "medium" });
    usd = r.usd;
    addMessage(conv.id, "assistant", r.msg.content, { text: r.text });
    reply = { text: r.text };
  }
  if (!one("SELECT 1 FROM ideas WHERE conversation_id=?", conv.id)) {
    const parts = reply.text.split(/^[ \t]*---[ \t]*$/m).map((x) => x.trim()).filter(Boolean);
    const at = one("SELECT created_at FROM jobs WHERE id=?", job.id).created_at;
    for (const text of parts) insert("ideas", { id: newId("idea"), activation_id: b.activation_id, brief_id: b.id, run_id: runId, job_id: job.id, conversation_id: conv.id, text, sort: Math.random(), created_at: at });
  }
  touch(conv.id, "done");
  return { count: one("SELECT COUNT(*) n FROM ideas WHERE conversation_id=?", conv.id).n, usd };
});

// ---------- 2. The treatment ----------
on("POST", "/api/activations/:id/treatments/generate", ({ params, body }) => startTreatment(live("activations", params.id), body.idea_id ? live("ideas", body.idea_id) : null));
/** The treatment author, from a beginning (or straight from the brief). Also the producer's first step. */
export function startTreatment(a, idea) {
  const { brief } = assertCanCreate(a.id);
  if (idea && idea.activation_id !== a.id) throw httpError(400, "That idea belongs to another activation.");
  const conv = newConversation({ activation_id: a.id, kind: "treatment", brief_id: brief.id, idea_id: idea?.id || null, system: TREATMENT_SYSTEM });
  const content = briefAndTalent(brief);
  content.push({ type: "text", text: `The craft notes you can ask for with @@READ:\n${craftNotes().map((n) => `- ${n.title}`).join("\n")}` });
  if (idea) content.push({ type: "text", text: `${THE_ONE_TO_MAKE}\n\n${STOPPED_AT}\n\n${idea.text}` });
  addMessage(conv.id, "user", content);
  return { conversation: conv.id, job: jobView(enqueue("treatment", null, { conversationId: conv.id, fromSeq: 0 }, a.id)) };
}

/** The user's answer (to @@QUESTIONS, or to go on after the reply limit) goes back into the same conversation. */
on("POST", "/api/conversations/:id/reply", ({ params, body }) => replyTo(live("conversations", params.id), body));
export function replyTo(c, body) {
  if (c.kind !== "treatment") throw httpError(400, "Only a treatment conversation takes an answer.");
  if (!["questions", "unfinished"].includes(c.status)) throw httpError(409, c.status === "running" ? "It's still working." : "This conversation has finished.");
  const text = String(body.text ?? "");
  if (!text.trim()) throw httpError(400, "Write an answer first.");
  const seq = addMessage(c.id, "user", text, { note: "user" });
  touch(c.id, "running");
  return { job: jobView(enqueue("treatment", null, { conversationId: c.id, fromSeq: seq }, c.activation_id)), seq };
}

const MOVES = ["MORE", "TREATMENT", "QUESTIONS", "VIEWER", "CRITIC", "COLLEAGUE", "READ"];
/** The one move a reply ends with: a line of its own starting @@, and what follows it. */
export function parseMove(text) {
  const ls = String(text || "").split("\n");
  const hits = [];
  ls.forEach((l, i) => { const m = l.trim().match(/^@@([A-Z]+)(?![A-Z])(.*)$/); if (m && MOVES.includes(m[1])) hits.push({ i, kind: m[1], rest: m[2].trim() }); });
  if (hits.length !== 1) return { kind: null, found: hits.map((h) => h.kind) };
  const h = hits[0];
  return { kind: h.kind, payload: [h.rest, ...ls.slice(h.i + 1)].join("\n").trim() };
}
const WHICH_MOVE = "Which move is it? End your reply with exactly one of @@MORE, @@TREATMENT, @@QUESTIONS, @@VIEWER, @@CRITIC, @@COLLEAGUE or @@READ, on a line of its own, and what it needs after it.";
const FINISH = "That was your eleventh reply in a row; the next is the last one here. Please finish: end it with @@TREATMENT, or with @@QUESTIONS if you truly can't go on without an answer.";

registerHandler("treatment", async (payload, job) => {
  try { return await author(payload, job); }
  catch (e) { touch(payload.conversationId, "failed"); throw e; }
});
async function author({ conversationId, fromSeq = 0, parentId = null }, job) {
  const conv = live("conversations", conversationId);
  const b = live("briefs", conv.brief_id);
  const ctx = { jobId: job.id, activationId: conv.activation_id, conversationId: conv.id };
  let usd = 0;
  touch(conv.id, "running");
  for (;;) {
    const msgs = messagesOf(conv.id);
    const last = msgs.at(-1);
    const replies = msgs.filter((m) => m.role === "assistant" && m.seq > fromSeq).length;
    if (last.role === "user") {
      setLive(job.id, `author, reply ${replies + 1}`);
      const r = await converse({ system: TREATMENT_SYSTEM, messages: apiMessages(conv.id), purpose: "treatment", ...ctx, effort: "high" });
      usd += r.usd;
      addMessage(conv.id, "assistant", r.msg.content, { text: r.text, marker: parseMove(r.text).kind || "?" });
      continue;
    }
    // The last message is the author's: act on the move it ended with.
    const move = parseMove(last.text);
    if (move.kind === "TREATMENT" && move.payload) {
      // Stored once per author message, so a restart never makes a second copy.
      let t = one("SELECT * FROM treatments WHERE conversation_id=? AND json_extract(used,'$.seq')=?", conv.id, last.seq);
      if (!t) {
        const prev = one("SELECT MAX(version) v FROM treatments WHERE activation_id=?", conv.activation_id).v || 0;
        const used = { wishes: all("SELECT id FROM wishes WHERE activation_id=? AND deleted_at IS NULL", conv.activation_id).map((w) => w.id),
          files: all("SELECT id FROM files WHERE activation_id=? AND deleted_at IS NULL", conv.activation_id).map((f) => f.id), brief_version: b.version, seq: last.seq };
        t = insert("treatments", { id: newId("trt"), activation_id: conv.activation_id, brief_id: b.id, version: prev + 1, text: move.payload, source: "model",
          idea_id: conv.idea_id, parent_id: parentId, conversation_id: conv.id, used: JSON.stringify(used), job_id: job.id, created_at: now() });
        run("UPDATE activations SET updated_at=? WHERE id=?", now(), conv.activation_id);
      }
      // After the first @@TREATMENT in a conversation, the critic and the cold viewer read it once, automatically, and both go back.
      const first = !msgs.some((m) => m.role === "assistant" && m.seq < last.seq && m.marker === "TREATMENT");
      if (first) {
        setLive(job.id, "critic and cold viewer reading");
        const [critic, viewer] = await Promise.all(["critic", "viewer"].map((k) => readVersion(t, k, job.id, { auto: true })));
        usd += critic.usd + viewer.usd;
        const seq = addMessage(conv.id, "user", readersMessage({ critic: critic.text, viewer: viewer.text }), { note: "auto_readers" });
        for (const r of [critic.c, viewer.c]) update("conversations", r.id, { extra: JSON.stringify({ ...JSON.parse(one("SELECT extra FROM conversations WHERE id=?", r.id).extra), sent_seq: seq, sent_to: conv.id }) });
        fromSeq = seq; parentId = t.id; // the answer is a new version beside this one, with a fresh run of replies
        continue;
      }
      touch(conv.id, "done");
      return { treatment: t.id, version: t.version, usd };
    }
    if (move.kind === "QUESTIONS") { touch(conv.id, "questions"); return { questions: move.payload, usd }; }
    if (replies >= MAX_REPLIES) { touch(conv.id, "unfinished"); return { unfinished: true, usd }; }
    let reply, note = move.kind ? move.kind.toLowerCase() : "which";
    if (move.kind === "MORE") reply = GO_ON;
    else if (move.kind === "READ") {
      const n = craftNoteByTitle(move.payload);
      reply = n ? n.text : `There's no note called “${move.payload}”. The notes are:\n${craftNotes().map((x) => `- ${x.title}`).join("\n")}`;
    } else if (["CRITIC", "VIEWER", "COLLEAGUE"].includes(move.kind) && move.payload) {
      setLive(job.id, `${move.kind.toLowerCase()} reading`);
      const r = await reader(move.kind, move.payload, b, conv, last.seq, ctx);
      usd += r.usd;
      reply = `${READERS_PREFIX}\n\n${r.words}`;
    } else reply = WHICH_MOVE;
    if (replies === MAX_REPLIES - 1) reply += `\n\n${FINISH}`;
    addMessage(conv.id, "user", reply, { note });
  }
}

// ---------- 3. Readers, each in a fresh conversation ----------
/** Runs (or, after a restart, reuses) one reader for the author's message `seq`. Returns what the reader said. */
async function reader(kind, payload, b, parent, seq, ctx) {
  const once = async (k, system, userText, purpose) => {
    let c = one("SELECT * FROM conversations WHERE parent_id=? AND parent_seq=? AND kind=? AND status='done' ORDER BY created_at DESC LIMIT 1", parent.id, seq, k);
    if (c) return { text: messagesOf(c.id).find((m) => m.role === "assistant").text, usd: 0 };
    c = newConversation({ activation_id: parent.activation_id, kind: k, parent_id: parent.id, parent_seq: seq, brief_id: b.id, system });
    addMessage(c.id, "user", userText);
    const r = await converse({ system, messages: apiMessages(c.id), purpose, ...ctx, conversationId: c.id, effort: "medium" });
    addMessage(c.id, "assistant", r.msg.content, { text: r.text });
    touch(c.id, "done");
    return { text: r.text, usd: r.usd };
  };
  if (kind === "CRITIC") {
    const r = await once("critic", CRITIC_SYSTEM, dated(`THE BRIEF\n\n${briefJSON(b)}\n\nTHE DRAFT\n\n${payload}`), "critic");
    return { words: r.text, usd: r.usd };
  }
  if (kind === "COLLEAGUE") {
    const r = await once("colleague", COLLEAGUE_SYSTEM, dated(`THE BRIEF\n\n${briefJSON(b)}\n\nTHE IDEAS\n\n${payload}`), "colleague");
    return { words: r.text, usd: r.usd };
  }
  // Cold viewer: first the copy of what is seen and heard, then a new conversation given only that copy.
  const copy = await once("viewer_copy", `Today's date is ${today()}.`, `${VIEWER_COPY}\n\n${payload}`, "cold viewer (copy)");
  const seen = await once("viewer", VIEWER_SYSTEM, copy.text, "cold viewer");
  return { words: seen.text, usd: copy.usd + seen.usd };
}

// ---------- readers you run yourself, on any treatment version ----------
/** The author's conversation a version belongs to: its own, or the nearest earlier version's (for your edits). */
export function conversationOf(t) {
  for (let v = t, n = 0; v && n < 100; v = v.parent_id ? one("SELECT * FROM treatments WHERE id=?", v.parent_id) : null, n++)
    if (v.conversation_id) return one("SELECT * FROM conversations WHERE id=?", v.conversation_id);
  return null;
}
on("POST", "/api/treatments/:id/readers", ({ params, body }) => {
  const t = live("treatments", params.id);
  const kinds = [...new Set((body.kinds || []).filter((k) => ["critic", "viewer"].includes(k)))];
  if (!kinds.length) throw httpError(400, "Choose the critic, the cold viewer, or both.");
  if (!t.brief_id) throw httpError(400, "This version has no brief to read it against.");
  return { jobs: kinds.map((kind) => jobView(enqueue("version_reader", null, { treatmentId: t.id, kind }, t.activation_id))) };
});
/**
 * Runs one reader ("critic" or "viewer") on a treatment version, in fresh conversations.
 * After a restart, what this job already finished is reused. Returns the reader's conversation.
 */
async function readVersion(t, kind, jobId, extra = {}) {
  const b = live("briefs", t.brief_id);
  const ctx = { jobId, activationId: t.activation_id };
  const once = async (k, system, userText, purpose, more = {}) => {
    let c = one("SELECT * FROM conversations WHERE kind=? AND json_extract(extra,'$.jobId')=? AND json_extract(extra,'$.treatment_id')=? AND status='done'", k, jobId, t.id);
    if (c) return { c, text: messagesOf(c.id).find((m) => m.role === "assistant").text, usd: 0 };
    c = newConversation({ activation_id: t.activation_id, kind: k, brief_id: b.id, system, extra: { jobId, treatment_id: t.id, by: "user", ...extra, ...more } });
    addMessage(c.id, "user", userText);
    const r = await converse({ system, messages: apiMessages(c.id), purpose, ...ctx, conversationId: c.id, effort: "medium" });
    addMessage(c.id, "assistant", r.msg.content, { text: r.text });
    touch(c.id, "done");
    return { c, text: r.text, usd: r.usd };
  };
  if (kind === "critic") return once("critic", CRITIC_SYSTEM, dated(`THE BRIEF\n\n${briefJSON(b)}\n\nTHE DRAFT\n\n${t.text}`), "critic");
  const copy = await once("viewer_copy", `Today's date is ${today()}.`, `${VIEWER_COPY}\n\n${t.text}`, "cold viewer (copy)");
  const seen = await once("viewer", VIEWER_SYSTEM, copy.text, "cold viewer", { copy_id: copy.c.id });
  return { c: seen.c, text: seen.text, usd: copy.usd + seen.usd };
}
registerHandler("version_reader", async ({ treatmentId, kind }, job) => {
  setLive(job.id, kind === "critic" ? "critic reading" : "cold viewer reading");
  const r = await readVersion(live("treatments", treatmentId), kind, job.id);
  return { reader: r.c.id, usd: r.usd };
});

/** The readers you ticked (at most one critic and one viewer) and your note go back into the author's conversation. */
on("POST", "/api/treatments/:id/send", ({ params, body }) => sendToAuthor(live("treatments", params.id), body));
/** A version back to its author, with readers' words and/or a note; the answer is a new version beside it. */
export function sendToAuthor(t, body) {
  const conv = conversationOf(t);
  if (!conv) throw httpError(400, "This version was written by you from scratch, so there's no author conversation to send it into.");
  if (conv.status === "running") throw httpError(409, "The author is still working in that conversation.");
  const readers = [...new Set(body.reader_ids || [])].map((id) => live("conversations", id));
  for (const r of readers) {
    const x = JSON.parse(r.extra || "{}");
    if (x.treatment_id !== t.id || !["critic", "viewer"].includes(r.kind) || r.status !== "done") throw httpError(400, "Those readers didn't read this version.");
  }
  if (readers.filter((r) => r.kind === "critic").length > 1 || readers.filter((r) => r.kind === "viewer").length > 1) throw httpError(400, "Tick at most one critic and one viewer.");
  const note = String(body.note ?? "");
  if (!readers.length && !note.trim()) throw httpError(400, "Tick a reader, or write a note.");
  const words = (kind) => { const r = readers.find((x) => x.kind === kind); return r ? messagesOf(r.id).find((m) => m.role === "assistant").text : null; };
  const seq = addMessage(conv.id, "user", readersMessage({ critic: words("critic"), viewer: words("viewer"), note: note.trim() ? note : null, edited: t.conversation_id ? null : t.text }), { note: "readers" });
  for (const r of readers) update("conversations", r.id, { extra: JSON.stringify({ ...JSON.parse(r.extra), sent_seq: seq, sent_to: conv.id }) });
  touch(conv.id, "running");
  return { job: jobView(enqueue("treatment", null, { conversationId: conv.id, fromSeq: seq, parentId: t.id }, conv.activation_id)), seq };
}

// ---------- what the activation page sees ----------
export function convView(c) {
  const msgs = messagesOf(c.id).map((m) => ({ seq: m.seq, role: m.role, text: m.text, marker: m.marker, note: m.note, at: m.created_at,
    pictures: JSON.parse(m.content).filter((x) => x.type === "nodd_ref").length }));
  return { ...c, extra: JSON.parse(c.extra || "{}"), messages: msgs };
}
viewExtras.push((activationId) => {
  const convs = all("SELECT * FROM conversations WHERE activation_id=? ORDER BY created_at DESC", activationId);
  const cost = (ids) => one(`SELECT COALESCE(SUM(usd),0) usd FROM costs WHERE conversation_id IN (${ids.map(() => "?").join(",") || "''"})`, ...ids).usd;
  const runs = {};
  for (const c of convs.filter((x) => x.kind === "beginnings")) {
    const r = (runs[c.run_id] ||= { id: c.run_id, calls: 0, start: null, usd: 0 });
    r.calls++; r.usd += cost([c.id]);
    const start = JSON.parse(c.extra || "{}").start;
    if (start) r.start = start;
  }
  const treatments = convs.filter((x) => x.kind === "treatment").map((c) => {
    const kids = convs.filter((x) => x.parent_id === c.id).reverse().map(convView);
    const t = one("SELECT id, version FROM treatments WHERE conversation_id=?", c.id);
    return { ...convView(c), readers: kids, treatment: t || null, usd: cost([c.id, ...kids.map((k) => k.id)]) };
  });
  const versionReaders = convs.filter((x) => ["critic", "viewer"].includes(x.kind) && x.status === "done" && JSON.parse(x.extra || "{}").treatment_id).map((c) => {
    const v = convView(c);
    const copy = v.extra.copy_id ? messagesOf(v.extra.copy_id).find((m) => m.role === "assistant") : null;
    return { id: c.id, kind: c.kind, status: c.status, created_at: c.created_at, treatment_id: v.extra.treatment_id, sent_seq: v.extra.sent_seq ?? null,
      text: v.messages.find((m) => m.role === "assistant")?.text || "", copy: copy?.text || null, usd: cost([c.id, ...(v.extra.copy_id ? [v.extra.copy_id] : [])]) };
  });
  const authorOf = {};
  for (const t of all("SELECT id FROM treatments WHERE activation_id=?", activationId)) authorOf[t.id] = conversationOf(one("SELECT * FROM treatments WHERE id=?", t.id))?.id || null;
  return { runs, conversations: treatments, versionReaders, authorOf };
});
