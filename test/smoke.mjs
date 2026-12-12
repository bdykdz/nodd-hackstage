// Smoke test on a throwaway data folder (.cache/test-data). No Claude calls; one optional Codex edit (--codex).
// Run: node test/smoke.mjs [--codex]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";

const ROOT = path.resolve(import.meta.dirname, "..");
const DATA = path.join(ROOT, ".cache", "test-data");
fs.rmSync(DATA, { recursive: true, force: true });
const PORT = 4391, B = `http://127.0.0.1:${PORT}`;
const srv = spawn("node", ["server/index.js"], { cwd: ROOT, env: { ...process.env, PORT, NODD_DATA: DATA, NODD_VIDEO_MODELS: "test/fixtures/video-models.json", OPENROUTER_API_KEY: "dummy-smoke-never-sent", NODD_FAKE_OPENROUTER: "1" }, stdio: ["ignore", "pipe", "inherit"] });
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
  for (const s of ["think", "look", "sound", "move"]) await call("POST", `/api/talents/${syn.id}/dna`, { section: s, text: `line ${s}` });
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
  // real cards: here OpenRouter is replaced by the fake transport (NODD_FAKE_OPENROUTER), so nothing leaves the machine
  let rc = (await call("POST", "/api/clips/cards", omni)).body;
  check("a real card shows the cap and the maximum", rc.mode === "real" && rc.status === "card" && rc.max_usd >= rc.estimate_usd && rc.cap.over === true);
  r = await call("POST", `/api/clips/${rc.id}/approve`, { code: rc.approval_code });
  check("no buying without a cap", r.status === 409 && /cap/.test(r.body.error));
  await call("PUT", "/api/clips/cap", { usd: 0.01 });
  r = await call("POST", `/api/clips/${rc.id}/approve`, { code: rc.approval_code });
  check("a card over the cap can't be approved", r.status === 409 && /over your cap/.test(r.body.error));
  await call("PUT", "/api/clips/cap", { usd: rc.max_usd * 1.5 });
  const rc2 = (await call("POST", "/api/clips/cards", { ...omni, prompt: "Another test." })).body;
  const both = await Promise.all([rc, rc2].map((c) => call("POST", `/api/clips/${c.id}/approve`, { code: c.approval_code })));
  check("two clicks at once can't both pass the cap", both.filter((x) => x.status === 200).length === 1 && both.some((x) => x.status === 409 && /over your cap/.test(x.body.error)), JSON.stringify(both.map((x) => x.status)));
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
  r = await call("GET", `/api/activations/${actId}/director/preview?treatment_id=${mine.id}`);
  const op = r.body.text || "";
  const at = (s) => op.indexOf(s);
  check("the opening message is in the doc's order", r.status === 200 && at("Today's date is") === 0 && at("THE TREATMENT: my own\n\nmy own") > 0 && at("THE TREATMENT") < at("REQUIRED") && at("REQUIRED") < at("THE TALENT") && at("THE TALENT") < at("Picture “sheet B”: the talent's avatar for this film")
    && at("Picture “sheet B”") < at("WANTED AND DOESN'T EXIST:\n- a product photo") && at("WANTED") < at("THE VIDEO MODEL: bytedance/seedance-2.5") && at("THE VIDEO MODEL") < at("The craft notes you can open with @@READ:\n- ") && op.includes("Exact line.  Two spaces.")
    && op.includes("The owner has fixed the length: 12 seconds.") && op.includes("The owner has fixed the shape: 9:16."), op.slice(0, 3000));
  const shapeDoc = ddoc.split("### A shape that has worked\n")[1].split("\n### ")[0].trim();
  check("the opening message has the note “A shape that has worked” in full, after the model facts, under THE SHAPE TO WRITE IN",
    shapeDoc.startsWith("Write in this shape unless the film clearly needs another") && op.includes(`THE SHAPE TO WRITE IN\n\n${shapeDoc}`) && at("THE VIDEO MODEL") < at("THE SHAPE TO WRITE IN") && at("THE SHAPE TO WRITE IN") < at("The craft notes you can open with @@READ:") && /\n- A shape that has worked\n/.test(op));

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
