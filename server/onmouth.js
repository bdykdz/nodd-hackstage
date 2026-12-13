// The talent's readings laid on the mouths the film really has (the owner's choice of 2026-12-13: Part A of the ZMEU
// film, exp_4849b16e7f81, made by hand, now made by the producer on every film). Measured, free, on this machine:
//  1. the film's mouths (server/mouth.py, MediaPipe): where the lips move while the film's own voice speaks: the windows;
//  2. each spoken line, where it was heard, goes to the windows inside it (a line with a pause, e.g. "Frate. Pe mine…",
//     has two); its heard words are shared out between them, and each reading is cut at its own pause the same way;
//  3. among a line's readings, the one whose pieces best fit their windows (sped up at most 10%, pitch unchanged), each
//     piece placed where its mouth opens;
//  4. the model's line cut out and filled with the room's own quiet, taken from a pause between the lines; each reading as
//     loud as the model's line was (−1 dB), with a little room (−18 dB, 0.35 s), as in Part A.
// A line with no face on screen (a voice-over) keeps the timing the film gave it. A piece that would run into the next
// line isn't laid (the model's voice stays there) and is said plainly. Nothing here buys anything.
import { measureMouth } from "./voicefirst.js";
import { frameLevels } from "./pace.js";

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const pct = (xs, q) => { const s = xs.filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round((q / 100) * (s.length - 1))))] : null; };
export const LEAD = 0.02;          // a reading starts this much before the mouth opens (Part A: 0.52 for 0.54)
export const ROOM = { adjust_db: -1, room_db: -18, room_s: 0.35 }; // Part A's level and room

/** Windows where the mouth moves while the film's own voice speaks. `m` is measureMouth(file, {rows, envelope}). */
export function mouthWindows(m) {
  const rows = m.rows || [], fps = m.fps || 24;
  const gaps = rows.filter((r) => r.face).map((r) => r.gap);
  const lo = pct(gaps, 10), hi = pct(gaps, 90);
  if (lo == null || hi == null) return { windows: [], threshold: null, voice_threshold: null };
  const thr = lo + (hi - lo) / 4;
  const voice = rows.map((r) => r.voice_db).filter(Number.isFinite);
  const floor = pct(voice, 20), top = pct(voice, 98);
  const vthr = floor == null ? null : floor + (top - floor) / 2;
  const open = rows.map((r) => !!r.face && r.gap > thr);
  const runs = [];
  const join = Math.round(0.125 * fps); // closed for at most 3 frames (24 fps) is still the same word
  for (let i = 0; i < open.length;) {
    if (!open[i]) { i++; continue; }
    let j = i; while (j < open.length && open[j]) j++;
    if (runs.length && i - runs.at(-1)[1] <= join) runs.at(-1)[1] = j; else runs.push([i, j]);
    i = j;
  }
  const windows = runs.filter(([a, b]) => (b - a) / fps >= 0.15)
    .filter(([a, b]) => vthr == null || rows.slice(a, b).filter((r) => r.voice_db > vthr).length / fps >= 0.1)
    .map(([a, b]) => ({ opens: r3(rows[a].t), closes: r3(rows[b - 1].t + 1 / fps), seconds: r3((b - a) / fps) }));
  return { windows, threshold: r3(thr), voice_threshold: vthr == null ? null : Math.round(vthr * 10) / 10 };
}
/** The share of frames in [t0, t1] where a face is seen. */
export const faceShare = (m, t0, t1) => { const rs = (m.rows || []).filter((r) => r.t >= t0 && r.t <= t1); return rs.length ? rs.filter((r) => r.face).length / rs.length : 0; };

/** Where a reading's spoken pieces are: its words (heard on this machine) cut into `counts` groups, each trimmed to its sound. */
export function takePieces(L, words, counts) {
  const total = counts.reduce((a, b) => a + b, 0), n = words.length;
  const span = (R0, R1) => {
    const on = []; for (let i = Math.max(0, Math.floor(R0 / L.hop)); i < Math.min(L.db.length, Math.ceil(R1 / L.hop)); i++) if (L.db[i] > L.peak - 20) on.push(i);
    if (!on.length) return null;
    return { from: r2(Math.max(R0, on[0] * L.hop - 0.03)), to: r2(Math.min(R1, (on.at(-1) + 1) * L.hop + 0.04)) };
  };
  if (!n || counts.length === 1) { const s = span(0, L.seconds); return [s && { ...s, words: words.map((w) => w.word).join(" ") }]; }
  const bounds = [0]; let acc = 0;
  for (const c of counts) { acc += c; bounds.push(n === total ? acc : Math.round((acc / total) * n)); }
  return counts.map((_, k) => {
    const i0 = bounds[k], i1 = bounds[k + 1] - 1;
    if (i1 < i0) return null;
    const R0 = k === 0 ? 0 : (words[i0 - 1].end + words[i0].start) / 2;
    const R1 = k === counts.length - 1 ? L.seconds : (words[i1].end + words[i1 + 1].start) / 2;
    const s = span(R0, R1);
    return s && { ...s, words: words.slice(i0, i1 + 1).map((w) => w.word).join(" ") };
  });
}

/** The placement the producer used before: the reading where the film's line was heard (kept for voice-overs). */
export function heardPlacement(L, pk, words, seconds) {
  const len = pk.to - pk.from;
  const next = words.find((w) => w.start >= L.to - 0.01 && !(w.start === L.from));
  const limit = Math.min(seconds - 0.02, next ? next.start - 0.04 : seconds - 0.02);
  const from = Math.max(0, L.from - 0.12), at = Math.max(from, L.from - 0.02);
  let speed = 0, to = Math.max(L.to + 0.15, at + len + 0.05);
  if (at + len + 0.02 > limit) speed = Math.min(10, Math.ceil((len / Math.max(0.1, limit - at - 0.02) - 1) * 100));
  to = Math.max(L.to + 0.05, Math.min(seconds - 0.01, Math.max(Math.min(to, limit), at + len / (1 + speed / 100) + 0.03)));
  return { from: r2(from), to: r2(to), recording: { source: "video", id: pk.video, at: r2(at), from: r2(pk.from), to: r2(pk.to), speed_up_percent: speed } };
}

/**
 * Lines the film didn't say clearly enough to be heard (the owner, 2026-12-13: a talent's line not heard still gets its
 * reading). Each goes between the lines around it in the script (heard ones keep where they were heard): on screen, on the
 * free stretch of mouth windows there (windows closed at most 0.6 s apart are one line with its pauses) whose length best
 * fits the reading; off screen (a voice through a phone), or when no mouth moves there, where the script's time puts it
 * (the director's "a–b s" if the prompt gives one), else the gap shared out between the lines in it. Each is flagged.
 * `free` (windows still unused) is updated. Returns pieces as onMouthPlan makes them ({line, from, to, recording, rep}).
 */
export function placeUnheard({ lines, unheard, picks, clip, windows = [], free = [], m = null }) {
  const spans = lines.filter((L) => L.from != null).map((L) => ({ idx: L.idx ?? 0, from: L.from, to: L.to }));
  const out = [];
  for (const L of [...unheard].sort((a, b) => (a.idx ?? 0) - (b.idx ?? 0))) {
    const pk = picks[L.line], len = pk.to - pk.from, idx = L.idx ?? 0;
    const before = spans.filter((s) => s.idx < idx), after = spans.filter((s) => s.idx > idx);
    const lo = before.length ? Math.max(...before.map((s) => s.to)) + 0.1 : 0;
    const hi = after.length ? Math.min(...after.map((s) => s.from)) - 0.1 : clip.seconds - 0.02;
    let run = null;
    if (!L.offscreen && m) {
      const runs = [];
      for (const w of windows.map((x, i) => ({ ...x, i })).filter((x) => free[x.i] && x.opens >= lo - 0.05 && x.closes <= hi + 0.05 && faceShare(m, x.opens, x.closes) >= 0.5)) {
        const r = runs.at(-1);
        if (r && w.opens - r.closes <= 0.6) { r.closes = w.closes; r.idx.push(w.i); } else runs.push({ opens: w.opens, closes: w.closes, idx: [w.i] });
      }
      run = runs.sort((a, b) => Math.abs(a.closes - a.opens - len) - Math.abs(b.closes - b.opens - len) || a.opens - b.opens)[0] || null;
    }
    const take = { n: pk.n ?? null, video: pk.video, from: r2(pk.from), to: r2(pk.to), seconds: r2(len) };
    let at, sp = 0, rep, mouth = null;
    if (run) {
      for (const i of run.idx) free[i] = false;
      at = r2(Math.max(lo, run.opens - LEAD));
      const room = run.closes - at;
      sp = len <= room + 0.01 ? 0 : Math.min(10, Math.ceil((len / Math.max(0.1, room) - 1) * 100 - 1e-9));
      const ends = r2(at + len / (1 + sp / 100));
      mouth = r2(run.closes);
      rep = { who: L.who || null, line: L.line, part: L.line, kind: ends - run.closes > 0.005 ? "past the mouth" : "on the mouth", window: [r2(run.opens), r2(run.closes)], window_s: r2(run.closes - run.opens),
        take, at, ends, sped_up_percent: sp, past_mouth_s: r2(Math.max(0, ends - run.closes)), unheard: true,
        flag: "not heard in the film: laid on the mouth window found where the script puts it" };
    } else {
      const waiting = unheard.filter((x) => (x.idx ?? 0) >= idx && (!after.length || (x.idx ?? 0) < Math.min(...after.map((s) => s.idx)))).length || 1;
      const slot = Math.max(0, hi - lo) / waiting;
      const planned = L.planned_at != null && L.planned_at >= lo && L.planned_at + len * 0.5 <= hi ? L.planned_at : null;
      at = r2(planned ?? lo + Math.max(0, (slot - len) / 2));
      rep = { who: L.who || null, line: L.line, part: L.line, kind: L.offscreen ? "voice-over" : "no mouth found", window: null, take, at, ends: r2(at + len), sped_up_percent: 0, past_mouth_s: null, unheard: true,
        flag: L.offscreen ? `not heard in the film: a voice off screen, laid where the script's time puts it (${planned != null ? "the director's time" : "between the lines around it"})`
          : `NOT ON A MOUTH: not heard in the film and no moving mouth found where the script puts it; laid ${planned != null ? "at the director's time" : "between the lines around it"}` };
    }
    const ends = r2(at + len / (1 + sp / 100));
    spans.push({ idx, from: at, to: ends });
    out.push({ line: L.line, from: r2(Math.max(0, Math.max(lo - 0.1, at - 0.14))), to: r2(Math.min(clip.seconds - 0.01, Math.max(mouth ?? 0, ends) + 0.08)),
      recording: { source: "video", id: pk.video, at, from: r2(pk.from), to: r2(pk.to), speed_up_percent: sp, ...ROOM }, mouth_closes: mouth, rep });
  }
  return out;
}

/**
 * The plan for one clip: the line-fix body (server/linefix.js) and, per piece, what was measured and done.
 * clip: {file, seconds}; lines: [{who, line, from, to}] heard in it; words: the clip's heard words; picks[line]: the voice
 * step's pick ({video, from, to, all: [{video, n, likeness, words?, path}]}); listen(path) → {segments} for a reading not
 * yet heard word by word; scene: the film has its own music (only the speech band is lowered then, no fill).
 */
export async function onMouthPlan({ clip, lines, words, picks, pathOf, listen, scene }) {
  const m = await measureMouth(clip.file, { rows: true, envelope: true });
  const { windows, threshold } = mouthWindows(m);
  const free = windows.map(() => true);
  const pieces = [], report = [];
  const levels = new Map(), heardOf = new Map();
  const takeLevels = (v) => { if (!levels.has(v)) levels.set(v, frameLevels(pathOf(v))); return levels.get(v); };
  const takeWords = async (t) => {
    if (t.words) return t.words;
    if (!heardOf.has(t.video)) { const r = await listen(pathOf(t.video)); heardOf.set(t.video, r.segments.flatMap((s) => s.words)); }
    return heardOf.get(t.video);
  };
  const unheard = [];
  for (const L of lines) {
    const pk = picks[L.line];
    if (!pk?.video) continue;
    if (L.from == null) { unheard.push(L); continue; } // not heard in the film: placed after the heard ones (below)
    const face = L.offscreen ? 0 : faceShare(m, L.from, L.to); // a voice off screen (e.g. through a phone) needs no mouth
    const lw = words.filter((w) => w.start >= L.from - 0.01 && w.end <= L.to + 0.01);
    const cand = face >= 0.5 ? windows.map((w, i) => ({ ...w, i })).filter((w) => free[w.i] && w.closes > L.from - 0.35 && w.opens < L.to + 0.35) : [];
    // the line's heard words shared out between its windows (each to the nearest); windows that get none are left
    const groups = cand.map((w) => ({ w, words: [] }));
    for (const x of lw) {
      const mid = (x.start + x.end) / 2;
      const g = groups.reduce((b, g) => { const d = mid < g.w.opens ? g.w.opens - mid : mid > g.w.closes ? mid - g.w.closes : 0; return !b || d < b.d ? { g, d } : b; }, null);
      g?.g.words.push(x);
    }
    const used = groups.filter((g) => g.words.length);
    if (!used.length) { // a voice-over (or no moving mouth found under it): the timing the film gave the line
      const b = heardPlacement(L, pk, words, clip.seconds);
      const rep = { who: L.who || null, line: L.line, part: L.line, kind: face >= 0.5 ? "no mouth found" : "voice-over", window: null, take: { n: pk.n ?? null, video: pk.video, from: r2(pk.from), to: r2(pk.to), seconds: r2(pk.to - pk.from) },
        at: b.recording.at, ends: r2(b.recording.at + (pk.to - pk.from) / (1 + b.recording.speed_up_percent / 100)), sped_up_percent: b.recording.speed_up_percent, past_mouth_s: null };
      report.push(rep);
      pieces.push({ line: L.line, ...b, recording: { ...b.recording, ...ROOM }, mouth_closes: null, rep });
      continue;
    }
    for (const g of used) free[g.w.i] = false;
    const counts = used.map((g) => g.words.length);
    // the reading whose pieces best fit their windows, among those heard as written (or as near as the best one)
    const takes = (pk.all?.length ? pk.all : [{ video: pk.video, n: pk.n, likeness: 1 }]);
    const best = Math.max(...takes.map((t) => t.likeness ?? 1));
    let choice = null;
    for (const t of takes.filter((x) => (x.likeness ?? 1) >= best - 0.05)) {
      const ps = takePieces(takeLevels(t.video), await takeWords(t), counts);
      if (ps.some((p) => !p)) continue;
      const over = ps.reduce((s, p, k) => s + Math.max(0, (p.to - p.from) / 1.1 - used[k].w.seconds), 0);
      const off = ps.reduce((s, p, k) => s + Math.abs(p.to - p.from - used[k].w.seconds), 0);
      if (!choice || over < choice.over - 1e-6 || (Math.abs(over - choice.over) < 1e-6 && off < choice.off)) choice = { t, ps, over, off };
    }
    if (!choice) { report.push({ who: L.who || null, line: L.line, part: L.line, kind: "not laid", why: "its readings couldn't be cut at the line's pauses", window: null }); continue; }
    choice.ps.forEach((p, k) => {
      const w = used[k].w, len = p.to - p.from;
      const at = r2(Math.max(0, w.opens - LEAD)), room = w.closes - at; // from where it starts to where the mouth closes
      const sp = len <= room + 0.01 ? 0 : Math.min(10, Math.ceil((len / room - 1) * 100 - 1e-9));
      const ends = r2(at + len / (1 + sp / 100));
      const rep = { who: L.who || null, line: L.line, part: p.words || L.line, kind: ends - w.closes > 0.005 ? "past the mouth" : "on the mouth", window: [r2(w.opens), r2(w.closes)], window_s: r2(w.seconds),
        take: { n: choice.t.n ?? null, video: choice.t.video, from: p.from, to: p.to, seconds: r2(len) }, at, ends, sped_up_percent: sp, past_mouth_s: r2(Math.max(0, ends - w.closes)) };
      report.push(rep);
      pieces.push({ line: L.line, from: r2(Math.max(0, w.opens - 0.14)), to: r2(Math.min(clip.seconds - 0.01, Math.max(w.closes, ends) + 0.08)),
        recording: { source: "video", id: choice.t.video, at, from: p.from, to: p.to, speed_up_percent: sp, ...ROOM }, mouth_closes: r2(w.closes), rep });
    });
  }
  for (const u of placeUnheard({ lines, unheard, picks, clip, windows, free, m })) { report.push(u.rep); pieces.push(u); }
  // in time order: a piece that would run into the next one isn't laid (the model's voice stays there), said plainly
  const order = pieces.map((p) => ({ p, r: p.rep })).sort((a, b) => a.p.recording.at - b.p.recording.at);
  const kept = [];
  for (let i = 0; i < order.length; i++) {
    const { p, r } = order[i], next = order.slice(i + 1).find((x) => !x.dropped);
    const len = (p.recording.to - p.recording.from) / (1 + p.recording.speed_up_percent / 100);
    const end = p.recording.at + len;
    const into = next && end > next.p.recording.at - 0.03, past = end > clip.seconds - 0.02;
    if (into || past) {
      order[i].dropped = true;
      Object.assign(r, { kind: "not laid", why: `the reading (${r2(len)} s${p.recording.speed_up_percent ? `, sped up ${p.recording.speed_up_percent}%` : ""}) placed at ${p.recording.at} s would end at ${r2(end)} s, ${into ? `after the next line starts (${next.p.recording.at} s)` : `past the end of the clip (${r2(clip.seconds)} s)`}` });
      continue;
    }
    const prev = kept.at(-1);
    if (prev) p.from = r2(Math.max(p.from, prev.to + 0.01));
    if (next) p.to = r2(Math.max(r2(end + 0.02), Math.min(p.to, next.p.from - 0.01, next.p.recording.at - 0.01)));
    p.from = r2(Math.min(p.from, p.recording.at));
    kept.push(p);
  }
  // the room's own quiet for the fill: the quietest 0.4 s in a pause between two of the lines (or anywhere outside them)
  let fill_at = null;
  if (!scene && kept.length) {
    const C = frameLevels(clip.file);
    const outside = (s) => kept.every((p) => s + 0.4 <= p.from - 0.02 || s >= p.to + 0.02);
    const rms = (s) => { const a = Math.round(s / C.hop), b = Math.round((s + 0.4) / C.hop); let e = 0; for (let i = a; i < b; i++) e += 10 ** (C.db[i] / 10); return 10 * Math.log10(e / Math.max(1, b - a)); };
    const cands = [];
    // first a pause between two lines (at most 1.5 s long), then anywhere within 1.5 s of a line, then anywhere
    const tier = (s) => kept.some((p, i) => i + 1 < kept.length && s >= p.to && s + 0.4 <= kept[i + 1].from && kept[i + 1].from - p.to <= 1.5) ? 1
      : kept.some((p) => s + 0.4 >= p.from - 1.5 && s <= p.to + 1.5) ? 2 : 3;
    for (let s = 0; s + 0.4 <= C.seconds - 0.01; s = r2(s + 0.05)) if (outside(s)) { const v = rms(s); if (v > -70) cands.push({ s, v, tier: tier(s) }); }
    const q = cands.sort((a, b) => a.tier - b.tier || a.v - b.v)[0];
    if (q) fill_at = r2(q.s);
  }
  const body = { mode: scene ? "speech" : "fill", ...(fill_at != null ? { fill_at } : {}), lines: kept.map((p) => ({ from: p.from, to: p.to, recording: p.recording, ...(p.mouth_closes != null ? { mouth_closes: p.mouth_closes } : {}) })) };
  return { body, report, windows, threshold, fill_at };
}
