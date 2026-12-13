// The video editor's layers, drawn for the export by headless Chromium from the same React component the editor's preview
// uses (web/src/editor/OverlayStage.tsx, built into web/dist/render.html). Each frame: the page is set to that frame's
// time (CSS animations paused and seeked to it, Razvan's HtmlLayer technique), then screenshotted with a transparent
// background; FFmpeg lays the PNGs over the joined film, under the AI label. Frames where nothing changes are linked
// to the previous PNG instead of drawn again. Free: it runs on this machine (Playwright's Chromium headless shell).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LOCAL_URL } from "./env.js";

/** Chromium's headless shell: NODD_CHROMIUM, else the newest one Playwright installed in ~/.cache/ms-playwright. */
export function chromiumPath() {
  if (process.env.NODD_CHROMIUM) return process.env.NODD_CHROMIUM;
  const root = path.join(os.homedir(), ".cache/ms-playwright");
  const dirs = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^chromium_headless_shell-\d+$/.test(d)).sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1])) : [];
  for (const d of dirs) {
    const p = path.join(root, d, "chrome-headless-shell-linux64", "chrome-headless-shell");
    if (fs.existsSync(p)) return p;
  }
  throw new Error("No Chromium headless shell found (set NODD_CHROMIUM, or install one with Playwright).");
}

/** Draws every frame of the layers into dir (00000.png …). Returns the pattern for FFmpeg, how many frames were drawn
 *  (the rest are links), and each layer's box at its middle with whether it sits inside the safe area. */
export async function renderOverlayFrames({ W, H, fps, frames, layers, safe }, dir, progress = () => {}) {
  const { chromium } = await import("playwright-core");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch({ executablePath: chromiumPath(), args: ["--disable-gpu", "--font-render-hinting=none", "--hide-scrollbars"] });
  let drawn = 0, boxes = [];
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${LOCAL_URL}/app/render.html`, { waitUntil: "load", timeout: 60000 });
    await page.waitForFunction(() => window.__ndReady === true, null, { timeout: 30000 });
    const problems = await page.evaluate((spec) => window.__ndLoad(spec), { W, H, fps, layers });
    if (problems?.length) throw new Error(`The layers can't be drawn: ${problems.join("; ")}`);
    const blank = path.join(dir, "blank.png");
    await page.evaluate(() => window.__ndFrame(-1));
    await page.screenshot({ path: blank, omitBackground: true });
    let prevKey = null, prevFile = blank;
    for (let f = 0; f < frames; f++) {
      const file = path.join(dir, `${String(f).padStart(5, "0")}.png`);
      const key = await page.evaluate((n) => window.__ndFrame(n), f);
      if (key === null) { fs.linkSync(blank, file); prevKey = null; prevFile = blank; }
      else if (key === prevKey && key !== "*") fs.linkSync(prevFile, file);
      else { await page.screenshot({ path: file, omitBackground: true }); drawn++; prevKey = key; prevFile = file; }
      if (f % 24 === 0) progress(f, frames);
    }
    boxes = (await page.evaluate(() => window.__ndBoxes())).map((b) => {
      if (!b.box) return { ...b, inside_safe: null };
      const { x, y, w, h } = b.box;
      const out = { l: safe.l * W - x, t: safe.t * H - y, r: x + w - (1 - safe.r) * W, b: y + h - (1 - safe.b) * H };
      const over = Math.max(0, ...Object.values(out));
      return { ...b, inside_safe: over <= 1, outside_px: over > 1 ? Math.round(over) : 0 };
    });
    if (errors.length) console.error("render page:", errors.slice(0, 3).join(" | "));
  } finally { await browser.close(); }
  return { pattern: path.join(dir, "%05d.png"), drawn, boxes };
}
