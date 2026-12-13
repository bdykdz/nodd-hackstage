// The numbers of a film's review, measured on this machine and free: frames, the transcript with word timings, the mouths
// (server/review.py), and per line: its words, syllables, syllables a second, and whether it sits on a visible, moving
// mouth. No database here, so it also runs by hand on any file (server/review-cli.js). Also where the script's lines are
// matched to the words heard (used by the producer's listening too).
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, ".cache");
export const TOOLS = { face: path.join(CACHE, "face"),
  face_model: path.join(CACHE, "face-models", "face_landmarker.task"), face_libs: path.join(CACHE, "face-libs", "root", "usr", "lib", "x86_64-linux-gnu") };

export const norm = (s, loose) => { let x = String(s).normalize("NFC").toLowerCase().replace(/[şţ]/g, (c) => ({ "ş": "ș", "ţ": "ț" })[c]); if (loose) x = x.normalize("NFD").replace(/\p{M}/gu, ""); return x.replace(/[^\p{L}\p{N}]+/gu, " ").trim(); };
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export const like = (a, b) => (Math.max(a.length, b.length) ? 1 - lev(a, b) / Math.max(a.length, b.length) : 1);
/** Each script line: where it was heard (the best stretch of heard words), what was heard, and whether it came out as written. */
export function matchLines(lines, words) {
  // The lines in the script's order, each on its own stretch of heard words, none overlapping; chosen together so the
  // total likeness is highest (a line may be left unheard). A stretch counts only if it is at least half alike.
  const wants = lines.map((L) => norm(L.line, true));
  const heardOf = (i, k) => norm(words.slice(i, i + k).map((w) => w.word).join(" "), true);
  const memo = new Map();
  const best = (li, pos) => {
    if (li === lines.length) return { total: 0, picks: [] };
    const key = `${li}:${pos}`;
    if (memo.has(key)) return memo.get(key);
    const skip = best(li + 1, pos);
    let out = { total: skip.total, picks: [null, ...skip.picks] };
    const n = wants[li].split(" ").filter(Boolean).length;
    for (let i = pos; i < words.length; i++) for (let k = Math.max(1, n - 2); k <= n + 2 && i + k <= words.length; k++) {
      const sc = like(wants[li], heardOf(i, k));
      if (sc < 0.5) continue;
      const rest = best(li + 1, i + k);
      if (sc + rest.total > out.total + 1e-9) out = { total: sc + rest.total, picks: [{ i, k, sc }, ...rest.picks] };
    }
    memo.set(key, out);
    return out;
  };
  const picks = best(0, 0).picks;
  return lines.map((L, li) => {
    const p = picks[li];
    if (!p) return { ...L, verdict: "not heard", heard: null, from: null, to: null, likeness: 0 };
    const ws = words.slice(p.i, p.i + p.k);
    return { ...L, verdict: p.sc === 1 ? "as written" : "came out wrong", heard: ws.map((w) => w.word).join(" "), from: ws[0].start, to: ws.at(-1).end, likeness: Math.round(p.sc * 100) / 100 };
  });
}

// ---------- syllables (Romanian: a group of vowels is one syllable; good enough to count pace) ----------
export function syllables(text) {
  const words = String(text || "").toLowerCase().normalize("NFC").split(/[^\p{L}]+/u).filter(Boolean);
  return words.reduce((n, w) => n + Math.max(1, (w.match(/[aăâeéiîouy]+/g) || []).length), 0);
}
export const wordCount = (text) => String(text || "").split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// ---------- measuring (the free part) ----------
/** Runs server/review.py on a media file: frames every `step` s into out/frames, the transcript, the mouths. */
// The transcript comes from `transcribe(file)` (server/stt.js, ElevenLabs speech to text: the one transcriber, the owner's
// decision of 2026-12-13); without one (by hand, server/review-cli.js) there is none. Its failure is kept, not thrown.
export async function measure(file, out, { language = "", step = 0.5, skip = [], transcribe = null } = {}) {
  fs.mkdirSync(out, { recursive: true });
  const job = path.join(out, "job.json");
  fs.writeFileSync(job, JSON.stringify({ ...TOOLS, file, out, language, step, fps: 12, skip: [...new Set([...skip, "transcript"])] }));
  const m = await new Promise((res, rej) => execFile("python3", ["-I", path.join(ROOT, "server/review.py"), job], { maxBuffer: 64 << 20, timeout: 20 * 60000 },
    (e, stdout, stderr) => {
      if (e) return rej(new Error(`measuring failed: ${String(stderr || e.message).split("\n").filter((l) => l && !/^[WI]\d{4}|INFO:|^WARNING/.test(l)).at(-1) || e.message}`));
      try { res(JSON.parse(stdout)); } catch (x) { rej(new Error(`measuring gave no JSON: ${x.message}`)); }
    }));
  if (transcribe && !skip.includes("transcript") && m.transcript?.note !== "no sound") {
    try { const t = await transcribe(file); m.transcript = { model: t.model, language: t.language, segments: t.segments, source: t.source }; }
    catch (e) { m.transcript = { model: null, language: null, segments: [], error: e.message }; }
  }
  return m;
}

// ---------- lines against mouths ----------
const overlap = (a0, a1, spans) => spans.reduce((s, [b0, b1]) => s + Math.max(0, Math.min(a1, b1) - Math.max(a0, b0)), 0);
const r2 = (x) => Math.round(x * 100) / 100;
/**
 * Per line: words, syllables, where it was heard, seconds, syllables a second, and the mouth it sits on (the visible face
 * whose open windows, each widened by `slack` s, cover most of the line), with what overhangs.
 * `lines` are the script's ({who, line}); without a script, the transcript's segments are the lines.
 */
export function lineTable(lines, transcript, faces, { slack = 0.15 } = {}) {
  const base = lines?.length
    ? matchLines(lines, heardWords(transcript)).map((L) => ({ who: L.who, line: L.line, heard: L.heard, verdict: L.verdict, from: L.from, to: L.to }))
    : (transcript?.segments || []).map((sg) => ({ who: null, line: sg.text, heard: sg.text, verdict: null, from: sg.words?.[0]?.start ?? sg.start, to: sg.words?.at(-1)?.end ?? sg.end }));
  return base.map((L) => {
    const syl = syllables(L.line), n = wordCount(L.line);
    const row = { who: L.who ?? null, line: L.line, words: n, syllables: syl, heard: L.heard ?? null, verdict: L.verdict ?? null,
      from: L.from ?? null, to: L.to ?? null, seconds: null, syll_per_s: null, needs_s_at_5: r2(syl / 5), mouth: null };
    if (L.from == null || L.to == null) return { ...row, mouth: { verdict: "not heard" } };
    const d = Math.max(0.01, L.to - L.from);
    row.seconds = r2(d); row.syll_per_s = r2(syl / d);
    let best = null;
    for (const f of faces || []) {
      const vis = overlap(L.from, L.to, f.visible) / d;
      const open = overlap(L.from, L.to, mergeSpans(f.open.map(([a, b]) => [a - slack, b + slack]))) / d;
      if (!best || open > best.open || (open === best.open && vis > best.vis)) best = { face: f.face, vis, open, windows: f.open.filter(([a, b]) => b >= L.from - slack && a <= L.to + slack) };
    }
    if (!best || best.vis < 0.5) return { ...row, mouth: { verdict: "no mouth on screen", face: best?.vis ? best.face : null, visible: best ? r2(best.vis) : 0 } };
    const over = r2(d * (1 - Math.min(1, best.open)));
    return { ...row, mouth: { verdict: best.open >= 0.85 ? "on the mouth" : best.open > 0.2 ? "partly on the mouth" : "mouth visible, not moving", face: best.face,
      visible: r2(best.vis), covered: r2(best.open), overhang_s: over, windows: best.windows } };
  });
}
export function mergeSpans(spans) {
  const s = [...spans].sort((a, b) => a[0] - b[0]), out = [];
  for (const [a, b] of s) { if (out.length && a <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], b); else out.push([a, b]); }
  return out;
}
/** The words heard, flat. */
export const heardWords = (transcript) => (transcript?.segments || []).flatMap((s) => s.words || []);

// ---------- before the film: each line, where the director put it ----------
const squash = (s) => String(s || "").replace(/\s+/g, " ").trim();
const num = (s) => Number(String(s).replace(",", "."));
/** Per script line: words, syllables, the request it is in, that request's seconds, and the window its prompt gives it (if it says one). */
export function plannedLines(script, shots) {
  return (script || []).filter((x) => String(x?.line || "").trim()).map((x) => {
    const line = String(x.line), syl = syllables(line);
    const shot = shots.find((s) => squash(s.spec?.prompt).includes(squash(line))) || shots.find((s) => norm(s.spec?.prompt, true).includes(norm(line, true)));
    const out = { who: x.who || null, line, words: wordCount(line), syllables: syl, needs_s_at_5: r2(syl / 5), shot: shot?.name || null, shot_seconds: shot?.spec?.duration ?? null, window: null, window_s: null, syll_per_s: null };
    if (!shot) return out;
    const head = norm(line, true).split(" ").slice(0, 3).join(" ");
    // the prompt's own words for its timing: the sentence that quotes the line (or its first words, or calls it "the first
    // line"…) and says seconds: "the line itself about 2 s", "takes about 1.3 s", "4–6.5 s"
    const nth = (script || []).filter((x) => String(x?.line || "").trim()).findIndex((x) => String(x.line) === line);
    const ord = ["first", "second", "third", "fourth", "fifth"][nth];
    const last = nth === (script || []).filter((x) => String(x?.line || "").trim()).length - 1;
    const SECS = String.raw`(\d+(?:[.,]\d+)?)\s*(?:s|sec|seconds?)\b`;
    const sentences = String(shot.spec.prompt).split(/\n+|(?<=[.!?…])\s+(?=[A-Z"“«„…])/);
    for (const s of sentences) {
      const n = norm(s, true);
      const names = squash(s).includes(squash(line)) || (head && n.includes(head)) || (ord && new RegExp(`\\b${ord} line\\b`, "i").test(s)) || (last && nth > 0 && /\blast line\b/i.test(s));
      if (!names || !new RegExp(SECS, "i").test(s)) continue;
      const m1 = s.match(new RegExp(String.raw`\b(?:itself|alone)\b[^.;]*?(?:about\s+|around\s+)?${SECS}`, "i"));
      const m2 = s.match(new RegExp(String.raw`\b(?:takes?|lasts?|runs?|gets?)\s+(?:about\s+|around\s+|roughly\s+)?${SECS}`, "i"));
      const m3 = s.match(/(\d+(?:[.,]\d+)?)\s*(?:s|sec)?\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*(?:s\b|sec|second)/i);
      const m4 = s.match(new RegExp(String.raw`\babout\s+${SECS}`, "i"));
      const one = m1 || m2 || (m3 && num(m3[2]) > num(m3[1]) ? null : m4);
      if (one) { out.window = `about ${one[1]} s`; out.window_s = r2(num(one[1])); }
      else if (m3 && num(m3[2]) > num(m3[1])) { out.window = `${m3[1]}–${m3[2]} s`; out.window_s = r2(num(m3[2]) - num(m3[1])); }
      else continue;
      out.syll_per_s = r2(syl / out.window_s);
      return out;
    }
    const pl = String(shot.spec.prompt).split("\n");
    const at = pl.findIndex((l) => squash(l).includes(squash(line)) || (head && norm(l, true).includes(head)));
    const near = at < 0 ? [] : [pl[at], ...pl.filter((l, i) => i !== at && head && norm(l, true).includes(head))];
    for (const l of near) {
      const m = l.match(/(\d+(?:[.,]\d+)?)\s*(?:s|sec)?\s*[–—-]\s*(\d+(?:[.,]\d+)?)\s*(?:s\b|sec|second)/i);
      if (m && num(m[2]) > num(m[1])) { out.window = `${m[1]}–${m[2]} s`; out.window_s = r2(num(m[2]) - num(m[1])); out.syll_per_s = r2(syl / out.window_s); break; }
    }
    return out;
  });
}
