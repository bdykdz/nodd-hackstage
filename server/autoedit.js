// The edit made by itself. When every shot of a director's film has come back (or you choose a take), Nodd builds an
// edit.json from the director's hand-over and exports it:
//  - its "graphics" become the texts on screen: the words exactly as the hand-over writes them (checked character for
//    character; a text whose words aren't in it is dropped and reported), with the times and places it gives;
//  - its "after" says what else is done (Claude says, for each part, done or not and how; the editor can't do everything);
//  - "Generat cu AI" goes on (every export has it, from frame 0);
//  - the brief's required words go on an end card (if Claude's edit leaves one out, it is added and reported);
//  - words the video model wrote wrong in the picture are repaired where docs/craft/editing.md's conditions hold
//    (a nearly still shot, nothing in front of the words, a clean frame before them, light letters on a darker ground),
//    checked in code before the repair runs; otherwise reported, with the doc's way out (a box, or accept them).
// Claude (dated) reads the hand-over, the prompts, the required words and frames of the film about once a second (only if
// every talent in it allows Anthropic to see their picture). The result is a new version of the film's edit (source
// "auto") with a short readable list, then a new export. You correct what's wrong in the editor: a new version, a new export.
// The producer button, later, calls this same step (POST /api/films/:id/auto-edit).
import fs from "node:fs";
import path from "node:path";
import { CACHE } from "./env.js";
import { all, insert, newId, now, one, update } from "./db.js";
import { on } from "./api.js";
import { enqueue, jobView, registerHandler, setLive } from "./jobs.js";
import { httpError } from "./media.js";
import { onClipCompleted } from "./clips.js";
import { askJSON, imageBlock } from "./claude.js";
import { assertPictureAllowed, loadTalent } from "./talents.js";
import { latestBrief } from "./activations.js";
import { musicOf, musicForAuthor } from "./music.js";
import { FONTS, SIZES, FRAME_RATES, AI_LABEL, TEXT_FONT, DEFAULT_SIZE, safeFor, cleanSpec, newVersion, newExport, exportProblems, sourcePath,
  repairWords, total, py, runFile, probe } from "./edits.js";

const WORK = path.join(CACHE, "auto-edit");
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const CEDILLA = { "ş": "ș", "ţ": "ț", "Ş": "Ș", "Ţ": "Ț" };
/** For comparing words: NFC, cedillas as commas, curly/straight quotes and spaces made alike. Nothing else is forgiven. */
export const sameWords = (s) => String(s ?? "").normalize("NFC").replace(/[şţŞŢ]/g, (c) => CEDILLA[c]).replace(/[   ]/g, " ").replace(/\s+/g, " ").trim();
const fmt = (t) => `${r2(t).toFixed(1)} s`;

// ---------- which clips make the film ----------
/** Per shot of the film: the take you chose last, else the newest finished one. Null if a shot hasn't come back. */
/** A director's graphic: a string, or {says, when, where, looks, how}. Its words, and the whole of it in one line. */
export const graphicWords = (g) => (g && typeof g === "object" ? String(g.says ?? g.text ?? g.words ?? "") : String(g ?? ""));
export const graphicLine = (g) => (g && typeof g === "object"
  ? [`«${graphicWords(g)}»`, ...Object.entries(g).filter(([k, v]) => !["says", "text", "words"].includes(k) && v != null && v !== "").map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)].join(" · ")
  : String(g ?? ""));
export function filmClips(f) {
  const shots = JSON.parse(f.shots);
  const out = [];
  for (const s of shots) {
    const takes = all("SELECT * FROM clips WHERE film_id=? AND shot_name=? AND status='completed' AND file IS NOT NULL ORDER BY (chosen_at IS NULL), chosen_at DESC, finished_at DESC", f.id, s.name);
    if (!takes.length) return null;
    out.push({ shot: s, clip: takes[0] });
  }
  const order = JSON.parse(f.film || "{}").order;
  if (Array.isArray(order) && order.length) out.sort((a, b) => order.indexOf(a.shot.name) - order.indexOf(b.shot.name));
  return out;
}
export function startAuto(f, trigger) {
  const parts = filmClips(f);
  if (!parts) return null;
  const clips = parts.map((p) => p.clip.id);
  const same = all("SELECT * FROM jobs WHERE kind='auto_edit' AND status IN ('queued','running','done') AND json_extract(payload,'$.filmId')=?", f.id)
    .find((j) => JSON.stringify(JSON.parse(j.payload).clips) === JSON.stringify(clips));
  if (same && trigger !== "button") return same; // the same takes were already edited (or are being)
  const talentIds = [...new Set(parts.flatMap((p) => JSON.parse(p.clip.talent_ids || "[]")))];
  return enqueue("auto_edit", talentIds[0] || null, { filmId: f.id, clips, trigger, talentIds }, f.activation_id);
}
onClipCompleted.push((c) => {
  if (!c.film_id) return;
  const f = one("SELECT * FROM films WHERE id=?", c.film_id);
  if (f) startAuto(f, "film back");
});
on("POST", "/api/clips/:id/choose", ({ params }) => { // "Use this take": this take goes into the film, and the edit is made again
  const c = one("SELECT * FROM clips WHERE id=?", params.id);
  if (!c) throw httpError(404, "No such clip.");
  if (c.status !== "completed" || !c.file) throw httpError(400, "Only a finished film can be chosen.");
  if (!c.film_id) throw httpError(400, "This clip isn't part of a director's film.");
  update("clips", c.id, { chosen_at: now() });
  const j = startAuto(one("SELECT * FROM films WHERE id=?", c.film_id), "take chosen");
  return { chosen: c.id, job: j ? jobView(j) : null, waiting: j ? null : "Other shots of this film haven't come back yet; the edit is made when they have." };
});
on("POST", "/api/films/:id/auto-edit", ({ params }) => { // the producer button, later
  const f = one("SELECT * FROM films WHERE id=?", params.id);
  if (!f) throw httpError(404, "No such film.");
  const j = startAuto(f, "button");
  if (!j) throw httpError(400, "Not every shot of this film has come back yet.");
  return { job: jobView(j) };
});

// ---------- what Claude is asked ----------
const POSITIONS = ["top", "middle", "bottom", "custom"];
const SCHEMA = { type: "object", additionalProperties: false, required: ["texts", "end_card_start", "repairs", "after", "not_laid"], properties: {
  texts: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["graphic", "text", "start", "end", "position", "x", "y", "size", "color", "box", "fade", "font"], properties: {
      graphic: { type: "integer", description: "Index (from 1) of the hand-over graphic these words come from; 0 for a required wording from the brief." },
      text: { type: "string", description: "The words on screen, copied exactly from that graphic (or the required wording). Use \\n for a line break." },
      start: { type: "number" }, end: { type: "number" },
      position: { type: "string", enum: POSITIONS },
      x: { type: "number", description: "custom only: the text's centre, % across the frame (else 0)" },
      y: { type: "number", description: "custom only: the text's centre, % down the frame (else 0)" },
      size: { type: "number", description: "letter size as % of the film's height, 1.5 to 15" },
      color: { type: "string", description: "#rrggbb" },
      box: { type: "string", enum: ["none", "shade", "solid"] },
      fade: { type: "number", description: "seconds; 0 for a cut (no fade). At most half its time on screen." },
      font: { type: "string", enum: Object.keys(FONTS) } } } },
  end_card_start: { type: ["number", "null"], description: "When the end card starts (film seconds), or null if the hand-over has none." },
  repairs: { type: "array", items: { type: "object", additionalProperties: false,
    required: ["shot_start", "shot_end", "clean", "last", "box", "wrong", "right", "right_from", "why"], properties: {
      shot_start: { type: "number", description: "film seconds where the shot with the wrong words starts" },
      shot_end: { type: "number", description: "film seconds where that shot ends" },
      clean: { type: "number", description: "a moment in the same shot before the words appear (the clean frame)" },
      last: { type: "number", description: "a moment when the words are fully there" },
      box: { type: "array", items: { type: "number" }, description: "[left, top, right, bottom] around the wrong words, % of the frame, a little loose" },
      wrong: { type: "string", description: "the words as the model wrote them" },
      right: { type: "string", description: "the right words, exactly" },
      right_from: { type: "string", description: "where the right words come from (the prompt, the hand-over, the brief, or why they are unmistakable)" },
      why: { type: "string" } } } },
  after: { type: "array", items: { type: "object", additionalProperties: false, required: ["item", "done", "how"], properties: {
    item: { type: "string", description: "one thing the hand-over's \"after\" asks, in its words, shortened" },
    done: { type: "boolean", description: "true only if this edit does it" },
    how: { type: "string", description: "how this edit does it, or why it can't (what the editor can't do, what is missing)" } } } },
  not_laid: { type: "array", items: { type: "object", additionalProperties: false, required: ["graphic", "why"], properties: {
    graphic: { type: "integer" }, why: { type: "string" } } } },
} };

const SYSTEM = `You edit a short film that a video model has made from a director's hand-over. The film is whole; editing doesn't remake it. You lay the director's on-screen texts on it, say what of the hand-over's "after" this edit does, and find words the video model wrote wrong in the picture.

What the editor can do: texts drawn with Pillow (fonts: ${Object.entries(FONTS).map(([k, f]) => `${k} = ${f.label}`).join("; ")}), placed top, middle, bottom or at a custom point, with a size, colour, a shaded or solid box behind them, and a fade in and out (0 for a cut). Each text has a start and an end in film seconds. It can repair words written wrong inside a nearly still shot with a clean frame before the words appear (docs/craft/editing.md, which you may open as a note). It cannot add sound, darken or blur a picture, cover a screen with a drawn picture, track a moving object, or add footage. "Generat cu AI" is put on every export by the program, small, in the top left corner (from 5% in and 5% down, about ${"{LABEL}"} tall), from the first frame; don't add it, and don't put a text over it.

The words on screen are the director's: copy them exactly as the hand-over writes them, character for character, inside « » when it quotes them; never translate, correct or shorten them. A text whose words aren't in its graphic will be dropped. The brief's required wordings must be on the end card, exactly.

Safe area for this film: ${"{SAFE}"}. Keep texts inside it. "top", "middle" and "bottom" are placed inside it by the program ("bottom" just above its lower line). For a corner (for example "top left"), use custom with the text's centre point.

For repairs: look at the frames. Propose one only for words the model wrote in the picture that are wrong, where you know the right words (say from where), giving the shot's times, a moment before the words appear and one when they are fully there, and a loose box around them. The program checks the doc's conditions itself before repairing and reports when they don't hold. Words that are right, or that you can't read, are left alone.

For "after": split it into its parts; for each, say whether this edit does it and how, or why not. Be plain and short; the person who reads it corrects the edit by hand. Write your own words (item, how, why) in English; quote the hand-over's words as they are.`;

/** The frames Claude sees: about one a second, 360 wide, with film times. */
async function filmFrames(parts, lens, dir, srcs) {
  const out = [];
  let offset = 0;
  for (const [k, p] of parts.entries()) {
    const src = sourcePath(srcs ? srcs[k] : { source: "clip", id: p.clip.id });
    const len = lens[k];
    await runFile("ffmpeg", ["-v", "error", "-y", "-i", src, "-vf", "fps=1,scale=360:-2", "-q:v", "4", path.join(dir, `p${k}-%03d.jpg`)]);
    const files = fs.readdirSync(dir).filter((n) => n.startsWith(`p${k}-`)).sort();
    files.forEach((n, i) => out.push({ t: r2(offset + i), file: path.join(dir, n) }));
    offset += len;
  }
  return out;
}

/** The texts on screen from Claude's answer: only words that are in the hand-over's graphic (or are a required wording),
 *  exactly; every required wording on the end card (added at the bottom, and said, if Claude's edit leaves it out). */
export function textsFromHandover(A, graphics, required, T, summary) {
  // the texts: only words that are in the hand-over (or the brief's required wordings), exactly
  const texts = [];
  for (const t of A.texts) {
    const words = t.text.replace(/\\n/g, "\n").split("\n").map(sameWords).filter(Boolean).join("\n"); // line breaks kept
    const from = t.graphic >= 1 ? graphics[t.graphic - 1] : null;
    const flat = words.replace(/\n/g, " ");
    const ok = (from && sameWords(from).includes(flat)) || required.some((q) => sameWords(q) === flat || sameWords(q).replace(/^[„“"«]|[”"»]$/g, "") === flat);
    if (!ok) { summary.push(`Dropped: «${flat}» — not written exactly so in ${from ? `graphic ${t.graphic}` : "the hand-over or the brief"}.`); continue; }
    const start = r2(Math.max(0, Math.min(t.start, T - 0.1))), end = r2(Math.min(T, Math.max(t.end, start + 0.2)));
    const fade = r2(Math.max(0, Math.min(t.fade, (end - start) / 2)));
    texts.push({ text: words, start, end, position: POSITIONS.includes(t.position) ? t.position : "bottom", ...(t.position === "custom" ? { x: r2(Math.min(100, Math.max(0, t.x))), y: r2(Math.min(100, Math.max(0, t.y))) } : {}),
      font: FONTS[t.font] ? t.font : TEXT_FONT, size: Math.min(15, Math.max(1.5, Number(t.size) || 4.5)), color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : "#ffffff",
      box: ["shade", "solid"].includes(t.box) ? t.box : "none", fade, _graphic: t.graphic });
  }
  // the required words on an end card (a text that runs to the end of the film)
  const cardStart = A.end_card_start != null ? r2(Math.min(T - 0.5, Math.max(0, A.end_card_start))) : r2(Math.max(0, T - 4));
  const missing = [];
  for (const q of required) {
    const want = sameWords(q).replace(/^[„“"«]|[”"»]$/g, "");
    if (!texts.some((t) => t.end >= T - 0.05 && t.start >= cardStart - 0.05 && sameWords(t.text.replace(/\n/g, " ")).includes(want))) missing.push(want);
  }
  if (missing.length) { // one text, a line each, so they don't sit on each other
    texts.push({ text: missing.join("\n"), start: cardStart, end: T, position: "bottom", font: TEXT_FONT, size: 4.5, color: "#ffffff", box: "shade", fade: 0.2, _graphic: 0 });
    summary.push(`Added: the required words ${missing.map((m) => `«${m}»`).join(" and ")} weren't on the end card; put at the bottom from ${fmt(cardStart)} to the end.`);
  }

  return { texts, cardStart };
}

registerHandler("auto_edit", async (P, job) => {
  const f = one("SELECT * FROM films WHERE id=?", P.filmId);
  if (!f) throw new Error("The film is gone.");
  const dir = path.join(WORK, job.id);
  fs.mkdirSync(dir, { recursive: true });
  const memo = path.join(dir, "state.json"); // so a restart doesn't ask Claude again or make a second version
  const state = fs.existsSync(memo) ? JSON.parse(fs.readFileSync(memo, "utf8")) : {};
  const save = () => fs.writeFileSync(memo, JSON.stringify(state));
  if (state.version) return { version: state.version, export: state.export, frames: state.frames };

  const parts = P.clips.map((id) => { const c = one("SELECT * FROM clips WHERE id=?", id); return { clip: c, shot: JSON.parse(f.shots).find((s) => s.name === c.shot_name) }; });
  const film = JSON.parse(f.film || "{}");
  // A graphic is words (the director may write it as {says, when, where, looks, how}): the words are what is checked.
  const graphics = Array.isArray(film.graphics) ? film.graphics.map(graphicWords) : [];
  const graphicsShown = Array.isArray(film.graphics) ? film.graphics.map(graphicLine) : [];
  // The pieces: each shot's clip, or what took its place (the line replaced in its talent's voice).
  const srcs = parts.map((p, i) => P.pieces?.[i] || { source: "clip", id: p.clip.id });
  const brief = latestBrief(f.activation_id);
  const required = (brief ? JSON.parse(brief.required || "[]") : []).map((r) => String(r.text ?? r)).filter(Boolean);
  const probes = await Promise.all(srcs.map((x) => probe(sourcePath(x)))); // size, frame rate (exact), length
  const lens = probes.map((x) => x.seconds);
  const pr = probes[0];
  const size = SIZES[`${pr.width}x${pr.height}`] ? `${pr.width}x${pr.height}` : DEFAULT_SIZE;
  const fps = FRAME_RATES.includes(Math.round(pr.fps)) ? Math.round(pr.fps) : 24;
  const [W, H] = size.split("x").map(Number);
  const safe = safeFor(size);
  const summary = [];

  // may Claude see the frames? (every talent in the film must allow Anthropic)
  let seeFrames = true, notSeen = null;
  for (const id of P.talentIds || []) { try { assertPictureAllowed(loadTalent(id), "anthropic"); } catch (e) { seeFrames = false; notSeen = e.message; } }

  if (!state.answer) {
    setLive(job.id, "reading the hand-over and the film");
    const frames = seeFrames ? await filmFrames(parts, lens, dir, srcs) : [];
    let offset = 0;
    const pieces = parts.map((p, i) => { const s = `${i + 1}. shot “${p.shot?.name || p.clip.shot_name}”, ${fmt(offset)} to ${fmt(offset + lens[i])} of the film`; offset += lens[i]; return s; });
    const text = [
      `THE FILM: ${size.replace("x", "×")}, ${fps} fps, ${fmt(offset)} long, made of:\n${pieces.join("\n")}`,
      `THE DIRECTOR'S HAND-OVER\n\nGraphics:\n${graphicsShown.map((g, i) => `${i + 1}. ${g}`).join("\n") || "(none)"}\n\nAfter:\n${film.after || "(nothing)"}\n\nScript:\n${(film.script || []).map((s) => `${s.who}: ${s.line}`).join("\n") || "(none)"}\n\nChanges the director made:\n${(film.changes || []).map((c) => `- ${c}`).join("\n") || "(none)"}\n\nDoubts:\n${film.doubts || "(none)"}`,
      `THE PROMPTS THE VIDEO MODEL WAS GIVEN\n\n${parts.map((p, i) => `${i + 1}. ${JSON.parse(p.clip.request).prompt || ""}`).join("\n\n")}`,
      `${musicForAuthor(f.activation_id).replace("(the owner's choice for this film)", "(the owner's choice for this film; the program lays the client's fragment on a music track itself)")}`,
      `THE BRIEF'S REQUIRED WORDINGS (exact, character for character)\n\n${required.map((r) => `- ${r}`).join("\n") || "(none)"}`,
      seeFrames ? `THE FILM'S FRAMES, about one a second, each after its time:` : `No frames: ${notSeen} So no repairs can be proposed; place the texts from the hand-over alone.`,
    ].join("\n\n---\n\n");
    const content = [{ type: "text", text }];
    for (const fr of frames) content.push({ type: "text", text: `${fmt(fr.t)}` }, imageBlock(fs.readFileSync(fr.file), "image/jpeg"));
    const safeText = `nothing in the left ${safe.l * 100}%, the top ${safe.t * 100}%, the right ${safe.r * 100}% and the bottom ${safe.b * 100}%${safe.b > 0.1 ? " (on TikTok and Reels the buttons and the caption cover the right and the bottom)" : ""}`;
    const r = await askJSON({ system: SYSTEM.replace("{SAFE}", safeText).replace("{LABEL}", "3% of the height"), content, schema: SCHEMA, purpose: "auto edit", talentId: job.talent_id, jobId: job.id, activationId: f.activation_id,
      effort: "high", notes: ["editing"] });
    state.answer = r.data; state.usd = r.usd; state.frames = frames.length; save();
  }
  const A = state.answer;
  const T = r2(lens.reduce((a, b) => a + b, 0));

  const { texts, cardStart } = textsFromHandover(A, graphics, required, T, summary);

  // the clips, then the repairs (each a new clip that takes its shot's place)
  const items = parts.map((p, i) => ({ ...srcs[i], in: 0, out: lens[i] }));
  state.repairs = state.repairs || [];
  for (const [k, rp] of A.repairs.entries()) {
    const right = sameWords(rp.right);
    if (state.repairs[k]) { summary.push(state.repairs[k].line); if (state.repairs[k].video) items[state.repairs[k].piece] = { ...items[state.repairs[k].piece], source: "video", id: state.repairs[k].video }; continue; }
    let piece = 0, off = 0;
    while (piece < lens.length - 1 && rp.shot_start >= off + lens[piece] - 0.01) off += lens[piece++];
    const c = parts[piece].clip, cp = probes[piece];
    const tc = (t) => Math.min(cp.seconds, Math.max(0, t - off));
    const [a, b, cl, la] = [tc(rp.shot_start), tc(rp.shot_end), tc(rp.clean), tc(rp.last)];
    const bx = rp.box.length === 4 ? [Math.floor(cp.width * rp.box[0] / 100), Math.floor(cp.height * rp.box[1] / 100), Math.ceil(cp.width * rp.box[2] / 100), Math.ceil(cp.height * rp.box[3] / 100)] : null;
    const head = `Repair «${rp.wrong}» → «${right}» (${fmt(rp.shot_start)}–${fmt(rp.shot_end)}; right words from: ${rp.right_from})`;
    let line;
    let video = null;
    const fpsN = (() => { const [n, d] = String(cp.fps_r || "24/1").split("/").map(Number); return n / (d || 1); })();
    const fi = (t) => Math.round(t * fpsN);
    if (!bx || !(a <= cl && cl < la && la <= b) || b - a > 30 || !right) {
      line = `${head}: not repaired: the times or the box don't fit one shot (shot start ≤ clean frame < words fully there ≤ shot end). Cover them with the right words in a box, or accept them.`;
    } else {
      setLive(job.id, `checking the shot for the repair of «${rp.wrong}»`);
      const src = sourcePath(srcs[piece]);
      let chk, box;
      for (const pad of [0.02, 0.05, 0.09]) { // a box drawn on small frames is rough: loosen it until no letter touches its edge
        const px = Math.round(cp.width * pad), py_ = Math.round(cp.height * pad / 2);
        box = [Math.max(0, bx[0] - px), Math.max(0, bx[1] - py_), Math.min(cp.width, bx[2] + px), Math.min(cp.height, bx[3] + py_)];
        try {
          chk = await py("relabel.py", { check: true, src, w: cp.width, h: cp.height, shot: [fi(a), Math.max(fi(a), fi(b) - 1)], clean_i: fi(cl), last_i: Math.min(fi(la), fi(b) - 1), box });
        } catch (e) { chk = { ok: false, why: [e.message] }; }
        if (!chk.tight) break;
      }
      if (!chk.ok) line = `${head}: not repaired: ${chk.why.join("; ")}. Cover them with the right words in a box, or accept them.`;
      else {
        try {
          const label = `“${c.shot_name}”${c.take > 1 ? ` take ${c.take}` : ""}`;
          const res = await repairWords({ activationId: f.activation_id, source: { ...srcs[piece], label }, from: r2(a), to: r2(b), clean: r2(cl), last: r2(la), box,
            still_rows: chk.still_rows, words: right, font: "liberation-sans-bold", notices: [], auto: { job: job.id, wrong: rp.wrong, right_from: rp.right_from, check: chk.measures } }, `${job.id}:repair:${k}`, job.id);
          video = res.video;
          line = `${head}: repaired (still shot, drift ${chk.measures.max_drift_px} px, letters ${chk.measures.letters_brighter_by} levels brighter). New clip ${video}; look at the before/after sheet: ${res.check || `/videos/${video}/check`}.`;
        } catch (e) { line = `${head}: not repaired: ${e.message}. Cover them with the right words in a box, or accept them.`; }
      }
    }
    if (video) items[piece] = { ...items[piece], source: "video", id: video };
    state.repairs[k] = { line, video, piece }; save();
    summary.push(line);
  }

  // the version
  // the music track: the client's fragment from the film's first frame, lowered under speech, with fades; or empty
  const mc = musicOf(f.activation_id);
  const musicTrack = mc.kind === "client" && mc.song ? { id: mc.song.id, from: mc.start_s, to: mc.end_s, at: 0, level: -10, duck: true, fade_in: 0.5, fade_out: 1.5 } : null;
  const { spec, notices } = cleanSpec(f.activation_id, { size, fps, items, texts: texts.map(({ _graphic, ...t }) => t), music: musicTrack, treatment_id: f.treatment_id });
  const lines = [];
  lines.push(`Film: ${parts.map((p, i) => `“${p.clip.shot_name}”${p.clip.take > 1 ? ` take ${p.clip.take}` : ""}${p.clip.mode === "test" ? " (test)" : ""}${items[i].source === "video" ? ", words repaired" : ""}`).join(" + ")}, ${fmt(total(spec))}, ${size.replace("x", "×")} at ${fps} fps.`);
  spec.texts.forEach((t, i) => {
    const g = texts[i]._graphic;
    const where = t.position === "custom" ? `at ${t.x}% across, ${t.y}% down` : t.position;
    lines.push(`Text «${t.text.replace(/\n/g, " / ")}» ${fmt(t.start)}–${fmt(t.end)}, ${where}, ${FONTS[t.font].label} ${t.size}%${t.box !== "none" ? `, ${t.box} box` : ""}${t.fade ? `, fade ${t.fade} s` : ", cut"} — ${g ? `graphic ${g}` : "required wording"}.`);
  });
  lines.push(`“${AI_LABEL}” from the first frame (top left, where it always is, no fade).`);
  if (spec.music) { const m = spec.music; lines.push(`Music track: the client's song “${mc.title || m.name}”, fragment ${m.from}–${m.to} s (${r2(m.to - m.from)} s), from ${fmt(m.at)}${m.to - m.from > total(spec) - m.at ? ` to the film's end (cut there)` : ""}, ${m.level} dB, lowered under speech, fades ${m.fade_in} s in and ${m.fade_out} s out. Every export also makes a clean file without it.`); }
  else if (spec.music_in_film) lines.push("Music track: the music is in the film (music in the scene). The video model made it with the voices, so it can't be removed, and there's no clean version.");
  else lines.push("Music track: empty (no music in the film). The clean file sounds the same as the complete one.");
  if (A.end_card_start != null) lines.push(`End card from ${fmt(cardStart)}.`);
  lines.push(...summary);
  for (const n of A.not_laid) lines.push(`Not laid on: graphic ${n.graphic}${graphics[n.graphic - 1] ? ` (${graphics[n.graphic - 1].slice(0, 70)}…)` : ""}: ${n.why}`);
  for (const x of A.after) lines.push(`After — ${x.item}: ${x.done ? "done" : "not done"}: ${x.how}`);
  if (!seeFrames) lines.push(`Claude didn't see the film: ${notSeen}`);
  notices.forEach((n) => lines.push(n));
  lines.push(`Claude: about $${(state.usd || 0).toFixed(2)}${state.frames ? ` (${state.frames} frames read)` : ""}.`);

  let e = one("SELECT * FROM edits WHERE film_id=? ORDER BY created_at LIMIT 1", f.id);
  if (!e) e = insert("edits", { id: newId("edit"), activation_id: f.activation_id, name: `Film: ${parts.map((p) => p.clip.shot_name).join(" + ")}`, film_id: f.id, created_at: now(), updated_at: now() });
  const v = newVersion(e, spec, { source: "auto", note: `Made by itself from the director's hand-over (${P.trigger}; job ${job.id}).`, notices: JSON.stringify(notices), summary: JSON.stringify(lines) });
  update("edits", e.id, { updated_at: now() });
  state.version = v.id; save();
  const problems = exportProblems(spec, f.activation_id);
  if (problems.length) {
    update("edit_versions", v.id, { summary: JSON.stringify([...lines, `Not exported: ${problems.join(" ")}`]) });
    return { version: v.id, export: null, problems, frames: state.frames };
  }
  const x = newExport(v, e);
  state.export = x.id; save();
  return { version: v.id, export: x.id, usd: state.usd, frames: state.frames };
});
