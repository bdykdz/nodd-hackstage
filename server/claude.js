// Claude Opus 5.5 calls: always dated, structured JSON out, cost written to the ledger.
import Anthropic from "@anthropic-ai/sdk";
import { getSetting, insert, newId, now, one } from "./db.js";
import fs from "node:fs";
import path from "node:path";
import { today } from "./dates.js";
import { ROOT } from "./env.js";

// Craft notes the user wrote. Models may open them through a tool; they are never pasted into instructions.
export const NOTES = {
  avatars: { file: "docs/craft/avatars.md", about: "Building an avatar: lives before looks, face candidates, the character sheet prompt, supporting people, editing instead of redrawing, what to look for, the image tools." },
  editing: { file: "docs/craft/editing.md", about: "Editing: exact words laid on in editing, repairing words the model wrote wrong in a still shot (and when it can't be done), the AI label, joining clips, sound, export checks." },
};
function notesTool(names) {
  return {
    name: "open_notes",
    description: `Open one of the user's craft notes. They are notes you may read when they would help, not rules to apply mechanically. Available: ${names.map((n) => `${n} — ${NOTES[n].about}`).join(" | ")}`,
    input_schema: { type: "object", additionalProperties: false, required: ["name"], properties: { name: { type: "string", enum: names } } },
  };
}
/** The craft notes from docs/craft/ideas.md, one file each in docs/craft/notes; asked for by title (@@READ). */
export function craftNotes(folder = "docs/craft/notes") {
  const dir = path.join(ROOT, folder);
  return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f) => {
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    return { file: f, title: text.split("\n")[0].replace(/^#+\s*/, "").trim(), text };
  });
}
const loose = (s) => String(s || "").toLowerCase().replace(/[’']/g, "'").replace(/[^a-z0-9']+/g, " ").trim();
export function craftNoteByTitle(title, folder) {
  const want = loose(String(title || "").split("\n").find((l) => l.trim()) || "");
  const notes = craftNotes(folder);
  return notes.find((n) => loose(n.title) === want) || notes.find((n) => want && (want.includes(loose(n.title)) || loose(n.title).includes(want))) || null;
}
function readNote(name) {
  const n = NOTES[name];
  if (!n) return `No note called ${name}.`;
  return fs.readFileSync(path.join(ROOT, n.file), "utf8");
}

export const MODEL = "claude-opus-5-5";
// USD per million tokens (input, output, cache read, cache write 5m). Thinking is billed as output.
const PRICES = {
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-opus-5": [5, 25, 0.5, 6.25],
  "claude-opus-4-8": [5, 25, 0.5, 6.25],
};

let client;
function getClient() {
  if (process.env.NODD_NO_CLAUDE) throw new Error("Claude calls are off here (smoke test)."); // tests never spend
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY is not set in .env");
  return (client ||= new Anthropic());
}

function priceOf(model, u) {
  const p = PRICES[model] || PRICES[MODEL];
  return ((u.input_tokens || 0) * p[0] + (u.output_tokens || 0) * p[1] +
    (u.cache_read_input_tokens || 0) * p[2] + (u.cache_creation_input_tokens || 0) * p[3]) / 1e6;
}

/**
 * Ask Claude for JSON matching `schema`. `content` is a user content array (text and images).
 * Every call starts its system prompt with today's date.
 */
// The smoke test only: a purpose named in NODD_FAKE_CLAUDE (comma-separated) gets a stand-in answer (the caller's `fake`, else
// one made from the schema); nothing is sent and nothing is billed. Every other call is unchanged (NODD_NO_CLAUDE still refuses).
// With NODD_FAKE_CLAUDE set (the smoke test only), the setting "test.fake_claude" can name more purposes for a while.
const fakeOn = (purpose) => String(process.env.NODD_FAKE_CLAUDE || "").split(",").map((s) => s.trim()).filter(Boolean).includes(purpose)
  || (!!process.env.NODD_FAKE_CLAUDE && (getSetting("test.fake_claude") || []).includes(purpose));
const fakeFrom = (schema) => Object.fromEntries(Object.entries(schema?.properties || {}).map(([k, v]) => [k, ["integer", "number"].includes(v.type) ? 1 : v.type === "array" ? [] : v.type === "boolean" ? false : `(test) ${k}`]));

// The demo's daily Claude budget (NODD_CLAUDE_DAILY_USD): past it, calls are refused (nothing sent).
function demoBudget() {
  const cap = Number(process.env.NODD_CLAUDE_DAILY_USD || 0);
  if (!cap) return;
  const spent = one("SELECT COALESCE(SUM(usd),0) s FROM costs WHERE provider='anthropic' AND at >= ?", [new Date().toISOString().slice(0, 10), process.env.NODD_DEMO_START || ""].sort().at(-1))?.s || 0;
  if (spent >= cap) throw new Error(`The demo's Claude budget for today ($${cap}) is used up; try again tomorrow.`);
}

export async function askJSON({ system, content, schema, purpose, talentId, jobId, activationId, effort = "high", notes = [], fake = null }) {
  if (fakeOn(purpose)) return { data: fake ? fake() : fakeFrom(schema), usd: 0, model: "fake (test)", opened: [] };
  demoBudget();
  const messages = [{ role: "user", content }];
  const tools = notes.length ? [notesTool(notes)] : undefined;
  const opened = [];
  let total = 0, msg, loose = false;
  for (let turn = 0; turn < 6; turn++) {
    const stream = getClient().beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      thinking: { type: "adaptive" },
      output_config: loose ? { effort } : { effort, format: { type: "json_schema", schema } },
      system: `Today's date is ${today()}. Anything dated before today has ended.\n\n${system}${loose ? `\n\nAnswer with ONE JSON object only (no prose, no code fences) matching this JSON schema exactly:\n${JSON.stringify(schema)}` : ""}`,
      messages,
      ...(tools ? { tools } : {}),
    });
    try { msg = await stream.finalMessage(); }
    catch (e) {
      // the API refuses a schema whose compiled grammar is too large (400, nothing billed): ask once more with the schema in the prompt
      if (!loose && e?.status === 400 && /grammar is too large/i.test(e.message || "")) { loose = true; turn--; continue; }
      throw e;
    }
    total += bill(msg, { purpose, talentId, jobId, activationId });
    if (msg.stop_reason === "refusal") throw new Error(`Claude declined (${msg.stop_details?.category || "no category"}): ${msg.stop_details?.explanation || ""}`);
    if (msg.stop_reason === "max_tokens") throw new Error("Claude ran out of output room; try again with a shorter request.");
    if (msg.stop_reason !== "tool_use") break;
    messages.push({ role: "assistant", content: msg.content });
    const results = msg.content.filter((b) => b.type === "tool_use").map((b) => {
      opened.push(b.input?.name);
      return { type: "tool_result", tool_use_id: b.id, content: b.name === "open_notes" ? readNote(b.input?.name) : `Unknown tool ${b.name}`, is_error: b.name !== "open_notes" };
    });
    messages.push({ role: "user", content: results });
  }
  let text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (loose) { const a = text.indexOf("{"), b = text.lastIndexOf("}"); if (a >= 0 && b > a) text = text.slice(a, b + 1); }
  return { data: JSON.parse(text), usd: total, model: msg.model, opened };
}

/**
 * One plain-text call: the system prompt goes exactly as given (no date added to it; callers put
 * today's date in the user message where the user's prompt allows it). `messages` is the whole
 * conversation so far, assistant turns passed back unchanged. Returns the message and its cost.
 */
export async function converse({ system, messages, purpose, talentId, jobId, activationId, conversationId, effort = "high", maxTokens = 32000 }) {
  demoBudget();
  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort },
    ...(system ? { system } : {}),
    messages,
  });
  const msg = await stream.finalMessage();
  const usd = bill(msg, { purpose, talentId, jobId, activationId, conversationId });
  if (msg.stop_reason === "refusal") throw new Error(`Claude declined (${msg.stop_details?.category || "no category"}): ${msg.stop_details?.explanation || ""}`);
  if (msg.stop_reason === "max_tokens") throw new Error("Claude ran out of output room in one reply.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return { msg, text, usd };
}

/** Writes each model that ran (fallbacks show up in usage.iterations) to the ledger; returns USD. */
function bill(msg, { purpose, talentId, jobId, activationId, conversationId }) {
  const its = msg.usage.iterations?.length ? msg.usage.iterations : [msg.usage];
  let usd = 0;
  for (const it of its) {
    const model = it.model || msg.model;
    const c = priceOf(model, it);
    usd += c;
    insert("costs", {
      id: newId("cost"), at: now(), provider: "anthropic", model, purpose, talent_id: talentId, job_id: jobId, activation_id: activationId, conversation_id: conversationId,
      input_tokens: it.input_tokens, output_tokens: it.output_tokens,
      cache_read: it.cache_read_input_tokens, cache_write: it.cache_creation_input_tokens, usd: c,
    });
  }
  return usd;
}

export function imageBlock(buf, mime) {
  return { type: "image", source: { type: "base64", media_type: mime, data: buf.toString("base64") } };
}
