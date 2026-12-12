// Nano Banana through the agy CLI (Antigravity), as a second image tool next to Codex.
// Not used until (1) `agy usage` answers (signed in) and (2) someone has checked that a picture costs nothing extra
// and recorded it (setting "agy.free_verified"). If a picture would cost money it falls under the click rule.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CACHE } from "./env.js";
import { getSetting, insert, newId, now } from "./db.js";
import { today } from "./dates.js";
import { imageToolMessage } from "./prompts.js";
import { QUOTA } from "./codex.js";

const BRAIN = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");

function runAgy(args, { cwd, timeoutMs = 30000 } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^(OPENAI|ANTHROPIC|OPENROUTER|ELEVENLABS)_/i.test(k)) delete env[k];
    const p = spawn("agy", args, { cwd: cwd || os.tmpdir(), env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => p.kill("SIGTERM"), timeoutMs);
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out, err: String(e.message) }); });
    p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

let cached = null;
/** { available, reason, usage } — cached for a minute. */
export async function agyStatus({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cached.at < 60000) return cached.v;
  const r = await runAgy(["usage"]);
  const text = (r.out + r.err).trim();
  let v;
  if (r.code !== 0 || /sign in/i.test(text)) v = { available: false, reason: `agy is not signed in for this server user (it says: “${text.split("\n").pop().slice(0, 160)}”).`, usage: null };
  else {
    const verified = getSetting("agy.free_verified");
    v = verified
      ? { available: true, reason: `Checked ${verified.on}: ${verified.note}`, usage: text }
      : { available: false, reason: "agy is signed in, but nobody has yet checked with `agy usage` that a picture costs nothing extra.", usage: text };
  }
  cached = { at: Date.now(), v };
  return v;
}

/** One picture through agy. Untested until agy is signed in on this server. */
export async function agyDraw({ prompt, refPaths = [], jobId, talentId, onLog }) {
  const st = await agyStatus({ fresh: true });
  if (!st.available) throw Object.assign(new Error(`Nano Banana unavailable: ${st.reason}`), { unavailable: true });
  const dir = path.join(CACHE, "agy-runs", jobId);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const refNames = refPaths.map((r, i) => { const n = `ref${i + 1}${path.extname(r)}`; fs.copyFileSync(r, path.join(dir, n)); return n; });
  const message = imageToolMessage(prompt, today())
    + (refNames.length ? `\nThe reference pictures are ${refNames.join(", ")} in this folder; give them to the image tool as the reference pictures.` : "")
    + "\nSave the picture in this folder. Do nothing else.";
  const started = Date.now();
  onLog?.("agy running");
  const r = await runAgy(["-p", message, "--output-format", "stream-json", "--mode", "accept-edits", "--print-timeout", "900s"], { cwd: dir, timeoutMs: 16 * 60 * 1000 });
  fs.writeFileSync(path.join(CACHE, "agy-runs", `${jobId}.log`), r.out + "\n--- stderr ---\n" + r.err);
  const isNew = (f) => /\.(png|jpe?g|webp)$/i.test(f) && fs.statSync(f).mtimeMs >= started;
  let files = fs.readdirSync(dir).filter((f) => !refNames.includes(f)).map((f) => path.join(dir, f)).filter(isNew);
  if (!files.length && fs.existsSync(BRAIN)) {
    files = fs.readdirSync(BRAIN, { recursive: true }).map((f) => path.join(BRAIN, String(f))).filter((f) => fs.existsSync(f) && fs.statSync(f).isFile() && isNew(f));
  }
  insert("costs", { id: newId("cost"), at: now(), provider: "agy", model: "Nano Banana (agy)", purpose: "picture (Nano Banana)", talent_id: talentId, job_id: jobId, usd: 0, note: "Within the Google subscription, as checked with agy usage." });
  if (!files.length) {
    const said = (r.out + r.err).slice(-400);
    throw Object.assign(new Error(`Nano Banana made no picture (exit ${r.code}). ${said}`), { quota: QUOTA.test(said) });
  }
  return { files: files.slice(-1) };
}
