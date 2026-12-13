// A twin's character sheet is one image with three frames side by side (the owner's sheet prompt): a face close-up, the
// full body from the front and the full body from the back. This finds the three frames and cuts them out, for display
// only (the sheet itself is never changed and is what the video pipeline uses).
//
// How (local and free; pure functions, no database):
// 1. ffmpeg decodes a small copy (384 px wide). The backdrop is a smooth surface (a quadratic per colour) fitted to its own
//    pixels, first guessed from the strip above the heads, so a vignette or a lighter half stays backdrop. A pixel far from
//    it in colour, or on a strong edge, is part of a person.
// 2. The person pixels are cleaned (thin bridges such as floor shadows are cut) and grouped into connected shapes. The three
//    largest, left to right, are the close-up, the front and the back. The order is the prompt's and was checked on the
//    real sheets.
// 3. Each frame is a 3:4 portrait crop of the full sheet, as tall as the sheet, centred on its person (on the upper half of
//    the shape: the head for the close-up, the chest for the bodies). Where the crop reaches into a neighbour, that
//    neighbour's pixels are painted over with the fitted backdrop; past the sheet's edge, the edge columns are repeated.
// If the three shapes can't be found, the frames are cut at the quietest columns (gaps between people), and if even those
// are busy, in even thirds.
//
// Run by hand (reads the input only): node server/sheet-split.js <sheet.png> <out-dir>
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const AW = 384, ASPECT = 3 / 4, MIN_PART = 0.15, QUIET = 0.012, BUSY = 0.12;
export const FRAME_NAMES = ["profile", "front", "back"]; // the order on the sheet, left to right

const exec = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { encoding: "buffer", maxBuffer: 128 * 1024 * 1024, timeout: 60000 },
  (e, out, err) => (e ? rej(new Error(String(err || e.message).slice(-300))) : res(out))));
/** A command fed `input` on stdin; its stdout. */
const pipe = (cmd, args, input) => new Promise((res, rej) => {
  const p = spawn(cmd, args, { stdio: ["pipe", "pipe", "pipe"] }), out = [], err = [];
  const timer = setTimeout(() => p.kill("SIGKILL"), 60000);
  p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => err.push(d));
  p.on("error", rej);
  p.on("close", (code) => { clearTimeout(timer); code === 0 ? res(Buffer.concat(out)) : rej(new Error(Buffer.concat(err).toString().slice(-300) || `${cmd} ${code}`)); });
  p.stdin.on("error", () => {}); p.stdin.end(input);
});

export async function sizeOf(file) {
  const out = String(await exec("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]));
  const [w, h] = out.trim().split(",").map(Number);
  if (!(w > 0 && h > 0)) throw new Error("not a picture ffmpeg can read");
  return { w, h };
}
async function rgb(file, W, H) {
  const px = await exec("ffmpeg", ["-v", "error", "-i", file, "-vf", `scale=${W}:${H}:flags=area,format=rgb24`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]);
  if (px.length < W * H * 3) throw new Error("couldn't read the picture");
  return px;
}

// ---------- the backdrop and the people ----------
const terms = (u, v) => [1, u, v, u * u, v * v, u * v]; // u, v: -0.5..0.5 across the sheet, so the fit holds at any size
/** The backdrop as three quadratics (r, g, b) over the sheet. */
function fitBackdrop(px, W, H) {
  const N = W * H, bg = new Float64Array(N * 3);
  // a first guess from the top strip (above the heads, mostly backdrop): per column, the median of a window of columns
  const top = Math.max(2, Math.round(H * 0.08)), win = Math.max(2, Math.round(W / 16));
  for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) {
    const v = []; for (let y = 0; y < top; y++) for (let k = Math.max(0, x - win); k <= Math.min(W - 1, x + win); k += 2) v.push(px[(y * W + k) * 3 + c]);
    v.sort((a, b) => a - b); const m = v[v.length >> 1];
    for (let y = 0; y < H; y++) bg[(y * W + x) * 3 + c] = m;
  }
  const dist = (i) => Math.hypot(px[i * 3] - bg[i * 3], px[i * 3 + 1] - bg[i * 3 + 1], px[i * 3 + 2] - bg[i * 3 + 2]);
  let coef = null;
  for (const tol of [40, 30, 24, 24]) { // fit to the pixels near the backdrop so far, then again
    const A = Array.from({ length: 6 }, () => new Float64Array(6)), B = [0, 1, 2].map(() => new Float64Array(6));
    let n = 0;
    for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
      const i = y * W + x; if (dist(i) > tol) continue;
      const t = terms(x / W - 0.5, y / H - 0.5); n++;
      for (let r = 0; r < 6; r++) { for (let q = 0; q < 6; q++) A[r][q] += t[r] * t[q]; for (let c = 0; c < 3; c++) B[c][r] += t[r] * px[i * 3 + c]; }
    }
    if (n < 50) break;
    const k = B.map((b) => solve(A.map((r) => Array.from(r)), Array.from(b)));
    if (k.some((x) => !x)) break;
    coef = k;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = terms(x / W - 0.5, y / H - 0.5), i = y * W + x; for (let c = 0; c < 3; c++) bg[i * 3 + c] = dot(t, coef[c]); }
  }
  return { bg, coef };
}
const dot = (t, k) => t.reduce((s, v, r) => s + v * k[r], 0);
/** Gaussian elimination for a small system (null if singular). */
function solve(A, b) {
  const n = b.length;
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) return null;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let q = c; q < n; q++) A[r][q] -= f * A[c][q]; b[r] -= f * b[c]; }
  }
  return b.map((v, i) => v / A[i][i]);
}
/** Person pixels: far in colour from the backdrop, or on a strong edge. */
export function peopleMask(px, W, H, bg) {
  const lum = (i) => 0.299 * px[i * 3] + 0.587 * px[i * 3 + 1] + 0.114 * px[i * 3 + 2];
  const fg = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const edge = (x ? Math.abs(lum(i) - lum(i - 1)) : 0) + (y ? Math.abs(lum(i) - lum(i - W)) : 0);
    fg[i] = Math.hypot(px[i * 3] - bg[i * 3], px[i * 3 + 1] - bg[i * 3 + 1], px[i * 3 + 2] - bg[i * 3 + 2]) > 32 || edge > 28 ? 1 : 0;
  }
  return fg;
}
function morph(m, W, H, grow, r = 1) { // grow: dilate, else erode (square of radius r)
  const o = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let v = grow ? 0 : 1;
    for (let dy = -r; dy <= r && v !== (grow ? 1 : 0); dy++) for (let dx = -r; dx <= r; dx++) {
      const yy = y + dy, xx = x + dx;
      const s = yy < 0 || yy >= H || xx < 0 || xx >= W ? 0 : m[yy * W + xx];
      if (grow ? s : !s) { v = grow ? 1 : 0; break; }
    }
    o[y * W + x] = v;
  }
  return o;
}
/** Connected shapes (4-neighbours): labels, and per shape its area, box and the centre of its upper half. */
function shapes(m, W, H) {
  const lab = new Int32Array(W * H).fill(-1), out = [], stack = [];
  for (let s = 0; s < W * H; s++) {
    if (!m[s] || lab[s] >= 0) continue;
    const id = out.length, sh = { id, area: 0, x0: W, x1: 0, y0: H, y1: 0, px: [] };
    lab[s] = id; stack.push(s);
    while (stack.length) {
      const i = stack.pop(), x = i % W, y = (i / W) | 0;
      sh.area++; sh.px.push(i);
      if (x < sh.x0) sh.x0 = x; if (x > sh.x1) sh.x1 = x; if (y < sh.y0) sh.y0 = y; if (y > sh.y1) sh.y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && m[j] && lab[j] < 0) { lab[j] = id; stack.push(j); }
    }
    const mid = (sh.y0 + sh.y1) / 2; let sx = 0, n = 0, all = 0;
    for (const i of sh.px) { const x = i % W; all += x; if (((i / W) | 0) <= mid) { sx += x; n++; } }
    sh.cx = n ? sx / n : all / sh.area; sh.mx = all / sh.area;
    delete sh.px; out.push(sh);
  }
  return { lab, list: out };
}
/** Fallback: cuts at the quietest columns (a gap between people), or in thirds. */
function cutsByColumns(fg, W, H) {
  const col = new Float64Array(W);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (fg[y * W + x]) col[x]++;
  const r = Math.max(1, Math.round(W / 120)), e = new Array(W);
  for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let k = x - r; k <= x + r; k++) if (k >= 0 && k < W) { s += col[k]; n++; } e[x] = s / n / H; }
  const gap = new Array(W).fill(0);
  for (let x = 0; x < W; x++) if (e[x] <= QUIET) { let a = x, b = x; while (a > 0 && e[a - 1] <= QUIET) a--; while (b < W - 1 && e[b + 1] <= QUIET) b++; gap[x] = Math.min(x - a, b - x) + 1; }
  const score = (x) => (e[x] <= QUIET ? -gap[x] : e[x] * 1000), min = Math.ceil(MIN_PART * W);
  let best = null;
  for (let a = min; a <= W - 2 * min; a++) for (let b = a + min; b <= W - min; b++) { const s = score(a) + score(b); if (!best || s < best.s) best = { s, a, b }; }
  let method = "thirds", c = [Math.round(W / 3), Math.round((2 * W) / 3)];
  if (best && e[best.a] <= QUIET && e[best.b] <= QUIET) { method = "gaps"; c = [best.a, best.b]; }
  else if (best && e[best.a] <= BUSY && e[best.b] <= BUSY) { method = "valleys"; c = [best.a, best.b]; }
  const bounds = [0, c[0], c[1], W];
  const centres = [0, 1, 2].map((i) => { let s = 0, m = 0; for (let x = bounds[i]; x < bounds[i + 1]; x++) { s += col[x]; m += col[x] * (x + 0.5); } return s ? m / s : (bounds[i] + bounds[i + 1]) / 2; });
  return { method, bounds, centres };
}

/** A shape as a solid silhouette: closed (small gaps bridged) and with its holes filled (clothes close to the backdrop's colour). */
function solid(lab, id, W, H) {
  let m = new Uint8Array(W * H);
  for (let j = 0; j < m.length; j++) if (lab[j] === id) m[j] = 1;
  m = morph(morph(m, W, H, true, 2), W, H, false, 2);
  const out = new Uint8Array(W * H), stack = []; // flood the outside from the border; whatever isn't reached is the shape or a hole in it
  for (let x = 0; x < W; x++) for (const y of [0, H - 1]) stack.push(y * W + x);
  for (let y = 0; y < H; y++) for (const x of [0, W - 1]) stack.push(y * W + x);
  while (stack.length) {
    const i = stack.pop(); if (out[i] || m[i]) continue; out[i] = 1;
    const x = i % W, y = (i / W) | 0;
    if (x > 0) stack.push(i - 1); if (x < W - 1) stack.push(i + 1); if (y > 0) stack.push(i - W); if (y < H - 1) stack.push(i + W);
  }
  for (let j = 0; j < m.length; j++) out[j] = out[j] ? 0 : 1;
  return out;
}
/** Between two people: the column, between their centres, that crosses the fewest of their pixels (the middle of the best run). */
function boundary(a, b, x0, x1, W, H) {
  let best = Infinity, run = [];
  for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(W - 1, Math.ceil(x1)); x++) {
    let n = 0; for (let y = 0; y < H; y++) if (a[y * W + x] || b[y * W + x]) n++;
    if (n < best) { best = n; run = [x]; } else if (n === best && run.at(-1) === x - 1) run.push(x);
  }
  return run.length ? run[run.length >> 1] + 0.5 : (x0 + x1) / 2;
}

/**
 * Where the three frames are: { w, h, method: figures | gaps | valleys | thirds, frames: [{ cx, x0, x1 }] (sheet pixels:
 * the person's centre, and the columns that are theirs), and what painting needs: the small copy's size (W, H), its person
 * mask (fg), the other people's silhouettes per frame (others), and the backdrop (coef). }
 */
export async function analyzeSheet(file) {
  const { w, h } = await sizeOf(file);
  if (w < 24 || h < 24) throw new Error(`too small to split (${w}×${h})`);
  const W = Math.min(AW, w), H = Math.max(3, Math.round((h * W) / w)), k = w / W;
  const px = await rgb(file, W, H);
  const { bg, coef } = fitBackdrop(px, W, H);
  const fg = peopleMask(px, W, H, bg);
  // the people are told apart above the floor (its shadows can join everyone at the bottom), with thin bridges cut
  const Hu = Math.round(H * 0.85), clean = morph(morph(fg, W, H, false), W, H, true);
  clean.fill(0, Hu * W);
  const { lab, list } = shapes(clean, W, H);
  const big = list.filter((s) => s.area >= 0.004 * W * H && s.y1 - s.y0 >= 0.25 * H).sort((a, b) => b.area - a.area).slice(0, 3).sort((a, b) => a.mx - b.mx);
  if (big.length === 3 && big[0].x0 < big[1].x0 && big[1].x0 < big[2].x0) {
    const sil = big.map((s) => solid(lab, s.id, W, H));
    for (const m of sil) { // below that line, a person pixel under where this person stands (their columns just above the floor) is theirs
      let x0 = W, x1 = -1;
      for (let y = Math.max(0, Hu - Math.round(H * 0.05)); y < Hu; y++) for (let x = 0; x < W; x++) if (m[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; }
      if (x1 >= 0) for (let y = Hu; y < H; y++) for (let x = Math.max(0, x0 - 2); x <= Math.min(W - 1, x1 + 2); x++) if (fg[y * W + x]) m[y * W + x] = 1;
    }
    const b1 = boundary(sil[0], sil[1], big[0].cx, big[1].cx, W, H), b2 = boundary(sil[1], sil[2], big[1].cx, big[2].cx, W, H), bounds = [0, b1, b2, W];
    const others = [0, 1, 2].map((i) => { const m = new Uint8Array(W * H); for (const j of [0, 1, 2]) if (j !== i) for (let p = 0; p < m.length; p++) if (sil[j][p]) m[p] = 1; return morph(m, W, H, true, 2); });
    return { w, h, method: "figures", frames: big.map((s, i) => ({ cx: s.cx * k, x0: bounds[i] * k, x1: bounds[i + 1] * k })), W, H, fg, others, coef };
  }
  const c = cutsByColumns(fg, W, H);
  return { w, h, method: c.method, frames: [0, 1, 2].map((i) => ({ cx: c.centres[i] * k, x0: c.bounds[i] * k, x1: c.bounds[i + 1] * k })), W, H, fg, others: null, coef };
}

/** The rectangle of frame i on the sheet: as tall as the sheet, 3:4, around its person (kept inside the sheet when that
 *  moves it only a little). */
export function frameRect(a, i) {
  const tw = Math.round(a.h * ASPECT) & ~1, f = a.frames[i];
  let left = Math.round(f.cx - tw / 2);
  const inside = Math.max(0, Math.min(a.w - tw, left));
  if (Math.abs(inside - left) <= 0.15 * tw) left = inside;
  return { left, width: tw, height: a.h & ~1 };
}

/** The three frames as JPEG buffers (profile, front, back), with the analysis. Outside a frame's own columns (and over a
 *  neighbour reaching into them) the backdrop is painted: the fitted surface, matched in tone to the frame's own backdrop
 *  near that edge, blended in over a few pixels. */
export async function splitSheet(file) {
  const a = await analyzeSheet(file);
  const { w, h } = a, full = await rgb(file, w, h);
  const edge = Math.max(2, Math.round(w * 0.004)); // some sheets have a thin dark border
  const sx2 = (sx) => Math.min(a.W - 1, Math.max(0, Math.floor((sx * a.W) / w))), sy2 = (y) => Math.min(a.H - 1, Math.floor((y * a.H) / h));
  const model = (sx, y, c) => dot(terms(Math.max(0, Math.min(w - 1, sx)) / w - 0.5, y / h - 0.5), a.coef[c]);
  const frames = [], F = Math.max(4, Math.round(w / 40)), band = Math.max(8, Math.round(w / 40));
  for (let i = 0; i < 3; i++) {
    const { left, width, height } = frameRect(a, i), out = Buffer.alloc(width * height * 3);
    const zl = Math.max(edge, Math.round(a.frames[i].x0)), zr = Math.min(w - edge, Math.round(a.frames[i].x1));
    const others = a.others?.[i];
    // the tone of this frame's own backdrop near each edge, against the fitted surface (a lighter half, a vignette)
    const BANDS = 12;
    const offset = (x0, x1) => { // per height band (a floor, a wall), then smoothly between bands
      const s = Array.from({ length: BANDS }, () => [0, 0, 0, 0]), all = [0, 0, 0, 0];
      for (let y = 0; y < h; y += 3) for (let x = Math.max(0, x0); x < Math.min(w, x1); x += 2) {
        const p = sy2(y) * a.W + sx2(x); if (a.fg[p] || others?.[p]) continue;
        const q = (y * w + x) * 3, b = s[Math.min(BANDS - 1, Math.floor((y / h) * BANDS))];
        for (let c = 0; c < 3; c++) { const d = full[q + c] - model(x, y, c); b[c] += d; all[c] += d; }
        b[3]++; all[3]++;
      }
      const g = all[3] > 20 ? all.slice(0, 3).map((v) => v / all[3]) : [0, 0, 0];
      const per = s.map((b) => (b[3] > 20 ? b.slice(0, 3).map((v) => v / b[3]) : g));
      return (y) => { const f = Math.max(0, Math.min(BANDS - 1, (y / h) * BANDS - 0.5)), i0 = Math.floor(f), i1 = Math.min(BANDS - 1, i0 + 1), t = f - i0; return [0, 1, 2].map((c) => per[i0][c] * (1 - t) + per[i1][c] * t); };
    };
    const offL = offset(zl, zl + band), offR = offset(zr - band, zr);
    for (let y = 0; y < height; y++) {
      const ly = sy2(y), oL = offL(y), oR = offR(y);
      for (let x = 0; x < width; x++) {
        const sx = left + x, o = (y * width + x) * 3, off = sx < (zl + zr) / 2 ? oL : oR;
        const inZone = sx >= zl && sx < zr, theirs = inZone && others && others[ly * a.W + sx2(sx)];
        let wReal = inZone && !theirs ? 1 : 0;
        if (wReal && a.coef) wReal = Math.min(1, (Math.min(sx - zl, zr - 1 - sx) + 1) / F) ** 0.8; // blend into the painted backdrop at the edges
        if (!a.coef) wReal = 1;
        const s = (y * w + Math.max(edge, Math.min(w - 1 - edge, sx))) * 3;
        for (let c = 0; c < 3; c++) {
          const paint = a.coef ? model(sx, y, c) + off[c] : full[s + c];
          out[o + c] = Math.max(0, Math.min(255, Math.round(wReal * full[s + c] + (1 - wReal) * paint)));
        }
      }
    }
    frames.push(await pipe("ffmpeg", ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${width}x${height}`, "-i", "-", "-vf", "format=yuvj420p", "-frames:v", "1", "-q:v", "3", "-f", "image2", "-c:v", "mjpeg", "-"], out));
  }
  const summary = { w, h, method: a.method, rects: [0, 1, 2].map((i) => frameRect(a, i)), own: a.frames.map((f) => [Math.round(f.x0), Math.round(f.x1)]), centres: a.frames.map((f) => Math.round(f.cx)) };
  return { ...summary, frames };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [file, out] = process.argv.slice(2);
  if (!file || !out) { console.error("usage: node server/sheet-split.js <sheet> <out-dir>"); process.exit(2); }
  const s = await splitSheet(file);
  fs.mkdirSync(out, { recursive: true });
  const base = path.basename(file).replace(/\.[^.]+$/, "");
  s.frames.forEach((b, i) => fs.writeFileSync(path.join(out, `${base}-${i + 1}-${FRAME_NAMES[i]}.jpg`), b));
  console.log(JSON.stringify({ file: path.basename(file), w: s.w, h: s.h, method: s.method, own: s.own, rects: s.rects }));
}
