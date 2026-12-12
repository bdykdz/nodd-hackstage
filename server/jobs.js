// Background jobs kept in SQLite. Anything left "running" when the server stopped is re-queued at start.
import fs from "node:fs";
import { all, insert, logEvent, newId, now, one, run, update } from "./db.js";
import { askJSON, imageBlock } from "./claude.js";
import { codexDraw } from "./codex.js";
import { imagePath, readVerified, storeImage } from "./media.js";
import { SECTIONS, assertPictureAllowed, loadTalent, talentContext } from "./talents.js";

const LANES = { claude: 3, codex: 2 };
const laneOf = (kind) => (kind === "draw" ? "codex" : "claude");
const active = { claude: 0, codex: 0 };
const live = new Map(); // job id -> last log line (in memory only)

export function enqueue(kind, talentId, payload) {
  const job = insert("jobs", { id: newId("job"), kind, talent_id: talentId, payload: JSON.stringify(payload), status: "queued", created_at: now() });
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
      const kinds = lane === "codex" ? ["draw"] : Object.keys(HANDLERS).filter((k) => k !== "draw");
      const job = one(`SELECT * FROM jobs WHERE status='queued' AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY created_at LIMIT 1`, ...kinds);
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
  } catch (e) {
    console.error(`job ${job.id} (${job.kind}) failed:`, e.message);
    update("jobs", job.id, { status: "failed", error: e.message, finished_at: now() });
  }
}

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
    const { data, usd } = await askJSON({
      purpose: "propose talents", talentId: p.talent_id, jobId: job.id, schema,
      system: [
        "You work with Nodd, a content studio for whoever holds a talent's image rights (a music label, an agency, a creator).",
        "Each talent gets an AI twin who stars in short video ads, mostly for the Romanian market.",
        "You are inventing synthetic talents: fictional people who must not be, resemble or imitate any real person.",
        "For each one write a life, not a list of features: what they do all day, what they own, what they would never wear, the specific small things that make them someone rather than a type.",
        "Make the proposals genuinely different from one another. The person choosing between them is the user; give them real alternatives.",
        "handle is a social account name starting with @. kind is artist (they make music or art) or creator (they make content). category is a short label in the user's language.",
        "pitch is one sentence on why this person fits the brief.",
      ].join("\n"),
      content: [{ type: "text", text: `Brief:\n${brief}\n\nPropose ${count} talents.` }],
    });
    run("UPDATE proposals SET options=? WHERE id=?", JSON.stringify(data.talents), proposalId);
    logEvent(p.talent_id, "proposals.ready", { proposalId, count: data.talents.length, usd });
    return { count: data.talents.length, usd };
  },

  // Life + layout -> an image prompt the user can read and edit before drawing.
  async image_prompt({ promptId, layout, notes, refs = [] }, job) {
    const row = one("SELECT * FROM image_prompts WHERE id=?", promptId);
    const t = loadTalent(row.talent_id);
    const pics = talentPictures(t, refs);
    const { data, usd } = await askJSON({
      purpose: "image prompt", talentId: t.id, jobId: job.id,
      schema: { type: "object", additionalProperties: false, required: ["prompt"], properties: { prompt: { type: "string" } } },
      system: [
        "You write prompts for an image model that will draw a talent's avatar (their AI twin) for Nodd, a studio making short video ads mostly for the Romanian market.",
        "Follow the user's layout exactly. Ground every visual choice (face, body, hair, clothes, objects, wear and tear) in the life you are given, so the picture shows this specific person and not a generic model.",
        "If reference pictures are attached, they show this same person: describe them faithfully and say they are the references.",
        "Write the prompt in English, ready to paste into the image model. Do not add instructions about beauty or retouching; the user controls that separately.",
      ].join("\n"),
      content: [
        ...pics,
        { type: "text", text: `${talentContext(t)}\n\nLayout:\n${layout}${notes ? `\n\nNotes from the user:\n${notes}` : ""}` },
      ],
    });
    run("UPDATE image_prompts SET text=? WHERE id=?", data.prompt, promptId);
    logEvent(t.id, "image_prompt.ready", { promptId, usd });
    return { usd };
  },

  // One picture through Codex. Each picture is a new version; nothing is overwritten.
  async draw({ prompt, refs = [], parentId, instruction }, job) {
    const t = loadTalent(job.talent_id);
    if (t.origin === "real") assertPictureAllowed(t, "openai");
    const refPaths = [];
    for (const id of refs) {
      assertPictureAllowed(t, "openai");
      const { img } = readVerified(id); // refuses a picture whose hash changed
      refPaths.push(imagePath(img));
    }
    const { files } = await codexDraw({ prompt, refPaths, jobId: job.id, talentId: t.id, onLog: (l) => live.set(job.id, l) });
    const made = [];
    for (const f of files) {
      const img = storeImage(fs.readFileSync(f), {
        talent_id: t.id, source: "codex", prompt, instruction: instruction || null,
        parent_id: parentId || null, refs: JSON.stringify(refs), job_id: job.id,
      });
      made.push(img.id);
    }
    logEvent(t.id, parentId ? "image.edited" : "image.drawn", { images: made, parentId: parentId || null, instruction: instruction || null });
    return { images: made };
  },

  // Proposed DNA lines; the user confirms, corrects or deletes each one.
  async propose_dna({ sections }, job) {
    const t = loadTalent(job.talent_id);
    const pics = t.avatar_image_id ? talentPictures(t, [t.avatar_image_id]) : [];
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

export const jobsFor = (talentId) => all("SELECT * FROM jobs WHERE talent_id=? ORDER BY created_at DESC LIMIT 60", talentId).map(jobView);
