// Background jobs kept in SQLite. Anything left "running" when the server stopped is re-queued at start.
import fs from "node:fs";
import { all, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { askJSON, imageBlock } from "./claude.js";
import { codexDraw } from "./codex.js";
import { agyDraw, agyStatus } from "./agy.js";
import { sheetPrompt } from "./prompts.js";
import { imagePath, readVerified, storeImage } from "./media.js";
import { SECTIONS, assertPictureAllowed, loadTalent, talentContext } from "./talents.js";
import { jobLive } from "./live.js";

const LANES = { claude: 12, codex: 2, agy: 1, video: 4, render: 1, voice: 1 };
const active = { claude: 0, codex: 0, agy: 0, video: 0, render: 0, voice: 0 };
const TOOL = "COALESCE(json_extract(payload,'$.tool'),'codex')";
const LANE_SQL = {
  claude: "kind NOT IN ('draw','clip_submit','clip_poll','export_render','relabel','sound_swap','line_fix','voice_send','image_send')",
  render: "kind IN ('export_render','relabel','sound_swap','line_fix')", // ffmpeg, one at a time
  voice: "kind = 'voice_send'", // ElevenLabs, one card at a time (each card's requests are sent once, in order)
  video: "kind IN ('clip_submit','clip_poll','image_send')", // waiting on OpenRouter, not on Claude
  codex: `kind = 'draw' AND ${TOOL} IN ('codex','free')`,
  agy: `kind = 'draw' AND ${TOOL} = 'agy'`,
};
const lines = new Map(); // job id -> last log line (in memory only); a change is announced to open pages (server/live.js)
const live = { get: (id) => lines.get(id), delete: (id) => lines.delete(id), set: (id, l) => { if (lines.get(id) !== l) { lines.set(id, l); jobLive(id); } } };

export function enqueue(kind, talentId, payload, activationId = null) {
  const job = insert("jobs", { id: newId("job"), kind, talent_id: talentId, activation_id: activationId, payload: JSON.stringify(payload), status: "queued", created_at: now() });
  setImmediate(pump);
  return job;
}

export function jobView(j) {
  return { ...j, payload: JSON.parse(j.payload), result: j.result ? JSON.parse(j.result) : null, live: live.get(j.id) || null };
}

export function startWorker() {
  const n = run("UPDATE jobs SET status='queued', error='resumed after restart' WHERE status='running'").changes;
  if (n) console.log(`Re-queued ${n} job(s) interrupted by the last stop.`);
  pump();
  setInterval(pump, 3000).unref();
}

function pump() {
  for (const lane of Object.keys(LANES)) {
    while (active[lane] < LANES[lane]) {
      const job = one(`SELECT * FROM jobs WHERE status='queued' AND ${LANE_SQL[lane]} ORDER BY created_at LIMIT 1`);
      if (!job) break;
      const claimed = run("UPDATE jobs SET status='running', started_at=?, attempts=attempts+1 WHERE id=? AND status='queued'", now(), job.id).changes;
      if (!claimed) continue;
      active[lane]++;
      runJob(job).finally(() => { active[lane]--; live.delete(job.id); setImmediate(pump); });
    }
  }
}

async function runJob(job) {
  try {
    const result = await HANDLERS[job.kind](JSON.parse(job.payload), job);
    update("jobs", job.id, { status: "done", result: JSON.stringify(result ?? {}), error: null, finished_at: now() });
    ended(job, "done", result);
  } catch (e) {
    console.error(`job ${job.id} (${job.kind}) failed:`, e.message);
    update("jobs", job.id, { status: "failed", error: e.message, finished_at: now() });
    ended(job, "failed", null);
  }
}
const endHooks = [];
/** Code that wants to know when a job has finished (server/notify.js: push notifications). A hook never breaks the worker. */
export const onJobEnd = (fn) => { endHooks.push(fn); };
function ended(job, status, result) { for (const f of endHooks) try { f(job, status, result); } catch (e) { console.error(`job end hook (${job.kind}): ${e.message}`); } }

/** Picture of the talent, as a Claude image block, only if consent allows and the hash matches. */
function talentPictures(t, ids) {
  const blocks = [];
  for (const id of ids.filter(Boolean)) {
    assertPictureAllowed(t, "anthropic");
    const { img, buf } = readVerified(id);
    blocks.push(imageBlock(buf, img.mime));
  }
  return blocks;
}

const HANDLERS = {
  // A brief (kind of brand or audience) -> a few invented talents to choose from.
  async propose_talents({ proposalId, brief, count }, job) {
    const p = one("SELECT * FROM proposals WHERE id=?", proposalId);
    const schema = {
      type: "object", additionalProperties: false, required: ["talents"],
      properties: { talents: { type: "array", items: {
        type: "object", additionalProperties: false,
        required: ["name", "handle", "kind", "category", "life", "pitch"],
        properties: {
          name: { type: "string" }, handle: { type: "string" },
          kind: { type: "string", enum: ["artist", "creator"] }, category: { type: "string" },
          life: { type: "string" }, pitch: { type: "string" },
        } } } },
    };
    const { data, usd, opened } = await askJSON({
      purpose: "propose talents", talentId: p.talent_id, jobId: job.id, schema, notes: ["avatars"],
      system: [
        "You work with Nodd, a content studio for whoever holds a talent's image rights (a music label, an agency, a creator).",
        "Each talent gets an AI twin who stars in short video ads, mostly for the Romanian market.",
        "You are inventing synthetic talents: fictional people who must not be, resemble or imitate any real person.",
        "Propose each one as a short life. The user chooses between them.",
        "The user's craft notes are available through open_notes.",
        "handle is a social account name starting with @. kind is artist (they make music or art) or creator (they make content). category is a short label in the user's language.",
        "pitch is one sentence on why this person fits the brief.",
      ].join("\n"),
      content: [{ type: "text", text: `Brief:\n${brief}\n\nPropose ${count} talents.` }],
    });
    run("UPDATE proposals SET options=? WHERE id=?", JSON.stringify(data.talents), proposalId);
    logEvent(p.talent_id, "proposals.ready", { proposalId, count: data.talents.length, usd, opened });
    return { count: data.talents.length, usd };
  },

  // Life -> a prompt for face candidates (the user picks one by eye; the sheet is built from it).
  async face_prompt({ promptId, notes, refs = [] }, job) {
    const row = one("SELECT * FROM image_prompts WHERE id=?", promptId);
    const t = loadTalent(row.talent_id);
    const pics = talentPictures(t, refs);
    const { data, usd, opened } = await askJSON({
      purpose: "face prompt", talentId: t.id, jobId: job.id, notes: ["avatars"],
      schema: { type: "object", additionalProperties: false, required: ["prompt"], properties: { prompt: { type: "string" } } },
      system: [
        "You write a prompt for an image model that will draw candidate pictures of a talent's face for Nodd, a studio making short video ads mostly for the Romanian market.",
        "The user picks one candidate by eye; the character sheet is built from it afterwards. Draw the face from the life you are given.",
        "If reference pictures are attached, they show this same person.",
        "Write the prompt in English, ready to paste into the image model. The user adds any line about beautifying separately.",
        "The user's craft notes are available through open_notes.",
      ].join("\n"),
      content: [...pics, { type: "text", text: `${talentContext(t)}${notes ? `\n\nNotes from the user:\n${notes}` : ""}` }],
    });
    run("UPDATE image_prompts SET text=? WHERE id=?", data.prompt, promptId);
    logEvent(t.id, "face_prompt.ready", { promptId, usd, opened });
    return { usd, opened };
  },

  // The user's exact sheet prompt; Claude fills only the [brackets], looking at the picked face if there is one.
  // `extra` (a look, server/looks.js): more pictures of the talent with what each is, a line for the instructions, more fields.
  async sheet_fill({ promptId, notes, extra = null }, job) {
    const row = one("SELECT * FROM image_prompts WHERE id=?", promptId);
    const t = loadTalent(row.talent_id);
    const pics = row.face_id ? talentPictures(t, [row.face_id]) : [];
    const more = (extra?.pictures || []).flatMap((p) => [{ type: "text", text: p.what }, ...talentPictures(t, [p.id])]);
    const fromFace = !!row.face_id;
    const shape = sheetPrompt({ noun: "[man/woman]", his: "[his/her]", him: "[him/her]", footwear: "[shoes/boots]", fromFace,
      faceFeatures: "[the exact features that make it this face]", hairPaintMarks: "[hair, paint, marks]",
      who: "[Who they are, in two or three sentences: their life, and why they dress as they do. Then the clothes, each piece with its material, its wear and who made it. Then build, height and silhouette in one image (\"the silhouette of a bear standing up\").]" });
    const props = {
      noun: { type: "string", description: "fills [man/woman]" },
      his: { type: "string", description: "fills [his/her]" },
      him: { type: "string", description: "fills [him/her]" },
      footwear: { type: "string", description: "fills [shoes/boots]" },
      who: { type: "string", description: "fills the paragraph in brackets" },
    };
    if (fromFace) {
      props.face_features = { type: "string", description: "fills [the exact features that make it this face], as seen in the reference picture" };
      props.hair_paint_marks = { type: "string", description: "fills [hair, paint, marks], as seen in the reference picture" };
    }
    Object.assign(props, extra?.fields || {});
    const { data, usd, opened } = await askJSON({
      purpose: extra?.purpose || "sheet prompt", talentId: t.id, jobId: job.id, notes: ["avatars"],
      schema: { type: "object", additionalProperties: false, required: Object.keys(props), properties: props },
      system: [
        "You fill in the bracketed parts of the user's character-sheet prompt for a talent's avatar. Everything outside the brackets is the user's exact wording and stays as it is; you write only the brackets.",
        fromFace ? (extra ? "The first attached picture is the person's face (their own front photo); the sheet is built from it." : "The attached picture is the face the user picked; the sheet is built from it.") : "There is no picked face; the sheet is drawn from the life alone.",
        ...(extra?.system ? [extra.system] : []),
        "The user's craft notes are available through open_notes.",
        "The prompt, with its brackets:",
        shape,
      ].join("\n\n"),
      content: [...pics, ...more, { type: "text", text: `${talentContext(t)}${notes ? `\n\nNotes from the user:\n${notes}` : ""}` }],
    });
    const text = sheetPrompt({ noun: data.noun, his: data.his, him: data.him, footwear: data.footwear, fromFace,
      faceFeatures: data.face_features, hairPaintMarks: data.hair_paint_marks, who: data.who });
    run("UPDATE image_prompts SET text=?, fills=? WHERE id=?", text, JSON.stringify(data), promptId);
    logEvent(t.id, "sheet_prompt.ready", { promptId, usd, opened, fromFace });
    return { usd, opened };
  },

  // One picture through the chosen tool. Each picture is a new version; nothing is overwritten.
  async draw({ prompt, refs = [], parentId, instruction, tool = "codex", kind = "free" }, job) {
    const t = loadTalent(job.talent_id);
    if (t.origin === "real") assertPictureAllowed(t, tool === "agy" ? "google" : "openai");
    const refPaths = refs.map((id) => imagePath(readVerified(id).img)); // refuses a picture whose hash changed
    const onLog = (l) => live.set(job.id, l);
    let used = tool === "agy" ? "agy" : "codex", note = null, files;
    try {
      files = (used === "agy" ? await agyDraw({ prompt, refPaths, jobId: job.id, talentId: t.id, onLog })
        : await codexDraw({ prompt, refPaths, jobId: job.id, talentId: t.id, onLog })).files;
    } catch (e) {
      const other = used === "agy" ? "Codex" : "Nano Banana";
      if (tool === "free" && e.quota) {
        const st = await agyStatus({ fresh: true });
        if (!st.available) throw new Error(`Codex is out of quota, and Nano Banana is unavailable: ${st.reason}`);
        if (t.origin === "real") assertPictureAllowed(t, "google");
        used = "agy";
        note = "Codex was out of quota; drawn with Nano Banana (you chose “whichever is free”).";
        live.set(job.id, note);
        files = (await agyDraw({ prompt, refPaths, jobId: job.id, talentId: t.id, onLog })).files;
      } else if (e.quota || e.unavailable) {
        throw new Error(`${e.message} — you can retry this picture with ${other}.`);
      } else throw e;
    }
    const made = [];
    for (const f of files) {
      const img = storeImage(fs.readFileSync(f), {
        talent_id: t.id, source: "generated", tool: used, kind, prompt, instruction: instruction || null,
        parent_id: parentId || null, refs: JSON.stringify(refs), job_id: job.id, note,
      });
      made.push(img.id);
    }
    logEvent(t.id, parentId ? "image.edited" : "image.drawn", { images: made, kind, tool: used, parentId: parentId || null, instruction: instruction || null, note });
    return { images: made, tool: used, note };
  },

  // Proposed DNA lines; the user confirms, corrects or deletes each one.
  async propose_dna({ sections, noPicture }, job) {
    const t = loadTalent(job.talent_id);
    const pics = t.avatar_image_id && !noPicture ? talentPictures(t, [t.avatar_image_id]) : [];
    const existing = all("SELECT * FROM dna WHERE talent_id=?", t.id);
    const props = {};
    for (const s of sections) props[s] = { type: "array", items: { type: "string" } };
    const schema = { type: "object", additionalProperties: false, required: sections, properties: props };
    const fmt = (ls) => ls.map((l) => `- [${l.section}] ${l.text}`).join("\n") || "(none)";
    const { data, usd } = await askJSON({
      purpose: "propose DNA", talentId: t.id, jobId: job.id, schema,
      system: [
        "You propose a talent's DNA for Nodd: short lines that let anyone write and shoot ads in which this person is unmistakably themselves.",
        `The lists are: ${sections.map((s) => `${s} = ${SECTIONS[s]}`).join("; ")}.`,
        "Each line is short and concrete, drawn from their life and (if attached) their picture. Phrases they would say may be in Romanian.",
        "Do not repeat lines that already exist, and do not bring back lines the user deleted.",
        "Propose a handful of lines per list; the user will confirm, correct or delete each.",
      ].join("\n"),
      content: [
        ...pics,
        { type: "text", text: `${talentContext(t, { withDna: false })}\n\nLines already kept:\n${fmt(existing.filter((l) => !l.deleted_at))}\n\nLines the user deleted:\n${fmt(existing.filter((l) => l.deleted_at))}\n\nPropose lines for: ${sections.join(", ")}.` },
      ],
    });
    let n = 0;
    for (const s of sections) for (const text of data[s] || []) {
      insert("dna", { id: newId("dna"), talent_id: t.id, section: s, text, status: "proposed", source: "model", job_id: job.id, created_at: now(), updated_at: now() });
      n++;
    }
    logEvent(t.id, "dna.proposed", { lines: n, usd });
    return { lines: n, usd };
  },
};

/** A progress line for a running job (shown on the page, kept in memory only). */
export function setLive(jobId, line) { live.set(jobId, line); }

/** Other modules add their own job kinds (they run in the Claude lane). */
export function registerHandler(kind, fn) { HANDLERS[kind] = fn; }

export const jobsFor = (talentId) => all("SELECT * FROM jobs WHERE talent_id=? ORDER BY created_at DESC LIMIT 60", talentId).map(jobView);
