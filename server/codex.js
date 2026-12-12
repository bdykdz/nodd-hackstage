// Pictures through Codex CLI signed in with ChatGPT (no extra cost).
// Runs from an empty folder, no OpenAI API key in its environment, one image tool call with the prompt verbatim.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CACHE } from "./env.js";
import { insert, newId, now } from "./db.js";
import { today } from "./dates.js";

const GEN_DIR = path.join(os.homedir(), ".codex", "generated_images");

function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^OPENAI_/i.test(k) || /^(ANTHROPIC|OPENROUTER|ELEVENLABS)_/i.test(k)) delete env[k];
  }
  return env;
}

export function wrapperMessage(prompt, refCount) {
  return [
    `Today's date is ${today()}.`,
    "Use your built-in image generation tool exactly once.",
    "Give it the prompt between the markers below verbatim: do not change, shorten, translate, add to or remove anything.",
    refCount ? `The ${refCount} attached picture(s) are the reference picture(s) for this generation; pass them to the image tool as references.` : "",
    "Do not run commands, do not write files, and do not reply with anything else.",
    "<<<PROMPT",
    prompt,
    "PROMPT>>>",
  ].filter(Boolean).join("\n");
}

/** Returns { files: [absolute paths of generated images], threadId, usage, log } */
export async function codexDraw({ prompt, refPaths = [], jobId, talentId, onLog }) {
  const dir = path.join(CACHE, "codex-runs", jobId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true }); // empty working folder
  const args = ["exec", "--json", "--skip-git-repo-check", "-s", "read-only"];
  for (const r of refPaths) args.push("-i", r);
  args.push("--", wrapperMessage(prompt, refPaths.length));

  let threadId = null, usage = null, lastText = "", stderr = "";
  const out = [];
  await new Promise((resolve, reject) => {
    const p = spawn("codex", args, { cwd: dir, env: cleanEnv(), stdio: ["ignore", "pipe", "pipe"] });
    const timer = setTimeout(() => { p.kill("SIGTERM"); reject(new Error("Codex took longer than 15 minutes.")); }, 15 * 60 * 1000);
    let buf = "";
    p.stdout.on("data", (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        out.push(line);
        try {
          const ev = JSON.parse(line);
          if (ev.type === "thread.started") threadId = ev.thread_id;
          if (ev.type === "turn.completed") usage = ev.usage;
          if (ev.item?.type === "agent_message" && ev.item.text) lastText = ev.item.text;
          onLog?.(ev.type + (ev.item?.type ? `:${ev.item.type}` : ""));
        } catch { /* non-JSON line */ }
      }
    });
    p.stderr.on("data", (d) => { stderr += d; });
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      fs.writeFileSync(path.join(CACHE, "codex-runs", `${jobId}.jsonl`), out.join("\n"));
      if (code !== 0) reject(new Error(`Codex exited with code ${code}: ${stderr.slice(-500)}`));
      else resolve();
    });
  });
  fs.rmSync(dir, { recursive: true, force: true });
  if (!threadId) throw new Error("Codex did not report a thread id.");
  insert("costs", {
    id: newId("cost"), at: now(), provider: "codex", model: "codex (ChatGPT sign-in)", purpose: "picture",
    talent_id: talentId, job_id: jobId, input_tokens: usage?.input_tokens, output_tokens: usage?.output_tokens,
    usd: 0, note: "Covered by the ChatGPT plan; no extra cost.",
  });
  const gdir = path.join(GEN_DIR, threadId);
  const files = fs.existsSync(gdir)
    ? fs.readdirSync(gdir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).map((f) => path.join(gdir, f))
      .sort((a, b) => fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs)
    : [];
  if (!files.length) throw new Error(`Codex made no picture.${lastText ? ` It said: ${lastText.slice(0, 400)}` : ""}`);
  return { files, threadId, usage };
}
