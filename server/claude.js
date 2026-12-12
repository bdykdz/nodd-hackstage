// Claude Opus 5.5 calls: always dated, structured JSON out, cost written to the ledger.
import Anthropic from "@anthropic-ai/sdk";
import { insert, newId, now } from "./db.js";
import { today } from "./dates.js";

export const MODEL = "claude-opus-5-5";
// USD per million tokens (input, output, cache read, cache write 5m). Thinking is billed as output.
const PRICES = {
  "claude-opus-5-5": [4, 20, 0.2, 5],
  "claude-opus-5": [5, 25, 0.5, 6.25],
  "claude-opus-4-8": [5, 25, 0.5, 6.25],
};

let client;
function getClient() {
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
export async function askJSON({ system, content, schema, purpose, talentId, jobId, effort = "high" }) {
  const stream = getClient().beta.messages.stream({
    model: MODEL,
    max_tokens: 32000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort, format: { type: "json_schema", schema } },
    system: `Today's date is ${today()}. Anything dated before today has ended.\n\n${system}`,
    messages: [{ role: "user", content }],
  });
  const msg = await stream.finalMessage();
  // Bill each model that actually ran (fallbacks show up in usage.iterations).
  const its = msg.usage.iterations?.length ? msg.usage.iterations : [msg.usage];
  let usd = 0;
  for (const it of its) {
    const model = it.model || msg.model;
    const c = priceOf(model, it);
    usd += c;
    insert("costs", {
      id: newId("cost"), at: now(), provider: "anthropic", model, purpose, talent_id: talentId, job_id: jobId,
      input_tokens: it.input_tokens, output_tokens: it.output_tokens,
      cache_read: it.cache_read_input_tokens, cache_write: it.cache_creation_input_tokens, usd: c,
    });
  }
  if (msg.stop_reason === "refusal") throw new Error(`Claude declined (${msg.stop_details?.category || "no category"}): ${msg.stop_details?.explanation || ""}`);
  if (msg.stop_reason === "max_tokens") throw new Error("Claude ran out of output room; try again with a shorter request.");
  const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return { data: JSON.parse(text), usd, model: msg.model };
}

export function imageBlock(buf, mime) {
  return { type: "image", source: { type: "base64", media_type: mime, data: buf.toString("base64") } };
}
