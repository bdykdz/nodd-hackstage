// Smoke test on a throwaway data folder (.cache/test-data-<port>, so runs on other ports don't wipe it). No Claude calls; one optional Codex edit (--codex).
// Run: node test/smoke.mjs [--codex]
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.SMOKE_PORT) || 4391, B = `http://127.0.0.1:${PORT}`;
const DATA = path.join(ROOT, ".cache", `test-data-${PORT}`);
process.env.NODD_FAKE_PUSH = "1"; // push notifications are recorded, never sent (the server and anything imported here)
process.env.AGENCY_EMAILS = "as@smoke.test"; // the same agency list here as in the test server (code imported here reads it)
fs.rmSync(DATA, { recursive: true, force: true });
const srv = spawn("node", ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT, NODD_DATA: DATA, NODD_VIDEO_MODELS: "test/fixtures/video-models.json", OPENROUTER_API_KEY: "dummy-smoke-never-sent", HIGGSFIELD_API_KEY: "dummy-smoke-never-sent", AGENCY_EMAILS: "as@smoke.test", NODD_NO_EMAIL: "1", NODD_FAKE_OPENROUTER: "1", NODD_NO_CLAUDE: "1", ELEVENLABS_API_KEY: "dummy-smoke-never-sent", NODD_FAKE_ELEVENLABS: "1", CREATORINTEL_URL: "off", NODD_FAKE_CREATORINTEL: "1", NODD_LIVE_HEARTBEAT_MS: "1500", NODD_FAKE_EDITOR_AI: "1", NODD_FAKE_EDITOR_STT: "1",
  NODD_FAKE_CLAUDE: "look sheet prompt,look pick,voice cast,redraw sheet prompt", ...(process.argv.includes("--codex") ? {} : { NODD_FAKE_CODEX: "1" }) }, stdio: ["ignore", "pipe", "inherit"] });
let srvOut = ""; srv.stdout.on("data", (d) => { srvOut += d; });
await new Promise((r) => srv.stdout.on("data", (d) => String(d).includes("running") && r()));

const call = async (m, p, body) => {
  const r = await fetch(B + p, { method: m, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
};
let ok = 0;
const check = (name, cond, extra = "") => { assert.ok(cond, `${name} ${extra}`); ok++; console.log("✓", name); };
try {
  // a tiny real PNG (grey 2x2)
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGNoaGhgYGBgYGBgAAAJBAGB7bQbAAAAAElFTkSuQmCC", "base64");
  const dataUrl = `data:image/png;base64,${png.toString("base64")}`;

  // --- real talent is locked until rights + consent
  const real = (await call("POST", "/api/talents")).body;
  await call("PATCH", `/api/talents/${real.id}`, { origin: "real", name: "Real Person" });
  let r = await call("PATCH", `/api/talents/${real.id}`, { life: "x" });
  check("real talent: life locked without rights", r.status === 403);
  r = await call("POST", `/api/talents/${real.id}/images`, { dataUrl });
  check("real talent: upload locked without consent", r.status === 403);
  await call("PATCH", `/api/talents/${real.id}`, { rights_held: true });
  r = await call("POST", `/api/talents/${real.id}/consents`, { granted_by: "R. P.", purpose: "test", providers: ["anthropic"], until: "2025-01-01" });
  r = await call("GET", `/api/talents/${real.id}`);
  check("expired consent shows as ENDED and still blocks", /ENDED on 2025-01-01/.test(r.body.gate || ""), r.body.gate);
  await call("POST", `/api/talents/${real.id}/consents`, { granted_by: "R. P.", purpose: "test", providers: ["anthropic"], until: "2099-01-01" });
  r = await call("GET", `/api/talents/${real.id}`);
  check("valid consent unlocks", r.body.gate === null);
  r = await call("POST", `/api/talents/${real.id}/images`, { dataUrl });
  check("real talent: upload accepted with consent", r.status === 200);
  r = await call("POST", `/api/talents/${real.id}/draw`, { prompt: "x" });
  check("real talent: drawing refused when consent lacks openai", r.status === 403 && /OpenAI/.test(r.body.error), r.body?.error);

  // --- synthetic talent, readiness, rules, dates
  const syn = (await call("POST", "/api/talents")).body;
  await call("PATCH", `/api/talents/${syn.id}`, { origin: "synthetic", name: "Test Synth", life: "Lives somewhere." });
  r = await call("GET", `/api/talents/${syn.id}`);
  check("synthetic recorded as invented", /not a real person/.test(r.body.talent.invented_note));
  check("not usable at start, with reasons", !r.body.readiness.usable && /No picture/.test(r.body.readiness.avatar.why));
  const up = (await call("POST", `/api/talents/${syn.id}/images`, { dataUrl })).body;
  await call("POST", `/api/talents/${syn.id}/avatar`, { image_id: up.image });
  for (const s of ["hooks", "formats", "tone", "pacing", "phrases", "likes"]) await call("POST", `/api/talents/${syn.id}/dna`, { section: s, text: `line ${s}` });
  await call("PATCH", `/api/talents/${syn.id}`, { consent_level: 2, approver: "Ana (team)" });
  await call("POST", `/api/talents/${syn.id}/exclusivities`, { brand: "OldBrand", until: "2026-01-31" });
  r = await call("GET", `/api/talents/${syn.id}`);
  check("usable once Avatar, DNA, Rules are set", r.body.readiness.usable, JSON.stringify(r.body.readiness));
  check("past exclusivity flagged as ended", r.body.exclusivities[0].ended === true);
  process.env.NODD_DATA = DATA; // the model context is built from the same test database
  const { talentContext, loadTalent } = await import(path.join(ROOT, "server/talents.js"));
  const ctx = talentContext(loadTalent(syn.id));
  check("model context carries today's date", /Today's date: \d{4}-\d{2}-\d{2}/.test(ctx));
  check("model context marks a past exclusivity as ENDED", /OldBrand: ENDED on 2026-01-31/.test(ctx), ctx);

  // --- renaming and withdrawing keep everything
  await call("PATCH", `/api/talents/${syn.id}`, { name: "Renamed Synth" });
  await call("POST", `/api/talents/${syn.id}/withdraw`, { reason: "test" });
  r = await call("GET", `/api/talents/${syn.id}`);
  check("withdrawn talent keeps pictures and is not usable", r.body.images.length === 1 && !r.body.readiness.usable);
  check("rename logged", r.body.events.some((e) => e.kind === "talent.renamed" && e.detail.from === "Test Synth"));
  await call("POST", `/api/talents/${syn.id}/reinstate`);

  // --- a changed picture is refused
  const img = r.body.images[0];
  const file = path.join(DATA, "media", img.file);
  fs.chmodSync(file, 0o644);
  fs.appendFileSync(file, Buffer.from([0]));
  const m = await fetch(`${B}/media/${img.id}`);
  check("tampered picture refused when served", m.status === 409);
  r = await call("GET", `/api/talents/${syn.id}`);
  check("tampered avatar makes the Avatar mark fail", !r.body.readiness.avatar.ok && /hash mismatch/.test(r.body.readiness.avatar.why));
  r = await call("POST", `/api/talents/${syn.id}/avatar`, { image_id: img.id });
  check("tampered picture can't be chosen", r.status === 409);

  // --- the user's exact prompt texts (docs/craft/avatars.md) survive filling
  const P = await import(path.join(ROOT, "server/prompts.js"));
  const sheet = P.sheetPrompt({ noun: "woman", his: "her", him: "her", footwear: "boots", fromFace: true, faceFeatures: "FEATURES", hairPaintMarks: "HAIR", who: "WHO" });
  check("sheet prompt keeps the exact opening", sheet.startsWith("Horizontal 3:2 character reference sheet on one plain, even, mid-grey background with no dividing lines, soft flat overcast light. Three views of the SAME woman, left to right: (1) a large head-and-shoulders view, head turned about thirty degrees, both eyes visible; (2) her whole figure from the front, boots included, head bowed so that the hair falls forward and hides the face; (3) her whole figure from behind. The face is readable only in view 1. Both whole figures are complete inside the picture, with space around them. The woman in the reference picture: keep her face, FEATURES, and exactly HAIR."));
  check("sheet prompt keeps the exact ending", sheet.endsWith("\n\nWHO\n\nA real photograph from a feature-film costume fitting: natural skin, natural cloth, clean smooth tones, no oversharpening. Do not beautify her or make her more symmetrical or younger. No text, no logo."));
  check("edit prompt has the exact shape", P.editPrompt({ sheet: true, keep: P.DEFAULT_KEEP, changes: ["the coat is green in every view"], nowhere: "No bones anywhere." })
    === "Edit this character sheet. Keep everything exactly as it is: faces, clothes, hair, background, layout, everything else visible. Change only one thing: the coat is green in every view. No bones anywhere.");
  check("close-up edit uses the exact sentence", P.editPrompt({ sheet: true, keep: "x", changes: ["eyes a little wider"], closeUp: true }).includes("Change only the large head-and-shoulders view on the left: eyes a little wider."));
  const fresh = (await call("POST", `/api/talents/${syn.id}/images`, { dataUrl })).body; // the first one was tampered above
  r = await call("POST", `/api/images/${fresh.image}/edit`, { changes: ["a", "b", "c", "d"] });
  check("more than three changes refused", r.status === 400 && /new picture/.test(r.body.error));

  // --- activations: unusable talent refused; brief kept verbatim; a same-category exclusivity stops it (no model needed)
  const brand = (await call("POST", "/api/brands", { name: "Test Telecom", category: "telecom" })).body;
  r = await call("POST", "/api/activations", { brand_id: brand.id, talent_ids: [real.id], brief: "x" });
  check("activation refuses a talent that isn't ready", r.status === 403);
  // the synthetic talent was usable before its avatar was tampered; give it a fresh avatar
  await call("POST", `/api/talents/${syn.id}/avatar`, { image_id: fresh.image });
  await call("POST", `/api/talents/${syn.id}/exclusivities`, { brand: "Other Telecom", category: "Telecom", until: "2099-12-31" });
  const briefText = "  Brief with  double spaces,\n„ghilimele” and a trailing space ";
  r = await call("POST", "/api/activations", { brand_id: brand.id, talent_ids: [syn.id], brief: briefText, required: "Exact line.  Two spaces." });
  check("activation created", r.status === 200, JSON.stringify(r.body));
  const actId = r.body.id;
  let act;
  for (let i = 0; i < 20; i++) { act = (await call("GET", `/api/activations/${actId}`)).body; if (act.briefs[0].check_status !== "running") break; await new Promise((res) => setTimeout(res, 300)); }
  check("brief stored exactly as typed", act.briefs[0].text === briefText && act.briefs[0].required[0] === "Exact line.  Two spaces.");
  check("same-category exclusivity stops the brief", act.briefs[0].check_status === "stopped" && /same category/.test(act.briefs[0].check.stops[0].why), JSON.stringify(act.briefs[0].check));
  r = await call("POST", `/api/activations/${actId}/ideas`, {});
  check("no ideas while stopped", r.status === 403);
  r = await call("POST", `/api/activations/${actId}/treatments`, { text: "my own" });
  await call("POST", `/api/activations/${actId}/treatments`, { text: "my edit", parent_id: r.body.id });
  act = (await call("GET", `/api/activations/${actId}`)).body;
  check("a new treatment version keeps the old one", act.treatments.length === 2 && act.treatments.some((t) => t.text === "my own"));

  // --- docs/craft/ideas.md: the prompts in the code are the user's, word for word
  const doc = fs.readFileSync(path.join(ROOT, "docs/craft/ideas.md"), "utf8");
  for (const k of ["BEGINNINGS_SYSTEM", "TREATMENT_SYSTEM", "CRITIC_SYSTEM", "VIEWER_COPY", "VIEWER_SYSTEM", "COLLEAGUE_SYSTEM", "STOPPED_AT"])
    check(`${k} is word for word in docs/craft/ideas.md`, doc.includes(P[k]));
  check("readers' prefix is word for word", doc.includes(`"${P.READERS_PREFIX}"`));
  check("starting point sentence is word for word", doc.includes(`"${P.startingPoint("[the thing]")}"`));
  check("the user's starting points are all there", P.STARTING_POINTS_USER.every((t) => doc.includes(t)));
  process.env.NODD_DATA = DATA;
  const C = await import("../server/claude.js");
  check("eleven craft notes, each opened by title", C.craftNotes().length === 11 && C.craftNoteByTitle("the model's habits")?.title === "The model's habits" && /2\.4 words a second/.test(C.craftNoteByTitle("Writing spoken lines").text));
  const { parseMove } = await import("../server/craft.js");
  check("a move and what follows it", JSON.stringify(parseMove("a\n@@TREATMENT\nX\n\nY")) === JSON.stringify({ kind: "TREATMENT", payload: "X\n\nY" }) && parseMove("@@READ Choosing").payload === "Choosing");
  check("no move, or two, is not taken as a move", parseMove("just text").kind === null && parseMove("@@CRITIC\nx\n@@VIEWER\ny").kind === null);

  // the brief as passed on: verbatim, in the client's lists, with language, length and assumptions
  r = await call("POST", `/api/activations/${actId}/briefs`, { brief: briefText, required: "Exact line.  Two spaces.", length_s: "abc" });
  check("length must be seconds or empty", r.status === 400);
  r = await call("POST", `/api/activations/${actId}/briefs`, { brief: briefText, required: "Exact line.  Two spaces.", not_claimed: "No claim", assumed: "We guessed X", length_s: "" });
  const A = await import("../server/activations.js");
  const D = await import("../server/db.js");
  const bj = JSON.parse(A.briefJSON(D.one("SELECT * FROM briefs WHERE id=?", r.body.id)));
  check("brief JSON has the user's fields, verbatim", JSON.stringify(Object.keys(bj)) === JSON.stringify(["brief", "required", "allowed", "notToClaim", "language", "lengthS", "assumed"])
    && bj.brief === briefText && bj.required[0] === "Exact line.  Two spaces." && bj.notToClaim[0] === "No claim" && bj.language === "Romanian" && bj.lengthS === null && bj.assumed[0] === "We guessed X", JSON.stringify(bj));

  // answering goes into the same conversation, only when the author is waiting
  const conv = D.insert("conversations", { id: D.newId("conv"), activation_id: actId, kind: "treatment", brief_id: r.body.id, status: "running", extra: "{}", created_at: D.now(), updated_at: D.now() });
  r = await call("POST", `/api/conversations/${conv.id}/reply`, { text: "answer" });
  check("no answer while the author is working", r.status === 409);
  D.update("conversations", conv.id, { status: "questions" });
  r = await call("POST", `/api/conversations/${conv.id}/reply`, { text: "  " });
  check("an empty answer is refused", r.status === 400);

  // the message back to the author, in the user's exact wording
  const LAST = "It's your film. Take what's right, leave what isn't and say why, or solve it another way; keeping it as it is, is fine. Then end with @@TREATMENT and the whole treatment as it now stands.";
  check("message back: two readers and a note", P.readersMessage({ critic: "C", viewer: "V", note: "N  n" }) ===
    `Two people read it.\n\nA COLLEAGUE, who has the brief:\nC\n\nA VIEWER, told only what would be seen and heard:\nV\n\nA NOTE FROM ME:\nN  n\n\n${LAST}`);
  check("message back: one reader", P.readersMessage({ viewer: "V" }) === `One person read it.\n\nA VIEWER, told only what would be seen and heard:\nV\n\n${LAST}`);
  check("message back: a version I edited comes first, in full", P.readersMessage({ critic: "C", edited: "My\n\nedit" }) ===
    `The version they read (I edited it since you handed it over):\nMy\n\nedit\n\nOne person read it.\n\nA COLLEAGUE, who has the brief:\nC\n\n${LAST}`);
  check("message back: only a note", P.readersMessage({ note: "Just this." }) === `Just this.\n\n${LAST}`);

  // readers you run yourself on a version
  const mine = act.treatments.find((t) => t.text === "my own");
  r = await call("POST", `/api/treatments/${mine.id}/readers`, { kinds: ["colleague"] });
  check("only the critic or the cold viewer can be run on a version", r.status === 400);
  r = await call("POST", `/api/treatments/${mine.id}/send`, { note: "x" });
  check("a version written from scratch has no author conversation to send into", r.status === 400 && /from scratch/.test(r.body.error));

  // --- clips: test mode end to end; real cards refused before anything is sent (the cap here never allows a send)
  const V = await import("../server/clips.js");
  const vm = JSON.parse(fs.readFileSync(path.join(ROOT, "test/fixtures/video-models.json"))).data;
  const sd = V.priceOf(vm.find((m) => m.id === "bytedance/seedance-2.5"), { resolution: "480p", aspect_ratio: "16:9", duration: 4, sound: true });
  check("Seedance price: width × height × seconds × 24 / 1024 tokens", Math.abs(sd.usd - (854 * 480 * 4 * 24 / 1024) * Number(vm.find((m) => m.id === "bytedance/seedance-2.5").pricing_skus.video_tokens)) < 1e-9);
  const om = V.priceOf(vm.find((m) => m.id === "google/gemini-omni-1.2-flash"), { resolution: "360p", aspect_ratio: "16:9", duration: 3, sound: true });
  check("Gemini Omni price: per second at the resolution's rate", /duration_seconds_with_audio_360p/.test(om.basis));
  const goodPng = "iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAF0lEQVR4nGOs6FnAQApgIkn1qIYRpAEA30kBvOZM8kUAAAAASUVORK5CYII="; // a valid 16×12 PNG (the 2×2 one above is truncated, which Pillow rightly refuses)
  const good = (await call("POST", `/api/talents/${syn.id}/images`, { dataUrl: `data:image/png;base64,${goodPng}` })).body;
  const omni = { model: "google/gemini-omni-1.2-flash", prompt: "A test.", resolution: "360p", aspect_ratio: "16:9", duration: 3, sound: true };
  const wait = async (id, done) => { let c; for (let i = 0; i < 60; i++) { await new Promise((res) => setTimeout(res, 400)); const all = (await call("GET", "/api/clips")).body; c = [...all.real, ...all.test].find((x) => x.id === id); if (done(c)) break; } return c; };
  r = await call("POST", "/api/clips/cards", { ...omni, sound: false });
  check("a model that always makes sound can't be asked for silence", r.status === 400);
  r = await call("POST", "/api/clips/cards", { ...omni, duration: "" });
  check("no seconds, no card (seconds set the price)", r.status === 400 && /no seconds/.test(r.body.error));
  const realPic = (await call("GET", `/api/talents/${real.id}`)).body.images[0];
  r = await call("POST", "/api/clips/cards", { ...omni, pictures: [{ image_id: realPic.id }] });
  check("a real talent's picture needs consent naming OpenRouter", r.status === 403 && /OpenRouter/.test(r.body.error), r.body?.error);
  r = await call("POST", "/api/clips/cards", { ...omni, pictures: [{ image_id: fresh.image, role: "first_frame" }] });
  check("pictures go as references only, never as a frame", r.status === 400 && /references only/.test(r.body.error));
  r = await call("POST", "/api/clips/cards", { model: "google/gemini-omni-1.2-flash", prompt: "Defaults.", duration: 3 });
  check("defaults are 720p, 9:16, sound on, no seed", r.status === 200 && r.body.request.resolution === "720p" && r.body.request.aspect_ratio === "9:16" && !("seed" in JSON.parse(r.body.display)), r.body?.error);
  r = await call("POST", "/api/clips/cards", { ...omni, seed: 7, mode: "test" });
  check("a seed can be set per card", r.status === 200 && JSON.parse(r.body.display).seed === 7);
  const pics = [{ image_id: good.image, name: "sheet B" }];
  let tc = (await call("POST", "/api/clips/cards", { ...omni, mode: "test", scenario: "ok", pictures: pics.slice(0, 1) })).body;
  const shown = JSON.parse(tc.display);
  check("the picture is sent as a JPEG reference, named on the card by name, size and sha256",
    shown.input_references?.length === 1 && !shown.frame_images && /^<sheet B · image\/jpeg q96 · [\d,]+ bytes · sha256 [0-9a-f]{64}>$/.test(shown.input_references[0].image_url.url) && tc.request.pictures[0].jpeg_sha256, tc.display);
  r = await call("POST", `/api/clips/${tc.id}/approve`, { code: "0".repeat(64) });
  check("approval must carry the card's code", r.status === 409 && /code/.test(r.body.error));
  r = await call("POST", `/api/clips/${tc.id}/approve`, { code: tc.approval_code });
  const r2 = await call("POST", `/api/clips/${tc.id}/approve`, { code: tc.approval_code });
  check("one click approves a card once", r.status === 200 && r2.status === 409);
  let c1 = await wait(tc.id, (c) => c?.status === "completed");
  check("test mode ends in a playing film, checked by ffprobe", c1.status === "completed" && c1.probe?.seconds > 0, JSON.stringify(c1.probe));
  const sentRec = JSON.parse(fs.readFileSync(path.join(DATA, "test-clips", `${tc.id}.request.json`), "utf8"));
  check("what was sent is kept next to the clip, pictures replaced by name, size and sha256", sentRec.body_sha256 === tc.body_sha256 && !JSON.stringify(sentRec).includes("base64,"));
  let clips = (await call("GET", "/api/clips")).body;
  check("test runs never touch the cap or the ledger", clips.committed === 0 && clips.spent === 0);
  const film = await fetch(`${B}/clips/${tc.id}`, { headers: { range: "bytes=0-99" } });
  check("the film is served in byte ranges", film.status === 206 && (await film.arrayBuffer()).byteLength === 100);
  r = await call("POST", "/api/clips/cards", { ...omni, mode: "test", scenario: "ok", pictures: pics.slice(0, 1) });
  check("the same request and take can't be bought twice", r.status === 409 && /take 2/.test(r.body.error), r.body?.error);
  r = await call("POST", "/api/clips/cards", { ...omni, mode: "test", scenario: "ok", pictures: pics.slice(0, 1), take: 2 });
  check("a second take needs its own number, and gets its own code", r.status === 200 && r.body.take === 2 && r.body.approval_code !== tc.approval_code);
  const wd = r.body;
  r = await call("POST", `/api/clips/${wd.id}/withdraw`);
  const wdA = await call("POST", `/api/clips/${wd.id}/approve`, { code: wd.approval_code });
  const wdAgain = await call("POST", `/api/clips/${wd.id}/withdraw`);
  const wdSent = await call("POST", `/api/clips/${tc.id}/withdraw`);
  clips = (await call("GET", "/api/clips")).body;
  check("an unsent card can be withdrawn: it stays listed, can't be approved, and a sent one can't be withdrawn",
    r.status === 200 && wdA.status === 409 && /withdrawn/.test(wdA.body.error) && wdAgain.status === 409 && wdSent.status === 409
    && clips.test.find((c) => c.id === wd.id)?.status === "withdrawn", JSON.stringify([r.body, wdA.body, wdSent.body]));
  // real cards: here OpenRouter is replaced by the fake transport (NODD_FAKE_OPENROUTER), so nothing leaves the machine
  let rc = (await call("POST", "/api/clips/cards", omni)).body;
  check("a real card shows the cap and the maximum", rc.mode === "real" && rc.status === "card" && rc.max_usd >= rc.estimate_usd && rc.cap.over === true);
  r = await call("POST", `/api/clips/${rc.id}/approve`, { code: rc.approval_code });
  check("no buying without a total limit (all films)", r.status === 409 && /No total limit \(all films\)/.test(r.body.error));
  await call("PUT", "/api/clips/cap", { usd: 0.01 });
  r = await call("POST", `/api/clips/${rc.id}/approve`, { code: rc.approval_code });
  check("a card over the total limit (all films) can't be approved, and says which limit", r.status === 409 && /over the total limit \(all films\)/.test(r.body.error));
  await call("PUT", "/api/clips/cap", { usd: rc.max_usd * 1.5 });
  const rc2 = (await call("POST", "/api/clips/cards", { ...omni, prompt: "Another test." })).body;
  const both = await Promise.all([rc, rc2].map((c) => call("POST", `/api/clips/${c.id}/approve`, { code: c.approval_code })));
  check("two clicks at once can't both pass the cap", both.filter((x) => x.status === 200).length === 1 && both.some((x) => x.status === 409 && /over the total limit/.test(x.body.error)), JSON.stringify(both.map((x) => x.status)));
  const boughtId = both[0].status === 200 ? rc.id : rc2.id;
  clips = (await call("GET", "/api/clips")).body;
  check("an approved clip is written down at its maximum at once", Math.abs(clips.committed - rc.max_usd) < 1e-9);
  c1 = await wait(boughtId, (c) => c?.status === "completed" && c.cost_usd != null);
  clips = (await call("GET", "/api/clips")).body;
  check("then the provider's record replaces the maximum", Math.abs(c1.cost_usd - Number(rc.estimate_usd.toFixed(6))) < 1e-9 && Math.abs(clips.committed - c1.cost_usd) < 1e-9 && /generation record/.test(c1.cost_note), `${c1.cost_usd} ${c1.cost_note}`);
  await call("PUT", "/api/clips/cap", { usd: 5 });
  const rf = (await call("POST", "/api/clips/cards", { ...omni, prompt: "Fails.", scenario: "job_failed_unpriced" })).body;
  await call("POST", `/api/clips/${rf.id}/approve`, { code: rf.approval_code });
  const cf = await wait(rf.id, (c) => c?.status === "failed" && c.job?.status === "done");
  check("a failure without a price stays held at its maximum", cf.held === true && cf.cost_usd == null && Math.abs((await call("GET", "/api/clips")).body.committed - (c1.cost_usd + rf.max_usd)) < 1e-9, JSON.stringify({ held: cf.held, cost: cf.cost_usd, st: cf.status }));
  r = await call("POST", `/api/clips/${rf.id}/settle`, { usd: 0 });
  check("until I settle it", r.status === 200 && r.body.cost_usd === 0 && !r.body.held && Math.abs((await call("GET", "/api/clips")).body.committed - c1.cost_usd) < 1e-9);
  const ru = (await call("POST", "/api/clips/cards", { ...omni, prompt: "Unclear.", scenario: "server_error" })).body;
  await call("POST", `/api/clips/${ru.id}/approve`, { code: ru.approval_code });
  const cu = await wait(ru.id, (c) => c?.status === "unknown");
  check("an unclear answer counts as bought: held at the maximum", cu.held === true && /Counted as bought/.test(cu.error));
  r = await call("POST", `/api/clips/${rc.id === boughtId ? rc2.id : rc.id}/approve`, { code: "something else" });
  check("approval must name the card that was shown", r.status === 409);
  // --- an audio file is kept (recordings for the voice), but no voice file goes with a film request (docs/craft/video-api.md)
  const kickFile = path.join(DATA, "kick.wav");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "aevalsrc='0.9*exp(-mod(t,0.5)*18)*sin(2*PI*60*t)':s=44100:d=4", kickFile]);
  const aud = await (await fetch(`${B}/api/clips/audio?name=kick.wav`, { method: "POST", body: fs.readFileSync(kickFile) })).json();
  check("an audio reference is kept once with its hash and measured", /^aud_/.test(aud.id) && aud.probe.seconds === 4 && /^[0-9a-f]{64}$/.test(aud.sha256), JSON.stringify(aud));
  r = await call("POST", "/api/clips/cards", { ...omni, mode: "test", audios: [aud.id] });
  check("no voice file goes with a film request (lines are repaired afterwards with the talent's own readings)", r.status === 400 && /No voice files go with a film request/.test(r.body.error), r.body?.error);
  // Seedance requests are written by the director: here its reply is scripted (no Claude in the smoke test) and the loop acts on it
  r = await call("POST", "/api/clips/cards", { model: "bytedance/seedance-2.5", prompt: "Typed by hand.", resolution: "480p", aspect_ratio: "9:16", duration: 4, sound: true, mode: "test" });
  check("a Seedance prompt can't be typed: the director writes it", r.status === 400 && /director/.test(r.body.error), r.body?.error);
  const DS = await import(path.join(ROOT, "server/director.js"));
  const full = "A 4-second test, played straight. Framing and movement are yours.\n\nTHE PICTURES\nImage 1 is him.\n\nWHAT HAPPENS\nHe nods: \"Da.\" The line lasts about a second.\n\nSOUND\nHis voice, plain. No music under the line.\n\nNEVER\nNo writing anywhere.";
  check("the shape check finds nothing missing in a prompt in the note's shape", DS.shapeMissing(full, { seconds: 4, pictures: 1 }).length === 0);
  check("…and names what is missing: opening, the framing line, parts, TIME only past 8 s",
    ((ms) => ms.length === 5 && /opening/.test(ms[0]) && /Framing/.test(ms[1]) && /^TIME/.test(ms[2]) && ms[3] === "SOUND" && /never/.test(ms[4]))(DS.shapeMissing("THE PICTURE\nx\n\nWHAT HAPPENS\ny", { seconds: 12, pictures: 1 }))
    && !DS.shapeMissing(full.replace("Framing and movement are yours", "Framing, movement and cuts are yours"), { seconds: 4, pictures: 1 }).length
    && !DS.shapeMissing(full, { seconds: 8, pictures: 1 }).length, JSON.stringify(DS.shapeMissing("THE PICTURE\nx\n\nWHAT HAPPENS\ny", { seconds: 12, pictures: 1 })));
  const dcard = { mode: "test", model: "bytedance/seedance-2.5", ask: "A nod test.", seconds: 4, resolution: "480p", aspect_ratio: "9:16", sound: true, pictures: [{ image_id: good.image, name: "Image 1" }] };
  r = await call("POST", "/api/clips/director/preview", { ...dcard, audios: [aud.id] });
  check("…nor with a card the director writes", r.status === 400 && /No voice files/.test(r.body.error), r.body?.error);
  r = await call("POST", "/api/clips/director/preview", dcard);
  check("the director is told what the owner wants, the talent's DNA, the pictures, how lines are made (no voice file, more time than a natural reading, TIME says how long each lasts) and the fixed settings",
    r.status === 200 && /WHAT THE OWNER WANTS, in their words:\n\nA nod test\./.test(r.body.text) && /THE TALENT:\n\S/.test(r.body.text) && /\[picture img_/.test(r.body.text)
    && /HOW THE SPOKEN LINES ARE MADE: no voice file goes with the request/.test(r.body.text) && /clearly more time than a natural reading of it takes, with a clear pause between lines, and in TIME say how long each line lasts/.test(r.body.text) && !/Audio 1/.test(r.body.text)
    && /THE SHAPE TO WRITE IN/.test(r.body.text) && /fixed the length: 4 seconds/.test(r.body.text), r.body?.error || r.body.text);
  const { db: ddb } = await import("../server/db.js");
  const scripted = async (prompt, extra = "", told = null) => {
    const st = (await call("POST", "/api/clips/director/preview", dcard)).status; // validates the card as the route does
    const cid = `conv_dsmoke${Math.random().toString(36).slice(2, 8)}`, at = new Date().toISOString();
    const card = { ask: dcard.ask, pictures: dcard.pictures.map((p) => ({ ...p, note: null })), audios: [], fixed: { seconds: 4, resolution: "480p", aspect_ratio: "9:16", sound: true, seed: null }, mode: "test", take: 1, scenario: "ok" };
    ddb.prepare("INSERT INTO conversations(id,activation_id,kind,extra,system,status,created_at,updated_at) VALUES(?,NULL,'director',?,?,'running',?,?)").run(cid, JSON.stringify({ model: "bytedance/seedance-2.5", card, ...(told ? { told } : {}) }), "x", at, at);
    const reply = `@@SHOOT nod\npictures: Image 1\n${extra}\n${prompt}\n\n@@FILM\n{}`;
    ddb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,created_at) VALUES(?,?,?,?,?,?,?)").run(`msg_${cid}0`, cid, 0, "user", JSON.stringify([{ type: "text", text: "opening" }]), "opening", at);
    ddb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,marker,created_at) VALUES(?,?,?,?,?,?,?,?)").run(`msg_${cid}1`, cid, 1, "assistant", JSON.stringify([{ type: "text", text: reply }]), reply, "SHOOT FILM", at);
    ddb.prepare("INSERT INTO jobs(id,kind,payload,status,created_at) VALUES(?,?,?,?,?)").run(`job_${cid}`, "director", JSON.stringify({ conversationId: cid, fromSeq: 1 }), "queued", at);
    let c; for (let i = 0; i < 60; i++) { await new Promise((res) => setTimeout(res, 300)); c = (await call("GET", "/api/clips/director")).body.find((x) => x.id === cid); if (c && c.job && ["done", "failed"].includes(c.job.status)) break; }
    return { st, c };
  };
  const half = await scripted("He nods.");
  const told = half.c.messages.find((m) => m.note === "issues")?.text || "";
  check("a prompt missing parts of the shape is sent back once, naming them", /doesn't have these parts of “A shape that has worked”: “Framing and movement are yours”.*THE PICTURES; WHAT HAPPENS; SOUND;/.test(told) && !/Audio/.test(told) && !/TIME/.test(told), told || JSON.stringify(half.c?.job));
  const done = await scripted(full);
  const acId = done.c.extra.handed?.cards?.[0];
  r = { status: acId ? 200 : 500, body: (await call("GET", "/api/clips")).body.test.find((x) => x.id === acId) || { error: JSON.stringify(done.c.extra.handed || done.c.job) } };
  check("the director's request in the shape becomes a card as it stands (nothing sent), with the owner's settings", r.body.director_id === done.c.id && r.body.request.duration === 4 && r.body.request.resolution === "480p" && r.body.request.prompt === full, JSON.stringify(r.body).slice(0, 400));
  { // Seedance goes through Higgsfield: its address, its rate × seconds, an Idempotency-Key, and pictures as their hashes until send time
    const hc = ddb.prepare("SELECT * FROM clips WHERE id=?").get(acId);
    const hb = JSON.parse(hc?.display || "{}");
    check("a Seedance card goes to Higgsfield: its address, rate × seconds, its own Idempotency-Key, each picture by hash until it is uploaded at send time",
      hc?.provider === "higgsfield" && /^[0-9a-f-]{36}$/.test(hc.idempotency_key || "") && r.body.address === "POST https://api.higgsfield.ai/bytedance/seedance-2.5/reference-to-video"
      && /^Higgsfield's rate for 480p: \$0\.1177\/s × 4 s/.test(hc.price_basis) && Math.abs(hc.estimate_usd - 0.1177 * 4) < 1e-9 && hb.duration === 4 && hb.generate_audio === true
      && Array.isArray(hb.image_urls) && /sha256 [0-9a-f]{64} · uploaded to Higgsfield at send time>$/.test(hb.image_urls[0]) && !("idempotency_key" in r.body), JSON.stringify({ ...hc, log: undefined }).slice(0, 500));
    const HF = await import("../server/higgsfield.js");
    check("Higgsfield's Seedance limits: 4 to 30 whole seconds, and at least one picture", (() => { try { HF.seedanceBody({ prompt: "x", imageUrls: [], duration: 4 }); return false; } catch { return true; } })()
      && (() => { try { HF.seedanceBody({ prompt: "x", imageUrls: ["u"], duration: 31 }); return false; } catch { return true; } })());
    // voice first (the lip-sync experiment): the talent's dialogue track as an audio reference, only on a card made for it
    const vf = await call("POST", "/api/voice-first/card", { like_clip: acId, track_id: aud.id, prompt: "Audio 1 is his voice.", mode: "test" });
    const vb = JSON.parse(vf.body.display || "{}");
    check("voice first: a Seedance card like another, with the dialogue track (WAV) as its audio reference, by hash until it is uploaded to Higgsfield at send time",
      vf.status === 200 && vf.body.request.voice_first === true && vf.body.request.hf_audios?.[0]?.sha256 === aud.sha256 && /audio\/wav · 4 s .* uploaded to Higgsfield at send time>$/.test(vb.audio_urls?.[0] || "")
      && vb.image_urls.length === 1 && vf.body.request.duration === 4, JSON.stringify(vf.body).slice(0, 400));
    await call("POST", `/api/clips/${vf.body.id}/withdraw`);
    const CL = await import("../server/clips.js");
    const vfErr = await CL.makeCard({ mode: "test", model: "bytedance/seedance-2.5", prompt: "x", duration: 4, resolution: "480p", aspect_ratio: "9:16", pictures: [{ image_id: good.image }], voice_track: [aud.id] }).then(() => null, (e) => e.message);
    check("…and no audio reference without voice_first (no voice files go with an ordinary film request), nor more than 10", /voice first/.test(vfErr || "")
      && (() => { try { HF.seedanceBody({ prompt: "x", imageUrls: ["u"], audioUrls: Array(11).fill("a"), duration: 4 }); return false; } catch { return true; } })(), vfErr);
    const approveBy = await call("POST", "/api/voice-first/approve", { kind: "clip", id: vf.body.id, code: vf.body.approval_code });
    check("an approval made for someone must say whose it is", approveBy.status === 400 && /whose/.test(approveBy.body.error));
  }
  const off = await scripted(full, "resolution: 720p\n", { seq: 1, issues: [] }); // as if already told once: it hands over
  const offCard = (await call("GET", "/api/clips")).body.test.find((x) => x.id === off.c.extra.handed?.cards?.[0]);
  check("a setting the owner fixed stays the owner's on the card (and is among what the director is told)", offCard?.request.resolution === "480p" && (off.c.extra.handed?.issues || []).some((x) => /fixed the resolution at 480p, and this says 720p/.test(x)), JSON.stringify(off.c.extra.handed));
  await call("POST", `/api/clips/${offCard?.id}/withdraw`);
  // --- a picture bought through OpenRouter's images API: text only, one click, sent once, the bytes kept as returned
  r = await call("POST", `/api/talents/${syn.id}/image-cards`, { mode: "test", model: "bytedance-seed/seedream-5-5", prompt: "A sheet.", aspect_ratio: "3:2", output_format: "jpeg", refs: [good.image] });
  check("a picture card is text only: no reference picture", r.status === 400 && /text only/.test(r.body.error));
  r = await call("POST", `/api/talents/${syn.id}/image-cards`, { mode: "test", model: "bytedance-seed/seedream-5-5", prompt: "A sheet.", aspect_ratio: "3:2", output_format: "jpeg" });
  const im = r.body;
  check("the picture card shows the exact body and a maximum from the highest listed price", r.status === 200 && JSON.stringify(im.body) === JSON.stringify({ model: "bytedance-seed/seedream-5-5", prompt: "A sheet.", n: 1, aspect_ratio: "3:2", output_format: "jpeg" }) && im.max_usd === 0.05, JSON.stringify(r.body));
  check("…and needs its own code", (await call("POST", `/api/image-cards/${im.id}/approve`, { code: "x" })).status === 409);
  r = await call("POST", `/api/image-cards/${im.id}/approve`, { code: im.approval_code });
  const im2 = await call("POST", `/api/image-cards/${im.id}/approve`, { code: im.approval_code });
  let imDone; for (let i = 0; i < 40; i++) { await new Promise((res) => setTimeout(res, 300)); imDone = (await call("GET", `/api/image-cards/${im.id}`)).body; if (["completed", "unknown", "refused"].includes(imDone.status)) break; }
  const imImg = imDone.image_id && ddb.prepare("SELECT * FROM images WHERE id=?").get(imDone.image_id);
  check("one click sends it once; the returned bytes are saved exactly (same sha256, a JPEG, never re-encoded) as the talent's picture",
    r.status === 200 && im2.status === 409 && imDone.status === "completed" && imImg?.sha256 === imDone.answer.sha256 && imImg.mime === "image/jpeg" && imImg.talent_id === syn.id, JSON.stringify(imDone));
  const { jpegFor } = await import("../server/clips.js");
  check("…and a JPEG picture goes to the video model byte for byte", (await jpegFor(imImg.id)).jpeg.sha256 === imImg.sha256);
  // one card, three pictures: the same exact body sent three times, each once, one click, priced as three
  r = await call("POST", `/api/talents/${syn.id}/image-cards`, { mode: "test", model: "bytedance-seed/seedream-5-5", prompt: "A neutral sheet.", aspect_ratio: "3:2", output_format: "jpeg", count: 3 });
  const tri = r.body;
  check("a card for 3 pictures: one body, sent 3 times, the maximum for 3", r.status === 200 && tri.count === 3 && tri.max_usd === 0.13 && /sent 3 times, each once/.test(tri.price_basis), JSON.stringify(r.body).slice(0, 300));
  r = await call("POST", `/api/image-cards/${tri.id}/approve`, { code: tri.approval_code });
  let triDone; for (let i = 0; i < 40; i++) { await new Promise((res) => setTimeout(res, 300)); triDone = (await call("GET", `/api/image-cards/${tri.id}`)).body; if (["completed", "unknown", "refused"].includes(triDone.status)) break; }
  check("…one click: three pictures saved, each as returned", triDone.status === "completed" && triDone.image_ids.length === 3 && new Set(triDone.image_ids).size === 3 && triDone.sent_count === 3 && (await call("POST", `/api/image-cards/${tri.id}/approve`, { code: tri.approval_code })).status === 409, JSON.stringify(triDone).slice(0, 300));
  // Seedream editing its own picture of the same talent: that picture alone goes in, as its exact bytes
  r = await call("POST", `/api/talents/${syn.id}/image-cards`, { mode: "test", model: "bytedance-seed/seedream-5-5", prompt: "Edit this sheet.", aspect_ratio: "3:2", output_format: "jpeg", edit_of: good.image });
  check("only a Seedream picture bought here can be edited by Seedream", r.status === 400 && /Only a Seedream picture/.test(r.body.error), r.body?.error);
  r = await call("POST", `/api/talents/${syn.id}/image-cards`, { mode: "test", model: "bytedance-seed/seedream-5-5", prompt: "Edit this sheet.", aspect_ratio: "3:2", output_format: "jpeg", edit_of: imImg.id });
  const sed = r.body;
  check("an edit card shows the reference by name, size and hash (its bytes go in the exact body)", r.status === 200 && sed.refs[0].image_id === imImg.id && sed.body.input_references[0].image_url.url === `<${imImg.id} · image/jpeg · ${imImg.bytes.toLocaleString("en")} bytes · sha256 ${imImg.sha256}>`, JSON.stringify(r.body).slice(0, 400));
  r = await call("POST", `/api/image-cards/${sed.id}/approve`, { code: sed.approval_code });
  let edDone; for (let i = 0; i < 40; i++) { await new Promise((res) => setTimeout(res, 300)); edDone = (await call("GET", `/api/image-cards/${sed.id}`)).body; if (["completed", "unknown", "refused"].includes(edDone.status)) break; }
  const edImg = edDone.image_id && ddb.prepare("SELECT * FROM images WHERE id=?").get(edDone.image_id);
  check("…the edited picture is saved as returned, with the picture it was made from", edDone.status === "completed" && edImg?.parent_id === imImg.id && edImg.tool === "seedream" && /editing its own picture/.test(edImg.note), JSON.stringify(edDone).slice(0, 300));
  // a face for Seedance comes from Seedream, text only (docs/craft/avatars.md); a Codex face is refused, a Codex picture without a face isn't
  const { faceProblems } = await import("../server/clips.js");
  const gRow = ddb.prepare("SELECT * FROM images WHERE id=?").get(good.image);
  for (const [id, kind] of [["img_smokecodexsheet", "sheet"], ["img_smokecodexplace", "free"]]) ddb.prepare("INSERT OR IGNORE INTO images(id,talent_id,sha256,file,mime,bytes,source,kind,tool,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run(id, gRow.talent_id, gRow.sha256, gRow.file, gRow.mime, gRow.bytes, "codex", kind, "codex", gRow.created_at);
  check("Seedance: a face drawn by Codex is refused, the Seedream text-only JPEG passes, a Codex picture without a face passes; other models aren't touched",
    faceProblems("bytedance/seedance-2.5", [{ image_id: "img_smokecodexsheet", name: "Image 1" }]).length === 1 && /Seedance refuses faces drawn by Codex/.test(faceProblems("bytedance/seedance-2.5", [{ image_id: "img_smokecodexsheet" }])[0])
    && !faceProblems("bytedance/seedance-2.5", [{ image_id: imImg.id }, { image_id: "img_smokecodexplace" }]).length && !faceProblems("google/gemini-omni-1.2-flash", [{ image_id: "img_smokecodexsheet" }]).length
    && faceProblems("bytedance/seedance-2.5", [{ image_id: "img_smokecodexplace" }], ["img_smokecodexplace"]).length === 1);
  check("…and a Seedream edit of a Seedream sheet is refused for Seedance too (it refused one)", /Seedream edit/.test(faceProblems("bytedance/seedance-2.5", [{ image_id: edImg.id }])[0] || ""));


  // --- editing (docs/craft/editing.md): exact words laid on, words repaired, sound put back, the label; every result a new file
  // (execFileSync is imported at the top)
  const silent = path.join(DATA, "landscape-25fps-silent.mp4");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=25:duration=2", "-pix_fmt", "yuv420p", silent]);
  const upload = (name, buf) => fetch(`${B}/api/activations/${actId}/videos?name=${encodeURIComponent(name)}`, { method: "POST", body: buf }).then(async (x) => ({ status: x.status, body: await x.json() }));
  r = await upload("plaja.mp4", fs.readFileSync(silent));
  const vid = r.body;
  check("an uploaded clip is stored once with its hash and probed (size, frame rate, no sound)", r.status === 200 && /^[0-9a-f]{64}$/.test(vid.sha256) && JSON.parse(vid.probe).width === 1280 && JSON.parse(vid.probe).fps === 25 && JSON.parse(vid.probe).sound === false, JSON.stringify(vid));
  r = await upload("nu-e-film.mp4", Buffer.from("hello"));
  check("a file that doesn't play is refused", r.status === 400);
  const wav = path.join(DATA, "voce.wav");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=1.5", wav]);
  const snd = (await upload("voce.wav", fs.readFileSync(wav))).body;
  check("sound can be uploaded too (to put back under a picture)", snd.kind === "audio" && JSON.parse(snd.probe).sound === true);
  const ed = (await call("POST", `/api/activations/${actId}/edits`, {})).body;
  let E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const ev1 = E.edits[0].versions[0];
  check("a new edit starts as v1: 720×1280 at 24 fps (the doc's join), from the latest treatment", ev1.version === 1 && ev1.spec.size === "720x1280" && ev1.spec.fps === 24 && ev1.spec.treatment_id === act.treatments[0].id);
  check("each version is kept as edit.json", JSON.parse(fs.readFileSync(path.join(DATA, "edits", ed.id, "v1.edit.json"), "utf8")).version === 1);
  const RO = "Țară, școală, înger, mâine, ăsta: „bun” — 100%";
  const spec = { size: "720x1280", treatment_id: ev1.spec.treatment_id, items: [{ source: "clip", id: tc.id, in: 0.5, out: 2.5 }, { source: "video", id: vid.id, in: 0, out: 1.5 }],
    texts: [{ text: RO, start: 0, end: 2, position: "bottom", size: 5, color: "#ffffff", box: "shade" }, { text: "Preţ: 49 de lei, şi atât", start: 2, end: 3.5, position: "top" }] };
  r = await call("POST", `/api/edits/${ed.id}/versions`, { spec });
  const ev2 = r.body;
  check("cedillas are turned into commas, and it says so", r.status === 200 && ev2.version === 2 && ev2.spec.texts[1].text === "Preț: 49 de lei, și atât" && /cedilla/.test(ev2.notices[0]) && ev2.spec.texts[0].text === RO, JSON.stringify(ev2.notices));
  check("a text gets the doc's font and fade unless I change them", ev2.spec.texts[0].font === "source-sans-3-bold" && ev2.spec.texts[0].fade === 0.2);
  r = await call("POST", `/api/edits/${ed.id}/versions`, { spec: { ...spec, items: [{ source: "clip", id: tc.id, in: 0, out: 99 }] } });
  check("an out point past the clip's end is refused", r.status === 400 && /long/.test(r.body.error));
  r = await call("POST", `/api/edit-versions/${ev2.id}/export`);
  check("a landscape clip in a vertical film waits for my choice: crop or bars", r.status === 400 && (r.body.error.match(/choose crop or bars/g) || []).length === 2, r.body.error);
  const spec3 = { ...spec, items: [{ ...spec.items[0], fit: "crop", hold: 0.5, soften: true }, { ...spec.items[1], fit: "bars", slow: 1.5 }],
    texts: [...ev2.spec.texts, { text: "PE PERETE", start: 2.2, end: 4, position: "corners", corners: [[180, 520], [540, 560], [540, 700], [180, 680]], size: 8, color: "#ffee00", fade: 0 },
      { text: "La margine", start: 0, end: 1, position: "custom", x: 3, y: 50, size: 4 }, { text: "Exact line. Two spaces.", start: 3, end: 4.5, position: "middle", size: 4 }] };
  const ev3 = (await call("POST", `/api/edits/${ed.id}/versions`, { spec: spec3 })).body;
  check("a reaction crop, a held frame, a slow moment and softening are kept in the edit", ev3.spec.items[0].hold === 0.5 && ev3.spec.items[0].soften && ev3.spec.items[1].slow === 1.5);
  r = await call("POST", `/api/activations/${actId}/still`, { spec: ev3.spec, t: 0.3 });
  check("a still shows a moment as it will look, and says whether each text keeps inside the safe area (a long line too wide for the vertical one)", r.status === 200 && r.body.png.startsWith("data:image/png;base64,") && r.body.texts[1].inside_safe === true && r.body.texts[0].inside_safe === false && r.body.texts[3].inside_safe === false && /safe margin|edge/.test(r.body.texts[3].edge), JSON.stringify(r.body.texts?.map((t) => t.edge)));
  const waitExport = async (id) => { for (let i = 0; i < 240; i++) { const x = (await call("GET", `/api/activations/${actId}/edits`)).body.exports.find((e) => e.id === id); if (x && ["done", "failed"].includes(x.status)) return x; await new Promise((res) => setTimeout(res, 500)); } };
  const x1 = await waitExport((await call("POST", `/api/edit-versions/${ev3.id}/export`)).body.id);
  // piece 1: 2 s = 48 frames + 0.5 s held = 12; piece 2: 1.5 s slowed 1.5× = 54 frames; 114 frames = 4.75 s
  check("the export is an MP4 at the film's size and frame rate, whole frames, with sound", x1.status === "done" && x1.probe.width === 720 && x1.probe.height === 1280 && x1.probe.sound && x1.probe.fps === 24 && Math.abs(x1.probe.seconds - 4.75) < 0.05, JSON.stringify(x1.error || x1.probe));
  const XC = x1.checks;
  check("the export is checked: size, length, frame count", XC.size.ok && XC.seconds.ok && XC.frames.ok && XC.frames.got === 114, JSON.stringify(XC.frames));
  check("…sound present and not silent, black, loudness", XC.sound.present && typeof XC.sound.max_db === "number" && Array.isArray(XC.black) && Number.isFinite(XC.loudness?.i) && Number.isFinite(XC.loudness?.tp), JSON.stringify([XC.sound, XC.loudness]));
  check("…the label in the first frame, the required words on screen, each text against the safe margin", XC.label.first_frame && XC.required[0].line === "Exact line.  Two spaces." && XC.required[0].on_screen === 5 && XC.texts[3].inside_safe === false, JSON.stringify([XC.label, XC.required, XC.texts]));
  check("stills of the label and of each text moment come with it", XC.stills.length === 6 && XC.stills[0].t === 0 && (await fetch(B + XC.stills[2].url)).headers.get("content-type") === "image/png");
  const ej = await (await fetch(`${B}/exports/${x1.id}/edit.json`)).json();
  check("edit.json beside the export: wording, font, size, place, times, labels", ej.export === x1.id && ej.texts[0].text === RO && ej.texts[0].font_file === "SourceSans3-Bold.ttf" && ej.texts[2].corners.length === 4 && ej.labels[0] === "Generat cu AI" && ej.fps === 24);
  const x1file = path.join(DATA, "exports", x1.file);
  check("the exported file is write-once and its hash is kept", (fs.statSync(x1file).mode & 0o222) === 0 && execFileSync("sha256sum", [x1file]).toString().startsWith(x1.sha256));
  check("every export carries the AI label", JSON.stringify(x1.labels) === JSON.stringify(["Generat cu AI"]));
  const astreams = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=sample_rate,channels", "-of", "json", x1file]).toString());
  check("sound runs through the silent clip (48 kHz stereo to the end)", astreams.streams[0]?.sample_rate === "48000" && astreams.streams[0]?.channels === 2);
  const PYP = path.join(ROOT, ".cache/py");
  const ovDir = path.join(DATA, "ov"); fs.mkdirSync(ovDir);
  const ovJob = path.join(ovDir, "job.json");
  const SS3 = path.join(ROOT, "assets/fonts/SourceSans3-Bold.ttf");
  const tj = (texts, labels) => fs.writeFileSync(ovJob, JSON.stringify({ W: 720, H: 1280, safe: 0.05, texts, labels }));
  tj([{ text: RO, font_file: SS3, size_px: 64, position: "bottom", color: "#ffffff", box: "shade", file: path.join(ovDir, "t.png") }], { texts: ["Generat cu AI"], font_file: SS3, file: path.join(ovDir, "l.png") });
  check("Romanian letters, „ ”, — and % are drawn in Source Sans 3 (the font has every glyph)", Array.isArray(JSON.parse(execFileSync("python3", ["-I", path.join(ROOT, "server/letters.py"), PYP, ovJob]).toString()).texts));
  execFileSync("ffmpeg", ["-v", "error", "-i", x1file, "-frames:v", "1", path.join(ovDir, "f0.png")]);
  const px = execFileSync("python3", ["-I", "-c", `import sys; sys.path.insert(0, sys.argv[1])
from PIL import Image
lab = Image.open(sys.argv[2]).convert("RGBA"); fr = Image.open(sys.argv[3]).convert("L")
pts = [(x, y) for x in range(0, 400) for y in range(0, 160) if lab.getpixel((x, y)) == (255, 255, 255, 255)]
print(len(pts), sum(fr.getpixel(p) for p in pts) / max(1, len(pts)))`, PYP, path.join(ovDir, "l.png"), path.join(ovDir, "f0.png")]).toString().trim().split(" ").map(Number);
  check("“Generat cu AI” is in the very first frame (checked again from outside)", px[0] > 50 && px[1] > 170, px.join(" "));
  tj([{ text: "漢", font_file: SS3, size_px: 64, position: "bottom", color: "#ffffff", file: path.join(ovDir, "x.png") }], null);
  let glyphErr = ""; try { execFileSync("python3", ["-I", path.join(ROOT, "server/letters.py"), PYP, ovJob], { stdio: "pipe" }); } catch (e) { glyphErr = String(e.stdout); }
  check("a letter the font lacks is refused (mask compared with the missing glyph)", /this font has no '漢'/.test(glyphErr), glyphErr);
  tj([{ text: "Supercalifragilisticexpialidocious", font_file: SS3, size_px: 120, position: "bottom", color: "#ffffff", file: path.join(ovDir, "w.png") }], null);
  glyphErr = ""; try { execFileSync("python3", ["-I", path.join(ROOT, "server/letters.py"), PYP, ovJob], { stdio: "pipe" }); } catch (e) { glyphErr = String(e.stdout); }
  check("a word wider than the space is refused", /wider than the space/.test(glyphErr), glyphErr);
  const { ffmpegArgs } = await import("../server/edits.js");
  const fa = ffmpegArgs({ size: "720x1280", fps: 24, items: [{ in: 0, out: 1, fit: "crop" }], texts: [] }, [{ path: "a.mp4", probe: { sound: false } }], [{ start: 0.2, end: 0.8, fade: 0.2, x: 10, y: 20, file: "t.png" }], "l.png", "o.mp4").join(" ");
  check("the doc's join and overlay: whole frames, 10 ms sound edges, silence for a silent clip, 0.2 s text fades, a label with no time limit",
    /fps=24,tpad=stop_mode=clone:stop_duration=1,trim=end_frame=24/.test(fa) && /anullsrc=r=48000:cl=stereo,aformat=.*apad,atrim=0:1,afade=in:d=0\.01,afade=out:st=0\.99:d=0\.01/.test(fa)
    && /fade=in:d=0\.2:alpha=1,fade=out:st=0\.4:d=0\.2:alpha=1,setpts=PTS\+0\.2\/TB/.test(fa) && /overlay=x=10:y=20:enable='between\(t,0\.2,0\.8\)':eof_action=pass/.test(fa) && /\[o0\]\[2:v\]overlay=0:0,format=yuv420p\[vout\]/.test(fa) && /-crf 17/.test(fa), fa);
  const x2 = await waitExport((await call("POST", `/api/edit-versions/${ev3.id}/export`)).body.id);
  check("every export is a new file; the old one stays", x2.id !== x1.id && x2.file !== x1.file && fs.existsSync(x1file) && fs.existsSync(path.join(DATA, "exports", x2.file)));
  // repairing words the model wrote wrong: a still shot where „Pret mic” fades in; the right words are „Preț mic”
  const wrongFile = path.join(DATA, "pret-mic.mp4");
  execFileSync("python3", ["-I", path.join(ROOT, "test/make-wrong-words.py"), PYP, "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf", wrongFile]);
  const wrong = (await upload("pret-mic.mp4", fs.readFileSync(wrongFile))).body;
  const waitJob = async (id) => { for (let i = 0; i < 240; i++) { const j = (await call("GET", `/api/activations/${actId}/edits`)).body.jobs.find((x) => x.id === id); if (j && ["done", "failed"].includes(j.status)) return j; await new Promise((res) => setTimeout(res, 500)); } };
  const rep = { source: "video", id: wrong.id, from: 0, to: 3, clean: 0.5, last: 2.5, box: [90, 60, 390, 140], still_rows: [205, 265], words: "Preţ mic", font: "liberation-sans-bold" };
  r = await call("POST", `/api/activations/${actId}/repairs`, rep);
  check("a repair turns cedillas into commas too, and says so", r.status === 200 && /cedilla/.test(r.body.notices[0]));
  let rj = await waitJob(r.body.job.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const fixed = E.videos.find((v) => v.id === rj.result?.video);
  check("the repair is a new clip, with the frames around the words to look at; the model's clip is untouched", rj.status === "done" && fixed?.origin === "repair" && fixed.parent.id === wrong.id && fixed.check && (await fetch(B + fixed.check)).status === 200
    && execFileSync("sha256sum", [path.join(DATA, "videos", wrong.file)]).toString().startsWith(wrong.sha256), JSON.stringify(rj.error || rj.result));
  const diff = execFileSync("python3", ["-I", "-c", `import sys, subprocess; sys.path.insert(0, sys.argv[1])
import numpy as np
def fr(p):
    b = subprocess.run(["ffmpeg", "-v", "error", "-ss", "2.5", "-i", p, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    return np.frombuffer(b, np.uint8).reshape(270, 480, 3).astype(float)
a, b = fr(sys.argv[2]), fr(sys.argv[3])
m = np.zeros((270, 480), bool); m[60:140, 90:390] = True
d = abs(a - b).mean(2)
print(round(d[m].mean(), 2), round(d[~m].mean(), 2))`, PYP, wrongFile, path.join(DATA, "videos", fixed.file)]).toString().trim().split(" ").map(Number);
  check("only the words change: the picture outside the box is the same", diff[0] > 2 && diff[1] < 1.5, diff.join(" "));
  r = await call("POST", `/api/activations/${actId}/repairs`, { ...rep, box: [10, 160, 80, 200], words: "Preț mic" });
  rj = await waitJob(r.body.job.id);
  check("no bright letters in the box: refused, with the doc's reason", rj.status === "failed" && /no bright letters found/.test(rj.error), rj.error);
  // putting sound back under the untouched picture
  r = await call("POST", `/api/activations/${actId}/sound-swaps`, { picture: { source: "video", id: fixed.id }, sound: { source: "video", id: snd.id }, offset: 0.5 });
  rj = await waitJob(r.body.job.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const swapped = E.videos.find((v) => v.id === rj.result?.video);
  check("sound put back under the untouched picture: same picture md5 before and after, a new file", rj.status === "done" && swapped.origin === "sound" && swapped.report.same && swapped.report.picture_md5_before === swapped.report.picture_md5_after && swapped.probe.sound && swapped.id !== fixed.id, JSON.stringify(rj.error || swapped?.report));
  // --- voices (ElevenLabs: everything goes to the fake transport here) and replacing a spoken line
  const LINE = "Tudore, îmi dai şi mie puţin?"; // 29 characters
  r = await call("GET", "/api/voice/account");
  check("free reads: Romanian models with their character cost, the account's voices and count", r.body.models?.some((m) => m.id === "eleven_v3" && m.multiplier === 1) && r.body.voices?.some((v) => v.id === "test-voice-ro") && typeof r.body.subscription?.left === "number", JSON.stringify(r.body).slice(0, 300));
  r = await call("POST", `/api/activations/${actId}/voice-cards`, { text: LINE, talent_id: syn.id, model_id: "eleven_v3", readings: 3, mode: "real" });
  check("a talent with no voice: a voice must be chosen for their line", r.status === 400 && /no voice yet/.test(r.body.error), r.body.error);
  r = await call("POST", `/api/activations/${actId}/voice-cards`, { text: LINE, talent_id: syn.id, voice_id: "test-voice-ro", model_id: "eleven_v3", readings: 3, mode: "real" });
  let vc = r.body.card;
  check("a readings card: cedillas turned into commas, the exact body, 3 × 29 characters at most, not theirs said plainly", r.status === 200 && /cedilla/.test(r.body.notices[0]) && vc.status === "card" && vc.credits_max === 87
    && vc.request.steps.length === 3 && vc.request.steps[0].body_text === JSON.stringify({ text: "Tudore, îmi dai și mie puțin?", model_id: "eleven_v3", language_code: "ro" }) && /output_format=mp3_44100_192/.test(vc.request.steps[0].path) && /not .*'s own voice/.test(vc.display.voice.whose), JSON.stringify(vc).slice(0, 400));
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: "nope" });
  check("a voice card needs its own code", r.status === 409 && /code doesn't fit/.test(r.body.error));
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: vc.approval_code });
  check("no character allowance: nothing is sent", r.status === 409 && /No character allowance/.test(r.body.error), r.body.error);
  await call("PUT", "/api/voice/allowance", { chars: 50 });
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: vc.approval_code });
  check("over the allowance: nothing is sent", r.status === 409 && /over your allowance/.test(r.body.error), r.body.error);
  await call("PUT", "/api/voice/allowance", { chars: 1000 });
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: vc.approval_code });
  rj = await waitJob(r.body.job.id);
  let VD = (await call("GET", `/api/activations/${actId}/voice`)).body;
  vc = VD.cards.find((c) => c.id === vc.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const readings = vc.results.map((x) => E.sounds.find((s) => s.id === x.video));
  check("three readings, each sent once, each a new sound file to choose from; what was used is measured on the account", rj.status === "done" && vc.status === "done" && readings.length === 3 && readings.every((x) => x?.origin === "voice" && x.probe.seconds > 0.5) && vc.credits_used === 87 && /measured/.test(vc.used_note) && VD.committed === 87, JSON.stringify([rj.error, vc.status, vc.used_note, vc.error]));
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: vc.approval_code });
  check("a voice card is sent once", r.status === 409);
  r = await call("PUT", `/api/talents/${syn.id}/voice`, { voice_id: "test-voice-ro", owner: "Andrei (voice actor)", real_person: true, ads_allowed: true, confirmed_by: "Ana" });
  check("a real person's voice needs their written consent", r.status === 400 && /written consent/.test(r.body.error), JSON.stringify(r));
  r = await call("PUT", `/api/talents/${syn.id}/voice`, { voice_id: "test-voice-ro", owner: "designed in ElevenLabs", real_person: false, ads_allowed: false });
  r = await call("POST", `/api/activations/${actId}/voice-cards`, { text: "Mai e o horă.", talent_id: syn.id, voice_id: "test-voice-ro", model_id: "eleven_v3", readings: 1, mode: "real" });
  check("a talent's voice whose terms don't allow advertising isn't used, and their line isn't read in another voice by default", r.status === 403 && /don't allow advertising/.test(r.body.error), r.body.error);
  await call("PUT", `/api/talents/${syn.id}/voice`, { voice_id: "test-voice-ro", owner: "designed in ElevenLabs", real_person: false, ads_allowed: true, confirmed_by: "Ana", terms: "ours" });
  r = await call("POST", `/api/activations/${actId}/voice-cards`, { text: "Mai e o horă.", talent_id: syn.id, voice_id: "something-else", model_id: "eleven_v3", readings: 1, mode: "real" });
  check("the talent's lines are read in the talent's voice (v2), whatever else was chosen", r.status === 200 && r.body.card.request.voice_id === "test-voice-ro" && /'s voice \(v2/.test(r.body.card.display.voice.whose), JSON.stringify(r.body).slice(0, 300));
  const recWav = path.join(DATA, "rec.mp3");
  execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=160:duration=14", "-b:a", "128k", recWav]);
  const recRef = await (await fetch(`${B}/api/clips/audio?name=rec.mp3`, { method: "POST", body: fs.readFileSync(recWav) })).json();
  r = await call("POST", `/api/talents/${syn.id}/voice-cards`, { recording_id: recRef.id, isolate: true, name: "RO Test (Nodd)", owner: "Andrei", ads_allowed: true, confirmed_by: "Ana", mode: "test" });
  check("a voice from a recording: refused without the person's written consent", r.status === 400 && /written consent/.test(r.body.error), r.body.error);
  r = await call("POST", `/api/talents/${syn.id}/voice-cards`, { recording_id: recRef.id, isolate: true, name: "RO Test (Nodd)", owner: "Andrei", consent_by: "Andrei", consent_document: "contract 1/2026", consent_until: "2099-12-31", ads_allowed: true, confirmed_by: "Ana", mode: "test" });
  vc = r.body.card;
  check("…with it: isolate (1,000 characters a minute, whole minutes at most) then clone, the exact file by size and hash", r.status === 200 && vc.request.steps.map((x) => x.what).join() === "isolate,add_voice" && vc.credits_max === 1000 && vc.credits_est === 234 && vc.request.steps[0].files[0].sha256?.length === 64 && vc.request.steps[1].files[0].from_step === 0, JSON.stringify(vc).slice(0, 400));
  r = await call("POST", `/api/voice-cards/${vc.id}/approve`, { code: vc.approval_code });
  for (let i = 0; i < 120; i++) { rj = (await call("GET", `/api/talents/${syn.id}`)).body.jobs.find((x) => x.id === r.body.job.id); if (rj && ["done", "failed"].includes(rj.status)) break; await new Promise((res) => setTimeout(res, 500)); }
  let TV = (await call("GET", `/api/talents/${syn.id}/voice`)).body;
  check("the voice is made, named, and becomes the talent's voice (a new version) with the consent it was made under", rj.status === "done" && TV.voice?.how === "made" && TV.voice.voice_name === "RO Test (Nodd)" && TV.voice.consent_by === "Andrei" && !TV.problem && TV.history.length === 3, JSON.stringify([rj.error, TV.voice, TV.problem]));
  r = await call("POST", `/api/activations/${actId}/voice-cards`, { text: "Mai e o horă.", talent_id: syn.id, model_id: "eleven_v3", readings: 1, mode: "real" });
  check("a voice made by a test card is never used for a real one", r.status === 400 && /test card/.test(r.body.error), r.body.error);
  // mouths are measured from frames: every frame around a moment, each with its time
  r = await call("GET", `/api/activations/${actId}/mouth/video/${fixed.id}?at=1&before=0.2&after=0.2`);
  const fps0 = (typeof fixed.probe === "string" ? JSON.parse(fixed.probe) : fixed.probe).fps;
  check("the frames of the mouth around a moment: every frame, as one picture", r.status === 200 && r.body.from === 0.8 && r.body.to === 1.2 && r.body.frames === Math.round(0.4 * fps0) && /^data:image\/png;base64,iVBOR/.test(r.body.png), JSON.stringify(r.body).slice(0, 200));
  // replacing the line: the repaired clip has sound; the stretch 0.5–2.9 s gets the first reading
  const rd = readings[0];
  r = await call("POST", `/api/activations/${actId}/line-fixes`, { clip: { source: "video", id: fixed.id }, from: 0.5, to: 1.2, mode: "fill", recording: { source: "video", id: rd.id, at: 0.5 } });
  check("a recording that runs past the stretch is refused", r.status === 400 && /must lie inside the stretch/.test(r.body.error), r.body.error);
  r = await call("POST", `/api/activations/${actId}/line-fixes`, { clip: { source: "video", id: fixed.id }, from: 0.4, to: Math.min(2.95, 0.6 + rd.probe.seconds + 0.2), mode: "fill", recording: { source: "video", id: rd.id, at: 0.6, room_db: -20 } });
  rj = await waitJob(r.body.job.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const lf = E.videos.find((v) => v.id === rj.result?.video);
  check("the line replaced: a new clip, picture copied (same md5), every sample outside the stretch unchanged before encoding, the encoder's loss measured, a before/after picture, the original untouched",
    rj.status === "done" && lf?.origin === "line" && lf.report.picture_unchanged && lf.report.outside_unchanged_before_encoding && lf.report.outside_same_16bit && lf.report.encoded.difference_below_sound_db > 30
    && Math.abs(lf.report.recording.level_after_db - lf.report.original_speech_db) < 3 && (await fetch(B + lf.check)).status === 200 && execFileSync("sha256sum", [path.join(DATA, "videos", fixed.file)]).toString().startsWith(fixed.sha256), JSON.stringify(rj.error || lf?.report));
  // several lines in one run, each on its own mouth window, over the same room sound; one sped up 10%, pitch unchanged
  const two = (l2) => call("POST", `/api/activations/${actId}/line-fixes`, { clip: { source: "video", id: fixed.id }, mode: "fill", lines: [
    { from: 0.2, to: 1.0, recording: { source: "video", id: rd.id, at: 0.3, from: 0, to: 0.5 } }, l2] });
  r = await two({ from: 1.4, to: 2.4, recording: { source: "video", id: rd.id, at: 1.5, from: 0, to: 0.5, speed_up_percent: 15 } });
  check("a speed-up over 10% is refused", r.status === 400 && /0 to 10%/.test(r.body.error), r.body.error);
  r = await two({ from: 0.9, to: 2.4, recording: { source: "video", id: rd.id, at: 1.5, from: 0, to: 0.5 } });
  check("overlapping stretches are refused", r.status === 400 && /overlap/.test(r.body.error), r.body.error);
  r = await two({ from: 1.4, to: 2.4, mouth_closes: 1.9, recording: { source: "video", id: rd.id, at: 1.5, from: 0, to: 0.5, speed_up_percent: 10 } });
  rj = await waitJob(r.body.job.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const lfm = E.videos.find((v) => v.id === rj.result?.video), LM = lfm?.report.lines || [];
  check("two lines in one run: one room sound, each recording in its own stretch, the second sped up 10% (shorter by that, pitch unchanged), its end against the mouth, the speed-up on the version, nothing else changed",
    rj.status === "done" && LM.length === 2 && !!lfm.report.fill && LM[0].recording.tempo === 1 && LM[1].recording.tempo === 1.1 && LM[1].recording.sped_up_percent === 10
    && Math.abs(LM[1].recording.seconds - 0.5 / 1.1) < 0.03 && LM[1].recording.past_mouth_s != null && Math.abs(LM[1].recording.past_mouth_s - (1.5 + LM[1].recording.seconds - 1.9)) < 0.005
    && /2 lines replaced/.test(lfm.label || lfm.name) && /\+10% speed, pitch unchanged/.test(lfm.label || lfm.name) && lfm.report.outside_unchanged_before_encoding && lfm.report.picture_unchanged && lfm.report.encoded.outside.length === 3,
    JSON.stringify({ name: lfm?.label || lfm?.name, enc: lfm?.report.encoded, past: LM[1]?.recording, out: lfm?.report.outside_unchanged_before_encoding }).slice(0, 900));
  r = await call("POST", `/api/activations/${actId}/line-fixes`, { clip: { source: "video", id: fixed.id }, from: 0.4, to: 2.9, mode: "speech", duck_db: -30 });
  rj = await waitJob(r.body.job.id);
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const lf2 = E.videos.find((v) => v.id === rj.result?.video);
  check("over music or noise: only the speech band is lowered (no recording)", rj.status === "done" && lf2.report.speech_lowered.by_db === -30 && lf2.report.picture_unchanged && !lf2.report.recording, JSON.stringify(rj.error || lf2?.report));
  // --- the talent's approval
  r = await call("POST", `/api/exports/${x1.id}/approvals`);
  check("sending for approval makes one link per talent, for the approver named in their rules", r.status === 200 && r.body.approvals.length === 1);
  r = await call("POST", `/api/exports/${x1.id}/approvals`);
  check("a film is sent for approval once", r.status === 409);
  const { db: tdb, one: tone } = await import("../server/db.js");
  const ap1 = tone("SELECT * FROM approvals WHERE export_id=?", x1.id);
  check("the approver is the one in the talent's rules", ap1.approver === "Ana (team)" && ap1.status === "reading");
  await new Promise((res) => setTimeout(res, 800));
  check("without Claude, reading the DNA used fails and says so (no page yet)", /Claude calls are off/.test(tone("SELECT dna_error FROM approvals WHERE id=?", ap1.id).dna_error || ""));
  const dnaLine = tone("SELECT id, section, text FROM dna WHERE talent_id=? AND status='confirmed' LIMIT 1", syn.id);
  const ready = (id) => tdb.prepare("UPDATE approvals SET status='waiting', dna_error=NULL, dna_used=? WHERE id=?").run(JSON.stringify([{ ...dnaLine, where: "in the second shot" }]), id); // what Claude would have written
  ready(ap1.id);
  r = await call("GET", `/api/approve/${ap1.token}`);
  check("the approver's page has the film, the treatment, the DNA used and the music", r.status === 200 && r.body.treatment.text === act.treatments[0].text && r.body.dna[0].text === dnaLine.text && r.body.filmUrl === `/a/${ap1.token}/film` && r.body.approver === "Ana (team)" && r.body.music?.text === "No music.");
  const pg = await fetch(`${B}/a/${ap1.token}`);
  check("the approver's page is a phone page", pg.status === 200 && /width=device-width/.test(await pg.text()));
  const af = await fetch(`${B}/a/${ap1.token}/film`, { headers: { range: "bytes=0-9" } });
  check("the page plays its own film", af.status === 206);
  check("a wrong link opens nothing", (await call("GET", `/api/approve/${"0".repeat(48)}`)).status === 404 && (await fetch(`${B}/a/${"0".repeat(48)}/film`)).status === 404);
  r = await call("POST", `/api/approve/${ap1.token}`, { decision: "changes", words: "" });
  check("asking for changes needs their words", r.status === 400);
  const words = "Mai puțin text pe ecran, vă rog; și „bun” mai mare.";
  r = await call("POST", `/api/approve/${ap1.token}`, { decision: "changes", words });
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const ev4 = E.edits[0].versions[0];
  check("asking for changes starts a new version carrying their words", r.status === 200 && r.body.status === "changes" && ev4.version === 4 && ev4.source === "approver" && ev4.note.includes(words) && ev4.note.includes("Ana (team)"), JSON.stringify(ev4));
  r = await call("POST", `/api/approve/${ap1.token}`, { decision: "approve" });
  check("a decided film can't be decided again", r.status === 409);
  const x3 = await waitExport((await call("POST", `/api/edit-versions/${ev4.id}/export`)).body.id);
  await call("POST", `/api/exports/${x3.id}/approvals`);
  const ap2 = tone("SELECT * FROM approvals WHERE export_id=?", x3.id);
  await new Promise((res) => setTimeout(res, 800));
  ready(ap2.id);
  r = await call("POST", `/api/approve/${ap2.token}`, { decision: "approve" });
  check("approved", r.status === 200 && r.body.status === "approved");
  E = (await call("GET", `/api/activations/${actId}/edits`)).body;
  const reg = E.register[0];
  check("approval writes a line in the rights register: talent, film, brand, date, approver, providers, music", E.register.length === 1 && reg.music?.kind === "none" && reg.talent_id === syn.id && reg.talent_name === tone("SELECT name FROM talents WHERE id=?", syn.id).name && reg.film === "Edit 1 v4" && reg.brand === brand.name
    && reg.date === new Date().toISOString().slice(0, 10) && reg.approver === "Ana (team)" && Array.isArray(reg.providers) && /records/.test(reg.method) && reg.export_sha256 === x3.sha256, JSON.stringify(reg));
  const copy = E.exports.find((x) => x.approved_from === x3.id);
  const xc = await waitExport(copy.id);
  check("the approved copy is a new file with “Aprobat de [name]” beside the AI label", xc.status === "done" && JSON.stringify(xc.labels) === JSON.stringify(["Generat cu AI", "Aprobat de Ana (team)"]) && xc.file !== x3.file && fs.existsSync(path.join(DATA, "exports", x3.file)));
  r = await call("GET", `/api/approve/${ap2.token}`);
  check("the approver can open the approved copy", r.body.approvedCopy === `/a/${ap2.token}/approved` && (await fetch(`${B}${r.body.approvedCopy}`)).status === 200);

  // --- vertical platforms' safe area: out of the bottom 20%, the right 10% and the top 7%
  fs.writeFileSync(ovJob, JSON.stringify({ W: 720, H: 1280, safe: { l: 0.05, t: 0.07, r: 0.10, b: 0.20 }, labels: null, texts: [
    { text: "Jos", font_file: SS3, size_px: 58, position: "bottom", color: "#ffffff", file: path.join(ovDir, "s1.png") },
    { text: "Prea jos", font_file: SS3, size_px: 58, position: "custom", x: 50, y: 88, color: "#ffffff", file: path.join(ovDir, "s2.png") },
    { text: "Dreapta", font_file: SS3, size_px: 58, position: "custom", x: 82, y: 50, color: "#ffffff", file: path.join(ovDir, "s3.png") }] }));
  const sa = JSON.parse(execFileSync("python3", ["-I", path.join(ROOT, "server/letters.py"), PYP, ovJob]).toString()).texts;
  check("a bottom text sits just above the 80% line, inside the safe area", sa[0].inside_safe && sa[0].ink[3] <= 1024 && sa[0].ink[3] >= 1024 - 40, JSON.stringify(sa[0]));
  check("a text in the bottom 20% or the right 10% is reported outside the safe area", !sa[1].inside_safe && /outside the safe area/.test(sa[1].edge) && !sa[2].inside_safe && /outside the safe area/.test(sa[2].edge), JSON.stringify([sa[1].edge, sa[2].edge]));
  const { safeFor } = await import("../server/edits.js");
  check("vertical films get that safe area in edit.json; others keep 5% all round", JSON.stringify(safeFor("1080x1920")) === JSON.stringify({ l: 0.05, t: 0.07, r: 0.1, b: 0.2 }) && safeFor("1920x1080").b === 0.05
    && JSON.parse(fs.readFileSync(path.join(DATA, "exports", x1.edit_json), "utf8")).safe_area.b === 0.2);

  // --- the edit made by itself from the director's hand-over (here without Claude: the parts that don't need it)
  const AE = await import(path.join(ROOT, "server/autoedit.js"));
  const said = [];
  const gr = ["Ora, sus în stânga: «21:40», «23:15».", "Cartonul final: «Preț: 49 de lei.» și sloganul «Firul. Când trebuie să meargă.»"];
  const T1 = (text, graphic, start, end) => ({ graphic, text, start, end, position: "custom", x: 20, y: 12, size: 6, color: "#ffffff", box: "none", fade: 0, font: "source-sans-3-bold" });
  const lay = AE.textsFromHandover({ texts: [T1("21:40", 1, 0, 2), T1("Pret: 49 de lei.", 2, 3, 4), T1("Preţ: 49 de lei.", 2, 3, 4), T1("23:15", 2, 2, 3)], end_card_start: 3 }, gr, ["Firul. Când trebuie să meargă.", "Exact line.  Two spaces."], 4, said);
  check("its texts are the hand-over's words exactly (a cedilla is only turned into a comma); others are dropped and said",
    lay.texts[0].text === "21:40" && lay.texts[1].text === "Preț: 49 de lei." && said.filter((l) => l.startsWith("Dropped:")).length === 2 && said.some((l) => /«Pret: 49 de lei\.»/.test(l)) && said.some((l) => /«23:15».*graphic 2/.test(l)), JSON.stringify(said));
  check("required words missing from the end card are put on it, one line each, and said", lay.texts.at(-1).text === "Firul. Când trebuie să meargă.\nExact line. Two spaces." && lay.texts.at(-1).start === 3 && lay.texts.at(-1).end === 4 && said.some((l) => l.startsWith("Added:")), JSON.stringify(lay.texts.at(-1)));
  const fid = "film_smoke1";
  tdb.prepare("INSERT INTO films(id,activation_id,conversation_id,model,film,raw,shots,created_at) VALUES(?,?,?,?,?,?,?,?)").run(fid, actId, "conv_smoke1", "bytedance/seedance-2.5",
    JSON.stringify({ order: ["a", "b"], graphics: gr, after: "Nimic." }), "@@FILM", JSON.stringify([{ name: "a" }, { name: "b" }]), new Date().toISOString());
  tdb.prepare("UPDATE clips SET film_id=?, shot_name='a' WHERE id=?").run(fid, c1.id);
  r = await call("POST", `/api/clips/${c1.id}/choose`);
  check("choosing a take while another shot hasn't come back waits for it", r.status === 200 && r.body.job === null && /haven't come back/.test(r.body.waiting) && (await call("POST", `/api/films/${fid}/auto-edit`)).status === 400);
  tdb.prepare("UPDATE films SET shots=? WHERE id=?").run(JSON.stringify([{ name: "a" }]), fid);
  r = await call("POST", `/api/clips/${c1.id}/choose`);
  check("choosing a take makes the edit again with it (an auto_edit job for the film's takes)", r.status === 200 && r.body.job?.kind === "auto_edit" && tone("SELECT chosen_at FROM clips WHERE id=?", c1.id).chosen_at
    && JSON.stringify(JSON.parse(tone("SELECT payload FROM jobs WHERE id=?", r.body.job.id).payload).clips) === JSON.stringify([c1.id]));
  rj = await waitJob(r.body.job.id);
  check("…which reads the film and then asks Claude (off here, so it fails and says so)", rj.status === "failed" && /Claude calls are off/.test(rj.error), rj.error);

  // --- texts wrap without parting a number from what belongs to it
  fs.writeFileSync(ovJob, JSON.stringify({ W: 720, H: 1280, safe: { l: 0.05, t: 0.07, r: 0.10, b: 0.20 }, labels: null, texts: [
    { text: "Cablul Firul USB-C, 2 metri, împletit. 49 de lei.", font_file: path.join(ROOT, "assets/fonts/SourceSans3-Semibold.ttf"), size_px: 36, position: "bottom", color: "#ffffff", file: path.join(ovDir, "w1.png") },
    { text: "Reducere de 30 % azi la tot, doar 2 metri", font_file: SS3, size_px: 70, position: "middle", color: "#ffffff", file: path.join(ovDir, "w2.png") }] }));
  const wr = JSON.parse(execFileSync("python3", ["-I", path.join(ROOT, "server/letters.py"), PYP, ovJob]).toString()).texts;
  check("wrapping keeps a number with what belongs to it (“49 de lei”, “2 metri”, “30 %”)", wr[0].lines.at(-1) === "49 de lei." && wr[0].lines[0].includes("2 metri") && wr[1].lines.some((l) => l.endsWith("30 %")) && wr[1].lines.some((l) => l.startsWith("2 metri") || l.endsWith("2 metri")), JSON.stringify(wr.map((t) => t.lines)));

  // --- music, chosen per film at the brief
  const MU = await import(path.join(ROOT, "server/music.js"));
  tdb.prepare("UPDATE clips SET film_id=NULL WHERE film_id=?").run(fid); // (the auto-edit test above used a bought card; set aside until the lock test)
  let mus = (await call("GET", `/api/activations/${actId}/music`)).body;
  check("music starts as “No music in the film”", mus.choice?.kind === "none" && mus.choice.default && !mus.locked, JSON.stringify(mus));
  r = await call("GET", `/api/activations/${actId}/director/preview?treatment_id=${mine.id}`);
  check("the director is told there's no music, and its prompts must say so", /The owner has chosen the music: no music in the film/.test(r.body.text) && /every prompt must say there is no music at all/.test(r.body.text));
  check("a “no music” prompt that asks for music is said in the check message", MU.musicIssues(actId, [{ name: "s1", spec: { prompt: "A hall. Lăutari play a sârbă. She laughs." } }, { name: "s2", spec: { prompt: "A kitchen. No music at all, only the kettle." } }]).length === 1
    && /s1 asks for music.*sârbă/.test(MU.musicIssues(actId, [{ name: "s1", spec: { prompt: "A hall. Lăutari play a sârbă. She laughs." } }])[0]));
  check("a card's line on sound: voices and ambience, no music", MU.musicLine(actId) === "voices and ambience, no music");
  const songFile = path.join(DATA, "song.wav");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=20", "-f", "lavfi", "-i", "sine=frequency=495:duration=20", "-filter_complex", "amix=inputs=2", "-ar", "44100", songFile]);
  const song = (await (await fetch(`${B}/api/activations/${actId}/videos?song=1&name=client-song.wav`, { method: "POST", body: fs.readFileSync(songFile) })).json());
  check("the client's song is uploaded and kept with its hash", song.origin === "song" && song.kind === "audio" && /^[0-9a-f]{64}$/.test(song.sha256));
  const pk = (await call("GET", `/api/videos/${song.id}/peaks`)).body;
  check("its waveform comes as peaks to pick the fragment on", pk.peaks?.length === 1000 && Math.abs(pk.seconds - 20) < 0.1 && Math.max(...pk.peaks) > 0.05, JSON.stringify(pk).slice(0, 300));
  r = await call("PUT", `/api/activations/${actId}/music`, { kind: "client", song_id: song.id, start_s: 2, end_s: 8 });
  check("the client's song needs the rights confirmed, and by whom", r.status === 400 && /rights/.test(r.body.error));
  r = await call("PUT", `/api/activations/${actId}/music`, { kind: "client", song_id: song.id, start_s: 2, end_s: 25, rights_confirmed: true, confirmed_by: "Ioana P." });
  check("the fragment must be inside the song", r.status === 400 && /fragment/.test(r.body.error));
  r = await call("PUT", `/api/activations/${actId}/music`, { kind: "client", song_id: song.id, start_s: 2, end_s: 8, tempo_bpm: 120, title: "Cântec de probă", rights_confirmed: true, confirmed_by: "Ioana P. (client), email" });
  check("the client's song is saved as a new version of the choice", r.status === 200 && r.body.choice.kind === "client" && r.body.choice.version === 1 && r.body.choice.length_s === 6);
  r = await call("GET", `/api/activations/${actId}/director/preview?treatment_id=${mine.id}`);
  check("with the client's song the director gets the fragment's length and tempo, and no music in the prompts", /the client's song, “Cântec de probă”.*fragment of 6 s.*120 BPM \(a beat every 0\.5 s\).*every prompt must say there is no music at all/.test(r.body.text), r.body.text.slice(-700));
  check("the author gets the choice as a fact", /The client's song, “Cântec de probă”: a fragment of 6 s at 120 BPM, added in editing/.test(MU.musicForAuthor(actId)));
  // the edit's music track, and the two files every export makes
  const evm = (await call("POST", `/api/edits/${ed.id}/versions`, { spec: { ...ev3.spec, music: { id: song.id, from: 2, to: 8, at: 0.5, level: -6 } } })).body;
  check("the edit keeps a music track: fragment, place, level, ducking and fades", evm.spec.music.at === 0.5 && evm.spec.music.level === -6 && evm.spec.music.duck === true && evm.spec.music.fade_in === 0.5 && evm.spec.music_in_film === false);
  const xm = await waitExport((await call("POST", `/api/edit-versions/${evm.id}/export`)).body.id);
  const amd5 = (f) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:a", "-f", "md5", "-"]).toString().trim();
  const vmd5 = (f) => execFileSync("ffmpeg", ["-v", "error", "-i", f, "-map", "0:v", "-c", "copy", "-f", "md5", "-"]).toString().trim();
  const xmFile = path.join(DATA, "exports", xm.file), xmClean = path.join(DATA, "exports", xm.clean_file || "none");
  check("an export makes two files: complete, and clean (same picture, without the music added in editing)", xm.status === "done" && fs.existsSync(xmClean) && vmd5(xmFile) === vmd5(xmClean) && amd5(xmFile) !== amd5(xmClean)
    && (await fetch(`${B}/exports/${xm.id}/clean`)).status === 200 && xm.checks.clean.made && /without/.test(xm.clean_note), JSON.stringify(xm.error || xm.checks?.clean));
  check("the export records which music: song, fragment, who confirmed", xm.music.kind === "client" && xm.music.from === 2 && xm.music.to === 8 && xm.music.confirmed_by === "Ioana P. (client), email" && /Cântec de probă/.test(xm.music.text));
  const xn = await waitExport((await call("POST", `/api/edit-versions/${ev3.id}/export`)).body.id);
  check("without a music track the clean file sounds the same as the complete one", xn.status === "done" && xn.clean_file && amd5(path.join(DATA, "exports", xn.file)) === amd5(path.join(DATA, "exports", xn.clean_file)));
  r = await call("PUT", `/api/activations/${actId}/music`, { kind: "scene", note: "a radio plays a hora" });
  check("“music is in the scene”: the card says so", r.status === 200 && MU.musicLine(actId) === "music in the scene: a radio plays a hora");
  const evs = (await call("POST", `/api/edits/${ed.id}/versions`, { spec: ev3.spec })).body;
  const xs = await waitExport((await call("POST", `/api/edit-versions/${evs.id}/export`)).body.id);
  check("with music in the scene there's no clean version, and the export says so", xs.status === "done" && !xs.clean_file && /no clean version/.test(xs.clean_note) && evs.spec.music_in_film === true && xs.music.kind === "scene" && /can't be removed/.test(xs.music.text));
  tdb.prepare("UPDATE clips SET film_id=? WHERE id=?").run(fid, c1.id); // a real, approved card for this film: a video was bought
  r = await call("PUT", `/api/activations/${actId}/music`, { kind: "none" });
  mus = (await call("GET", `/api/activations/${actId}/music`)).body;
  check("once a video is bought the choice is locked: music in the scene stays in the film", r.status === 409 && /in the film/.test(r.body.error) && /locked/.test(mus.locked) && mus.choice.kind === "scene");

  // --- the producer (docs/craft/producer.md): its calls, and listening against the script
  const PR = await import(path.join(ROOT, "server/producer.js"));
  const pc = PR.parseCall("The face is someone else's.\n**@@AGAIN pictures**\nIn tudor-1 the face isn't the face of tudor-sheet.");
  check("the producer's call: the move, its step, what is told, and why", pc.kind === "AGAIN" && pc.step === "pictures" && pc.words === "In tudor-1 the face isn't the face of tudor-sheet." && pc.why === "The face is someone else's." && PR.parseCall("Fine.\n@@NEXT").kind === "NEXT" && PR.parseCall("nothing") === null);
  const heardW = [["Mai", 0.86, 1.34], ["o", 1.34, 1.54], ["hora.", 1.54, 1.78], ["Mereu", 2.64, 3.12], ["mai", 3.12, 3.24], ["e", 3.24, 3.3], ["o", 3.3, 3.42], ["horă.", 3.42, 3.64]].map(([word, start, end]) => ({ word, start, end }));
  const ml = PR.matchLines([{ who: "Tudor", line: "Mai e o horă." }, { who: "Tudor", line: "Mereu mai e o horă." }, { who: "Ana", line: "Ceva ce nu se aude deloc acum." }], heardW);
  check("listening: a line heard wrong, a line as written (diacritics forgiven), a line not heard, each with where", ml[0].verdict === "came out wrong" && ml[0].heard === "Mai o hora." && ml[0].from === 0.86 && ml[1].verdict === "as written" && ml[1].from === 2.64 && ml[1].to === 3.64 && ml[2].verdict === "not heard" && ml[2].heard === null, JSON.stringify(ml));
  check("the producer's system prompt is its doc's, exactly", fs.readFileSync(path.join(ROOT, "docs/craft/producer.md"), "utf8").split("## System prompt, exactly\n\n")[1].split("\n\n## The program's part")[0] === P.PRODUCER_SYSTEM);
  check("a director's graphic written as {says, when, where} gives its words, not [object Object]", (await import(path.join(ROOT, "server/autoedit.js"))).graphicWords({ says: "Liniște. Când vrei tu.", when: "14–16 s" }) === "Liniște. Când vrei tu." && AE.graphicWords("Doar text") === "Doar text" && /«Liniște\. Când vrei tu\.» · when: 14–16 s/.test(AE.graphicLine({ says: "Liniște. Când vrei tu.", when: "14–16 s" })));
  const SC = await import(path.join(ROOT, "server/scripts.js"));
  check("three scripts: the pick asks for three clearly different on at least two of angle, hook, format, emotion, persona", /three/.test(SC.PICK_SYSTEM) && /at least two of angle, hook, format, emotion and persona/.test(SC.PICK_SYSTEM));
  r = await call("GET", `/api/activations/${actId}/scripts`);
  check("the three scripts' page answers", r.status === 200 && "run" in r.body);
  r = await call("POST", `/api/scripts/nope/generate`, { conversation: "x" });
  check("Generate only for a script of a run", r.status === 404);
  r = await call("GET", `/api/activations/${actId}/producer`);
  check("the producer's page answers", r.status === 200 && Array.isArray(r.body.runs));

  // --- the critic (docs/craft/critic.md, the owner's words): the rubric as written, the numbers, the rounds degrade, the review's free part
  {
    const RN = await import(path.join(ROOT, "server/review-numbers.js"));
    check("the critic's rubric is saved as the owner wrote it", fs.readFileSync(path.join(ROOT, "docs/craft/critic.md"), "utf8").startsWith("# Critic\n\nYou watch for a viewer scrolling with the sound off and then on.") && /One proposal, the cheapest that fixes the worst problem\.\n$/.test(fs.readFileSync(path.join(ROOT, "docs/craft/critic.md"), "utf8")));
    check("syllables are counted by vowel groups (Romanian), words too", RN.syllables("Frate. Pe mine sosul iute nu mă atinge.") === 14 && RN.syllables("Arde frumos.") === 4 && RN.wordCount("Lasă, lasă, că știu eu…") === 5);
    const words = [["Mai", 1.0, 1.2], ["e", 1.2, 1.3], ["o", 1.3, 1.4], ["horă.", 1.4, 1.9], ["Gata.", 5.0, 5.6]].map(([word, start, end]) => ({ word, start, end }));
    const lt = RN.lineTable([{ who: "Tudor", line: "Mai e o horă." }, { who: "Tudor", line: "Gata." }], { segments: [{ words }] },
      [{ face: 1, visible: [[0, 3]], open: [[0.95, 1.85]] }, { face: 2, visible: [[4.5, 7]], open: [] }]);
    check("per line: words, syllables, syllables a second, and whether it sits on a moving mouth (or overhangs, or none moves)",
      lt[0].syllables === 5 && lt[0].seconds === 0.9 && lt[0].syll_per_s === 5.56 && lt[0].mouth.verdict === "on the mouth" && lt[0].mouth.face === 1 && lt[1].mouth.verdict === "mouth visible, not moving", JSON.stringify(lt));
    const pl = RN.plannedLines([{ who: "Tudor", line: "Mai e o horă, frate, mereu." }], [{ name: "a", spec: { duration: 8, prompt: "WHAT HAPPENS. He smiles.\nTIME. 2–3 s: he says \"Mai e o horă, frate, mereu.\"" } }]);
    check("before the film, each line's syllables against the window its prompt gives it", pl[0].shot === "a" && pl[0].window_s === 1 && pl[0].syllables === 9 && pl[0].syll_per_s === 9, JSON.stringify(pl));
    // the lines against their time, at the talent's pace (server/pace.js), and the readings on the measured mouths (server/onmouth.js)
    const PC = await import(path.join(ROOT, "server/pace.js")), OM = await import(path.join(ROOT, "server/onmouth.js"));
    const zl = [{ who: "Vlad", line: "Frate. Pe mine sosul iute nu mă atinge." }, { who: "Vlad", line: "Lasă, lasă, că știu eu…" }, { who: "Vlad", line: "…Arde frumos." }];
    const pl2 = RN.plannedLines(zl, [{ name: "z", spec: { duration: 18, prompt: "He says: \"Frate. Pe mine sosul iute nu mă atinge.\"\n\nTIME. The first line takes about 3.4 s, pause included, and ends by 4 s. The taps and \"Lasă, lasă, că știu eu…\" take 4–6.5 s, the line itself about 2 s. \"…Arde frumos.\" takes about 1.3 s, starting at 14.5 s." } }]);
    check("before the film: the time a prompt gives each line, in its own words (\"the first line takes about 3.4 s\", \"the line itself about 2 s\", \"takes about 1.3 s\")", pl2.map((p) => p.window_s).join(" ") === "3.4 2 1.3", JSON.stringify(pl2));
    const fit = PC.linesFit([{ id: "tal_none", name: "Tudor" }], [{ who: "Tudor", line: "Mai e o horă." }], [{ name: "one", spec: { prompt: "TIME. 2–3 s: \"Mai e o horă.\"", duration: 8 } }]);
    check("each line against its time at the talent's pace: without their readings a default, said as such; 5 syllables in 1 s is tight",
      fit[0].pace === PC.DEFAULT_PACE && fit[0].pace_measured === false && fit[0].needs_s === 0.91 && fit[0].fit === "tight" && PC.misfits(fit).length === 1 && /is a default/.test(PC.fitText([{ id: "tal_none", name: "Tudor" }], fit)), JSON.stringify(fit));
    const mrows = Array.from({ length: 96 }, (_, i) => { const t = i / 24, talk = (t >= 0.5 && t < 1) || (t >= 2 && t < 3), chew = t >= 3.4 && t < 3.7;
      return { t: Math.round(t * 1000) / 1000, face: true, gap: talk || chew ? 0.2 : 0.005, voice_db: talk ? -12 : -50 }; });
    const mw = OM.mouthWindows({ fps: 24, rows: mrows }).windows;
    check("the mouth windows: where the lips move while the film's own voice speaks (a mouth moving in silence isn't one)", mw.length === 2 && mw[0].opens === 0.5 && mw[0].closes === 1 && mw[1].opens === 2 && mw[1].closes === 3, JSON.stringify(mw));
    const lv = { hop: 0.01, seconds: 3, db: Array.from({ length: 300 }, (_, i) => ((i >= 10 && i < 50) || (i >= 80 && i < 280) ? -10 : -60)), peak: -10 };
    const tp = OM.takePieces(lv, [{ word: "Frate,", start: 0, end: 0.4 }, { word: "pe", start: 0.74, end: 0.88 }, { word: "atinge.", start: 2.4, end: 2.7 }], [1, 2]);
    check("a reading cut at its own pause into the line's pieces, each trimmed to its sound", tp.length === 2 && tp[0].from === 0.07 && tp[0].to === 0.54 && tp[0].words === "Frate," && tp[1].from === 0.77 && tp[1].to === 2.84 && tp[1].words === "pe atinge.", JSON.stringify(tp));
    const CR = await import(path.join(ROOT, "server/critic.js"));
    const sc = CR.shotChanges([{ name: "a", spec: { prompt: "one two", duration: 8 } }, { name: "b", spec: { prompt: "x", duration: 4 } }], [{ name: "a", spec: { prompt: "one two three", duration: 8 } }, { name: "c", spec: { prompt: "y", duration: 4 } }]);
    check("what changed in a round, per request", sc.map((c) => `${c.name}:${c.what}`).join(" ") === "a:changed c:new b:gone" && sc[0].words_before === 2 && sc[0].words_after === 3);

    // the rounds, with Claude off: the critic fails, the run goes on (with a note) to the producer's call, which also fails; nothing is approved or bought
    const at = new Date().toISOString(), cfid = "film_critic_smoke", crun = "prod_critic_smoke";
    tdb.prepare("INSERT INTO conversations(id,activation_id,kind,extra,system,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("conv_dir_critic", actId, "director", "{}", "x", "done", at, at);
    tdb.prepare("INSERT INTO films(id,activation_id,conversation_id,model,film,raw,shots,created_at) VALUES(?,?,?,?,?,?,?,?)").run(cfid, actId, "conv_dir_critic", "bytedance/seedance-2.5",
      JSON.stringify({ script: [{ who: "Tudor", line: "Mai e o horă." }] }), "raw", JSON.stringify([{ name: "one", spec: { prompt: "TIME. 2–3 s: \"Mai e o horă.\"", duration: 8, resolution: "720p", aspect_ratio: "9:16", sound: true, pictures: [] }, problems: [] }]), at);
    tdb.prepare("INSERT INTO producer_runs(id,activation_id,status,phase,options,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(crun, actId, "running", "critic", "{}", JSON.stringify({ film_id: cfid, director_conv: "conv_dir_critic" }), at, at);
    tdb.prepare("INSERT INTO jobs(id,kind,activation_id,payload,status,created_at) VALUES(?,?,?,?,?,?)").run("job_critic_smoke", "producer", actId, JSON.stringify({ runId: crun }), "queued", at);
    let cr; for (let i = 0; i < 60; i++) { await new Promise((res) => setTimeout(res, 250)); cr = tone("SELECT * FROM producer_runs WHERE id=?", crun); if (cr.status !== "running") break; }
    const csteps = tdb.prepare("SELECT step, action, why FROM producer_steps WHERE run_id=? ORDER BY at, rowid").all(crun);
    const crounds = tdb.prepare("SELECT * FROM critic_rounds WHERE run_id=?").all(crun);
    const cv = (await call("GET", `/api/producer/${crun}/critic`)).body;
    check("before the card, with Claude off: the critic's round is stored as not read, the run goes on to the producer's call with a note, never blocks and buys nothing",
      crounds.length === 1 && crounds[0].status === "failed" && /Claude calls are off/.test(crounds[0].error) && csteps.some((s) => s.step === "critic" && s.action === "not read" && /goes on to the price card/.test(s.why))
      && cr.phase === "decide:director" && cr.status === "failed" && JSON.parse(cr.state).critic.done === true && !tone("SELECT 1 FROM clips WHERE film_id=? AND status <> 'card'", cfid) && cv.rounds[0].status === "failed", JSON.stringify({ cr, csteps, crounds }));

    // the review's free part on the test clip: frames every 0.5 s, transcript with word times, mouth windows
    const out = path.join(DATA, "review-smoke");
    const m = await RN.measure(path.join(ROOT, "test/fixtures/test-clip.mp4"), out, { language: "ro", transcribe: async () => ({ model: "scribe_v2 (stub)", language: "ro", segments: [] }) });
    check("the review's free part on the test clip: frames every 0.5 s, the transcript from the one transcriber (ElevenLabs speech to text; a stub here), the mouths measured per face",
      m.seconds > 3.9 && m.frames.length === 8 && m.frames[1].t === 0.5 && fs.existsSync(path.join(out, "frames", m.frames[7].file)) && m.transcript.model === "scribe_v2 (stub)" && Array.isArray(m.transcript.segments)
      && Array.isArray(m.mouths.faces) && fs.existsSync(path.join(out, "mouth.json")), JSON.stringify({ ...m, frames: m.frames.length }).slice(0, 600));
    // the review as a job on a real export: the numbers stay even though the critic can't be asked here
    const rj = await call("POST", `/api/exports/${xs.id}/review`);
    let rv; for (let i = 0; i < 240; i++) { await new Promise((res) => setTimeout(res, 500)); rv = (await call("GET", `/api/exports/${xs.id}/review`)).body; if (["numbers only", "done", "failed"].includes(rv.status)) break; }
    check("a review by hand on an export: measured for free, the critic's failure recorded, nothing prepared or bought",
      rj.status === 200 && rv.status === "numbers only" && /Claude calls are off/.test(rv.critic_error) && rv.numbers.frames >= 1 && Array.isArray(rv.numbers.lines) && !rv.prepared, JSON.stringify(rv).slice(0, 800));
    // the shelf
    const bad = await call("POST", `/api/exports/${xs.id}/mark`, { mark: "love" });
    const st = await call("POST", `/api/exports/${xs.id}/mark`, { mark: "star", line: "Nobody plays to camera; the silence before the line." });
    const sh = (await call("GET", "/api/shelf")).body;
    const rej = await call("POST", `/api/exports/${xs.id}/mark`, { mark: "reject", line: "Glowing eyes." });
    const sh2 = (await call("GET", "/api/shelf")).body;
    const blocks = await CR.shelfBlocks();
    await call("POST", `/api/exports/${xs.id}/mark`, { mark: null });
    const sh3 = (await call("GET", "/api/shelf")).body;
    check("the shelf: ★ with one line, or ✗; the latest mark per film counts; it can be taken off; the critic is given the owner's line",
      bad.status === 400 && st.body.mark === "star" && sh.starred[0]?.line === "Nobody plays to camera; the silence before the line." && sh2.starred.length === 0 && sh2.rejected[0]?.line === "Glowing eyes."
      && blocks.some((b) => b.type === "text" && /✗ REJECTED/.test(b.text) && /«Glowing eyes\.»/.test(b.text)) && !sh3.starred.length && !sh3.rejected.length, JSON.stringify({ bad: bad.status, st: st.body, sh, sh2, sh3 }));
  }


  // --- voices (the owner, 2026-12-13): ElevenLabs speech to text is the one transcriber; every line is read (a talent's in
  // their voice, a character who isn't a talent in a library voice Nodd picks, recorded and reused); a line not heard is
  // laid on the mouth (or where the script puts it, flagged); "Redo the voices" buys no video. Everything here is a fake.
  {
    process.env.NODD_FAKE_STT = "1";
    const STT = await import(path.join(ROOT, "server/stt.js")), OM = await import(path.join(ROOT, "server/onmouth.js")), RN = await import(path.join(ROOT, "server/review-numbers.js"));
    const { setSetting: tset, insert: tins } = await import("../server/db.js");
    const sa = path.join(DATA, "stt-a.wav"), sb = path.join(DATA, "stt-b.wav");
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=220:duration=3", sa]);
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=2", sb]);
    tset("stt.fake:stt-a.wav", { words: [["Nu", 0.2, 0.4], ["uitați", 0.4, 0.8], ["să", 0.8, 0.9], ["dați", 0.9, 1.1], ["like.", 1.1, 1.4]] });
    const t1 = await STT.transcribe(sa, { language: "ro", purpose: "smoke", activationId: actId }), t2 = await STT.transcribe(sa, { language: "ro", purpose: "smoke", activationId: actId });
    const trA = tdb.prepare("SELECT * FROM transcripts WHERE file='stt-a.wav'").all(), costA = trA[0] && tone("SELECT * FROM costs WHERE id=?", trA[0].cost_id);
    check("speech to text: ElevenLabs scribe_v2 with word times, once per sound (asked again, the kept answer), its cost in the ledger; a transcript with no word of the script is noticed",
      t1.model === "scribe_v2" && t1.segments[0].words.length === 5 && t1.segments[0].words[4].start === 1.1 && t2.cached === true && trA.length === 1 && trA[0].status === "done" && costA?.provider === "elevenlabs" && /speech to text/.test(costA.purpose)
      && STT.noOverlap([{ line: "Buni, sunt în ședință." }], t1.segments[0].words, RN.norm) && !STT.noOverlap([{ line: "Nu uitați asta." }], t1.segments[0].words, RN.norm), JSON.stringify({ t1, trA, costA }).slice(0, 600));
    tset("stt.fake:stt-b.wav", { fail: "HTTP 503 (test)" });
    const err = async (f) => { try { await f(); return null; } catch (e) { return e.message; } };
    const e1 = await err(() => STT.transcribe(sb, { language: "ro" })), e2 = await err(() => STT.transcribe(sb, { language: "ro" }));
    tset("stt.fake:stt-b.wav", { words: [["Bine.", 0.1, 0.5]] });
    const t3 = await STT.transcribe(sb, { language: "ro", again: "again_smoke" }), e4 = await err(() => STT.transcribe(sb, { language: "ro", again: "again_smoke" }));
    check("a failed transcript stops with “Listening failed: …”, isn't sent again by itself; “Try again” allows exactly one more call",
      /^Listening failed: HTTP 503 \(test\)/.test(e1) && /not sent again by itself/.test(e2) && t3.segments[0].text === "Bine." && e4 === null && tdb.prepare("SELECT COUNT(*) n FROM transcripts WHERE file='stt-b.wav'").get().n === 2, JSON.stringify({ e1, e2, e4 }));

    // a line not heard: on the free mouth window between the lines around it; a voice off screen where the script puts it; no mouth: flagged
    const mr = Array.from({ length: 192 }, (_, i) => { const t = i / 24, talk = t >= 2 && t < 3.4; return { t: Math.round(t * 1000) / 1000, face: true, gap: talk ? 0.2 : 0.005, voice_db: talk ? -12 : -50 }; });
    const mm = { fps: 24, rows: mr }, mwin = OM.mouthWindows(mm).windows;
    const ul = [{ who: "TUDOR", line: "Buni, sunt în ședință.", from: null, to: null, idx: 0 }, { who: "BUNICA", line: "Am apăsat din greșeală.", from: null, to: null, idx: 1, offscreen: true }];
    const upk = { [ul[0].line]: { video: "vid_a", n: 2, from: 0.05, to: 1.35 }, [ul[1].line]: { video: "vid_b", n: 1, from: 0.1, to: 1.6 } };
    const pu = OM.placeUnheard({ lines: ul, unheard: ul, picks: upk, clip: { seconds: 8 }, windows: mwin, free: mwin.map(() => true), m: mm });
    const pn = OM.placeUnheard({ lines: [ul[0]], unheard: [ul[0]], picks: upk, clip: { seconds: 8 } });
    check("a talent's line not heard is laid on the mouth window where the script puts it; the voice off screen after it, not on a mouth; with no mouth at all it is flagged",
      pu[0].rep.kind === "on the mouth" && pu[0].rep.window[0] === 2 && pu[0].recording.at === 1.98 && pu[0].recording.id === "vid_a" && pu[0].rep.unheard
      && pu[1].rep.kind === "voice-over" && pu[1].recording.at > pu[0].rep.ends && /off screen/.test(pu[1].rep.flag) && pn[0].rep.kind === "no mouth found" && /NOT ON A MOUTH/.test(pn[0].rep.flag), JSON.stringify({ pu: pu.map((x) => x.rep), pn: pn[0].rep }));

    // the producer, end to end from listening, on a bought film: nothing heard but a YouTube outro
    await call("PUT", "/api/voice/allowance", { chars: 1000000 });
    const vt = (await call("POST", "/api/talents")).body;
    await call("PATCH", `/api/talents/${vt.id}`, { origin: "synthetic", name: "Tudor Vocea" });
    await call("PUT", `/api/talents/${vt.id}/voice`, { voice_id: "test-voice-ro", owner: "designed in ElevenLabs", real_person: false, ads_allowed: true, confirmed_by: "Ana", terms: "ours" });
    const vat = new Date().toISOString(), vact = "act_voices_smoke", vfilm = "film_voices_smoke", vclip = "clip_voices_smoke", vrun = "prod_voices_smoke";
    tdb.prepare("INSERT INTO activations(id,brand_id,created_at,updated_at) VALUES(?,?,?,?)").run(vact, brand.id, vat, vat);
    tdb.prepare("INSERT INTO activation_talents(activation_id,talent_id,position) VALUES(?,?,?)").run(vact, vt.id, 0);
    const vscript = [{ who: "TUDOR", line: "Buni, sunt în ședință." }, { who: "BUNICA (only her voice, through the phone)", line: "Am apăsat din greșeală." }];
    tdb.prepare("INSERT INTO films(id,activation_id,conversation_id,model,film,raw,shots,created_at) VALUES(?,?,?,?,?,?,?,?)").run(vfilm, vact, "conv_voices", "bytedance/seedance-2.5",
      JSON.stringify({ script: vscript, graphics: [] }), "@@FILM", JSON.stringify([{ name: "one", spec: { prompt: "He says quietly: \"Buni, sunt în ședință.\" From the phone her voice: \"Am apăsat din greșeală.\"", duration: 4 }, problems: [] }]), vat);
    const mput = await call("PUT", `/api/activations/${vact}/music`, { kind: "scene", note: "a radio" }); // the 4 s test clip has no room to fill from: only the speech band is lowered
    check("(the test film's music is in the scene)", mput.status === 200, JSON.stringify(mput.body));
    const src0 = tone("SELECT * FROM clips WHERE id=?", c1.id), vfile = "voices-smoke-vertical.mp4"; // the bought test clip, made 9:16 like a film
    execFileSync("ffmpeg", ["-v", "error", "-y", "-i", path.join(DATA, "clips", src0.file), "-vf", "scale=720:1280,setsar=1", "-c:a", "copy", path.join(DATA, "clips", vfile)]);
    const src = { ...src0, file: vfile, sha256: (await import("node:crypto")).createHash("sha256").update(fs.readFileSync(path.join(DATA, "clips", vfile))).digest("hex") };
    tins("clips", { ...src, id: vclip, film_id: vfilm, shot_name: "one", chosen_at: null });
    tset(`stt.fake:${src.file}`, { words: [["Nu", 0.6, 0.8], ["uitați", 0.8, 1.1], ["să", 1.1, 1.2], ["dați", 1.2, 1.4], ["like.", 1.4, 1.7]] });
    tset("test.fake_claude", ["auto edit"]); // the edit's own Claude call answered by a stand-in, for this film only
    tdb.prepare("INSERT INTO producer_runs(id,activation_id,status,phase,options,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(vrun, vact, "running", "listen",
      JSON.stringify({ storyboard: false, auto: true, test: false }), JSON.stringify({ film_id: vfilm, treatment_conv: "conv_voices", bought: [{ clip: vclip, shot: "one", max_usd: 1 }] }), vat, vat);
    tdb.prepare("INSERT INTO jobs(id,kind,activation_id,payload,status,created_at) VALUES(?,?,?,?,?,?)").run("job_voices_smoke", "producer", vact, JSON.stringify({ runId: vrun }), "queued", vat);
    const waitRun = async (id) => { let x; for (let i = 0; i < 600; i++) { await new Promise((res) => setTimeout(res, 500)); x = tone("SELECT * FROM producer_runs WHERE id=?", id); if (x.status !== "running") break; } return { ...x, state: JSON.parse(x.state) }; };
    const vr = await waitRun(vrun);
    const vsteps = tdb.prepare("SELECT step, action, why FROM producer_steps WHERE run_id=? ORDER BY at, rowid").all(vrun);
    const vcards = tdb.prepare("SELECT * FROM voice_cards WHERE activation_id=? ORDER BY created_at").all(vact);
    const tline = vscript[0].line, gline = vscript[1].line;
    const tcard = vcards.find((c) => JSON.parse(c.display).line === tline), gcard = vcards.find((c) => JSON.parse(c.display).line === gline);
    const chv = tdb.prepare("SELECT * FROM character_voices WHERE activation_id=?").all(vact);
    const talentVoiceIds = new Set(tdb.prepare("SELECT voice_id FROM talent_voices").all().map((x) => x.voice_id));
    const laidLines = (vr.state.fixes?.[vclip]?.body?.lines || []).map((x) => x.recording.id);
    check("listening on the film: ElevenLabs once for the shot; nothing of the script heard is said; the talent's line not heard still gets its reading (eleven_v4, 3, their voice, by the Generate click, within the allowance) and is laid, flagged",
      tdb.prepare("SELECT COUNT(*) n FROM transcripts WHERE file=?").get(src.file).n === 1 && vsteps.some((x) => x.action === "no overlap") && vr.state.listen.lines[0].verdict === "not heard"
      && tcard && tcard.status === "done" && tcard.mode === "real" && JSON.parse(tcard.request).voice_id === "test-voice-ro" && JSON.parse(tcard.display).model === "eleven_v4" && JSON.parse(tcard.display).readings === 3 && /Generate/.test(tcard.log) && tcard.approved_at
      && vr.state.picks[tline]?.video && laidLines.includes(vr.state.picks[tline].video) && vsteps.some((x) => ["not on a mouth", "not heard, laid"].includes(x.action) && x.why.includes(tline)), JSON.stringify({ st: vr.status, steps: vsteps.slice(-8), cards: vcards.length, fixes: vr.state.fixes }).slice(0, 1500));
    check("a character who isn't a talent: Nodd picks a library voice for them (recorded, with why; never a talent's voice), their line read in it with eleven_v4 and laid off screen",
      chv.length === 1 && chv[0].status === "done" && chv[0].voice_id === "test-lib-bunica" && chv[0].source === "library" && chv[0].who_key === "bunica" && chv[0].why && !talentVoiceIds.has(chv[0].voice_id)
      && gcard && JSON.parse(gcard.request).voice_id === "test-lib-bunica" && /BUNICA/.test(JSON.parse(gcard.display).speaker) && gcard.status === "done" && vr.state.listen.lines[1].offscreen === true
      && laidLines.includes(vr.state.picks[gline]?.video), JSON.stringify({ chv, g: gcard && JSON.parse(gcard.display) }).slice(0, 800));
    check("…and the film is made with them: the edit and an export", vr.status === "done" && vr.state.edit?.export && tone("SELECT status FROM exports WHERE id=?", vr.state.edit.export)?.status === "done", JSON.stringify({ st: vr.status, steps: vsteps.slice(-4) }).slice(0, 800));

    // "Redo the voices": what it can spend before the click; the click makes a new version from the same film
    const clipsBefore = tdb.prepare("SELECT COUNT(*) n FROM clips WHERE film_id=?").get(vfilm).n, cardsBefore = vcards.length;
    const rq = (await call("GET", `/api/producer/${vrun}/redo-voices`)).body;
    const bad = await call("POST", `/api/producer/${vrun}/redo-voices`, { code: "nope" });
    const go = await call("POST", `/api/producer/${vrun}/redo-voices`, { code: rq.code });
    const rr = go.body?.run ? await waitRun(go.body.run) : null;
    const rcards = tdb.prepare("SELECT * FROM voice_cards WHERE activation_id=? ORDER BY created_at").all(vact).slice(cardsBefore);
    const rsteps = rr ? tdb.prepare("SELECT step, action, why FROM producer_steps WHERE run_id=? ORDER BY at, rowid").all(rr.id) : [];
    check("“Redo the voices” says before the click: at most 3 readings of each line from the allowance, about what listening costs, no video, the character's recorded voice",
      rq.chars_max === 3 * ([...tline].length + [...gline].length) && rq.readings === 3 && rq.video_usd === 0 && rq.stt.model === "scribe_v2" && rq.lines[1].kind === "character" && rq.lines[1].voice === "Test Bunica (library)" && !rq.to_pick.length && rq.code && bad.status === 409, JSON.stringify(rq).slice(0, 600));
    check("…the click: a new version from the same film (no video bought), each line read once more, the grandmother in the same voice, the film heard once in all; a new export",
      rr && rr.status === "done" && rr.state.redo_of === vrun && tdb.prepare("SELECT COUNT(*) n FROM clips WHERE film_id=?").get(vfilm).n === clipsBefore && !rsteps.some((x) => x.step === "video")
      && rcards.length === 2 && rcards.every((c) => c.status === "done" && /Redo the voices/.test(c.log)) && rcards.some((c) => JSON.parse(c.request).voice_id === "test-lib-bunica")
      && rr.state.cast?.[vscript[1].who]?.reused === true && tdb.prepare("SELECT COUNT(*) n FROM character_voices WHERE activation_id=?").get(vact).n === 1
      && tdb.prepare("SELECT COUNT(*) n FROM transcripts WHERE file=?").get(src.file).n === 1 && rr.state.edit?.export && rr.state.edit.export !== vr.state.edit.export, JSON.stringify({ rr: rr && { st: rr.status, s: rsteps.slice(-5) }, rc: rcards.length }).slice(0, 1200));
    tset("test.fake_claude", []);
  }

  // --- the director (docs/craft/director.md): exact texts, notes, moves
  const DIR = await import(path.join(ROOT, "server/director.js"));
  const ddoc = fs.readFileSync(path.join(ROOT, "docs/craft/director.md"), "utf8");
  check("the director's system prompt is the doc's, exactly", ddoc.split("## System prompt, exactly\n\n")[1].split("\n\n## The opening message")[0] === P.DIRECTOR_SYSTEM);
  const dnotes = fs.readdirSync(path.join(ROOT, "docs/craft/director-notes")).map((f) => fs.readFileSync(path.join(ROOT, "docs/craft/director-notes", f), "utf8"));
  check("each director craft note is saved as written, one per file", dnotes.length === 17 && dnotes.every((n) => ddoc.includes(n.trim())));
  const reply = "Thinking.\n**@@SHOOT the-one**\nseconds: 12\nshape: 9:16\nresolution: 720p\nsound: on\npictures: sheet B, “avatar”\n\nFirst line of the prompt.\n\n  Indented, kept.\n@@READ Time\n`@@FILM`\n{\"order\": [\"the-one\"]}";
  const mv = DIR.parseMoves(reply);
  check("moves: a line matching the pattern, each running to the next", mv.map((x) => x.kind).join(" ") === "SHOOT READ FILM");
  const sh = DIR.parseShoot(mv[0]);
  check("@@SHOOT: settings until the first line that isn't one, then the prompt verbatim", sh.name === "the-one" && sh.settings.seconds === 12 && sh.settings.sound === true && sh.settings.pictures.join("|") === "sheet B|avatar" && sh.prompt === "First line of the prompt.\n\n  Indented, kept.");
  check("@@SHOOT without seconds has none (it's asked, never defaulted)", DIR.parseShoot(DIR.parseMoves("@@SHOOT x\nshape: 9:16\n\nP")[0]).settings.seconds === undefined);
  r = await call("PUT", `/api/activations/${actId}/film`, { model: "bytedance/seedance-2.5", seconds: 2 });
  check("per-film settings are checked against the model", r.status === 400);
  r = await call("PUT", `/api/activations/${actId}/film`, { model: "bytedance/seedance-2.5", seconds: 12, aspect_ratio: "9:16", missing: "a product photo" });
  check("per-film settings are saved", r.status === 200 && r.body.seconds === 12 && r.body.missing[0] === "a product photo");
  r = await call("POST", `/api/activations/${actId}/film/pictures`, { image_id: good.image, name: "a, b" });
  check("a picture's name can't hold a comma", r.status === 400);
  r = await call("POST", `/api/activations/${actId}/film/pictures`, { image_id: good.image, name: "sheet B", note: "who he is", avatar: true });
  check("a picture is chosen for the film with a name and a note", r.status === 200 && r.body.avatar === 1);
  r = await call("POST", `/api/activations/${actId}/film/pictures`, { image_id: good.image, name: "Sheet b" });
  check("picture names are unique in a film", r.status === 409);

  // --- the picture preparer (docs/craft/pictures.md): exact text, notes, moves, the opening
  const PX = await import(path.join(ROOT, "server/pictures.js"));
  const pdoc = fs.readFileSync(path.join(ROOT, "docs/craft/pictures.md"), "utf8");
  check("the picture preparer's system prompt is the doc's, exactly", pdoc.split("## System prompt, exactly\n\n")[1].split("\n\n## The program's part")[0] === P.PICTURES_SYSTEM);
  check("[N] and [M] are filled in, nothing else changes", PX.picturesSystem(30, 16) === P.PICTURES_SYSTEM.replace("[N]", "30").replace("[M]", "16") && !/\[[NM]\]/.test(PX.picturesSystem(30, 16)));
  const pnotes = fs.readdirSync(path.join(ROOT, "docs/craft/picture-notes")).map((f) => fs.readFileSync(path.join(ROOT, "docs/craft/picture-notes", f), "utf8"));
  check("each picture craft note is saved as written, one per file", pnotes.length === 15 && pnotes.every((n) => pdoc.includes(n.trim())));
  check("its notes open by title, the avatar notes too", /about ninety seconds/.test(PX.pictureNoteByTitle("First decide, then draw")?.text) && /Seedream/.test(PX.pictureNoteByTitle("A neutral avatar and a wardrobe pack per film (for Seedance)")?.text) && PX.pictureNotes().length === 15 + (fs.readFileSync(path.join(ROOT, "docs/craft/avatars.md"), "utf8").match(/^## /gm) || []).length);
  const pm = PX.parseMoves("Thinking.\n@@MAKE kitchen\nfrom: tudor-sheet, “can-2”\nVertical 2:3 photograph.\n\nNo people.\n**@@SEE** kitchen-1, tudor-sheet\n@@READ Colour\n@@PACKAGE\n{\"assets\": [{\"for\": \"the place\", \"file\": \"kitchen-1\"}, {\"for\": \"the real can\"}], \"notes\": \"n\"}");
  const mk = PX.parseMake(pm[0]);
  check("preparer moves: MAKE (name, from, the prompt verbatim), SEE, READ, PACKAGE", pm.map((x) => x.kind).join(" ") === "MAKE SEE READ PACKAGE" && mk.name === "kitchen" && mk.from.join("|") === "tudor-sheet|can-2" && mk.prompt === "Vertical 2:3 photograph.\n\nNo people." && PX.parsePackage(pm[3]).assets.length === 2);
  r = await call("GET", `/api/activations/${actId}/pictures/preview?treatment_id=${mine.id}`);
  check("the preparer's opening: treatment, required words, the talent with the first sheet, the client's pictures, the video model, the note titles", r.status === 200 && /THE TREATMENT:/.test(r.body.text) && /REQUIRED, exactly/.test(r.body.text) && /THE TALENT/.test(r.body.text) && /first sheet, the picture “[^”]+-sheet”:\n\n\[picture img_/.test(r.body.text) && /THE CLIENT'S OWN PICTURES/.test(r.body.text) && /THE VIDEO MODEL: bytedance\/seedance-2\.5\./.test(r.body.text) && /- First decide, then draw/.test(r.body.text) && /takes at most 30 pictures/.test(r.body.system) && /make 16 pictures in all/.test(r.body.system), r.body.error || r.body.text?.slice(0, 300));
  r = await call("GET", `/api/activations/${actId}/pictures/preview?treatment_id=${mine.id}&allowance=99`);
  check("the allowance is checked", r.status === 400);
  const sm = PX.parseMake(PX.parseMoves("@@MAKE guest\ntool: seedream\nshape: 2:3\n\nA woman of sixty, laughing.")[0]);
  check("@@MAKE can ask for Seedream, with a shape", sm.tool === "seedream" && sm.shape === "2:3" && sm.from.length === 0 && sm.prompt === "A woman of sixty, laughing." && PX.parseMake(pm[0]).tool === "codex");
  const pvw = (await call("GET", `/api/activations/${actId}/pictures/preview?treatment_id=${mine.id}`)).body.text || "";
  const sheetName = (pvw.match(/the picture “([^”]+-sheet)”/) || [])[1];
  check("the preparer is told other people aren't drawn: the video model makes them", /OTHER PEOPLE: the owner has decided that people other than the talent are not drawn/.test(pvw) && !/tool: seedream/.test(pvw) && sheetName);
  { // a reply of the preparer: a Seedream person is refused (nothing waits for a click); Codex from the talent's sheet is refused for Seedance
    const cid = "conv_prep_smoke", at = new Date().toISOString();
    tdb.prepare("INSERT INTO conversations(id,activation_id,kind,extra,system,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(cid, actId, "pictures", JSON.stringify({ treatment_id: mine.id, treatment_version: 1, model: "bytedance/seedance-2.5", limit: 30, allowance: 16 }), "x", "running", at, at);
    const say = `Deciding.\n@@MAKE guest\ntool: seedream\nA woman of sixty, laughing.\n@@MAKE suit\nfrom: ${sheetName}\nThe talent in a dark suit.`;
    tdb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,created_at) VALUES(?,?,?,?,?,?,?)").run("msg_prep_s0", cid, 0, "user", JSON.stringify([{ type: "text", text: "go" }]), "go", at);
    tdb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,created_at) VALUES(?,?,?,?,?,?,?)").run("msg_prep_s1", cid, 1, "assistant", JSON.stringify([{ type: "text", text: say }]), say, at);
    tdb.prepare("INSERT INTO jobs(id,kind,activation_id,payload,status,created_at) VALUES(?,?,?,?,?,?)").run("job_prep_smoke", "pictures", actId, JSON.stringify({ conversationId: cid }), "queued", at);
    let pv; for (let i = 0; i < 40; i++) { await new Promise((res) => setTimeout(res, 300)); pv = (await call("GET", `/api/activations/${actId}/pictures`)).body.conversations.find((c) => c.id === cid); if (pv && pv.messages.length > 2) break; }
    const told = pv?.messages.find((m) => m.seq === 2)?.text || "";
    check("a Seedream person isn't asked for: no card, nothing waits; the preparer is told the video model makes them", pv.cards.length === 0 && pv.status !== "waiting" && /other people aren't drawn for this film/.test(told), told.slice(0, 500));
    check("for Seedance, a Codex @@MAKE from the talent's sheet is refused, and why", /@@MAKE suit wasn't drawn: it works from “[^”]+-sheet”, the talent's sheet\. Seedance refuses a face redrawn from a picture: the talent goes on their sheet as it is, and their clothes are drawn with no face\./.test(told) && !tone("SELECT 1 FROM jobs WHERE kind='draw' AND json_extract(payload,'$.instruction') LIKE ?", `%${cid}%`), told.slice(0, 600));
  }
  { // the director's dry run: a picture Codex drew from the talent's sheet is a problem for Seedance
    const CL = await import(path.join(ROOT, "server/clips.js"));
    const at = new Date().toISOString();
    tdb.prepare("INSERT INTO images(id,talent_id,sha256,file,mime,source,tool,kind,refs,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("img_smoke_sheet0", syn.id, "0", "x.png", "image/png", "generated", "codex", "sheet", "[]", at);
    tdb.prepare("INSERT INTO images(id,talent_id,sha256,file,mime,source,tool,kind,refs,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("img_smoke_kid1", syn.id, "0", "x.png", "image/png", "generated", "codex", "free", JSON.stringify(["img_smoke_sheet0"]), at);
    tdb.prepare("INSERT INTO images(id,talent_id,sha256,file,mime,source,tool,kind,refs,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("img_smoke_kid2", syn.id, "0", "x.png", "image/png", "generated", "codex", "free", JSON.stringify(["img_smoke_kid1"]), at);
    tdb.prepare("INSERT INTO images(id,talent_id,sha256,file,mime,source,tool,kind,refs,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("img_smoke_room", syn.id, "0", "x.png", "image/png", "generated", "codex", "free", "[]", at);
    const fp = CL.faceProblems("bytedance/seedance-2.5", [{ name: "suit", image_id: "img_smoke_kid2" }, { name: "room", image_id: "img_smoke_room" }], []);
    check("the dry run flags a picture drawn by Codex from the talent's sheet (at any depth), not a place drawn from nothing", fp.length === 1 && /“suit”.*drawn by Codex from the talent's sheet \(img_smoke_sheet0\)\. Seedance refuses a face redrawn from a picture/.test(fp[0]) && CL.faceProblems("google/gemini-omni-1.2-flash", [{ name: "suit", image_id: "img_smoke_kid2" }]).length === 0, JSON.stringify(fp));
  }
  r = await call("GET", `/api/activations/${actId}/director/preview?treatment_id=${mine.id}`);
  const op = r.body.text || "";
  const at = (s) => op.indexOf(s);
  check("the opening message is in the doc's order", r.status === 200 && at("Today's date is") === 0 && at("THE TREATMENT: my own\n\nmy own") > 0 && at("THE TREATMENT") < at("REQUIRED") && at("REQUIRED") < at("THE TALENT") && at("THE TALENT") < at("Picture “sheet B”: the talent's avatar for this film")
    && at("Picture “sheet B”") < at("WANTED AND DOESN'T EXIST:\n- a product photo") && at("WANTED") < at("THE VIDEO MODEL: bytedance/seedance-2.5") && at("THE VIDEO MODEL") < at("The craft notes you can open with @@READ:\n- ") && op.includes("Exact line.  Two spaces.")
    && op.includes("The owner has fixed the length: 12 seconds.") && op.includes("The owner has fixed the shape: 9:16."), op.slice(0, 3000));
  const shapeDoc = ddoc.split("### A shape that has worked\n")[1].split("\n### ")[0].trim();
  check("the opening message has the note “A shape that has worked” in full, after the model facts, under THE SHAPE TO WRITE IN",
    shapeDoc.startsWith("Write in this shape unless the film clearly needs another") && op.includes(`THE SHAPE TO WRITE IN\n\n${shapeDoc}`) && at("THE VIDEO MODEL") < at("THE SHAPE TO WRITE IN") && at("THE SHAPE TO WRITE IN") < at("The craft notes you can open with @@READ:") && /\n- A shape that has worked\n/.test(op));

  // --- the agency app: Better Auth (email, then a 6-digit code); everything under /api/agency needs its session
  {
    const A = (m, p, body, cookie) => fetch(`${B}/api${p}`, { method: m, headers: { "content-type": "application/json", origin: B, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const no = await A("GET", "/agency/campaigns");
    await A("POST", "/auth/email-otp/send-verification-otp", { email: "someone@else.test", type: "sign-in" });
    const sent = await (await A("POST", "/auth/email-otp/send-verification-otp", { email: "as@smoke.test", type: "sign-in" })).json();
    await new Promise((res) => setTimeout(res, 200));
    const code = [...srvOut.matchAll(/code for as@smoke\.test: (\d{6})/g)].at(-1)?.[1];
    const wrong = await A("POST", "/auth/sign-in/email-otp", { email: "as@smoke.test", otp: code === "000000" ? "111111" : "000000" });
    const good = await A("POST", "/auth/sign-in/email-otp", { email: "as@smoke.test", otp: code });
    const cookie = (good.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; ");
    const again = await A("POST", "/auth/sign-in/email-otp", { email: "as@smoke.test", otp: code });
    const other = await A("POST", "/auth/sign-in/email-otp", { email: "someone@else.test", otp: "123456" });
    const camp = await (await A("GET", "/agency/campaigns", null, cookie)).json();
    // a push subscription for this agency user's browser (fake: NODD_FAKE_PUSH records what would be sent)
    const fakeSub = (name) => ({ endpoint: `https://push.smoke.test/${name}`, keys: { p256dh: "B" + "x".repeat(86), auth: "a".repeat(22) } });
    const agencySub = await A("POST", "/agency/push/subscribe", fakeSub("agency-as"), cookie);
    check("agency sign-in (Better Auth): nothing without a session; a code only for listed emails; a wrong code refused; the right one once; then campaigns",
      no.status === 401 && sent.success && !/code for someone@else/.test(srvOut) && wrong.status >= 400 && good.status === 200 && /HttpOnly/i.test(good.headers.get("set-cookie") || "")
      && again.status >= 400 && other.status >= 400 && Array.isArray(camp.campaigns) && camp.stages?.length === 6 && camp.campaigns.every((c) => camp.stages.includes(c.stage)),
      JSON.stringify({ no: no.status, sent, wrong: wrong.status, good: good.status, again: again.status, other: other.status, camp }).slice(0, 400));
    const rev = await (await A("GET", "/agency/review", null, cookie)).json();
    check("the review list holds exactly the campaigns with a task, its count matches the top bar's",
      Array.isArray(rev.items) && rev.items.every((c) => c.task) && rev.review === rev.items.length && rev.review === camp.review
      && rev.campaigns.length === camp.campaigns.length && rev.items.length === camp.campaigns.filter((c) => c.task).length, JSON.stringify(rev).slice(0, 300));
    const brief = { text: "Hi team, Lumo Lime for students, 3 lei a can. Up to 3 TikToks.", due: "2099-01-16", audience: { country: "Romania", age: "18–24", gender: "All" }, brand_rules: ["Say sparkling water, never soda.", "  "],
      read: { brand: "Lumo Smoke", product: "Lumo Lime", category: "sparkling water", goal: "try it", placement: "TikTok", title: "Lime summer", summary: "Lumo Lime · TikTok" } };
    const short = await A("POST", "/agency/brief/read", { text: "hi" }, cookie);
    const late = await A("POST", "/agency/campaigns", { ...brief, due: "2000-01-01" }, cookie);
    const noBrand = await A("POST", "/agency/campaigns", { ...brief, read: { ...brief.read, brand: "" } }, cookie);
    const made = await (await A("POST", "/agency/campaigns", brief, cookie)).json();
    const after = (await (await A("GET", "/agency/campaigns", null, cookie)).json()).campaigns.find((c) => c.id === made.id);
    const av = await (await A("GET", `/activations/${made.id}`)).json();
    const bv = av.briefs?.[0];
    check("new brief: a deadline in the past, or no brand, is refused; otherwise the campaign is made with its brand, title, deadline, the brief verbatim and its rules, waiting for a creator",
      short.status === 400 && late.status === 400 && noBrand.status === 400 && after?.name === "Lumo Smoke · Lime summer" && after?.due === "2099-01-16" && after?.task?.k === "task.pick"
      && bv?.text === brief.text && JSON.stringify(bv?.brand_rules) === JSON.stringify(["Say sparkling water, never soda."]) && bv?.read?.product === "Lumo Lime" && JSON.parse(av.activation.audience).age === "18–24",
      JSON.stringify({ short: short.status, late: late.status, noBrand: noBrand.status, after, bv }).slice(0, 500));
    { // 3.03 / 3.04: a richer audience (several countries, ages, groups) and the brief's required words; the old shape still works
      const rich = await (await A("POST", "/agency/campaigns", { ...brief, audience: { countries: ["Romania", "Bulgaria"], ages: ["18–24", "25–34"], gender: "All", groups: ["people who grill at weekends"] }, required: ["Arde frumos."] }, cookie)).json();
      const badAge = await A("POST", "/agency/campaigns", { ...brief, audience: { countries: ["Romania"], ages: ["old"], gender: "All" } }, cookie);
      const ra = await (await A("GET", `/activations/${rich.id}`)).json(), aud = JSON.parse(ra.activation.audience);
      const { briefJSON } = await import(path.join(ROOT, "server/activations.js"));
      const { DatabaseSync } = await import("node:sqlite"), bdb = new DatabaseSync(path.join(DATA, "nodd.db"));
      const bj = JSON.parse(briefJSON(bdb.prepare("SELECT * FROM briefs WHERE activation_id=?").get(rich.id))); bdb.close();
      check("new brief: several countries, ages and groups are kept (with a one-line text the pipeline reads, and the old country/age fields), the models don't get the audience, required words go to REQUIRED; a bad age is refused",
        aud.countries.join() === "Romania,Bulgaria" && aud.ages.length === 2 && aud.groups[0] === "people who grill at weekends" && aud.country === "Romania, Bulgaria" && /grill/.test(aud.text)
        && JSON.stringify(ra.briefs[0].required) === JSON.stringify(["Arde frumos."]) && bj.audience === undefined && badAge.status === 400,
        JSON.stringify({ aud, req: ra.briefs?.[0]?.required, bja: bj.audience, bad: badAge.status }));
    }
    { // brands and their labelled assets: kept with the brand, given to its campaigns as files with their label, served behind the sign-in
      const br = await (await A("POST", "/agency/brands", { name: "Zmeu Smoke" }, cookie)).json();
      const dup = await A("POST", "/agency/brands", { name: "zmeu  smoke" }, cookie);
      const badType = await A("POST", `/agency/brands/${br.id}/assets`, { name: "x.exe", dataUrl, role: "logo" }, cookie);
      const withLogo = await (await A("POST", `/agency/brands/${br.id}/assets`, { name: "logo.png", dataUrl, role: "logo" }, cookie)).json();
      const camp = await (await A("POST", "/agency/campaigns", { ...brief, brand_id: br.id, assets: [{ name: "packshot.png", dataUrl, role: "product" }] }, cookie)).json();
      const cv = await (await A("GET", `/agency/campaigns/${camp.id}`, null, cookie)).json();
      const logoFile = cv.brand?.files.find((f) => f.name === "logo.png"), served = logoFile && await fetch(`${B}${logoFile.url}`);
      const tunnel = logoFile && await fetch(`${B}${logoFile.url}`, { headers: { "cf-ray": "x" } });
      const { DatabaseSync } = await import("node:sqlite"), fdb = new DatabaseSync(path.join(DATA, "nodd.db"));
      const { fileBlock } = await import(path.join(ROOT, "server/activations.js"));
      const lf = fdb.prepare("SELECT * FROM files WHERE activation_id=? AND name='logo.png'").get(camp.id), label = fileBlock(lf)[0].text;
      await A("PATCH", `/agency/brands/${br.id}/assets/${withLogo.asset.id}`, { role: "context" }, cookie);
      const relabelled = fdb.prepare("SELECT role FROM files WHERE id=?").get(lf.id).role;
      fdb.prepare("INSERT INTO files(id,activation_id,name,mime,file,sha256,bytes,created_at) SELECT 'file_aaaaaaaaaaaa',activation_id,'food.png',mime,file,sha256,bytes,created_at FROM files WHERE id=?").run(lf.id); // attached by hand, as the old app does
      const lab = await (await A("PATCH", `/agency/campaigns/${camp.id}/files/file_aaaaaaaaaaaa`, { role: "context" }, cookie)).json();
      await A("DELETE", `/agency/brands/${br.id}/assets/${withLogo.asset.id}`, null, cookie);
      const after = await (await A("GET", `/agency/campaigns/${camp.id}`, null, cookie)).json(), bp = await (await A("GET", `/agency/brands/${br.id}`, null, cookie)).json();
      const list = await (await A("GET", "/agency/brands", null, cookie)).json(); fdb.close();
      check("brands: made once by name; assets kept with their label and given to the brand's campaigns (uploads in the brief too); a model reads “logo.png (the logo)”; relabelling and removing follow; labelling a hand-attached file keeps it with the brand; files served hash-checked, and only signed in from outside",
        br.id && dup.status === 409 && badType.status === 400 && cv.brand?.name === "Zmeu Smoke" && cv.brand.files.length === 2 && cv.brand.files.find((f) => f.name === "packshot.png")?.role === "product" && cv.brand.logo
        && served?.status === 200 && (await served.arrayBuffer()).byteLength === 75 && tunnel?.status === 401 && label === "File uploaded by the user: logo.png (the logo)" && relabelled === "context"
        && lab.files?.find((f) => f.name === "food.png")?.asset && !after.brand.files.some((f) => f.name === "logo.png") && bp.assets.some((a) => a.name === "food.png") && bp.past.length === 1 && list.brands.some((b) => b.id === br.id),
        JSON.stringify({ br: br.id, dup: dup.status, bt: badType.status, files: cv.brand?.files, served: served?.status, tunnel: tunnel?.status, label, relabelled, lab: lab.files, after: after.brand?.files, bp: bp.assets }).slice(0, 2000));
    }
    let mv; for (let i = 0; i < 40; i++) { mv = await (await A("GET", `/agency/campaigns/${made.id}/match`, null, cookie)).json(); if (!["queued", "running"].includes(mv.job?.status)) break; await new Promise((r) => setTimeout(r, 250)); }
    const badPick = await A("POST", `/agency/campaigns/${made.id}/pick`, { talent_id: "tal_nobody" }, cookie);
    check("finding creators starts with the campaign and finishes (shortlist, or stopped where Claude is off here); a pick from outside the shortlist is refused",
      mv.job && ((mv.job.status === "done" && Array.isArray(mv.job.result.shortlist) && mv.job.result.checked >= 0) || (mv.job.status === "failed" && /Claude calls are off/.test(mv.job.error)))
      && mv.brief?.due === "2099-01-16" && mv.brief.rules.length === 1 && badPick.status === 400 && !mv.picked, JSON.stringify({ job: mv.job, bad: badPick.status }).slice(0, 400));
    { const nobody = await A("POST", `/agency/campaigns/${made.id}/pick`, { talent_id: "tal_nobody", manual: true }, cookie), nj = await nobody.json();
      check("picking a creator yourself: only once Nodd found nobody, and only someone on the roster", nobody.status === 400 && ["err.fromShortlist", "err.notOnRoster"].includes(nj.key), JSON.stringify(nj)); }
    { // the campaign page and the script editor, on a script written by hand into the test data
      const { DatabaseSync } = await import("node:sqlite");
      const tdb = new DatabaseSync(path.join(DATA, "nodd.db")), at = new Date().toISOString();
      tdb.prepare("INSERT INTO conversations(id,activation_id,kind,status,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("conv_smk", made.id, "treatment", "done", at, at);
      tdb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,marker,created_at) VALUES(?,?,?,?,?,?,?,?)").run("msg_smk1", "conv_smk", 1, "user", "[]", "write", null, at);
      tdb.prepare("INSERT INTO messages(id,conversation_id,seq,role,content,text,marker,created_at) VALUES(?,?,?,?,?,?,?,?)").run("msg_smk2", "conv_smk", 2, "assistant", "[]", "Here it is.\n@@TREATMENT\n**LUMO: Price**\nA long enough first line of prose for the list to show here.", "TREATMENT", at);
      tdb.prepare("INSERT INTO treatments(id,activation_id,version,text,source,used,conversation_id,created_at) VALUES(?,?,?,?,?,?,?,?)").run("trt_smk1", made.id, 1, "**LUMO: Price**\nA long enough first line of prose for the list to show here.", "model", JSON.stringify({ seq: 2 }), "conv_smk", at);
      tdb.prepare("INSERT INTO script_runs(id,activation_id,status,state,created_at,updated_at) VALUES(?,?,?,?,?,?)").run("scr_smk", made.id, "ready", JSON.stringify({ picks: [{ idea: "none", conversation: "conv_smk", differs: "price first" }] }), at, at);
      tdb.close();
      const P = `/agency/campaigns/${made.id}`;
      const v0 = await (await A("GET", P, null, cookie)).json();
      const badOk = await A("POST", `${P}/scripts/conv_smk/approve`, { treatment_id: "trt_nope" }, cookie);
      await A("POST", `${P}/scripts/conv_smk/approve`, { treatment_id: "trt_smk1" }, cookie);
      const v1 = await (await A("GET", P, null, cookie)).json();
      const same = await A("POST", `${P}/scripts/conv_smk/edit`, { parent_id: "trt_smk1", text: "**LUMO: Price**\nA long enough first line of prose for the list to show here." }, cookie);
      await A("POST", `${P}/scripts/conv_smk/edit`, { parent_id: "trt_smk1", text: "**LUMO: Price**\nMy own words, long enough to be the first line of prose." }, cookie);
      const ch = await A("POST", `${P}/scripts/conv_smk/change`, { text: "Open on the can." }, cookie);
      const ed = await (await A("GET", `${P}/scripts/conv_smk`, null, cookie)).json();
      const other = await A("GET", `${P}/scripts/conv_nope`, null, cookie);
      check("campaign page: the script with its title; approving records the answer; an edit is a new version beside it; a change request goes to the author and shows in the chat; nothing outside this campaign's scripts",
        v0.scripts?.status === "ready" && v0.scripts.scripts[0].latest?.title === "LUMO: Price" && v0.scripts.answered === 0 && badOk.status === 400
        && v1.scripts.answered === 1 && same.status === 400 && ch.status === 200
        && ed.versions.length === 2 && ed.versions[1].source === "you" && ed.approved?.n === 1 && ed.chat[0]?.who === "you" && ed.chat[0].text === "Open on the can." && ed.chat[0].on === 2 && other.status === 404,
        JSON.stringify({ a0: v0.scripts?.answered, bad: badOk.status, a1: v1.scripts?.answered, det: v1.campaign?.detail, same: same.status, ch: ch.status, chb: ch.status !== 200 ? await ch.text() : "", vs: ed.versions?.map((x) => x.source), ap: ed.approved, chat: ed.chat, other: other.status }));
    }
    { // the card beside a script: asked once per version and language, read from the version (here Claude is off, so it stops)
      const e1 = await (await A("GET", `/agency/campaigns/${made.id}/scripts/conv_smk`, null, cookie)).json();
      await new Promise((r) => setTimeout(r, 600));
      const e2 = await (await A("GET", `/agency/campaigns/${made.id}/scripts/conv_smk`, null, cookie)).json();
      const { DatabaseSync } = await import("node:sqlite");
      const n = new DatabaseSync(path.join(DATA, "nodd.db")).prepare("SELECT COUNT(*) n FROM script_cards WHERE treatment_id='trt_smk1'").get().n;
      check("script card: each version gets one, read once per language, never asked again by itself",
        e1?.versions?.every((v) => v.card && ["running", "failed", "done"].includes(v.card.status)) && ["failed", "done"].includes(e2?.versions?.[0]?.card?.status) && n === 1,
        JSON.stringify({ c1: e1?.versions?.map((v) => v.card), c2: e2?.versions?.map((v) => v.card), n }));
    }
    { // videos (5.01–5.10): only an approved script; one waits in line per script; a test video buys nothing (Claude is off here,
      // so it stops and says why); end it, make it again; the film is checked and approved; the export makes the campaign Done
      const P = `/agency/campaigns/${made.id}`, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const until = async (f) => { let v; for (let i = 0; i < 60; i++) { v = await (await A("GET", P, null, cookie)).json(); if (f(v)) break; await sleep(250); } return v; };
      const noScript = await A("POST", `${P}/scripts/conv_nope/video`, { test: true }, cookie);
      const noCreator = await A("POST", `${P}/scripts/conv_smk/video`, { test: true }, cookie);
      { const { DatabaseSync } = await import("node:sqlite"); const d0 = new DatabaseSync(path.join(DATA, "nodd.db")); d0.prepare("INSERT INTO activation_talents(activation_id,talent_id,position) VALUES(?,?,0)").run(made.id, syn.id); d0.close(); }
      const go = await A("POST", `${P}/scripts/conv_smk/video`, { test: true }, cookie);
      const twice = await A("POST", `${P}/scripts/conv_smk/video`, { test: true }, cookie), tj = await twice.json();
      const v1 = await until((v) => v.videos?.[0]?.latest?.stop);
      const L1 = v1.videos[0].latest;
      const ended = await A("POST", `${P}/videos/${L1.id}/end`, {}, cookie);
      const endAgain = await A("POST", `${P}/videos/${L1.id}/end`, {}, cookie);
      await A("POST", `${P}/scripts/conv_smk/video`, { test: true }, cookie);
      const v2 = await until((v) => v.videos?.[0]?.latest?.id !== L1.id && v.videos[0].latest?.stop);
      const L2 = v2.videos[0].latest;
      const { DatabaseSync } = await import("node:sqlite");
      const vdb = new DatabaseSync(path.join(DATA, "nodd.db")), at = new Date().toISOString();
      const checks = { seconds: { got: 15.2 }, sound: { ok: true }, label: { first_frame: true }, required: [{ line: "3 lei", on_screen: 2 }], texts: [{ n: 1, inside_safe: true }], stills: [] };
      vdb.prepare("INSERT INTO exports(id,edit_id,version_id,activation_id,spec,labels,status,file,checks,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)").run("exp_aaaaaaaaaaaa", "edt_smk", "ver_smk", made.id, "{}", "[]", "done", "x.mp4", JSON.stringify(checks), at);
      const st = JSON.parse(vdb.prepare("SELECT state FROM producer_runs WHERE id=?").get(L2.id).state);
      vdb.prepare("UPDATE producer_runs SET status='done', phase='done', stop=NULL, state=? WHERE id=?").run(JSON.stringify({ ...st, edit: { export: "exp_aaaaaaaaaaaa" } }), L2.id);
      vdb.close();
      const v3 = await (await A("GET", P, null, cookie)).json();
      const det = await (await A("GET", `${P}/videos/${L2.id}`, null, cookie)).json();
      const wrongFilm = await A("POST", `${P}/videos/${L2.id}/approve`, { export_id: "exp_nope" }, cookie);
      await A("POST", `${P}/videos/${L2.id}/approve`, { export_id: "exp_aaaaaaaaaaaa" }, cookie);
      const v4 = await (await A("GET", P, null, cookie)).json();
      const none = await A("POST", `${P}/export`, { exports: [] }, cookie);
      const x = await (await A("POST", `${P}/export`, { exports: ["exp_aaaaaaaaaaaa"] }, cookie)).json();
      const v5 = await (await A("GET", P, null, cookie)).json();
      const other = await A("GET", `/agency/campaigns/${made.id}/videos/prod_nope`, null, cookie);
      const mk = await A("POST", `${P}/videos/${L2.id}/mark`, { mark: "star", line: "The silence before the line." }, cookie);
      const detM = await (await A("GET", `${P}/videos/${L2.id}`, null, cookie)).json();
      const shelfA = await (await A("GET", `${P}/shelf`, null, cookie)).json();
      check("the agency's video page: ★ with one line on the film, shown on the page and on the shelf; the critic's rounds and review are on it",
        mk.status === 200 && detM.critic?.mark?.mark === "star" && detM.critic.mark.line === "The silence before the line." && Array.isArray(detM.critic.rounds) && "review" in detM.critic
        && shelfA.starred?.[0]?.export_id === "exp_aaaaaaaaaaaa", JSON.stringify({ mk: mk.status, c: detM.critic, shelfA }).slice(0, 600));
      check("videos: only from an approved script, one at a time; a test video that stops says why, can be ended and made again; the film's checks, approval, then the export: Done, with its log",
        noScript.status === 404 && noCreator.status === 409 && go.status === 200 && twice.status === 409 && ["err.videoOpen", "err.videoWaiting"].includes(tj.key)
        && L1.test && L1.stop && v1.campaign.stage === "Videos" && v1.campaign.task?.k === "task.video"
        && ended.status === 200 && endAgain.status === 409 && L2.id !== L1.id && L2.n === 2
        && v3.videos[0].latest.film?.label && v3.videos[0].latest.film.required[0].on && v3.campaign.task?.k === "task.checkVideos" && det.versions.length === 2
        && wrongFilm.status === 409 && v4.videos[0].latest.approved && v4.campaign.stage === "Export" && v4.campaign.task?.k === "task.export"
        && none.status === 400 && x.done?.exports[0] === "exp_aaaaaaaaaaaa" && x.log.some((l) => l.k === "log.exported") && v5.campaign.stage === "Done" && v5.exported?.[0] === "exp_aaaaaaaaaaaa" && other.status === 404,
        JSON.stringify({ ns: noScript.status, go: go.status, tw: twice.status, tj, L1, st1: v1.campaign, en: ended.status, ea: endAgain.status, L2: L2 && { id: L2.id, n: L2.n }, v3: v3.videos?.[0]?.latest, t3: v3.campaign?.task, wf: wrongFilm.status, v4: v4.campaign, none: none.status, x, v5: v5.campaign }).slice(0, 3000));
    }
    { // 5.03–5.06 the video editor: a finished film opens on a timeline; a save is a new edit version; an export with a layer
      // drawn by the overlay page (headless Chromium) becomes the video's film; Nodd's proposal is asked once per film (fake here)
      const { DatabaseSync } = await import("node:sqlite");
      const edb = new DatabaseSync(path.join(DATA, "nodd.db")), at = new Date().toISOString(), erun = "prod_smkeditor1";
      edb.prepare("INSERT INTO producer_runs(id,activation_id,status,phase,options,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(erun, actId, "done", "done", "{}", JSON.stringify({ edit: { version: x1.version_id, export: x1.id } }), at, at);
      edb.close();
      const EP = `/agency/campaigns/${actId}/videos/${erun}/editor`;
      const ev = await (await A("GET", EP, null, cookie)).json();
      check("editor: the film opens with its pieces, its letters.py texts as layers (the corner one kept as it is), the AI label as the export draws it, its material",
        ev.film?.export === x1.id && ev.project?.items?.length === 2 && ev.project.editor.layers.length === 4 && ev.project.editor.layers.every((l) => l.kind === "text") && ev.project.fixed_texts.length === 1
        && /^data:image\/png;base64,/.test(ev.label) && ev.sources.some((x) => x.id === vid.id) && ev.fonts.includes("Source Sans 3") && ev.anims.includes("typewriter"),
        JSON.stringify({ f: ev.film, n: ev.project?.items?.length, l: ev.project?.editor?.layers?.length, fx: ev.project?.fixed_texts?.length, e: ev.error }).slice(0, 500));
      const layer = { id: "Lsmk1", kind: "text", track: 1, start: 0.5, end: 3, x: 50, y: 50, w: 70, rot: 0, opacity: 1, in: { kind: "pop", d: 0.3 }, out: { kind: "fade", d: 0.3 }, from: "you", note: null,
        text: { value: "ZMEU SMOKE", font: "Source Sans 3", size: 6, weight: 900, color: "#ffe000", stroke: null, strokeW: 0, shadow: false, bg: "#000000", bgOpacity: 1, align: "center", italic: false, upper: false, lineHeight: 1.1, spacing: 0 } };
      const spec = { size: ev.project.size, fps: ev.project.fps, items: ev.project.items, texts: ev.project.fixed_texts, music: null, music_in_film: false, treatment_id: ev.project.treatment_id,
        editor: { ...ev.project.editor, layers: [layer], audio: [], film: { gain: -2, muted: false } } };
      const saved = await (await A("PUT", EP, { spec }, cookie)).json();
      const bad = await A("PUT", EP, { spec: { ...spec, editor: { ...spec.editor, layers: [{ ...layer, kind: "html", text: undefined, html: { source: "<div onclick=\"x()\">hi</div><script>alert(1)</script>", params: {}, width: 400, height: 200, speed: 1, name: "bad" } }] } } }, cookie);
      check("editor: a save is a new edit version from the editor; an HTML layer with a script or an event attribute is refused",
        saved.version > 3 && /^ev_/.test(saved.version_id) && bad.status === 400, JSON.stringify({ saved, bad: bad.status }));
      const pj = await (await A("POST", `${EP}/propose`, { spec, auto: true }, cookie)).json();
      let pr; for (let i = 0; i < 80; i++) { await new Promise((res) => setTimeout(res, 250)); pr = await (await A("GET", `${EP}/jobs/${pj.id}`, null, cookie)).json(); if (["done", "failed"].includes(pr.status)) break; }
      const pj2 = await (await A("POST", `${EP}/propose`, { spec, auto: true }, cookie)).json();
      check("editor: Nodd proposes once per film when it opens (a made-up answer here: nothing is sent), its words are exactly the brief's required wording, never asked again by itself",
        pr.status === "done" && pr.result?.fake && pr.result.layers.some((l) => l.kind === "text") && pr.result.layers.filter((l) => l.kind === "text").every((l) => l.text.value === "Exact line.  Two spaces.") && pj2.id === pj.id, JSON.stringify({ pr, pj2: pj2.id }).slice(0, 600));
      const xr = await (await A("POST", `${EP}/export`, { spec }, cookie)).json();
      let xs; for (let i = 0; i < 480; i++) { await new Promise((res) => setTimeout(res, 500)); xs = await (await A("GET", `${EP}/exports/${xr.export}`, null, cookie)).json(); if (xs.status === "failed" || (xs.status === "done" && xs.applied)) break; }
      const xrow = new DatabaseSync(path.join(DATA, "nodd.db")).prepare("SELECT file FROM exports WHERE id=?").get(xr.export);
      const xf = xrow && path.join(DATA, "exports", xrow.file);
      const secs = xf ? Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", xf]).toString()) : 0;
      const decodes = xf ? (() => { try { execFileSync("ffmpeg", ["-v", "error", "-i", xf, "-f", "null", "-"]); return true; } catch { return false; } })() : false;
      // the overlay frame: at 1.5 s the yellow words on black sit across the middle of the picture; at 4 s they are gone
      const x1f = path.join(DATA, "exports", x1.file);
      const yellowAt = (t, f = xf) => { const raw = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", f, "-frames:v", "1", "-vf", "scale=72:128", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]); let n = 0;
        for (let i = 0; i < raw.length; i += 3) if (raw[i] > 200 && raw[i + 1] > 180 && raw[i + 2] < 90) n++; return n; };
      // against the film before the edit (its test picture has yellow of its own): many more yellow pixels while the layer shows, the same after
      const y15 = xf ? yellowAt(1.5) - yellowAt(1.5, x1f) : 0, y4 = xf ? Math.abs(yellowAt(4.2) - yellowAt(4.2, x1f)) : 0;
      const vpage = await (await A("GET", `/agency/campaigns/${actId}/videos/${erun}`, null, cookie)).json();
      const ev2 = await (await A("GET", EP, null, cookie)).json();
      check("editor: the export renders the layer into the film (it plays, its length is the film's, the overlay frame is there and leaves when the layer ends), checks it against the safe area, and becomes the video's film, back in the check",
        xs.status === "done" && xs.applied && decodes && Math.abs(secs - 4.75) < 0.1 && y15 > 200 && y4 < y15 / 10 && xs.checks.layers.length === 1 && xs.checks.layers[0].inside_safe === true && xs.checks.label
        && vpage.film?.id === xr.export && vpage.film.edited && !vpage.approved && ev2.versions.length === 2 && ev2.versions[1].by === "editor" && ev2.versions[1].current,
        JSON.stringify({ label: xs.checks?.label, edited: vpage.film?.edited, approved: vpage.approved, st: xs.status, err: xs.error, ap: xs.applied, decodes, secs, y15, y4, layers: xs.checks?.layers, film: vpage.film?.id, vers: ev2.versions }).slice(0, 900));
    }
    { // 4.03 / 5.01: progress estimated by the server from the steps and earlier runs; the live line as a code; money so far
      const { progressOf, liveCode } = await import(path.join(ROOT, "server/eta.js"));
      const p0 = progressOf([40, 30, 150], 1, 15, "2026-01-01T00:00:00Z"), p1 = progressOf([40, 30, 150], 2, 600, "2026-01-01T00:00:00Z", 2 / 3);
      const P = `/agency/campaigns/${made.id}`, cv = await (await A("GET", P, null, cookie)).json();
      const run = cv.videos?.[0]?.latest, det = run && await (await A("GET", `${P}/videos/${run.id}`, null, cookie)).json();
      check("progress: share done and time left from the step estimates (never 100 before the end, a step past its estimate isn't done); live lines become codes, unknown ones aren't shown; a video carries progress, live, pictures, shots and the money so far against the cap",
        p0.pct === Math.round((40 + 15) / 220 * 100) && p0.eta_s === 15 + 150 && p1.pct <= 99 && p1.eta_s >= 15
        && liveCode("the author is writing 2 of the 3 scripts")?.k === "live.writingN" && liveCode("listening to “hook” (on this machine)")?.v.shot === "hook" && liveCode("some tool log line") === null
        && "progress" in run && "live" in run && Array.isArray(det.pictures) && Array.isArray(det.shots) && typeof det.spent?.usd === "number" && "cap" in det.spent && "progress" in (cv.scripts || {}) && "liveCode" in (cv.scripts || {}),
        JSON.stringify({ p0, p1, run: run && { progress: run.progress, live: run.live }, spent: det?.spent, sc: cv.scripts && { progress: cv.scripts.progress, liveCode: cv.scripts.liveCode } }));
      check("the script card's consent pills come from the creator's records (an invented creator: none needed)", cv.creator?.consent?.synthetic === true, JSON.stringify(cv.creator));
    }
    { // the owner, 2026-12-13: "cap per film, editable per film". Each video has its own cap (default film.cap_usd = 15); a
      // purchase must fit it and the total limit (all films); the agency edits it (never below what the film spent or holds), logged
      const { DatabaseSync } = await import("node:sqlite");
      const P = `/agency/campaigns/${made.id}`, at = new Date().toISOString(), fdb = new DatabaseSync(path.join(DATA, "nodd.db"));
      const totalBefore = (await call("GET", "/api/clips")).body.cap;
      fdb.prepare("INSERT INTO films(id,activation_id,conversation_id,model,raw,shots,created_at) VALUES(?,?,?,?,?,?,?)").run("film_cap_smk", made.id, "conv_dir_cap_smk", omni.model, "x", "[]", at);
      fdb.prepare("INSERT INTO producer_runs(id,activation_id,status,phase,options,state,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run("prod_cap_smk", made.id, "paused", "price", JSON.stringify({ auto: true }), JSON.stringify({ film_id: "film_cap_smk", director_conv: "conv_dir_cap_smk", treatment_conv: "conv_cap_smk" }), at, at);
      const dflt = fdb.prepare("SELECT value FROM settings WHERE key='film.cap_usd'").get()?.value;
      await call("PUT", "/api/clips/cap", { usd: 100 });
      const card = (await call("POST", "/api/clips/cards", { ...omni, prompt: "A film's shot." })).body;
      fdb.prepare("UPDATE clips SET film_id='film_cap_smk' WHERE id=?").run(card.id);
      const d0 = await (await A("GET", `${P}/videos/prod_cap_smk`, null, cookie)).json();
      const low = Math.floor(card.max_usd * 50) / 100; // half the card's maximum: the film's cap is too low, the total has room
      const setLow = await A("PUT", `${P}/videos/prod_cap_smk/cap`, { usd: low }, cookie);
      const cardView = (await call("GET", "/api/clips")).body.real.find((x) => x.id === card.id);
      const overFilm = await call("POST", `/api/clips/${card.id}/approve`, { code: card.approval_code });
      check("a film without a cap of its own gets the default (film.cap_usd, made with 15); a purchase over the film's cap stops even when the total has room, and says it is the film's cap",
        dflt === "15" && d0.spent?.film?.cap === 15 && d0.spent.film.spent === 0 && d0.spent.total?.cap === 100 && setLow.status === 200
        && cardView.cap?.over === true && cardView.cap.limit === "film" && overFilm.status === 409 && /over this film's cap/.test(overFilm.body.error) && /Nothing was sent/.test(overFilm.body.error),
        JSON.stringify({ dflt, d0: d0.spent, setLow: setLow.status, cv: cardView.cap, overFilm: overFilm.body }).slice(0, 800));
      const bad = await Promise.all([0, -3, 201, "abc", null].map(async (usd) => { const r = await A("PUT", `${P}/videos/prod_cap_smk/cap`, { usd }, cookie); return [r.status, (await r.json()).key]; }));
      const raise = await A("PUT", `${P}/videos/prod_cap_smk/cap`, { usd: Math.ceil(card.max_usd * 120) / 100 }, cookie);
      const bought = await call("POST", `/api/clips/${card.id}/approve`, { code: card.approval_code });
      const below = await A("PUT", `${P}/videos/prod_cap_smk/cap`, { usd: 0.01 }, cookie), belowJ = await below.json();
      const d1 = await (await A("GET", `${P}/videos/prod_cap_smk`, null, cookie)).json();
      check("editing a film's cap: a positive amount up to $200 (the error says so), never below what the film already spent or holds; raising it lets the purchase through",
        bad.every(([st, k]) => st === 400 && k === "err.filmCapRange") && raise.status === 200 && bought.status === 200
        && below.status === 409 && belowJ.key === "err.filmCapBelow" && d1.spent.film.spent > 0 && d1.spent.film.spent <= card.max_usd + 0.006, JSON.stringify({ bad, raise: raise.status, bought: bought.body, belowJ, d1: d1.spent }).slice(0, 800));
      // the total still stops: the film has room, the total (all films) hasn't
      const card2 = (await call("POST", "/api/clips/cards", { ...omni, prompt: "A film's second shot." })).body;
      fdb.prepare("UPDATE clips SET film_id='film_cap_smk' WHERE id=?").run(card2.id);
      await A("PUT", `${P}/videos/prod_cap_smk/cap`, { usd: 150 }, cookie);
      const used = (await call("GET", "/api/clips")).body.committed;
      await call("PUT", "/api/clips/cap", { usd: Math.floor((used + card2.max_usd / 2) * 100) / 100 });
      const overTotal = await call("POST", `/api/clips/${card2.id}/approve`, { code: card2.approval_code });
      check("the total limit (all films) still stops a film's purchase when the film's cap has room, and the message names the total",
        overTotal.status === 409 && /over the total limit \(all films\)/.test(overTotal.body.error) && !/film's cap/.test(overTotal.body.error), JSON.stringify(overTotal.body));
      const steps = fdb.prepare("SELECT * FROM producer_steps WHERE run_id='prod_cap_smk' AND step='cap' ORDER BY at, rowid").all().map((x) => JSON.parse(x.detail));
      check("every change of a film's cap is in its log: who, from, to, when (refused changes aren't)",
        steps.length === 3 && steps.every((x) => x.by === "as@smoke.test" && x.at) && steps[0].from === 15 && steps[0].to === low && steps[1].from === low && steps[2].to === 150, JSON.stringify(steps));
      // a stop at a limit says which one; "Try again" stays the only way on
      const failAt = (why) => { fdb.prepare("INSERT INTO producer_steps(id,run_id,at,step,action,why) VALUES(?,?,?,?,?,?)").run(`pst_cap_${Math.random().toString(16).slice(2, 10)}`, "prod_cap_smk", new Date().toISOString(), "price", "failed", why); fdb.prepare("UPDATE producer_runs SET status='failed' WHERE id='prod_cap_smk'").run(); };
      failAt(`This film's video would go over this film's cap: $0.00 already spent or held for this film + at most $16.00 = $16.00, the film's cap $15.00. Nothing was bought.`);
      const sF = (await (await A("GET", `${P}/videos/prod_cap_smk`, null, cookie)).json()).stop;
      failAt(`This card would go over the total limit (all films): $29.00 already spent or held + at most $5.72 = $34.72, total limit $30.00. Nothing was sent.`);
      const sT = (await (await A("GET", `${P}/videos/prod_cap_smk`, null, cookie)).json()).stop;
      const preBad = await A("PUT", `${P}/scripts/conv_smk/video/cap`, { usd: 0 }, cookie);
      const pre = await A("PUT", `${P}/scripts/conv_smk/video/cap`, { usd: 22 }, cookie);
      const row = (await (await A("GET", P, null, cookie)).json()).videos.find((v) => v.conversation === "conv_smk");
      check("a stop at a limit says which (this film's cap, or the total), and can be tried again; a script's cap can be set before its video starts",
        sF?.k === "v.fail.filmCap" && sF.retry && sT?.k === "v.fail.totalCap" && sT.retry && preBad.status === 400 && pre.status === 200 && row?.filmCap === 22, JSON.stringify({ sF, sT, row: row && { filmCap: row.filmCap } }));
      fdb.prepare("UPDATE producer_runs SET status='ended' WHERE id='prod_cap_smk'").run();
      fdb.close();
      await call("PUT", "/api/clips/cap", { usd: totalBefore });
    }
    { // 2.04: a handle and a name are needed; a handle the TikTok package doesn't have gets a quote (no error, nothing made or
      // bought); the click on "Read from TikTok · at most $5" makes the creator and runs the pipeline once (here the fake one,
      // which buys nothing): the held maximum is replaced by the pipeline's own costs, and the profile is read from the package
      const pk = await (await A("GET", "/agency/roster/package", null, cookie)).json();
      { // the demo: no handle → no scraping; a made-up TikTok profile is written (here Claude is off, so the job fails plainly), the creator is made
        const mk = await A("POST", "/agency/roster/add", { handle: "", name: "Demo Person", email: "demo@person.test" }, cookie), mj = await mk.json();
        const { DatabaseSync } = await import("node:sqlite"), mdb = new DatabaseSync(path.join(DATA, "nodd.db"));
        const mjob = mdb.prepare("SELECT kind FROM jobs WHERE talent_id=?").get(mj.id); mdb.close();
        check("add a creator with no TikTok handle: no scraping, the creator is made and a made-up profile is asked for (mock_tiktok)", mk.status === 200 && !!mj.id && mjob?.kind === "mock_tiktok", JSON.stringify({ mj, mjob }));
      }
      const noHandle = await A("POST", "/agency/roster/add", { handle: "bad handle!", name: "X" }, cookie);
      const noName = await A("POST", "/agency/roster/add", { handle: "someone", name: "" }, cookie);
      const q = await A("POST", "/agency/roster/add", { handle: "@Some.One", name: "Some One", email: "some@one.test" }, cookie), qj = await q.json();
      const rosterAfterQuote = await (await A("GET", "/agency/roster", null, cookie)).json();
      const wrongMax = await A("POST", "/agency/roster/add", { handle: "some.one", name: "Some One", buy: true, max: 1 }, cookie);
      check("add a creator: not in the TikTok package means a quote (about $1.20–2.00, 20–60 min, at most $5), not an error; nothing is made until the click, and only at the quoted maximum",
        pk.ready === true && pk.creators.length === 0 && noHandle.status === 400 && noName.status === 400
        && q.status === 200 && qj.id === null && qj.quote?.handle === "Some.One" && qj.quote.max === 5 && qj.quote.low === 1.2 && qj.quote.high === 2 && qj.quote.ready === true
        && !rosterAfterQuote.creators.some((c) => c.name === "Some One") && wrongMax.status === 409 && (await wrongMax.json()).key === "err.quoteChanged", JSON.stringify({ pk, qj }));
      const bought = await (await A("POST", "/agency/roster/add", { handle: "some.one", name: "Some One", email: "some@one.test", buy: true, max: qj.quote.max }, cookie)).json();
      const again = await A("POST", "/agency/roster/add", { handle: "some.one", name: "Some One 2", buy: true, max: 5 }, cookie);
      let rd; for (let i = 0; i < 100; i++) { rd = await (await A("GET", `/agency/roster/${bought.id}/reading`, null, cookie)).json(); if (["done", "failed"].includes(rd.job?.status)) break; await new Promise((r) => setTimeout(r, 100)); }
      const page = await (await A("GET", `/agency/roster/${bought.id}`, null, cookie)).json();
      const { DatabaseSync } = await import("node:sqlite");
      const ndb = new DatabaseSync(path.join(DATA, "nodd.db"), { readOnly: true });
      const led = ndb.prepare("SELECT usd, note FROM costs WHERE provider='creatorintel' AND talent_id=?").all(bought.id);
      const keys = (rd.job?.steps || []).map((x) => x.k);
      // Claude is off in the smoke test, so the reading stops at the style rows, after the profile was read
      check("…the click makes the creator and reads them from TikTok once (scrape, n of m clips, profile, spend shown), the ledger holds the pipeline's own $1.11, the profile is kept; a second click is refused",
        !!bought.id && !!bought.job && again.status === 409 && rd.job?.status === "failed" && /Claude calls are off/.test(rd.job.error || "")
        && ["add.pRead", "add.found", "add.watched"].every((k) => keys.includes(k)) && rd.pipeline?.status === "done" && rd.pipeline.usd === 1.11 && rd.pipeline.max === 5
        && led.length === 1 && led[0].usd === 1.11 && /test run: nothing was bought/.test(led[0].note || "")
        && page.tiktokProfile?.clips === 5 && page.followers === 1200 && page.reading === null, JSON.stringify({ bought, rd, led, tp: page.tiktokProfile }));
      const fq = await (await A("POST", "/agency/roster/add", { handle: "fake_fail1", name: "Fail Case", buy: true, max: 5 }, cookie)).json();
      let fr; for (let i = 0; i < 100; i++) { fr = await (await A("GET", `/agency/roster/${fq.id}/reading`, null, cookie)).json(); if (["done", "failed"].includes(fr.job?.status)) break; await new Promise((r) => setTimeout(r, 100)); }
      const fled = ndb.prepare("SELECT usd FROM costs WHERE provider='creatorintel' AND talent_id=?").all(fq.id);
      const fpage = await (await A("GET", `/agency/roster/${fq.id}`, null, cookie)).json();
      check("…a reading that ends unclearly fails plainly, is counted at its maximum ($5), keeps its steps, and the creator stays on the roster without a profile",
        fr.job?.status === "failed" && /counted as \$5\.00 spent/.test(fr.job.error || "") && fr.pipeline?.status === "unclear" && fr.pipeline.usd === 5
        && fled.length === 1 && fled[0].usd === 5 && (fr.job.steps || []).some((x) => x.k === "add.pAnalyse") && fpage.id === fq.id && fpage.tiktokProfile === null, JSON.stringify({ fr, fled }));
      ndb.close();
    }
    { // the roster (2.01–2.03) and checking the style profile: a change is a new line, the old one kept as removed
      const R = await (await A("GET", "/agency/roster", null, cookie)).json();
      const c = R.creators?.[0];
      const v0 = c && await (await A("GET", `/agency/roster/${c.id}`, null, cookie)).json();
      const added = await (await A("POST", `/agency/roster/${c.id}/style`, { section: "tone", text: "Calm, dry" }, cookie)).json();
      const line = added.style.find((x) => x.key === "tone").lines.find((l) => l.text === "Calm, dry");
      const changed = await (await A("PUT", `/agency/roster/${c.id}/style/${line.id}`, { text: "Calm, very dry" }, cookie)).json();
      const nl = changed.style.find((x) => x.key === "tone").lines.find((l) => l.text === "Calm, very dry");
      const { DatabaseSync } = await import("node:sqlite");
      const old = new DatabaseSync(path.join(DATA, "nodd.db")).prepare("SELECT deleted_at FROM dna WHERE id=?").get(line.id);
      const gone = await (await A("DELETE", `/agency/roster/${c.id}/style/${nl.id}`, null, cookie)).json();
      const empty = await A("POST", `/agency/roster/${c.id}/style`, { section: "tone", text: " " }, cookie);
      const nope = await A("GET", "/agency/roster/tal_nope", null, cookie);
      check("roster: creators with Ready or not; a creator's page has the six rows; a line added, changed (a new line, the old kept) and removed; empty lines and unknown creators refused",
        R.creators.length >= 1 && typeof c.ready === "boolean" && v0.style.map((x) => x.key).join() === "hooks,formats,tone,pacing,phrases,likes" && v0.setup.length === 4
        && line && !line.proposed && nl && nl.id !== line.id && !!old?.deleted_at && !gone.style.find((x) => x.key === "tone").lines.some((l) => l.id === nl.id)
        && empty.status === 400 && nope.status === 404, JSON.stringify({ c, keys: v0?.style?.map((x) => x.key) }));
    }
    { // the language: kept per user; errors come as a key the app puts into words
      const bad = await A("PUT", "/agency/me", { lang: "fr" }, cookie), badJ = await bad.json();
      const ok = await A("PUT", "/agency/me", { lang: "ro" }, cookie), me = await (await A("GET", "/agency/me", null, cookie)).json();
      const gone = await (await A("GET", "/agency/campaigns/act_nope", null, cookie)).json();
      check("language: Romanian is kept for this user; another language is refused with its key; errors carry a key",
        bad.status === 400 && badJ.key === "err.lang" && ok.status === 200 && me.lang === "ro" && gone.key === "err.noCampaign", JSON.stringify({ badJ, me, gone }));
    }
    { // the emails: the design system's frame, the logo inside the email, the words in the page's language
      const { codeEmail } = await import("../server/mail.js");
      const en = codeEmail({ to: "a@b.ro", code: "123456", lang: "en" }), ro = codeEmail({ to: "a@b.ro", code: "123456", lang: "ro" }), xx = codeEmail({ to: "<x>", code: "1", lang: "fr" });
      check("sign-in email: the code, in English or Romanian, with the logo inside it; anything else falls back to English and is escaped",
        en.subject.includes("123456") && en.html.includes("cid:nodd-logo") && en.html.includes(">123456<") && /Your sign-in code/.test(en.html)
        && /Codul tău de intrare/.test(ro.html) && ro.text.includes("123456") && xx.html.includes("&lt;x&gt;") && /lang="en"/.test(xx.html), en.subject);
    }
    { // files from outside (tunnel headers) need the agency's session; local requests (jobs, tests) don't
      const out = await fetch(`${B}/media/img_000000000000`, { headers: { "cf-ray": "smoke" } });
      const signed = await fetch(`${B}/media/img_000000000000`, { headers: { "cf-ray": "smoke", cookie } });
      const local = await fetch(`${B}/exports/exp_000000000000`);
      check("pictures and films from outside need the session; from this machine they don't", out.status === 401 && signed.status === 404 && local.status === 404, `${out.status} ${signed.status} ${local.status}`);
    }
    { // the creator app (/c, /api/creator): her code only to a roster email, her own data only, never the agency's API
      const { db: tdb, insert: tin, now: tnow } = await import(path.join(ROOT, "server/db.js"));
      const mk = (name, email) => tin("talents", { id: `tal_c${Math.random().toString(16).slice(2, 12)}`, name, origin: "real", kind: "creator", email, created_at: tnow(), updated_at: tnow() });
      const ca = mk("Ana Creator", "ana@creator.test"), cb = mk("Bea Creator", "bea@creator.test");
      const imgB = tin("images", { id: "img_" + "b".repeat(12), talent_id: cb.id, sha256: "0", file: "x.png", mime: "image/png", source: "upload", created_at: tnow() });
      tdb.prepare("UPDATE talents SET profile_image_id=? WHERE id=?").run(imgB.id, cb.id);
      const C = (m, p, body, cookie) => A(m, `/creator${p}`, body, cookie);
      const unknown = await C("POST", "/sign-in/code", { email: "nobody@creator.test" });
      const okA = await C("POST", "/sign-in/code", { email: "ana@creator.test" });
      const tooSoon = await C("POST", "/sign-in/code", { email: "ana@creator.test" });
      const direct = await A("POST", "/auth/email-otp/send-verification-otp", { email: "nobody@creator.test", type: "sign-in" });
      await C("POST", "/sign-in/code", { email: "bea@creator.test" });
      await new Promise((res) => setTimeout(res, 300));
      const codeOf = (e) => [...srvOut.matchAll(new RegExp(`code for ${e.replace(".", "\\.")}: (\\d{6})`, "g"))].at(-1)?.[1];
      const signIn = async (e) => { const r = await A("POST", "/auth/sign-in/email-otp", { email: e, otp: codeOf(e) }); return (r.headers.getSetCookie?.() || []).map((c) => c.split(";")[0]).join("; "); };
      const cA = await signIn("ana@creator.test"), cB = await signIn("bea@creator.test");
      // her phone turns notifications on (fake push service); Bea too; the body can't say whose it is
      const subA = await C("POST", "/push/subscribe", { ...fakeSub("ana"), talent_id: cb.id, user_id: cb.id }, cA);
      const subB = await C("POST", "/push/subscribe", fakeSub("bea"), cB);
      const meA = await (await C("GET", "/me", null, cA)).json();
      check("creator sign-in: a code only for an email on the roster (C1.07 otherwise), once a minute; she signs in and is herself",
        unknown.status === 404 && (await unknown.json()).key === "c.err.notFound" && okA.status === 200 && tooSoon.status === 429 && !/code for nobody@creator/.test(srvOut) && direct.status < 500
        && meA.id === ca.id && meA.email === "ana@creator.test" && !!cA && !!cB, JSON.stringify(meA));
      const agencyAsCreator = await A("GET", "/agency/campaigns", null, cA), filesAsCreator = await fetch(`${B}/media/img_000000000000`, { headers: { "cf-ray": "smoke", cookie: cA } });
      const noSession = await C("GET", "/approvals");
      check("a creator's session never opens the agency's API or its files; the creator API needs her session",
        agencyAsCreator.status === 401 && filesAsCreator.status === 401 && noSession.status === 401, `${agencyAsCreator.status} ${filesAsCreator.status} ${noSession.status}`);

      // 2.07 the invite to join: built and "sent" (NODD_NO_EMAIL: written to .cache/mail, never emailed), then the landing
      const inv = await (await A("GET", `/agency/roster/${ca.id}/invite`, null, cookie)).json();
      const send1 = await A("POST", `/agency/roster/${ca.id}/invite/send`, {}, cookie), send2 = await A("POST", `/agency/roster/${ca.id}/invite/send`, {}, cookie);
      const remind = await A("POST", `/agency/roster/${ca.id}/invite/remind`, {}, cookie);
      const land = await (await C("GET", `/invite/${inv.invite.code}`)).json(), bad = await C("GET", "/invite/nobody-zzzzzzzz");
      await new Promise((res) => setTimeout(res, 300));
      check("2.07 / C1.01: the invite has her personal link and the design's words; sent once (not emailed in test mode), reminded at most daily; the landing names her",
        /\/c\/i\/ana-[a-z2-9]{8}$/.test(inv.invite.link) && /invited you to Nodd|te-a invitat în Nodd/.test(inv.preview.subject) && inv.preview.html.includes(inv.invite.link)
        && send1.status === 200 && send2.status === 409 && remind.status === 429 && /creator invite for ana@creator\.test not sent/.test(srvOut)
        && land.name === "Ana" && land.email === "ana@creator.test" && bad.status === 404, JSON.stringify({ inv: inv.invite, s1: send1.status, s2: send2.status, r: remind.status, land, subj: inv.preview.subject, html: inv.preview.html.includes(inv.invite.link), log: /creator invite for ana@creator\.test not sent/.test(srvOut) }));

      // C1.08 consent, held: a record in her vault with no provider (the screen names none)
      const con = await (await C("POST", "/consent", {}, cA)).json();
      const tA = (await call("GET", `/api/talents/${ca.id}`)).body;
      const meA2 = await (await C("GET", "/me", null, cA)).json();
      check("C1.08: holding records consent with the date, method 'hold' and the default providers plus ElevenLabs (named on the screen); C3.07 shows it; the next step is her photos",
        con.ok && tA.consents?.length === 1 && tA.consents[0].providers.join() === "anthropic,openai,higgsfield,elevenlabs" && tA.consents[0].method === "hold" && !!meA2.consent && meA2.step === "photos"
        && /Higgsfield and ElevenLabs/.test(tA.consents[0].purpose)
        && (await (await C("GET", "/consent", null, cA)).json()).consent?.promises?.length === 4, JSON.stringify(tA.consents));

      // C3.08 rules: her switch is a banned topic the matching reads; Bea doesn't see Ana's
      const r1 = await (await C("PUT", "/rules/category", { key: "Alcohol", refused: true }, cA)).json();
      const rB = await (await C("GET", "/rules", null, cB)).json();
      const lim = await C("PUT", "/rules/limit", { limit: 0 }, cA);
      check("C3.08: a refused category is her banned topic at once; another creator's rules are her own; a wrong limit is refused",
        r1.categories.find((c) => c.key === "Alcohol").refused && (await call("GET", `/api/talents/${ca.id}`)).body.banned.some((b) => b.text === "Alcohol" && b.kind === "topic")
        && !rB.categories.find((c) => c.key === "Alcohol").refused && lim.status === 400);

      // scripts sent to her (4.08), her request (C2.05), a revised version (4.12), her approval starts the video (within the cap)
      const t0 = tnow();
      const brand = tin("brands", { id: "brand_csmoke", name: "Smokebrand", created_at: t0, updated_at: t0 });
      const act = tin("activations", { id: "act_csmoke1", brand_id: brand.id, title: "Spring", due: "2099-01-10", created_at: t0, updated_at: t0 });
      tin("activation_talents", { activation_id: act.id, talent_id: ca.id, position: 0 });
      const conv = tin("conversations", { id: "conv_csmoke1", activation_id: act.id, kind: "treatment", status: "done", created_at: t0, updated_at: t0 });
      tin("script_runs", { id: "srun_csmoke", activation_id: act.id, status: "ready", state: JSON.stringify({ picks: [{ conversation: conv.id, idea: null }] }), created_at: t0, updated_at: t0 });
      const tr1 = tin("treatments", { id: "trt_csmoke1", activation_id: act.id, version: 1, text: "**Script one**\n\nHello there.", source: "author", conversation_id: conv.id, created_at: t0 });
      const notYet = await A("POST", `/agency/campaigns/${act.id}/scripts/send`, {}, cookie);
      tin("script_answers", { id: "ans_csmoke1", activation_id: act.id, conversation_id: conv.id, treatment_id: tr1.id, created_at: tnow() });
      const sent = await (await A("POST", `/agency/campaigns/${act.id}/scripts/send`, {}, cookie)).json();
      const qA = await (await C("GET", "/approvals", null, cA)).json(), qB = await (await C("GET", "/approvals", null, cB)).json();
      const peek = await C("GET", `/approvals/scr_${act.id}`, null, cB), item = await (await C("GET", `/approvals/scr_${act.id}`, null, cA)).json();
      check("4.08 → C2.01 / C2.04: the agency-approved scripts go to her in one request; only she sees them, as one item",
        notYet.status === 409 && sent.sent === 1 && qA.items.length === 1 && qA.items[0].id === `scr_${act.id}` && qA.items[0].n === 1 && qB.items.length === 0 && peek.status === 404
        && item.scripts[0].text.includes("Hello there.") && item.scripts[0].n === 1, JSON.stringify({ sent, qA, item }).slice(0, 500));
      // live updates (server/live.js): streams open before her answer; the agency hears it, she hears her own, Bea hears nothing of Ana's
      const sse = async (p, ck) => {
        const ac = new AbortController(), r = await fetch(B + p, { headers: ck ? { cookie: ck } : {}, signal: ac.signal });
        const s = { status: r.status, type: r.headers.get("content-type") || "", cache: r.headers.get("cache-control") || "", events: [], pings: 0, hello: false, close: () => ac.abort() };
        if (r.ok) (async () => { let buf = ""; const dec = new TextDecoder(); try { for await (const c of r.body) { buf += dec.decode(c, { stream: true }); let i;
          while ((i = buf.indexOf("\n\n")) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2);
            if (block.startsWith(": ping")) s.pings++; if (block.includes("event: hello")) s.hello = true;
            const d = block.split("\n").find((l) => l.startsWith("data: ")); if (d && !block.includes("event:")) s.events.push(...JSON.parse(d.slice(6)).map((e) => ({ ...e, at: Date.now() }))); } } } catch { /* closed */ } })();
        else await r.body?.cancel();
        return s;
      };
      const until = async (f, ms) => { const end = Date.now() + ms; while (Date.now() < end && !f()) await new Promise((res) => setTimeout(res, 50)); return f(); };
      const sAg = await sse("/api/events", cookie), sA = await sse("/api/creator/events", cA), sB = await sse("/api/creator/events", cB);
      const noAuth = await sse("/api/events"), noAuthC = await sse("/api/creator/events"), creatorAsAgency = await sse("/api/events", cA);
      noAuth.close(); noAuthC.close(); creatorAsAgency.close();
      check("live: an unsigned request (agency or creator stream) is refused, and a creator's session doesn't open the agency's stream",
        noAuth.status === 401 && noAuthC.status === 401 && creatorAsAgency.status === 401 && sAg.status === 200 && sA.status === 200 && sB.status === 200, `${noAuth.status} ${noAuthC.status} ${creatorAsAgency.status}`);
      await until(() => sAg.hello && sA.hello && sB.hello, 2000);
      check("live: streams are text/event-stream, not cached, and say hello", /text\/event-stream/.test(sAg.type) && /no-cache/.test(sAg.cache) && sAg.hello && sA.hello && sB.hello);
      const ch0 = await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr1.id, answer: "changes" }, cA);
      const ch = await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr1.id, answer: "changes", reasons: ["salesy", "nonsense"], note: "Slower." }, cA);
      const twice = await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr1.id, answer: "approve" }, cA);
      const answeredAt = Date.now();
      const heard = await until(() => sAg.events.some((e) => e.t === "campaign" && e.id === act.id), 2000);
      const lag = heard ? sAg.events.find((e) => e.t === "campaign" && e.id === act.id).at - answeredAt : null;
      await until(() => sA.events.some((e) => e.t === "campaign" && e.id === act.id), 1000);
      check("live: her answer reaches the agency's stream as a campaign event within 2 s (and her own stream)",
        heard && sA.events.some((e) => e.t === "campaign" && e.id === act.id) && sAg.events.some((e) => e.t === "talent" && e.id === ca.id), JSON.stringify({ lag, ag: sAg.events.slice(-6), a: sA.events.slice(-4) }));
      await until(() => sB.pings > 0 && sAg.pings > 0, 4000);
      check("live: another creator's stream hears nothing of hers (campaign, talent, jobs, runs)",
        !sB.events.some((e) => e.id === act.id || e.activation === act.id || e.id === ca.id || e.talent === ca.id), JSON.stringify(sB.events));
      check("live: a heartbeat (comment) arrives on the streams", sB.pings > 0 && sAg.pings > 0 && sA.pings > 0, `${sAg.pings} ${sA.pings} ${sB.pings}`);
      sAg.close(); sA.close(); sB.close();
      const st = await (await A("GET", `/agency/campaigns/${act.id}/creator`, null, cookie)).json();
      const row = (await (await A("GET", "/agency/campaigns", null, cookie)).json()).campaigns.find((c) => c.id === act.id);
      check("C2.05 → 4.10: her request (reasons from the fixed list, her note) reaches the agency, and Review gets the task; she can't answer the same version twice",
        ch0.status === 400 && ch.status === 200 && twice.status === 409 && st.scripts[0].answer.answer === "changes" && JSON.stringify(st.scripts[0].answer.reasons) === '["salesy"]'
        && st.scripts[0].answer.note === "Slower." && row.task?.k === "task.herScript" && row.task.v.key === "A", JSON.stringify({ st, row }).slice(0, 600));
      const tr2 = tin("treatments", { id: "trt_csmoke2", activation_id: act.id, version: 2, text: "**Script one**\n\nHello, slower.", source: "author", conversation_id: conv.id, created_at: tnow() });
      const sent2 = await A("POST", `/agency/campaigns/${act.id}/scripts/${conv.id}/send`, { treatment_id: tr2.id }, cookie);
      const item2 = await (await C("GET", `/approvals/scr_${act.id}`, null, cA)).json();
      const stale = await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr1.id, answer: "approve" }, cA);
      const preCap = await A("PUT", `/agency/campaigns/${act.id}/scripts/${conv.id}/video/cap`, { usd: 9.5 }, cookie); // the agency sets this video's cap before she approves
      const ok2 = await (await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr2.id, answer: "approve" }, cA)).json();
      const vr = tdb.prepare("SELECT * FROM video_requests WHERE activation_id=?").all(act.id);
      let capRun = null; for (let i = 0; i < 40 && !capRun; i++) { const q = tdb.prepare("SELECT run_id FROM video_requests WHERE activation_id=?").get(act.id); capRun = q?.run_id ? tdb.prepare("SELECT * FROM run_caps WHERE run_id=?").get(q.run_id) : null; if (!capRun) await new Promise((res) => setTimeout(res, 100)); }
      const capWhy = capRun && tdb.prepare("SELECT why FROM producer_steps WHERE run_id=? AND step='start'").get(capRun.run_id)?.why;
      check("the cap the agency set on a script before the creator approved it is that video's cap when her approval makes it",
        preCap.status === 200 && capRun?.cap_usd === 9.5 && /this film's cap \(\$9\.50\)/.test(capWhy || ""), JSON.stringify({ pre: preCap.status, capRun, capWhy }));
      const ans = tdb.prepare("SELECT * FROM script_answers WHERE conversation_id=? ORDER BY created_at DESC").get(conv.id);
      check("4.12 → C2.06 → its video: a revised version goes back (the agency's approval with it), shown as revised; her approval of it starts the video by the agency's own path",
        sent2.status === 200 && ans.treatment_id === tr2.id && item2.scripts[0].revised && item2.scripts[0].n === 2 && stale.status === 409 && ok2.video?.started === true
        && vr.length === 1 && vr[0].by === "creator" && vr[0].treatment_id === tr2.id && vr[0].test === 0, JSON.stringify({ ok2, vr }).slice(0, 500));

      // the campaign invite (C2.02 / C2.03, 4.01 / 4.02): only the invited creator answers; declining needs a reason and goes back to the agency
      const act2 = tin("activations", { id: "act_csmoke2", brand_id: brand.id, title: "Summer", due: "2099-02-01", created_at: tnow(), updated_at: tnow() });
      const kinv = tin("campaign_invites", { id: "kinv_csmoke", activation_id: act2.id, talent_id: cb.id, status: "waiting", created_at: tnow(), reminders: "[]" });
      const seeB = (await (await C("GET", "/approvals", null, cB)).json()).items.find((i) => i.kind === "invite");
      const notHers = await C("POST", `/approvals/inv_${kinv.id}/accept`, {}, cA);
      const noWhy = await C("POST", `/approvals/inv_${kinv.id}/decline`, { reasons: [] }, cB);
      const waitingRow = (await (await A("GET", "/agency/campaigns", null, cookie)).json()).campaigns.find((c) => c.id === act2.id);
      const dec = await C("POST", `/approvals/inv_${kinv.id}/decline`, { reasons: ["no_time"], note: "Busy." }, cB);
      const mv = await (await A("GET", `/agency/campaigns/${act2.id}/match`, null, cookie)).json();
      check("C2.02 / C2.03 → 4.01 / 4.02: the invite is only hers; the list shows it waiting; her decline (with reasons) shows on the match page and she is left out",
        seeB?.id === `inv_${kinv.id}` && notHers.status === 409 && noWhy.status === 400 && waitingRow.status === "waiting" && waitingRow.detail.k === "st.inviteWaiting"
        && dec.status === 200 && mv.invite?.status === "declined" && JSON.stringify(mv.invite.reasons) === '["no_time"]' && mv.declined.includes(cb.id), JSON.stringify({ seeB, waitingRow, mv: mv.invite }));
      const act3 = tin("activations", { id: "act_csmoke3", brand_id: brand.id, created_at: tnow(), updated_at: tnow() });
      const kinv3 = tin("campaign_invites", { id: "kinv_csmoke3", activation_id: act3.id, talent_id: cb.id, status: "waiting", created_at: tnow(), reminders: "[]" });
      const acc = await C("POST", `/approvals/inv_${kinv3.id}/accept`, {}, cB);
      check("C2.02 Accept: she becomes the campaign's creator", acc.status === 200 && !!tdb.prepare("SELECT 1 FROM activation_talents WHERE activation_id=? AND talent_id=?").get(act3.id, cb.id));

      // C1.09–C1.16: her photos and her 2-minute recording, then "Make my twin": the twin and the voice start by themselves
      const cc = mk("Cora Creator", "cora@creator.test");
      await C("POST", "/sign-in/code", { email: "cora@creator.test" });
      await new Promise((res) => setTimeout(res, 300));
      const cC = await signIn("cora@creator.test");
      await C("POST", "/push/subscribe", fakeSub("cora"), cC);
      const raw = (pth, buf, cookie, type = "application/octet-stream") => fetch(`${B}/api/creator${pth}`, { method: "POST", headers: { "content-type": type, origin: B, ...(cookie ? { cookie } : {}) }, body: buf });
      const before = await raw("/setup/photo?slot=face_front", png, cC);
      await C("POST", "/consent", {}, cC);
      const upF = await (await raw("/setup/photo?slot=face_front", png, cC)).json();
      const herImg = tdb.prepare("SELECT * FROM images WHERE id=?").get(upF.face.front.image);
      const seeOwn = await C("GET", `/media/${herImg.id}`, null, cC), seeOther = await C("GET", `/media/${herImg.id}`, null, cB);
      check("C1.09: before consent no photo is taken; her photo lands as her own talent's picture (source 'upload', her profile photo), and only she can open it in the app",
        before.status === 403 && herImg.talent_id === cc.id && herImg.source === "upload" && seeOwn.status === 200 && seeOther.status === 404
        && tdb.prepare("SELECT profile_image_id p, rights_held r FROM talents WHERE id=?").get(cc.id).p === herImg.id && tdb.prepare("SELECT COUNT(*) n FROM images WHERE talent_id IN (?,?) AND id=?").get(ca.id, cb.id, herImg.id).n === 0,
        JSON.stringify({ b: before.status, own: seeOwn.status, other: seeOther.status }));
      await raw("/setup/photo?slot=face_left", png, cC); await raw("/setup/photo?slot=face_right", png, cC);
      const lk = await (await raw("/setup/photo?slot=look&name=White%20tee", png, cC)).json();
      const early = await C("POST", "/setup/done", {}, cC);
      const audio = (secs, file) => { const f = path.join(DATA, file); execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=220:duration=${secs}`, "-c:a", "aac", "-f", "mp4", f]); return fs.readFileSync(f); };
      const short = await raw("/setup/voice", audio(9, "short.m4a"), cC, "audio/mp4"), shortJ = await short.json();
      // a file she already has (C1.12 "I already have a recording"): a video with sound (only the sound is kept, past 3 minutes cut to the first 3),
      // a video without sound and a silent file are refused
      const media = (file, args) => { const f = path.join(DATA, file); execFileSync("ffmpeg", ["-v", "error", "-y", ...args, f]); return fs.readFileSync(f); };
      const vid = media("talk.mp4", ["-f", "lavfi", "-i", "color=c=black:s=64x64:r=5:d=200", "-f", "lavfi", "-i", "sine=frequency=200:duration=200", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", "-pix_fmt", "yuv420p"]);
      const upVid = await raw("/setup/voice?from=upload", vid, cC, "video/mp4"), upVidJ = await upVid.json();
      const mute = await (await raw("/setup/voice?from=upload", media("mute.mov", ["-f", "lavfi", "-i", "color=c=black:s=64x64:r=5:d=20", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-f", "mov"]), cC, "video/quicktime")).json();
      const quiet = await (await raw("/setup/voice?from=upload", media("quiet.m4a", ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "20", "-c:a", "aac", "-f", "mp4"]), cC, "audio/mp4")).json();
      const upAud = await raw("/setup/voice?from=upload", media("memo.mp3", ["-f", "lavfi", "-i", "sine=frequency=240:duration=15", "-c:a", "libmp3lame"]), cC, "audio/mpeg"), upAudJ = await upAud.json();
      check("C1.12 a file she already has: a video's sound is taken out (mp4, 3:20 → the first 3:00 kept, and she's told); a video without sound and a silent file are refused; under 10 seconds (ElevenLabs' least) is refused",
        upVid.status === 200 && upVidJ.voice?.from === "upload" && Math.abs(upVidJ.voice.seconds - 180) < 1 && Math.abs(upVidJ.voice.trimmedFrom - 200) < 1
        && mute.key === "c.err.notAudioFile" && quiet.key === "c.err.voiceQuiet" && short.status === 400 && shortJ.key === "c.err.voiceShort" && shortJ.vars?.s === 10 && upAud.status === 200 && upAudJ.voice?.from === "upload" && upAudJ.voice.trimmedFrom === null && Math.abs(upAudJ.voice.seconds - 15) < 1,
        JSON.stringify({ v: upVidJ.voice, mute: mute.key, quiet: quiet.key, short: shortJ }));
      const rec = await (await raw("/setup/voice", audio(40, "rec.m4a"), cC, "audio/mp4")).json();
      const recFile = await C("GET", "/recording", null, cC);
      check("C1.12: the recording (audio/mp4, as an iPhone records it) is kept as mp3 under her name; too short is refused; she can play it back; 'Make my twin' waits for all three faces, an outfit and the voice",
        lk.looks.length === 1 && lk.looks[0].name === "White tee" && early.status === 400 && (await early.json()).key === "c.err.missing" && short.status === 400
        && rec.voice?.seconds >= 39 && rec.voice.from === "recorded" && rec.voice.trimmedFrom === null && recFile.status === 200 && recFile.headers.get("content-type") === "audio/mpeg", JSON.stringify({ rec, short: short.status }));
      await call("PUT", "/api/voice/allowance", { chars: 1000000 }); // the sample in her new voice counts against it like any reading
      const atBefore = tdb.prepare("SELECT value FROM settings WHERE key=?").get(`autotwin:${cc.id}`);
      const done = await (await C("POST", "/setup/done", {}, cC)).json();
      const atAfter = JSON.parse(tdb.prepare("SELECT value FROM settings WHERE key=?").get(`autotwin:${cc.id}`)?.value || "null");
      check("'Make my twin' starts the twin at once (not a quiet minute later): Claude's sheet prompt from her front photo, her photos as Codex's references",
        !atBefore && done.twin === "started" && atAfter?.state && atAfter.refs.length === 4 && atAfter.refs[0] === herImg.id
        && tdb.prepare("SELECT face_id FROM image_prompts WHERE id=?").get(atAfter.prompt).face_id === herImg.id, JSON.stringify({ done, atAfter }));
      let tv = null;
      for (let i = 0; i < 40 && !tv; i++) { await new Promise((res) => setTimeout(res, 250)); tv = tdb.prepare("SELECT * FROM talent_voices WHERE talent_id=? ORDER BY version DESC").get(cc.id); }
      const vcard = tv && tdb.prepare("SELECT * FROM voice_cards WHERE id=?").get(tv.card_id);
      const holdC = tdb.prepare("SELECT * FROM consents WHERE talent_id=? AND method='hold'").get(cc.id);
      const agencyVoice = (await call("GET", `/api/talents/${cc.id}/voice`)).body;
      check("…and her ElevenLabs voice by itself (fake here): an instant clone of her recording, 0 characters, no isolation, set as her voice under her consent, advertising allowed by her own consent",
        done.voice === "started" && tv?.how === "made" && tv.consent_id === holdC.id && tv.ads_allowed === 1 && /the creator, in the Nodd app/.test(tv.confirmed_by) && tv.real_person === 1
        && vcard.mode === "real" && vcard.credits_max === 0 && !JSON.parse(vcard.request).steps.some((x) => x.what === "isolate") && vcard.status === "done"
        && agencyVoice.problem === null && agencyVoice.voice?.voice_id === tv.voice_id, JSON.stringify({ tv, vcard: vcard && { s: vcard.status, m: vcard.credits_max }, p: agencyVoice.problem }));
      // the sample: one short reading in her new voice, made by itself once the voice is ready (eleven_v4, sent once), played on "Tap to hear your voice"
      let smp = null;
      for (let i = 0; i < 60; i++) { smp = JSON.parse(tdb.prepare("SELECT value FROM settings WHERE key=?").get(`autovoice:${cc.id}`)?.value || "null")?.sample; const st = smp?.card && tdb.prepare("SELECT status FROM voice_cards WHERE id=?").get(smp.card)?.status; if (st && !["card", "approved", "sending"].includes(st)) break; await new Promise((res) => setTimeout(res, 250)); }
      const scard = smp?.card && tdb.prepare("SELECT * FROM voice_cards WHERE id=?").get(smp.card);
      const sreq = scard && JSON.parse(scard.request), sbody = sreq && JSON.parse(sreq.steps[0].body_text);
      const twinC = await (await C("GET", "/twin", null, cC)).json();
      const sFile = await C("GET", "/voice-sample", null, cC), sOther = await C("GET", "/voice-sample", null, cB);
      check("…then a short sample in her new voice, by itself: one reading (~100 characters, eleven_v4, her voice), counted like any reading; she can play it, nobody else can",
        scard?.kind === "reading" && scard.mode === "real" && scard.status === "done" && sreq.steps.length === 1 && sbody.model_id === "eleven_v4" && sreq.voice_id === tv.voice_id
        && scard.credits_max >= 80 && scard.credits_max <= 120 && scard.approved_at && twinC.sample?.state === "done" && twinC.sample.url === "/api/creator/voice-sample"
        && sFile.status === 200 && sFile.headers.get("content-type") === "audio/mpeg" && (await sFile.arrayBuffer()).byteLength > 1000 && sOther.status === 404,
        JSON.stringify({ smp, s: scard?.status, max: scard?.credits_max, twin: twinC.sample, f: sFile.status, o: sOther.status }));
      const again = await (await C("POST", "/setup/done", {}, cC)).json();
      const noMore = await raw("/setup/photo?slot=look", png, cC);
      await C("POST", "/setup/notify", { choice: "denied" }, cC);
      const meC = await (await C("GET", "/me", null, cC)).json();
      const page = await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json();
      check("once per talent: 'Make my twin' again starts nothing new, photos are closed; after the notifications answer she goes on; the agency's creator page shows her photos, recording, twin and voice",
        again.twin === "already" && again.voice === "already" && noMore.status === 409 && ["preparing", "rules", "meet"].includes(meC.step) && meC.photosDone
        && page.onboarding?.photos.length === 4 && page.onboarding.recording?.url.startsWith("/audio/") && page.onboarding.voice?.state === "done" && page.onboarding.progress.voice === "done"
        && page.onboarding.sample?.state === "done" && page.onboarding.sample.url?.startsWith("/audio/") && (await fetch(`${B}${page.onboarding.sample.url}`, { headers: { cookie } })).status === 200
        && page.setup && tdb.prepare("SELECT COUNT(*) n FROM voice_cards WHERE talent_id=?").get(cc.id).n === 2, JSON.stringify({ again, meC, ob: page.onboarding }).slice(0, 600));

      // Looks (the owner's decision, 2026-12-13): every outfit becomes a look, the twin in that outfit with its own sheet, made by itself
      // once her main twin is done (here Claude's bracket fill and Codex's drawing are fakes: NODD_FAKE_CLAUDE / NODD_FAKE_CODEX; nothing is sent)
      {
        const { storeImage } = await import(path.join(ROOT, "server/media.js"));
        const LK = await import(path.join(ROOT, "server/looks.js"));
        const pic = (c) => media(`look-${c}.png`, ["-f", "lavfi", "-i", `color=c=${c}:s=64x80`, "-frames:v", "1"]);
        const wait = async (f, n = 80) => { for (let i = 0; i < n; i++) { const v = await f(); if (v) return v; await new Promise((res) => setTimeout(res, 500)); } return null; };
        check("looks: the backfill at start is said in the log (nothing waiting on fresh data)", /looks: at start, no outfit photo is waiting/.test(srvOut));
        // her main twin as autotwin leaves it when done: a sheet as her avatar, drawn with her first outfit among its references
        const at0 = JSON.parse(tdb.prepare("SELECT value FROM settings WHERE key=?").get(`autotwin:${cc.id}`).value);
        const sheet0 = storeImage(pic("navy"), { talent_id: cc.id, source: "generated", tool: "codex", kind: "sheet", note: "smoke: her main twin" });
        tdb.prepare("UPDATE talents SET avatar_image_id=? WHERE id=?").run(sheet0.id, cc.id);
        tdb.prepare("UPDATE settings SET value=? WHERE key=?").run(JSON.stringify({ ...at0, state: "done", why: null }), `autotwin:${cc.id}`);
        const add1 = await raw("/looks?name=Linen%20shirt", pic("beige"), cC, "image/png"), add1J = await add1.json();
        const add2 = await (await raw("/looks?name=Grey%20hoodie", pic("gray"), cC, "image/png")).json();
        const addB = await raw("/looks?name=Nope", pic("red"), cB, "image/png");
        const ready = await wait(async () => { const r = await (await C("GET", "/looks", null, cC)).json(); return r.looks?.length === 3 && r.looks.every((l) => l.state === "ready") ? r : null; });
        const ls = ready?.looks || [], [l0, l1, l2] = ls;
        const rows = tdb.prepare("SELECT * FROM talent_looks WHERE talent_id=? ORDER BY main DESC, created_at").all(cc.id);
        const sheets = rows.filter((r) => !r.main).map((r) => tdb.prepare("SELECT * FROM images WHERE id=?").get(r.sheet_image_id));
        const prompts = rows.filter((r) => !r.main).map((r) => tdb.prepare("SELECT * FROM image_prompts WHERE id=?").get(r.prompt_id));
        const draws = rows.filter((r) => !r.main).map((r) => JSON.parse(tdb.prepare("SELECT payload FROM jobs WHERE id=?").get(r.draw_job).payload));
        const ups = tdb.prepare("SELECT slot, image_id FROM creator_uploads WHERE talent_id=? AND removed_at IS NULL").all(cc.id);
        const face = (sl) => ups.find((u) => u.slot === sl)?.image_id;
        await new Promise((res) => setTimeout(res, 5500)); // one more round of the looks step: nothing more is made by itself
        const jobsN = (k) => tdb.prepare(`SELECT COUNT(*) n FROM jobs WHERE talent_id=? AND kind=? AND (json_extract(payload,'$.extra.purpose')='look sheet prompt' OR json_extract(payload,'$.instruction') LIKE 'The look “%')`).get(cc.id, k).n;
        check("looks per outfit: her first outfit is the main twin (its sheet, nothing new made); each added outfit got one sheet (kind 'sheet', Codex) from the owner's sheet prompt filled for that outfit, drawn from her three face photos, the main sheet and the outfit photo; once each",
          add1.status === 200 && add1J.look?.state === "making" && add2.look && addB.status === 403 && ls.length === 3
          && l0.main && l0.name === "White tee" && l0.sheet === `/api/creator/media/${sheet0.id}` && !l0.removable && l1.name === "Linen shirt" && l2.name === "Grey hoodie"
          && sheets.length === 2 && sheets.every((im) => im?.kind === "sheet" && im.tool === "codex" && im.talent_id === cc.id && im.id !== sheet0.id)
          && prompts.every((pr) => /^Horizontal 3:2 character reference sheet/.test(pr.text) && /A real photograph from a feature-film costume fitting/.test(pr.text) && !!JSON.parse(pr.fills).outfit && pr.face_id === face("face_front"))
          && draws.every((dr, k) => dr.kind === "sheet" && dr.tool === "codex" && dr.refs.length === 5 && dr.refs[0] === face("face_front") && dr.refs.includes(face("face_left")) && dr.refs.includes(face("face_right")) && dr.refs[3] === sheet0.id && dr.refs[4] === rows.filter((r) => !r.main)[k].outfit_image_id)
          && jobsN("sheet_fill") === 2 && jobsN("draw") === 2 && tdb.prepare("SELECT COUNT(*) n FROM talent_looks WHERE talent_id=?").get(cc.id).n === 3,
          JSON.stringify({ a1: add1.status, b: addB.status, ls: ls.map((l) => [l.name, l.state, l.main]), j: [jobsN("sheet_fill"), jobsN("draw")], d: draws.map((x) => x.refs.length) }));
        const twinL = await (await C("GET", "/twin", null, cC)).json(), pageL = await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json();
        check("…My twin and the agency's creator page show her looks with their sheets and state",
          twinL.looks.length === 3 && twinL.maxLooks === 6 && twinL.looks.every((l) => l.state === "ready" && l.sheet) && pageL.looks?.length === 3 && pageL.looks[2].sheet === `/media/${rows[2].sheet_image_id}` && pageL.looks.every((l) => l.state === "ready"));
        // another creator can't see, open or remove her looks
        const bSee = await C("GET", `/looks/${l1.id}`, null, cB), bDel = await C("DELETE", `/looks/${l1.id}`, null, cB);
        const bPic = await C("GET", `/media/${rows[1].sheet_image_id}`, null, cB), cPic = await C("GET", `/media/${rows[1].sheet_image_id}`, null, cC);
        const bList = await (await C("GET", "/looks", null, cB)).json();
        check("looks are hers only: another creator can't open, see or remove them, nor add one without her own consent",
          bSee.status === 404 && bDel.status === 404 && bPic.status === 404 && cPic.status === 200 && bList.looks.length === 0 && addB.status === 403
          && !tdb.prepare("SELECT removed_at FROM talent_looks WHERE id=?").get(l1.id).removed_at, `${bSee.status} ${bDel.status} ${bPic.status} ${cPic.status}`);
        // Nodd picks the look once a script is written: the author reads her looks in its content (never its system prompt); a short call of its own chooses
        const T = await import(path.join(ROOT, "server/talents.js")), ACT = await import(path.join(ROOT, "server/activations.js"));
        const blocks = ACT.talentBlocks([T.loadTalent(cc.id)]).filter((b) => b.type === "text").map((b) => b.text).join("\n");
        const t1 = tnow();
        const actL = tin("activations", { id: "act_clooks", brand_id: brand.id, title: "Looks", due: "2099-03-01", created_at: t1, updated_at: t1 });
        tin("activation_talents", { activation_id: actL.id, talent_id: cc.id, position: 0 });
        const convL = tin("conversations", { id: "conv_clooks", activation_id: actL.id, kind: "treatment", status: "done", created_at: t1, updated_at: t1 });
        tin("script_runs", { id: "srun_clooks", activation_id: actL.id, status: "ready", state: JSON.stringify({ picks: [{ conversation: convL.id, idea: null }] }), created_at: t1, updated_at: t1 });
        const trL = tin("treatments", { id: "trt_clooks1", activation_id: actL.id, version: 1, text: "**A rainy day**\n\nCora walks home in the rain.", source: "author", conversation_id: convL.id, created_at: t1 });
        await A("GET", `/agency/campaigns/${actL.id}`, null, cookie); // the script card and its look are asked for once the script is written
        const pickL = await wait(() => { const r = tdb.prepare("SELECT * FROM script_looks WHERE treatment_id=?").get(trL.id); return r?.status === "done" ? r : null; });
        const campL = await (await A("GET", `/agency/campaigns/${actL.id}`, null, cookie)).json();
        const vL = campL.scripts?.scripts?.[0]?.latest;
        check("Nodd picks the look per script version: the author's content lists her looks (names and outfits); one short call chooses one of the three with a line why, recorded on the version and shown on the card",
          /THEIR LOOKS/.test(blocks) && /“White tee”/.test(blocks) && /“Linen shirt”: \(test\) outfit/.test(blocks) && /“Grey hoodie”/.test(blocks)
          && pickL?.look_id === l2.id && JSON.parse(pickL.offered).join() === [l0.id, l1.id, l2.id].join() && pickL.why_en && pickL.why_ro
          && vL?.look?.status === "done" && vL.look.name === "Grey hoodie" && vL.look.sheet === `/media/${rows[2].sheet_image_id}` && vL.look.why === pickL.why_ro /* the agency user chose Romanian above */
          && tdb.prepare("SELECT COUNT(*) n FROM jobs WHERE kind='look_pick' AND json_extract(payload,'$.treatmentId')=?").get(trL.id).n === 1,
          JSON.stringify({ pickL, look: vL?.look }).slice(0, 500));
        // the video made from that version uses that look's sheet (the producer's pictures, the preparer, the film's pictures → Higgsfield)
        tin("script_answers", { id: "ans_clooks1", activation_id: actL.id, conversation_id: convL.id, treatment_id: trL.id, created_at: tnow() });
        tin("creator_answers", { id: "cans_clooks1", talent_id: cc.id, activation_id: actL.id, kind: "script", target: convL.id, version_id: trL.id, answer: "approve", reasons: "[]", note: "", created_at: tnow() }); // an in-app creator's video waits on her approval
        const mk1 = await A("POST", `/agency/campaigns/${actL.id}/scripts/${convL.id}/video`, { test: true }, cookie);
        const runL = tdb.prepare("SELECT * FROM producer_runs WHERE activation_id=? ORDER BY created_at DESC").get(actL.id);
        const given = PX.givenPictures(actL.id, JSON.parse(runL?.state || "{}").treatment_id).find((g) => g.talent?.id === cc.id);
        const givenMain = PX.givenPictures(actL.id).find((g) => g.talent?.id === cc.id);
        check("…and the video run from that script uses the chosen look's sheet wherever the twin's sheet goes (recorded on the run; the main twin without a script)",
          mk1.status === 200 && JSON.parse(runL.state).look?.id === l2.id && given?.image_id === rows[2].sheet_image_id && /look “Grey hoodie”/.test(given.what)
          && LK.sheetFor(T.loadTalent(cc.id), trL.id).image_id === rows[2].sheet_image_id && givenMain?.image_id === sheet0.id, JSON.stringify({ s: mk1.status, st: runL?.state, g: given?.image_id }));
        // she removes looks: never chosen again; a script already sent keeps its look; one not sent is asked again among the others
        const sentL = await A("POST", `/agency/campaigns/${actL.id}/scripts/send`, {}, cookie);
        const trL2 = tin("treatments", { id: "trt_clooks2", activation_id: actL.id, version: 2, text: "**A rainy day**\n\nCora walks home, slower.", source: "author", conversation_id: convL.id, created_at: tnow() });
        await A("GET", `/agency/campaigns/${actL.id}`, null, cookie);
        const pick2 = await wait(() => { const r = tdb.prepare("SELECT * FROM script_looks WHERE treatment_id=?").get(trL2.id); return r?.status === "done" ? r : null; });
        const rmMain = await C("DELETE", `/looks/${l0.id}`, null, cC);
        const rm2 = await (await C("DELETE", `/looks/${l2.id}`, null, cC)).json();
        const trL3 = tin("treatments", { id: "trt_clooks3", activation_id: actL.id, version: 3, text: "**A rainy day**\n\nCora runs home.", source: "author", conversation_id: convL.id, created_at: tnow() });
        await A("GET", `/agency/campaigns/${actL.id}`, null, cookie);
        const pick3 = await wait(() => { const r = tdb.prepare("SELECT * FROM script_looks WHERE treatment_id=?").get(trL3.id); return r?.status === "done" ? r : null; });
        const kept = (await (await A("GET", `/agency/campaigns/${actL.id}/scripts/${convL.id}`, null, cookie)).json()).versions?.find((v) => v.id === trL.id)?.look;
        const v2look = tdb.prepare("SELECT * FROM script_looks WHERE treatment_id=?").get(trL2.id);
        const cora = T.loadTalent(cc.id);
        check("removing a look: never offered again (the author's list, the next pick), a script sent with it keeps it on the card and for its video; an unsent version that had it is asked again; the first look stays",
          sentL.status === 200 && pick2?.look_id === l2.id && rmMain.status === 409 && rm2.looks.length === 2 && !rm2.looks.some((l) => l.id === l2.id)
          && !LK.readyLooks(cora).some((l) => l.id === l2.id) && !/Grey hoodie/.test(LK.looksForAuthor(cora) || "")
          && pick3 && !JSON.parse(pick3.offered).includes(l2.id) && pick3.look_id === l1.id
          && LK.sheetFor(cora, trL.id).image_id === rows[2].sheet_image_id && kept?.removed === true && kept.used === true && kept.name === "Grey hoodie"
          && (!v2look || !JSON.parse(v2look.offered).includes(l2.id)) && LK.sheetFor(cora, trL2.id).image_id !== rows[2].sheet_image_id,
          JSON.stringify({ sent: sentL.status, p2: pick2?.look_id, rm: rmMain.status, p3: pick3 && { o: pick3.offered, l: pick3.look_id }, kept, v2look }).slice(0, 600));
      }

      // Each twin sheet in its three frames (server/sheet-split.js, server/frames.js), the agency's picture after vault setup, and
      // "Edit my twin" (server/redraw.js): Claude's fill and Codex's drawings are fakes here (NODD_FAKE_CLAUDE / NODD_FAKE_CODEX)
      {
        const SS = await import(path.join(ROOT, "server/sheet-split.js"));
        const pic = (c) => media(`edit-${c}.png`, ["-f", "lavfi", "-i", `color=c=${c}:s=64x80`, "-frames:v", "1"]);
        const synth = path.join(DATA, "synthetic-sheet.png");
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x8a8a8a:s=900x600", "-vf",
          "drawbox=x=40:y=60:w=300:h=540:color=0xb04030:t=fill,drawbox=x=470:y=40:w=120:h=540:color=0x30a050:t=fill,drawbox=x=700:y=40:w=120:h=540:color=0x3050c0:t=fill", "-frames:v", "1", synth]);
        const sp = await SS.splitSheet(synth);
        const pxAt = (buf, x, y) => { const f = path.join(DATA, "frame-probe.jpg"); fs.writeFileSync(f, buf); return [...execFileSync("ffmpeg", ["-v", "error", "-i", f, "-vf", `format=rgb24,crop=1:1:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])]; };
        const near = (a, b) => a.length === 3 && a.every((v, i) => Math.abs(v - b[i]) < 40);
        const RED = [0xb0, 0x40, 0x30], GREEN = [0x30, 0xa0, 0x50], BLUE = [0x30, 0x50, 0xc0], GREY = [0x8a, 0x8a, 0x8a];
        check("frames: a synthetic 3-panel sheet (a close-up reaching the bottom, two standing figures) is split into 3 portrait crops, in order, each on its own person, the neighbours left out",
          sp.frames.length === 3 && sp.method === "figures" && sp.rects.every((r) => r.width === 450 && r.height === 600)
          && near(pxAt(sp.frames[0], 225, 300), RED) && near(pxAt(sp.frames[1], 225, 300), GREEN) && near(pxAt(sp.frames[2], sp.centres[2] - sp.rects[2].left, 300), BLUE)
          && near(pxAt(sp.frames[1], 4, 300), GREY) && near(pxAt(sp.frames[1], 445, 300), GREY) && near(pxAt(sp.frames[2], 4, 300), GREY),
          JSON.stringify({ m: sp.method, r: sp.rects, c: sp.centres }));
        // the server splits every sheet by itself (the backfill at start, then new ones within seconds): 3 frames each, linked to the sheet
        const sheetIds = [tdb.prepare("SELECT avatar_image_id a FROM talents WHERE id=?").get(cc.id).a, ...tdb.prepare("SELECT sheet_image_id s FROM talent_looks WHERE talent_id=? AND main=0 AND removed_at IS NULL AND state='ready'").all(cc.id).map((r) => r.s)];
        const split = await (async () => { for (let i = 0; i < 40; i++) { const rs = sheetIds.map((id) => tdb.prepare("SELECT * FROM sheet_frames WHERE sheet_image_id=?").get(id)); if (rs.every((r) => r?.frames)) return rs; await new Promise((res) => setTimeout(res, 500)); } return null; })();
        const frameRows = (split || []).map((r) => JSON.parse(r.frames).map((id) => tdb.prepare("SELECT * FROM images WHERE id=?").get(id)));
        check("frames: each of her sheets got 3 crops (pictures of kind 'frame', the sheet as parent, the sheet untouched); the start said so in the log",
          /frames: at start/.test(srvOut) && split?.length === sheetIds.length && frameRows.every((fr, i) => fr.length === 3 && fr.every((im) => im?.kind === "frame" && im.parent_id === sheetIds[i] && im.source === "derived" && im.talent_id === cc.id))
          && tdb.prepare("SELECT kind FROM images WHERE id=?").get(sheetIds[0]).kind === "sheet", JSON.stringify(split).slice(0, 300));
        const F = (i, n) => `/media/${frameRows[i][n].id}`, CF = (i, n) => `/api/creator/media/${frameRows[i][n].id}`;
        const pageF = await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json();
        check("2.02: the agency's creator page gives every look its three frames (profile, front, back), the main twin first, and the main twin's frames; never asks for the whole sheet in the row",
          pageF.looks.length === 2 && pageF.looks[0].main && pageF.looks.every((l) => l.frames?.length === 3) && pageF.looks[0].frames.join() === [F(0, 0), F(0, 1), F(0, 2)].join()
          && pageF.looks[1].frames.join() === [F(1, 0), F(1, 1), F(1, 2)].join() && pageF.twinFrames?.join() === pageF.looks[0].frames.join()
          && (await fetch(`${B}${F(1, 2)}`, { headers: { cookie } })).status === 200, JSON.stringify(pageF.looks.map((l) => l.frames)));
        const twinF = await (await C("GET", "/twin", null, cC)).json();
        const ownFrame = await C("GET", CF(1, 0).replace("/api/creator", ""), null, cC), otherFrame = await C("GET", CF(1, 0).replace("/api/creator", ""), null, cB);
        check("C3.01: My twin gets the frames (face first) of each look; the round look thumbnails are frame 2 (the full body from the front), never her outfit photo; only she can open them",
          twinF.frames?.join() === [CF(0, 0), CF(0, 1), CF(0, 2)].join() && twinF.looks.every((l) => l.frames?.length === 3 && l.thumb === l.frames[1]) && twinF.looks[1].thumb === CF(1, 1)
          && twinF.looks.every((l) => l.thumb !== l.photo) && ownFrame.status === 200 && otherFrame.status === 404, JSON.stringify(twinF.looks.map((l) => [l.thumb, l.photo])));
        const twinSrc = fs.readFileSync(path.join(ROOT, "web/src/creator/pages/Twin.tsx"), "utf8"), stageSrc = fs.readFileSync(path.join(ROOT, "web/src/creator/Stage.tsx"), "utf8");
        const enC = fs.readFileSync(path.join(ROOT, "web/src/i18n/creator.en.ts"), "utf8");
        check("C3.01: the 'Your voice' card under the looks is gone (the stage's 'Tap to hear your voice' stays), and so is the floating 'Whole sheet' button",
          !/VoiceRow|"c\.tw\.voice"|c\.tw\.voiceSample/.test(twinSrc) && !/"c\.tw\.voice":|"c\.st\.whole"/.test(enC) && !/c\.st\.whole|setWhole/.test(stageSrc) && /c\.st\.hear/.test(stageSrc));
        // the agency's picture of her: before her vault setup, what it was (her front photo); after, frame 1 of her main twin
        const rowOfCora = async () => (await (await A("GET", "/agency/roster", null, cookie)).json()).creators.find((x) => x.id === cc.id)?.photo;
        const before = await rowOfCora();
        await C("POST", "/rules/finish", {}, cC);
        const after = await rowOfCora(), pageAfter = await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json();
        const campAfter = await (await A("GET", `/agency/campaigns/act_clooks`, null, cookie)).json();
        const meC2 = await (await C("GET", "/me", null, cC)).json(), apprC = await (await C("GET", "/approvals", null, cC)).json();
        check("the agency's picture of a creator: her front photo before vault setup; after it, frame 1 (the face) of her main twin, on the roster, her page and the campaign; the creator app keeps her own photo route",
          before === `/media/${tdb.prepare("SELECT profile_image_id p FROM talents WHERE id=?").get(cc.id).p}` && after === F(0, 0) && pageAfter.photo === F(0, 0) && pageAfter.vaulted
          && campAfter.creator?.photo === F(0, 0) && meC2.photo?.startsWith("/api/creator/media/") && apprC.items.every((it) => !it.photo || it.photo.startsWith("/api/creator/media/")),
          JSON.stringify({ before, after, camp: campAfter.creator?.photo, me: meC2.photo }));
        // "Edit my twin": a new front photo and a new recording, kept aside until she confirms; one click redraws the twin, then her other look, and makes her voice again
        const avatar0 = tdb.prepare("SELECT avatar_image_id a FROM talents WHERE id=?").get(cc.id).a, look1 = pageF.looks[1].id;
        const voices0 = tdb.prepare("SELECT COUNT(*) n FROM talent_voices WHERE talent_id=?").get(cc.id).n, cards0 = tdb.prepare("SELECT COUNT(*) n FROM voice_cards WHERE talent_id=?").get(cc.id).n;
        const nothing = await C("POST", "/twin/edit/confirm", {}, cC), nothingJ = await nothing.json();
        const ed1 = await (await raw("/twin/edit/photo?slot=face_front", pic("teal"), cC, "image/png")).json();
        const ed2 = await (await raw("/twin/edit/voice", audio(30, "new-voice.m4a"), cC, "audio/mp4")).json();
        const stillOld = tdb.prepare("SELECT profile_image_id p, avatar_image_id a FROM talents WHERE id=?").get(cc.id);
        const bEdit = await C("POST", "/twin/edit/confirm", {}, cB), bEditJ = await bEdit.json(), bRec = await C("GET", "/twin/edit/recording", null, cB);
        const go1 = await C("POST", "/twin/edit/confirm", {}, cC), go1J = await go1.json();
        const go2 = await C("POST", "/twin/edit/confirm", {}, cC), go2J = await go2.json();
        const upWhile = await raw("/twin/edit/photo?slot=face_left", pic("olive"), cC, "image/png");
        const pageR = await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json();
        check("Edit my twin: nothing to redraw until she changes something; her new photo and recording wait aside (her twin unchanged); the screen says what it redraws and costs (2 Claude fills ≈ $0.14, 3 Codex drawings, the sample's ~99 characters)",
          nothing.status === 400 && nothingJ.key === "c.err.nothingChanged" && ed1.changed?.front && !ed1.changed.left && ed2.changed?.voice && ed2.voice?.changed && ed2.voice.url === "/api/creator/twin/edit/recording"
          && ed2.quote?.photos && ed2.quote.voice && ed2.quote.looks === 1 && ed2.quote.claude === 2 && ed2.quote.usd === 0.14 && ed2.quote.drawings === 3 && ed2.quote.sampleChars >= 90
          && stillOld.a === avatar0 && stillOld.p === herImg.id, JSON.stringify({ n: nothingJ, q: ed2.quote, c: ed2.changed }));
        check("Edit my twin: one click starts the redraw once; a second start while it runs is refused, and so are new photos meanwhile; another creator can't start it (it's only ever her own) nor hear her new recording; the agency's page shows it",
          go1.status === 200 && go1J.redraw?.running && go2.status === 409 && go2J.key === "c.err.redrawRunning" && upWhile.status === 409 && ((bEdit.status === 409 && bEditJ.key === "c.err.twinNotReady") || (bEdit.status === 403 && bEditJ.key === "c.err.consentFirst")) && bRec.status === 404
          && pageR.redraw?.running && pageR.redraw.photos && pageR.redraw.voice
          && tdb.prepare("SELECT COUNT(*) n FROM jobs WHERE talent_id=? AND kind='sheet_fill' AND json_extract(payload,'$.extra.purpose')='redraw sheet prompt'").get(cc.id).n === 1, JSON.stringify({ go1: go1.status, go2: go2J, b: bEditJ, r: pageR.redraw }));
        const doneR = await (async () => { for (let i = 0; i < 90; i++) { const st = JSON.parse(tdb.prepare("SELECT value FROM settings WHERE key=?").get(`redraw:${cc.id}`)?.value || "null"); if (st?.twin && ["done", "failed"].includes(st.twin.state)) return st; await new Promise((res) => setTimeout(res, 500)); } return null; })();
        const tR = tdb.prepare("SELECT * FROM talents WHERE id=?").get(cc.id), lR = tdb.prepare("SELECT * FROM talent_looks WHERE id=?").get(look1);
        const fillR = JSON.parse(tdb.prepare("SELECT payload FROM jobs WHERE talent_id=? AND kind='sheet_fill' AND json_extract(payload,'$.extra.purpose')='redraw sheet prompt'").get(cc.id).payload);
        const promptR = tdb.prepare("SELECT face_id FROM image_prompts WHERE id=?").get(fillR.promptId);
        const lookFills = tdb.prepare("SELECT COUNT(*) n FROM image_prompts WHERE talent_id=? AND notes LIKE ?").get(cc.id, `%(${look1})%`).n;
        let tv2 = null; for (let i = 0; i < 40 && !tv2; i++) { tv2 = tdb.prepare("SELECT * FROM talent_voices WHERE talent_id=? ORDER BY version DESC").get(cc.id); if (tdb.prepare("SELECT COUNT(*) n FROM talent_voices WHERE talent_id=?").get(cc.id).n <= voices0) { tv2 = null; await new Promise((res) => setTimeout(res, 250)); } }
        await new Promise((res) => setTimeout(res, 1500));
        const cards1 = tdb.prepare("SELECT COUNT(*) n FROM voice_cards WHERE talent_id=?").get(cc.id).n;
        const hist = JSON.parse(lR.history || "[]");
        check("Edit my twin: her new photo became her front photo; Claude's fill read it; the new sheet is her twin (the old one kept); her other look was drawn again from it (its old sheet in its history); her voice was made again (a new voice, and its sample), once",
          doneR?.twin.state === "done" && tR.profile_image_id === ed1.face.front.image && promptR.face_id === ed1.face.front.image && tR.avatar_image_id !== avatar0 && !!tdb.prepare("SELECT 1 FROM images WHERE id=?").get(avatar0)
          && lR.state === "ready" && lR.sheet_image_id && lR.sheet_image_id !== sheetIds[1] && hist.length === 1 && hist[0].sheet === sheetIds[1] && lookFills === 2
          && tv2 && tdb.prepare("SELECT COUNT(*) n FROM talent_voices WHERE talent_id=?").get(cc.id).n === voices0 + 1 && cards1 === cards0 + 2
          && !(await (await A("GET", `/agency/roster/${cc.id}`, null, cookie)).json()).redraw?.running, JSON.stringify({ st: doneR?.twin, look: lR && { s: lR.state, h: hist.length }, lookFills, v: voices0, cards: [cards0, cards1] }));
      }

      // her files only: another creator's picture and films not sent to her are refused; the app is served at /c
      const otherPic = await C("GET", `/media/${imgB.id}`, null, cA), film = await C("GET", "/films/exp_000000000000", null, cA);
      const cpage = await fetch(`${B}/c/approvals`);
      check("her own pictures and films only; /c serves the creator app (not 'Not here yet')", otherPic.status === 404 && film.status === 404 && cpage.status !== 404, `${otherPic.status} ${film.status} ${cpage.status}`);

      // push notifications (server/push.js, server/notify.js): subscriptions per signed-in person, one push per event to the right
      // person with the right link, mute, a gone device removed. NODD_FAKE_PUSH: nothing leaves the machine.
      {
        const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
        const subs = (app, uid) => tdb.prepare("SELECT * FROM push_subs WHERE app=? AND user_id=?").all(app, uid);
        const agencyUid = tdb.prepare("SELECT user_id FROM push_subs WHERE endpoint=?").get("https://push.smoke.test/agency-as")?.user_id;
        const pushes = (app, uid, kind) => tdb.prepare("SELECT s.*, n.kind, n.key, n.url, n.body nbody FROM push_sends s JOIN notifications n ON n.id=s.notification_id WHERE s.app=? AND s.user_id=? AND n.kind=? ORDER BY s.at").all(app, uid, kind).map((x) => ({ ...x, p: JSON.parse(x.payload) }));
        const noSession = await fetch(`${B}/api/creator/push/subscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fakeSub("x")) });
        const noAgency = await fetch(`${B}/api/agency/push/subscribe`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(fakeSub("y")) });
        const creatorAsAgency = await A("POST", "/agency/push/subscribe", fakeSub("z"), cA);
        const badSub = await C("POST", "/push/subscribe", { endpoint: "http://insecure.test/x", keys: fakeSub("q").keys }, cA);
        const beaDrops = await C("POST", "/push/unsubscribe", { endpoint: "https://push.smoke.test/ana" }, cB);
        check("push: subscribing needs a session (creator 401, agency 401, a creator can't use the agency's), an https endpoint; each lands on the signed-in person only (a body naming someone else is ignored); nobody removes another's device",
          agencySub.status === 200 && subA.status === 200 && subB.status === 200 && noSession.status === 401 && noAgency.status === 401 && creatorAsAgency.status === 401 && badSub.status === 400
          && beaDrops.status === 200 && subs("creator", ca.id).length === 1 && subs("creator", cb.id).length === 1 && !!agencyUid && agencyUid !== ca.id && subs("agency", agencyUid).length === 1
          && tdb.prepare("SELECT COUNT(*) n FROM push_subs WHERE endpoint LIKE '%/z' OR endpoint LIKE '%/x' OR endpoint LIKE '%/y'").get().n === 0,
          JSON.stringify({ a: subA.status, ns: noSession.status, na: noAgency.status, ca: creatorAsAgency.status, bad: badSub.status, agencyUid }));

        // the events the flows above caused: one push each, to the right person, with the right link
        const sSent = pushes("creator", ca.id, "scripts_sent"), sRev = pushes("creator", ca.id, "script_revised");
        const aChg = pushes("agency", agencyUid, "script_changes"), aOk = pushes("agency", agencyUid, "script_approved");
        const aDec = pushes("agency", agencyUid, "invite_declined"), aAcc = pushes("agency", agencyUid, "invite_accepted");
        const vStop = pushes("agency", agencyUid, "video_stopped");
        const tik = ["tiktok_done", "tiktok_failed"].flatMap((k) => pushes("agency", agencyUid, k));
        check("push events: scripts sent → her (C2.04 link), revised → her, her request → the agency with her reasons, her approval → the agency (video started), declined / accepted → the agency, a stopped video, TikTok readings and scripts ending → the agency; once each",
          sSent.length === 1 && sSent[0].p.url === `/c/approvals/scr_${act.id}` && /1 script to approve/.test(sSent[0].p.body) && sSent[0].p.title === "Smokebrand · Spring" && sSent[0].fake === 1 && sSent[0].status === "sent"
          && sRev.length === 1 && /Script A v2/.test(sRev[0].p.body) && sRev[0].p.url === `/c/approvals/scr_${act.id}`
          && aChg.length === 1 && /Too salesy|Prea comercial/.test(aChg[0].p.body) && /Slower/.test(aChg[0].p.body) && aChg[0].p.url === `/app/campaigns/${act.id}/scripts/${conv.id}` && /^Ana .*\bA$/.test(aChg[0].p.title)
          && aOk.length === 1 && /video has started|clipul a pornit/.test(aOk[0].p.body)
          && aDec.length === 1 && aDec[0].p.url === `/app/campaigns/${act2.id}/match` && /Not enough time|Nu am destul timp/.test(aDec[0].p.body) && aAcc.length === 1 && aAcc[0].p.url === `/app/campaigns/${act3.id}`
          && vStop.some((x) => x.p.url === `/app/campaigns/${made.id}?video=A`) && vStop.every((x) => /^\/app\/campaigns\/act_\w+\?video=[A-C]$/.test(x.p.url)) && new Set(vStop.map((x) => x.key)).size === vStop.length
          && pushes("creator", cb.id, "scripts_sent").length === 0
          && tik.length >= 1 && tik.every((x) => x.p.url.startsWith("/app/roster/")),
          JSON.stringify({ tik: tik.map((x) => x.p.title), sSent: sSent.map((x) => x.p), sRev: sRev.map((x) => x.p.body), aChg: aChg.map((x) => x.p), aOk: aOk.length, aDec: aDec.map((x) => x.p), aAcc: aAcc.length, vStop: vStop.map((x) => x.p.url) }).slice(0, 900));
        // her voice made by itself → her; the twin couldn't be made here (Claude is off) → her and the agency (the twin step looks every 15 s)
        // (with the fake Claude/Codex from the looks work the twin may now be made; either ending notifies her and the agency once)
        const twOf = () => [...pushes("creator", cc.id, "twin_failed"), ...pushes("creator", cc.id, "twin_ready")];
        // the looks test above marks her twin done by hand (no event); a twin push is owed only when the server itself ended it
        const twEnded = () => tdb.prepare("SELECT COUNT(*) n FROM events WHERE talent_id=? AND kind IN ('autotwin.done','autotwin.failed')").get(cc.id).n;
        let tw = []; for (let i = 0; i < 40 && !tw.length; i++) { tw = twOf(); if (!tw.length) await sleep(250); }
        const twOwed = twEnded();
        const vr = pushes("creator", cc.id, "voice_ready"), twA = [...pushes("agency", agencyUid, "twin_failed_agency"), ...pushes("agency", agencyUid, "twin_done")].filter((x) => x.url === `/app/roster/${cc.id}`);
        check("push events: her voice ready → her (My twin), her twin made or not → her and the agency (the creator's page)",
          vr.length === 1 && vr[0].p.url === "/c/twin" && tw.length === twOwed && twA.length === twOwed && tw.every((x) => x.p.url === "/c/twin"), JSON.stringify({ twOwed, vr: vr.map((x) => x.p), tw: tw.map((x) => x.p), twA: twA.length, at: tdb.prepare("SELECT value FROM settings WHERE key=?").get(`autotwin:${cc.id}`)?.value, ev: tdb.prepare("SELECT kind FROM events WHERE talent_id=? ORDER BY rowid").all(cc.id).map((e) => e.kind).join(",") }));

        // the language is hers: Romanian words once she picked Romanian
        await C("PUT", "/me", { lang: "ro" }, cB);
        // a campaign invite waiting two days: Remind → a push to her (with a gone device that's removed on its 410)
        await C("POST", "/push/subscribe", fakeSub("gone"), cB);
        const act4 = tin("activations", { id: "act_csmoke4", brand_id: brand.id, title: "Autumn", created_at: tnow(), updated_at: tnow() });
        const kinv4 = tin("campaign_invites", { id: "kinv_csmoke4", activation_id: act4.id, talent_id: cb.id, status: "waiting", created_at: new Date(Date.now() - 2 * 864e5).toISOString(), reminders: "[]" });
        const rem = await A("POST", `/agency/campaigns/${act4.id}/invite/remind`, {}, cookie);
        const remP = pushes("creator", cb.id, "invite_reminder");
        check("push: the agency's Remind reaches her once per device in her language with the invite's link; a device the push service says is gone (410) is removed",
          rem.status === 200 && remP.length === 2 && remP.every((x) => x.p.url === `/c/approvals/inv_${kinv4.id}`) && remP.some((x) => x.status === "gone" && x.http === 410) && remP.some((x) => x.status === "sent")
          && /Încă așteaptă răspunsul tău/.test(remP[0].p.body) && remP[0].p.lang === "ro" && subs("creator", cb.id).length === 1 && !subs("creator", cb.id).some((x) => /gone/.test(x.endpoint)),
          JSON.stringify(remP.map((x) => ({ s: x.status, h: x.http, b: x.p.body }))));

        // mute: per kind (her scripts) and all (the agency paused): still in the inbox, never pushed; on again → pushed
        const muteA = await (await C("PUT", "/push/prefs", { groups: { scripts: false } }, cA)).json();
        const tr3 = tin("treatments", { id: "trt_csmoke3", activation_id: act.id, version: 3, text: "**Script one**\n\nHello, third.", source: "author", conversation_id: conv.id, created_at: tnow() });
        await A("PUT", "/agency/push/prefs", { paused: true }, cookie);
        await A("POST", `/agency/campaigns/${act.id}/scripts/${conv.id}/send`, { treatment_id: tr3.id }, cookie);
        await C("POST", `/approvals/scr_${act.id}/answer`, { conversation: conv.id, treatment_id: tr3.id, answer: "changes", reasons: ["long"] }, cA);
        const inboxA = await (await C("GET", "/push/inbox", null, cA)).json(), inboxAg = await (await A("GET", "/agency/push/inbox", null, cookie)).json();
        const mutedRev = pushes("creator", ca.id, "script_revised"), mutedChg = pushes("agency", agencyUid, "script_changes");
        await A("PUT", "/agency/push/prefs", { paused: false }, cookie);
        const viewAg = await (await A("GET", "/agency/push", null, cookie)).json();
        const readAll = await (await A("POST", "/agency/push/read", {}, cookie)).json();
        check("push mute: her 'Scripts' off and the agency's 'Pause all' → the v3 send and her request are in the inboxes (muted) but no push went; settings saved per person; inbox read",
          muteA.prefs.groups.scripts === false && muteA.prefs.groups.videos === true && mutedRev.length === 1 && mutedChg.length === 1
          && inboxA.items.some((n) => n.kind === "script_revised" && n.muted && /v3/.test(n.body)) && inboxAg.items.some((n) => n.kind === "script_changes" && n.muted && /Too long|Prea lung/.test(n.body))
          && viewAg.prefs.paused === false && inboxAg.unread > 0 && readAll.unread === 0 && (await (await C("GET", "/push", null, cB)).json()).prefs.groups.scripts === true,
          JSON.stringify({ g: muteA.prefs, mr: mutedRev.length, mc: mutedChg.length, ia: inboxA.items.slice(0, 2), un: inboxAg.unread }).slice(0, 600));

        // the rest, from the code that fires them (in-process here; the server calls the same functions): a campaign invite, a video
        // sent to her, a video ready to check, a look (looks.js is on another branch); and the same event twice is one push
        const { notifyEvents: NE, notify: nfy, jobNotice } = await import(path.join(ROOT, "server/notify.js"));
        jobNotice({ id: "job_csmoke_scripts", kind: "three_scripts", activation_id: act.id }, "done", { picks: 3 });
        NE.campaignInvite({ id: "kinv_csmoke5", activation_id: act4.id, talent_id: cb.id });
        NE.campaignInvite({ id: "kinv_csmoke5", activation_id: act4.id, talent_id: cb.id });
        NE.videoSent(act.id, { id: "prod_csmoke", state: { treatment_conv: conv.id } }, "exp_csmoke", 1);
        const doneRun = tdb.prepare("SELECT id FROM producer_runs WHERE activation_id=? AND status='done'").get(made.id);
        NE.videoRun(doneRun.id);
        nfy({ talent: cb.id }, "look_ready", { look: "Linen shirt" }, "look:look_smoke:ready", "/c/twin");
        const sReady = pushes("agency", agencyUid, "scripts_ready"), inv5 = pushes("creator", cb.id, "campaign_invite"), vs = pushes("creator", ca.id, "video_sent"), vReady = pushes("agency", agencyUid, "video_ready"), lk = pushes("creator", cb.id, "look_ready");
        check("push events: campaign invite → her (C2.02 link, RO, sent once though fired twice), video sent → her (C2.07 link), video ready and scripts written → the agency, a look ready → her",
          inv5.length === 1 && inv5[0].p.url === "/c/approvals/inv_kinv_csmoke5" && /vrea până la 3 clipuri/.test(inv5[0].p.body)
          && vs.length === 1 && vs[0].p.url === "/c/approvals/vid_prod_csmoke" && /Video A is ready for your yes/.test(vs[0].p.body)
          && vReady.length === 1 && vReady[0].p.url.startsWith(`/app/campaigns/${made.id}`) && /ready to check|gata de verificat/.test(vReady[0].p.title)
          && sReady.length === 1 && sReady[0].p.url === `/app/campaigns/${act.id}` && /\b3\b/.test(sReady[0].p.body)
          && lk.length === 1 && /Look-ul tău Linen shirt e gata/.test(lk[0].p.body),
          JSON.stringify({ inv5: inv5.map((x) => x.p), vs: vs.map((x) => x.p), vr: vReady.map((x) => x.p), lk: lk.map((x) => x.p), sr: sReady.map((x) => x.p) }).slice(0, 700));
      }
      await A("POST", "/auth/sign-out", {}, cA);
      check("…and a creator signing out ends her session", (await C("GET", "/me", null, cA)).status === 401);
    }
    await A("POST", "/auth/sign-out", {}, cookie);
    check("…and signing out ends the session", (await A("GET", "/agency/me", null, cookie)).status === 401);
  }

  // --- optional: one real Codex edit with a reference picture
  if (process.argv.includes("--codex")) {
    const src = process.argv[process.argv.indexOf("--codex") + 1];
    const t3 = (await call("POST", "/api/talents")).body;
    await call("PATCH", `/api/talents/${t3.id}`, { origin: "synthetic", name: "Edit Test" });
    const u = (await call("POST", `/api/talents/${t3.id}/images`, { dataUrl: `data:image/png;base64,${fs.readFileSync(src).toString("base64")}` })).body;
    const j = (await call("POST", `/api/images/${u.image}/edit`, { changes: ["the background is plain dark green"] })).body.job;
    let job;
    for (let i = 0; i < 120; i++) {
      await new Promise((res) => setTimeout(res, 5000));
      job = (await call("GET", `/api/talents/${t3.id}`)).body.jobs.find((x) => x.id === j.id);
      if (job.status === "done" || job.status === "failed") break;
    }
    check("codex edit with reference picture made a new version", job.status === "done" && job.result.images.length >= 1, job.error || "");
    const after = (await call("GET", `/api/talents/${t3.id}`)).body.images;
    check("edit links its parent", after.some((i) => i.parent_id === u.image));
    console.log("edited picture:", path.join(DATA, "media", after.find((i) => i.parent_id === u.image).file));
  }
  console.log(`\n${ok} checks passed`);
} finally {
  srv.kill();
}
