// A short promotional recording of the video editor (~35 s): open a finished video → its timeline → trim and split →
// on-screen text → the brand's logo → captions from the transcript → ask Nodd → export → the new version plays.
//
// Never against the live server. Run a throwaway server on a copy of data/ with NODD_NO_CLAUDE=1 and NODD_DEMO_EDITOR_AI=1
// (the "Ask Nodd" turn is then scripted by server/editor.js demoAnswer: a written reply and real edit operations; nothing
// is sent anywhere). Rendering and exporting are local and free.
//
//   PROMO_BASE=http://127.0.0.1:4390 PROMO_COOKIE=/path/cookie.txt PROMO_CAMPAIGN=act_… PROMO_RUN=prod_… PROMO_KEY=A \
//   PROMO_DB=/path/to/copy/nodd.db PROMO_OUT=/path/out node test/promo-editor.mjs
//
// PROMO_DB (optional) resets that copy's run to its first film and clears editor jobs before recording.
// Recording: Chromium's screencast at 1440×900 × 2 (JPEG frames with their times), an injected cursor with click ripples.
// Post (ffmpeg): only the marked beats are kept (loads cut out), the app window on a soft background with a shadow and a
// slight tilt, eased zooms onto each action, a caption naming each beat, title and end cards, the exported film as finale.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { DatabaseSync } from "node:sqlite";

const BASE = process.env.PROMO_BASE || "http://127.0.0.1:4390";
if (/:4317\b/.test(BASE)) throw new Error("Never record against the live server.");
const COOKIE = fs.readFileSync(process.env.PROMO_COOKIE, "utf8").trim();
const CID = process.env.PROMO_CAMPAIGN, RID = process.env.PROMO_RUN, KEY = process.env.PROMO_KEY || "A";
const OUT = process.env.PROMO_OUT || path.resolve("promo-out");
const W = 1440, H = 900, S = 2; // CSS size and scale: frames are 2880×1800
const FW = W * S, FH = H * S, FPS = 30;
const WORK = path.join(OUT, "promo-work"); fs.rmSync(WORK, { recursive: true, force: true }); fs.mkdirSync(path.join(WORK, "frames"), { recursive: true });
const require = createRequire(process.env.PLAYWRIGHT_FROM || "/home/deploy/.local/lib/node_modules/@playwright/test/");
const { chromium } = require("playwright");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (args) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: ["ignore", "inherit", "inherit"], maxBuffer: 1 << 26 });

// ---------- the copy's starting point ----------
if (process.env.PROMO_DB) {
  const live = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../data");
  if (path.resolve(process.env.PROMO_DB).startsWith(live) || /\/nodd-hackstage\/data\//.test(path.resolve(process.env.PROMO_DB))) throw new Error("PROMO_DB must be a copy, never data/.");
  const db = new DatabaseSync(process.env.PROMO_DB);
  const r = db.prepare("SELECT state FROM producer_runs WHERE id=?").get(RID);
  const s = JSON.parse(r.state), first = db.prepare("SELECT prev_export FROM editor_exports WHERE run_id=? ORDER BY created_at LIMIT 1").get(RID)?.prev_export || s.edit.export;
  const x = db.prepare("SELECT id, version_id FROM exports WHERE id=?").get(first);
  s.edit = { version: x.version_id, export: x.id, problems: null }; delete s.editor_history;
  db.prepare("UPDATE producer_runs SET state=? WHERE id=?").run(JSON.stringify(s), RID);
  db.prepare("DELETE FROM editor_exports WHERE run_id=?").run(RID);
  db.prepare("DELETE FROM producer_steps WHERE run_id=? AND action='edited'").run(RID);
  db.prepare("DELETE FROM jobs WHERE kind IN ('editor_propose','editor_ask') AND json_extract(payload,'$.runId')=?").run(RID);
  // the hand-over was already looked at (nothing laid), so opening the editor doesn't propose by itself during the take
  const now = new Date().toISOString();
  db.prepare("INSERT INTO jobs(id,kind,status,payload,result,created_at,finished_at) VALUES(?,?,?,?,?,?,?)")
    .run(`job_promo_${Date.now().toString(36)}`, "editor_propose", "done", JSON.stringify({ runId: RID, activationId: CID }), JSON.stringify({ layers: [], hold_last: 0, not_done: [], note: "", dropped: [], usd: 0 }), now, now);
  db.close();
}

// ---------- recording ----------
const browser = await chromium.launch({ executablePath: process.env.PROMO_CHROMIUM || undefined });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: S, locale: "en-US" });
await ctx.addInitScript(() => {
  try { localStorage.setItem("nodd.lang", "en"); } catch {}
  // the cursor and its click ripple, drawn in the page so the screencast has them
  addEventListener("DOMContentLoaded", () => {
    const st = document.createElement("style");
    st.textContent = `#__cur{position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transform:translate(-3px,-2px);transition:transform .12s ease;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}
      #__cur.down{transform:translate(-3px,-2px) scale(.86)}
      .__rip{position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;margin:-7px 0 0 -7px;border-radius:50%;border:2.5px solid #2639D9;background:rgba(111,130,255,.25);animation:__r .55s ease-out forwards}
      @keyframes __r{to{transform:scale(3.6);opacity:0}}`;
    document.head.appendChild(st);
    const c = document.createElement("div"); c.id = "__cur";
    c.innerHTML = `<svg viewBox="0 0 26 26" width="26" height="26"><path d="M3 2 L3 21 L8.2 16.4 L11.6 24 L15 22.5 L11.7 15 L18.6 15 Z" fill="#111214" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
    document.body.appendChild(c);
    const at = (e) => { c.style.left = `${e.clientX}px`; c.style.top = `${e.clientY}px`; };
    addEventListener("pointermove", at, true);
    addEventListener("pointerdown", (e) => { at(e); c.classList.add("down"); const r = document.createElement("div"); r.className = "__rip"; r.style.left = `${e.clientX}px`; r.style.top = `${e.clientY}px`; document.body.appendChild(r); setTimeout(() => r.remove(), 600); }, true);
    addEventListener("pointerup", () => c.classList.remove("down"), true);
  });
});
await ctx.addCookies(COOKIE.split("; ").map((kv) => { const [name, ...v] = kv.split("="); return { name, value: v.join("="), url: BASE }; }));
await fetch(`${BASE}/api/agency/me`, { method: "PUT", headers: { "content-type": "application/json", cookie: COOKIE, origin: BASE }, body: JSON.stringify({ lang: "en" }) });
const page = await ctx.newPage();
const cdp = await ctx.newCDPSession(page);
const frames = [];
cdp.on("Page.screencastFrame", async (f) => {
  frames.push({ t: f.metadata.timestamp, data: f.data });
  try { await cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }); } catch {}
});
const beats = []; let cur = null;
const begin = (name, caption, focus) => { cur = { name, caption, t0: Date.now() / 1000, focus: [] }; if (focus) cur.focus.push({ at: 0, ...focus }); };
const focus = (rect) => cur.focus.push({ at: Date.now() / 1000 - cur.t0, ...rect }); // rect in CSS px: {x,y,w,h}; null = the whole window
const end = () => { cur.t1 = Date.now() / 1000; beats.push(cur); cur = null; };

let mx = W / 2, my = H / 2;
const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
async function moveTo(x, y, ms = 650) {
  const n = Math.max(8, Math.round(ms / 16)), x0 = mx, y0 = my;
  for (let i = 1; i <= n; i++) { const k = ease(i / n); await page.mouse.move(x0 + (x - x0) * k, y0 + (y - y0) * k); await sleep(ms / n); }
  mx = x; my = y;
}
const box = async (loc) => { const b = await loc.first().boundingBox(); if (!b) throw new Error(`not on screen: ${loc}`); return b; };
async function clickOn(loc, { ms = 600, pause = 220, dx = 0.5, dy = 0.5 } = {}) {
  const b = await box(loc); await moveTo(b.x + b.width * dx, b.y + b.height * dy, ms); await sleep(90); await page.mouse.down(); await sleep(70); await page.mouse.up(); await sleep(pause);
}
async function drag(fromX, fromY, toX, toY, ms = 700) { await moveTo(fromX, fromY, 450); await page.mouse.down(); await sleep(80); await moveTo(toX, toY, ms); await sleep(60); await page.mouse.up(); await sleep(200); }
const rect = async (loc, pad = 0) => { const b = await box(loc); return { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad }; };
const union = (...rs) => { const x = Math.min(...rs.map((r) => r.x)), y = Math.min(...rs.map((r) => r.y)); return { x, y, w: Math.max(...rs.map((r) => r.x + r.w)) - x, h: Math.max(...rs.map((r) => r.y + r.h)) - y }; };
async function timeX(t) { // where second t is on the timeline ruler
  return page.evaluate((t) => {
    const r = document.querySelector(".vx-ruler"), rb = r.getBoundingClientRect();
    const majors = [...r.querySelectorAll("span.major")].map((s) => ({ left: parseFloat(s.style.left), label: s.textContent }));
    const sec = (l) => { const [m, s] = l.split(":").map(Number); return m * 60 + s; };
    const a = majors.find((m) => m.label), b = majors.filter((m) => m.label).find((m) => sec(m.label) > sec(a.label));
    const pps = (b.left - a.left) / (sec(b.label) - sec(a.label));
    return rb.left + t * pps;
  }, t);
}
async function seek(t) { const x = await timeX(t), rb = await box(page.locator(".vx-ruler")); await moveTo(x, rb.y + rb.height / 2, 500); await page.mouse.down(); await sleep(60); await page.mouse.up(); await sleep(250); }
const typeSlow = async (s, d = 38) => { for (const ch of s) { await page.keyboard.type(ch); await sleep(d + Math.random() * 25); } };

await page.goto(`${BASE}/app/campaigns/${CID}?video=${KEY}`);
await page.getByRole("link", { name: /^Edit$/ }).waitFor();
await sleep(1500);
await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: FW, maxHeight: FH, everyNthFrame: 1 });
await sleep(400);

// 1 · open a finished video
begin("open", "Open any finished video", null);
await sleep(500);
const editBtn = page.getByRole("link", { name: /^Edit$/ });
focus(await rect(editBtn, 160));
await clickOn(editBtn, { ms: 900, pause: 100 });
end();
await page.locator(".vx-stage video").first().waitFor();
await page.waitForFunction(() => document.querySelectorAll(".vx-clip.vx-k-video").length > 0 && document.querySelector(".vx-clip canvas"));
await sleep(2500); // filmstrips and waveforms in (cut out)

// 2 · the film on a timeline: play, scrub
begin("timeline", "Your film, on a real timeline", null);
await sleep(600);
await clickOn(page.locator(".vx-play"), { ms: 700, pause: 1700 });
await clickOn(page.locator(".vx-play"), { ms: 250, pause: 150 });
focus(await rect(page.locator(".vx-tl"), 0));
await seek(6.5); await sleep(150); await seek(9.2);
await sleep(300);
end();

// 3 · trim and split
begin("trim", "Trim and split on the timeline", await rect(page.locator(".vx-tl"), 0));
await clickOn(page.locator(".vx-clip.vx-k-video").first(), { ms: 500, dx: 0.62 });
await clickOn(page.getByRole("button", { name: "Split" }).first(), { ms: 600, pause: 400 });
{ const b = await box(page.locator(".vx-clip.vx-k-video").nth(1)); await drag(b.x + b.width - 3, b.y + b.height / 2, b.x + b.width - 70, b.y + b.height / 2, 650); }
await sleep(450);
await page.keyboard.press("Control+z"); await sleep(250); await page.keyboard.press("Control+z");
await sleep(500);
end();

// 4 · on-screen text, animated
await page.keyboard.press("Escape");
await seek(16.3);
await sleep(200);
begin("text", "Words on screen, animated", null);
const stage = page.locator(".vx-stage > div").first();
const area = page.locator("textarea[aria-label='New text']");
focus(union(await rect(page.locator(".vx-rail + div")), await rect(stage, 10)));
await clickOn(area, { ms: 700, pause: 120 });
await typeSlow("Zmeu. Arde frumos.");
await clickOn(page.getByRole("button", { name: "Add text" }), { ms: 450, pause: 450 });
focus(union(await rect(stage, 10), await rect(page.locator(".vx-stage + div"))));
const inMenu = page.getByRole("button", { name: "In", exact: true });
await inMenu.scrollIntoViewIfNeeded().catch(() => {});
await clickOn(inMenu, { ms: 650, pause: 300 });
await clickOn(page.getByRole("option", { name: "Pop" }), { ms: 450, pause: 300 });
await seek(16.1); await sleep(80); await clickOn(page.locator(".vx-play"), { ms: 500, pause: 1200 }); await clickOn(page.locator(".vx-play"), { ms: 200, pause: 100 });
end();

// 5 · the brand's logo, placed on the picture
await seek(16.6);
begin("logo", "Brand overlays from the campaign", null);
await clickOn(page.getByRole("tab", { name: "Brand" }), { ms: 650, pause: 350 });
focus(union(await rect(page.locator(".vx-rail + div")), await rect(stage, 10)));
await clickOn(page.locator("button.vx-thumb", { hasText: "logo" }), { ms: 700, pause: 500 });
focus(await rect(stage, 30));
{ const b = await box(stage); await drag(b.x + b.width * 0.5, b.y + b.height * 0.5, b.x + b.width * 0.5, b.y + b.height * 0.43, 700); }
{ // the corner handle, pulled a third of the way to the logo's centre: the logo a third smaller
  const h = page.locator(".vx-stage [style*='nwse-resize']"), sb = await box(stage);
  if (await h.count()) { const b = await box(h), hx = b.x + b.width / 2, hy = b.y + b.height / 2, cx = sb.x + sb.width * 0.5, cy = sb.y + sb.height * 0.43;
    await drag(hx, hy, cx + (hx - cx) * 0.7, cy + (hy - cy) * 0.7, 600); } }
await sleep(400);
end();

// 6 · captions from the transcript, restyled
begin("captions", "Captions from the transcript", null);
await clickOn(page.getByRole("tab", { name: "Captions" }), { ms: 650, pause: 300 });
focus(union(await rect(page.locator(".vx-rail + div")), await rect(stage, 10)));
await clickOn(page.getByRole("button", { name: /Make captions|Make them again/ }), { ms: 600, pause: 400 });
await seek(2.3);
await clickOn(page.getByRole("button", { name: "Spoken word" }), { ms: 650, pause: 350 });
await clickOn(page.locator(".vx-pop button[aria-label='#ff5a1f']"), { ms: 500, pause: 250 });
await page.keyboard.press("Escape"); await sleep(200);
await clickOn(page.locator(".vx-play"), { ms: 450, pause: 1500 }); await clickOn(page.locator(".vx-play"), { ms: 200, pause: 100 });
end();

// 7 · ask Nodd: a request in words, a reply, the change on the timeline and the picture
await seek(16.5);
begin("ask", "Ask Nodd for changes", null);
await clickOn(page.getByRole("tab", { name: "Nodd" }), { ms: 700, pause: 300 });
const askBox = page.locator("textarea[aria-label='Tell Nodd what to change…']");
const panel = page.locator(".vx-stage + div");
focus(await rect(panel));
await clickOn(askBox, { ms: 500, pause: 120 });
await typeSlow("Make the end text bigger and bring the logo in a second earlier.", 26);
await page.keyboard.press("Enter");
end();
await page.locator(".vx-msg:not(.vx-msg--you)").last().waitFor({ timeout: 30000 }); // Nodd's turn (cut)
await sleep(400);
begin("ask2", "Ask Nodd for changes", await rect(panel));
await sleep(1300);
focus(union(await rect(stage, 10), await rect(page.locator(".vx-tl"))));
await sleep(1700);
end();

// 8 · export a new version
begin("export", "Export a new version", null);
const exportBtn = page.getByRole("button", { name: /^Export v\d/ });
focus(await rect(page.locator("header").first()));
await clickOn(exportBtn, { ms: 800, pause: 900 });
end();
await page.waitForFunction(() => /Exported: now the video's film/.test(document.body.innerText), null, { timeout: 600000 });
await sleep(300);
begin("exported", "Export a new version", await rect(page.locator("header").first()));
await sleep(1500);
end();
await cdp.send("Page.stopScreencast");

// the exported film, for the finale
const ev = await (await fetch(`${BASE}/api/agency/campaigns/${CID}/videos/${RID}/editor`, { headers: { cookie: COOKIE } })).json();
const curV = ev.versions.find((v) => v.current);
fs.writeFileSync(path.join(WORK, "film.mp4"), Buffer.from(await (await fetch(`${BASE}${curV.url}`, { headers: { cookie: COOKIE } })).arrayBuffer()));

// ---------- graphics for the post (drawn in Chromium with Nodd's fonts and colours) ----------
const gpage = await ctx.newPage();
await gpage.route(`${BASE}/__promo`, (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><html><head></head><body></body></html>" }));
await gpage.goto(`${BASE}/__promo`);
await gpage.setViewportSize({ width: W, height: H });
const FONT = `@font-face{font-family:SS;src:url(/fonts/SourceSans3-Bold.ttf);font-weight:700}@font-face{font-family:SS;src:url(/fonts/SourceSans3-Semibold.ttf);font-weight:600}*{margin:0;box-sizing:border-box}body{font-family:SS,sans-serif}`;
async function draw(file, html, transparent = true) {
  await gpage.setContent(`<!doctype html><html><head><style>${FONT}</style></head><body style="width:${W}px;height:${H}px;${transparent ? "background:transparent" : ""}">${html}</body></html>`);
  await gpage.evaluate(() => document.fonts.ready); await sleep(120);
  await gpage.screenshot({ path: path.join(WORK, file), omitBackground: transparent });
}
const WIN = { w: 1240, h: 775 }, WX = (W - WIN.w) / 2, WY = (H - WIN.h) / 2 - 6; // the app window on the background
await draw("bg.png", `<div style="position:absolute;inset:0;background:radial-gradient(120% 90% at 20% 10%,#f6f5f1 0%,#eeede8 45%,#dfe5ff 100%)"></div>
  <div style="position:absolute;inset:0;background:radial-gradient(60% 50% at 85% 90%,rgba(111,130,255,.22),transparent 70%)"></div>`, false);
await draw("shadow.png", `<div style="position:absolute;left:${WX}px;top:${WY + 18}px;width:${WIN.w}px;height:${WIN.h}px;border-radius:18px;box-shadow:0 40px 90px -20px rgba(17,18,20,.45),0 12px 30px -10px rgba(17,18,20,.25)"></div>`);
await draw("mask.png", `<div style="position:absolute;left:0;top:0;width:${WIN.w}px;height:${WIN.h}px;border-radius:16px;background:#fff"></div>`);
const pill = (text) => `<div style="position:absolute;left:50%;bottom:34px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;padding:12px 22px 12px 16px;border-radius:999px;background:rgba(17,18,20,.92);color:#fff;font:700 22px/1 SS;letter-spacing:-.01em;box-shadow:0 16px 36px -14px rgba(0,0,0,.5);white-space:nowrap">
  <span style="width:10px;height:10px;border-radius:50%;background:#6F82FF;box-shadow:0 0 0 5px rgba(111,130,255,.25)"></span>${text}</div>`;
const caps = [...new Set(beats.map((b) => b.caption))];
for (const [i, c] of caps.entries()) await draw(`cap${i}.png`, pill(c));
const mark = `<img src="/app/assets/nodd-wordmark-on-dark.svg" style="height:64px">`;
await draw("title.png", `<div style="position:absolute;inset:0;background:radial-gradient(100% 80% at 50% 0%,#26272C,#111214);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;color:#fff">
  ${mark}<div style="font:700 58px/1.1 SS;letter-spacing:-.02em">Edit the final cut, in the app.</div><div style="font:600 24px/1 SS;color:#B9BAC2">The video editor · timeline, overlays, captions, Nodd</div></div>`, false);
await draw("endcard.png", `<div style="position:absolute;inset:0;background:radial-gradient(100% 80% at 50% 100%,#26272C,#111214);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:26px;color:#fff">
  ${mark}<div style="font:700 50px/1.1 SS;letter-spacing:-.02em">Edit the final cut, in the app.</div><div style="font:600 22px/1 SS;color:#B9BAC2">Back to your check. Approve. Send.</div></div>`, false);
await draw("finale-bg.png", `<div style="position:absolute;inset:0;background:radial-gradient(90% 80% at 50% 40%,#26272C,#0c0d0f)"></div>`, false);
await draw("finale-cap.png", pill("The new version: v2, back in your check"));
await browser.close();

// ---------- post ----------
// frames → each beat's own clip (constant 30 fps), composed and filmed with an eased camera
const TARGET = { open: 2.2, timeline: 3.6, trim: 3.6, text: 4.6, logo: 3.6, captions: 4.2, ask: 3.0, ask2: 2.6, export: 1.4, exported: 1.5 };
const speedOf = (b) => Math.max(1, (b.t1 - b.t0) / (TARGET[b.name] || (b.t1 - b.t0)));
const dur = (b) => (b.t1 - b.t0) / speedOf(b);
const segs = [];
const easeExpr = (a, d) => `(if(lt(it,${a}),0,if(gt(it,${a + d}),1,(3*pow((it-${a})/${d},2)-2*pow((it-${a})/${d},3)))))`; // smoothstep from a over d s (zoompan's input time)
for (const [bi, b] of beats.entries()) {
  const fr = frames.filter((f) => f.t >= b.t0 - 1 && f.t <= b.t1);
  const list = [], dir = path.join(WORK, "frames", String(bi)); fs.mkdirSync(dir, { recursive: true });
  // the frame showing at t0 starts the beat
  let startIdx = fr.findLastIndex((f) => f.t <= b.t0); if (startIdx < 0) startIdx = 0;
  const use = fr.slice(startIdx);
  use.forEach((f, i) => {
    const file = path.join(dir, `${String(i).padStart(5, "0")}.jpg`); fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    const tA = Math.max(f.t, b.t0), tB = i + 1 < use.length ? use[i + 1].t : b.t1;
    list.push(`file '${file}'`, `duration ${Math.max(0.001, (tB - tA) / speedOf(b)).toFixed(4)}`);
  });
  list.push(`file '${path.join(dir, `${String(use.length - 1).padStart(5, "0")}.jpg`)}'`);
  fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
  const D = dur(b);
  // the camera: start (zoom 1) → each focus rect in turn, eased; rects in CSS px of the app, mapped into the window on the canvas
  const k = WIN.w / W; // app → window scale (CSS px of the 1440×900 canvas)
  const stops = [{ at: 0, z: 1, cx: 0.5, cy: 0.5 }];
  for (const f of b.focus) {
    if (!f.w) { stops.push({ at: f.at / speedOf(b), z: 1, cx: 0.5, cy: 0.5 }); continue; }
    const cx = (WX + (f.x + f.w / 2) * k) / W, cy = (WY + (f.y + f.h / 2) * k) / H;
    const z = Math.max(1, Math.min(2.4, Math.min(W / (f.w * k * 1.12), H / (f.h * k * 1.12))));
    stops.push({ at: Math.min(Math.max(0, f.at / speedOf(b)), Math.max(0, D - 0.4)), z, cx, cy });
  }
  if (b.name !== "ask2" && b.name !== "exported" && b.name !== "trim") { /* end each beat zoomed where it was; the cut does the rest */ }
  let zE = "1", cxE = "0.5", cyE = "0.5";
  for (let i = 1; i < stops.length; i++) { const a = stops[i - 1], s = stops[i], tr = Math.min(0.75, Math.max(0.35, D / 4)), e = easeExpr(s.at, tr);
    zE = `(${zE})+(${s.z - a.z})*${e}`; cxE = `(${cxE})+(${s.cx - a.cx})*${e}`; cyE = `(${cyE})+(${s.cy - a.cy})*${e}`; }
  // a beat that begins already zoomed (focus at 0) starts there, not at 1
  if (b.focus[0]?.at === 0 && b.focus[0].w) { const s = stops[1]; zE = `${s.z}`; cxE = `${s.cx}`; cyE = `${s.cy}`;
    for (let i = 2; i < stops.length; i++) { const a = stops[i - 1], s2 = stops[i], e = easeExpr(s2.at, Math.min(0.75, Math.max(0.35, D / 4)));
      zE = `(${zE})+(${s2.z - a.z})*${e}`; cxE = `(${cxE})+(${s2.cx - a.cx})*${e}`; cyE = `(${cyE})+(${s2.cy - a.cy})*${e}`; } }
  const capIdx = caps.indexOf(b.caption), prevCap = beats[bi - 1]?.caption, nextCap = beats[bi + 1]?.caption;
  const capIn = prevCap === b.caption ? "" : ",fade=t=in:st=0.15:d=0.3:alpha=1", capOut = nextCap === b.caption ? "" : `,fade=t=out:st=${Math.max(0.2, D - 0.35).toFixed(2)}:d=0.3:alpha=1`;
  const out = path.join(WORK, `seg${bi}.mp4`);
  const ox = Math.round(WX * S), oy = Math.round(WY * S), ww = WIN.w * S, wh = WIN.h * S, tilt = Math.round(14 * S);
  ff(["-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-loop", "1", "-i", path.join(WORK, "bg.png"), "-loop", "1", "-i", path.join(WORK, "shadow.png"), "-loop", "1", "-i", path.join(WORK, "mask.png"), "-loop", "1", "-i", path.join(WORK, `cap${capIdx}.png`),
    "-filter_complex", [
      `[0:v]fps=${FPS},scale=${ww}:${wh}:flags=lanczos,format=rgba[app]`,
      `[3:v]crop=${ww}:${wh}:0:0,format=gray[m]`, `[app][m]alphamerge,perspective=x0=${tilt}:y0=0:x1=W-${tilt}:y1=0:x2=0:y2=H:x3=W:y3=H:sense=destination:interpolation=cubic[win]`,
      `[1:v][2:v]overlay=0:0[bgs]`, `[bgs][win]overlay=${ox}:${oy}:shortest=1,format=yuv420p[comp]`,
      `[comp]scale=${FW * 1.5}:${FH * 1.5}:flags=lanczos,zoompan=z='${zE}':x='max(0,min(iw-iw/zoom,(${cxE})*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,(${cyE})*ih-ih/zoom/2))':d=1:s=${FW}x${FH}:fps=${FPS},setsar=1,format=yuv420p[cam]`,
      `[4:v]format=rgba${capIn}${capOut}[cap]`, `[cam][cap]overlay=0:0:shortest=1,format=yuv420p[v]`].join(";"),
    "-map", "[v]", "-t", D.toFixed(3), "-r", String(FPS), "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", out]);
  segs.push(out);
}
// title, finale (the exported film, full height, its own sound), end card
const card = (png, d, out) => { ff(["-loop", "1", "-i", path.join(WORK, png), "-vf", `scale=${FW}:${FH},fade=t=in:st=0:d=0.35,fade=t=out:st=${d - 0.35}:d=0.35,format=yuv420p`, "-t", String(d), "-r", String(FPS), "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", out]); return out; };
const title = card("title.png", 2.2, path.join(WORK, "title.mp4")), endc = card("endcard.png", 2.4, path.join(WORK, "end.mp4"));
const filmDur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path.join(WORK, "film.mp4")]).toString());
const FIN = 4.6, fs0 = Math.max(0, filmDur - FIN - 0.05), fh = Math.round(FH * 0.86);
ff(["-ss", fs0.toFixed(2), "-t", String(FIN), "-i", path.join(WORK, "film.mp4"), "-loop", "1", "-i", path.join(WORK, "finale-bg.png"), "-loop", "1", "-i", path.join(WORK, "finale-cap.png"),
  "-filter_complex", [`[0:v]scale=-2:${fh}:flags=lanczos[f]`,
    `[1:v]scale=${FW}:${FH}[bg]`, `[bg][f]overlay=(W-w)/2:(H-h)/2-30:shortest=1[c]`, `[2:v]format=rgba,fade=t=in:st=0.3:d=0.3:alpha=1[cap]`,
    `[c][cap]overlay=0:0:shortest=1,fade=t=in:st=0:d=0.25,format=yuv420p[v]`, `[0:a]afade=t=in:st=0:d=0.3,afade=t=out:st=${FIN - 0.5}:d=0.5[a]`].join(";"),
  "-map", "[v]", "-map", "[a]", "-t", String(FIN), "-r", String(FPS), "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", path.join(WORK, "finale.mp4")]);
// all together: silence under the app, the film's own sound in the finale
const parts = [title, ...segs, path.join(WORK, "finale.mp4"), endc];
const withSound = parts.map((p, i) => {
  const o = path.join(WORK, `part${i}.mp4`);
  const hasA = execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", p]).toString().trim();
  if (hasA) fs.copyFileSync(p, o); else ff(["-i", p, "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-shortest", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", o]);
  return o;
});
fs.writeFileSync(path.join(WORK, "parts.txt"), withSound.map((p) => `file '${p}'`).join("\n"));
const FINAL = path.join(OUT, "promo-editor.mp4");
ff(["-f", "concat", "-safe", "0", "-i", path.join(WORK, "parts.txt"), "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p", "-profile:v", "high", "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-movflags", "+faststart", FINAL]);
const total = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", FINAL]).toString());
console.log(JSON.stringify({ out: FINAL, seconds: Math.round(total * 10) / 10, beats: beats.map((b) => ({ name: b.name, s: Math.round(dur(b) * 10) / 10 })) }));
