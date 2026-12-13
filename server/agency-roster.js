// The roster (2.01–2.03): the agency's creators as the agency keeps them, and each creator's page with the style profile
// the agency checks (the six rows, decided 2026-12-12). Audience and followers come later, with the TikTok package (on hold);
// until then they're "not known yet". Adding a creator and the invite (2.04–2.07) aren't here yet.
//
// The style profile is checked here: a line Nodd proposed is kept, changed or removed by the agency, and the agency can add
// its own. A changed line is a new line in its place (the old one is kept, marked removed): nothing is overwritten.
import { all, insert, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { SECTIONS, consentsOf, loadTalent, readiness } from "./talents.js";
import { enqueue, jobView } from "./jobs.js";
import { packageList, packageReady, readProfile } from "./tiktok.js";
import { pipelineOf, quoteOf } from "./tiktok-pipeline.js";
import { autoTwinOf } from "./autotwin.js";
import { onboardingOf } from "./onboarding.js";
import { looksView } from "./looks.js";
import { framesView, profileFrame, vaulted } from "./frames.js";
import { redrawView } from "./redraw.js";

const photo = profileFrame; // after vault setup: frame 1 (the face) of the main twin (server/frames.js); before, the photo shown until now
const pastOf = (t) => all(`SELECT a.id, a.title, b.name brand FROM activation_talents x JOIN activations a ON a.id=x.activation_id
  LEFT JOIN brands b ON b.id=a.brand_id WHERE x.talent_id=? ORDER BY a.created_at DESC`, t.id);

function rowOf(t) {
  const r = readiness(t);
  const tk = one("SELECT * FROM tiktok_profiles WHERE talent_id=?", t.id);
  const own = String(t.past_brands || "").split(",").map((s) => s.trim()).filter(Boolean);
  return { id: t.id, name: t.name || "", handle: t.handle || null, photo: photo(t), tiktok: tk ? { fans: tk.fans, hearts: tk.hearts, videos: tk.video_count, medianViews: tk.median_views, engagement: tk.engagement, clips: tk.clips, on: tk.captured_on, verified: !!tk.verified } : null, twin: t.avatar_image_id ? `/media/${t.avatar_image_id}` : null, niches: t.category || null, audience: t.audience || null, followers: tk?.fans ?? null,
    brands: [...new Set([...pastOf(t).map((a) => a.brand).filter(Boolean), ...own])], ready: r.usable };
}

function creatorView(t) {
  const r = readiness(t);
  const lines = all("SELECT id, section, text, status, source FROM dna WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id).filter((l) => SECTIONS[l.section]);
  const style = Object.keys(SECTIONS).map((k) => ({ key: k, lines: lines.filter((l) => l.section === k).map(({ id, text, status, source }) => ({ id, text, proposed: status !== "confirmed", by: source === "me" ? "you" : "nodd" })) }));
  const consent = t.origin === "real" ? consentsOf(t.id).filter((c) => c.active).map((c) => c.until).sort().at(-1) || null : null;
  return {
    ...rowOf(t), joined: t.created_at, origin: t.origin || null,
    vaulted: vaulted(t), // the creator finished their setup in the app (or is Ready another way): the page shows the twin, looks and rules instead of invite + setup
    style, proposed: lines.filter((l) => l.status !== "confirmed").length,
    autoTwin: autoTwinOf(t.id),
    looks: looksView(t, (id) => `/media/${id}`), // her looks, one sheet per outfit (server/looks.js), read only here; each with its three frames
    twinFrames: framesView(t.avatar_image_id, (id) => `/media/${id}`), // the main twin's three frames (profile, front, back): the page never shows the whole sheet
    redraw: redrawView(t), // "Edit my twin" in the creator app: her twin being redrawn from new photos (server/redraw.js)
    reading: (() => { const j = readJob(t.id); return j && ["queued", "running"].includes(j.status) ? { status: j.status, paid: !!JSON.parse(j.payload || "{}").pipeline } : null; })(),
    onboarding: onboardingOf(t), // what the creator gave in the app (photos, recording) and where her twin and voice are
    tiktokProfile: (() => { try { return JSON.parse(one("SELECT profile FROM tiktok_profiles WHERE talent_id=?", t.id)?.profile || "null"); } catch { return null; } })(),
    rules: {
      refused: all("SELECT kind, text FROM banned WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id).map((b) => b.text),
      exclusive: all("SELECT brand, category, until FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id),
      until: consent, synthetic: t.origin === "synthetic",
    },
    setup: [ // what makes a creator Ready, in order (the creator's own steps come with the creator app)
      { k: "setup.roster", done: true },
      { k: "setup.style", done: r.dna.ok },
      { k: "setup.twin", done: r.avatar.ok },
      { k: "setup.rules", done: r.rules.ok && !r.blocked.length },
    ],
    past: pastOf(t).map((a) => ({ id: a.id, brand: a.brand || "", title: a.title || "" })),
  };
}

const lineOf = (id) => {
  const l = one("SELECT * FROM dna WHERE id=? AND deleted_at IS NULL", id);
  if (!l || !SECTIONS[l.section]) throw E(404, "err.noLine", {}, "That line isn't in the profile.");
  return l;
};
const text600 = (s) => {
  const x = String(s ?? "").trim().slice(0, 600);
  if (!x) throw E(400, "err.emptyLine", {}, "Write the line first.");
  return x;
};

/** /roster…: returns the answer, or undefined when the path isn't the roster's. */
/** The reading page (2.05): live steps (kept for a paid reading, so they stay after it ends) and, for a paid one, its money. */
function readingOf(t) {
  const j = readJob(t.id), v = j && jobView(j), pr = j && pipelineOf(j.id);
  let kept = null; try { kept = JSON.parse(pr?.steps || "null"); } catch { /* none */ }
  return { name: t.name, handle: t.handle, job: v ? { status: v.status, steps: Array.isArray(v.live) ? v.live : kept || [], error: v.error, result: v.result, started: v.started_at || v.created_at } : null,
    pipeline: pr ? { status: pr.status, max: pr.max_usd, usd: pr.usd, minutes: quoteOf(pr.handle).minutes } : j && v?.payload?.pipeline ? { status: "queued", max: v.payload.pipeline.max, usd: null, minutes: quoteOf("").minutes } : null };
}
const readJob = (tid) => one("SELECT * FROM jobs WHERE talent_id=? AND kind IN ('read_tiktok','mock_tiktok') ORDER BY created_at DESC LIMIT 1", tid);
const adding = new Set(); // handles being added right now: a double click never starts two paid readings
async function addCreator(b, lang) {
  const handle = String(b?.handle || "").trim().replace(/^@/, "");
  const key = handle.toLowerCase();
  if (key && adding.has(key)) throw E(409, "err.onRoster", { handle }, `@${handle} is on your roster already.`);
  if (key) adding.add(key);
  try { return await addCreatorOnce(b, lang, handle); } finally { adding.delete(key); }
}
/** 2.04: add a creator from their TikTok handle; Nodd reads them from the TikTok package (2.05), then the agency checks the rows (2.06).
 *  A handle the package doesn't have gets a quote (no creator made, nothing bought); "Read from TikTok · at most $3" sends
 *  buy: true with that maximum, which makes the creator and starts the paid reading once. */
async function addCreatorOnce(b, lang, handle) {
  const name = String(b?.name || "").trim().slice(0, 200);
  const without = !!b?.without; // the owner (2026-12-13): a creator can join without TikTok data; their style profile is written by hand
  const mock = !handle && !without; // the demo (owner, 2026-12-13): no handle → no scraping; a made-up TikTok profile so the creator isn't left incomplete
  if (handle && !/^[\w.]{2,40}$/.test(handle)) throw E(400, "err.handle", {}, "Write their TikTok handle.");
  if (!name) throw E(400, "err.name", {}, "Write their name.");
  const email = String(b?.email || "").trim().slice(0, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw E(400, "err.email", {}, "That email doesn't look right.");
  if (handle && (one("SELECT 1 FROM tiktok_profiles WHERE lower(username)=lower(?)", handle) || one("SELECT 1 FROM talents WHERE lower(handle)=lower(?) AND withdrawn_at IS NULL", `@${handle}`)))
    throw E(409, "err.onRoster", { handle }, `@${handle} is on your roster already.`);
  if (email && one("SELECT 1 FROM talents WHERE lower(email)=lower(?) AND withdrawn_at IS NULL", email)) throw E(409, "err.emailOnRoster", { email }, `${email} is on your roster already.`);
  if (mock) {
    const t = insert("talents", { id: newId("tal"), name, handle: null, kind: "creator", origin: "real", email: email || null,
      rate: String(b?.rate || "").trim().slice(0, 100) || null, past_brands: String(b?.brands || "").trim().slice(0, 500) || null, created_at: now(), updated_at: now() });
    const job = enqueue("mock_tiktok", t.id, { talentId: t.id, name, brands: String(b?.brands || "").trim().slice(0, 500), lang });
    return { id: t.id, job: jobView(job) };
  }
  let p = null, buy = null;
  if (!without && handle) {
    if (!packageReady()) throw E(409, "err.noPackage", {}, "The TikTok package isn't set up.");
    p = await readProfile(handle);
    if (!p) {
      const quote = quoteOf(handle);
      if (!b?.buy) return { id: null, job: null, quote }; // not in the package: the price first, nothing made or bought
      if (!quote.ready) throw E(409, "err.noPipeline", {}, "Nodd can't read new TikTok profiles on this server.");
      if (Number(b.max) !== quote.max) throw E(409, "err.quoteChanged", { max: quote.max.toFixed(2) }, `The price changed: at most $${quote.max.toFixed(2)} now. Check it and click again.`);
      buy = { max: quote.max };
    }
  }
  // a real person: their consent, photos and voice come from them (the invite); until then they aren't Ready
  const t = insert("talents", { id: newId("tal"), name, handle: p ? `@${p.username}` : handle ? `@${handle}` : null, kind: "creator", origin: "real", email: email || null,
    rate: String(b?.rate || "").trim().slice(0, 100) || null, past_brands: String(b?.brands || "").trim().slice(0, 500) || null, created_at: now(), updated_at: now() });
  if (!p && !buy) return { id: t.id, job: null };
  const job = enqueue("read_tiktok", t.id, { talentId: t.id, handle: p ? p.username : handle.toLowerCase(), lang, ...(buy ? { pipeline: buy } : {}) });
  return { id: t.id, job: jobView(job) };
}

export async function rosterApi(M, p, body, L, lang) {
  if (M === "GET" && p === "/roster/package") return { creators: packageReady() ? await packageList() : [], ready: packageReady() };
  if (M === "POST" && p === "/roster/add") return addCreator(body, lang || "en");
  if (M === "GET" && p === "/roster") {
    const list = all("SELECT * FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map(rowOf);
    return { creators: list, ready: list.filter((c) => c.ready).length };
  }
  const m = p.match(/^\/roster\/([\w-]+)(\/.*)?$/);
  if (!m) return undefined;
  const t = one("SELECT * FROM talents WHERE id=? AND withdrawn_at IS NULL", m[1]);
  if (!t) throw E(404, "err.noCreator", {}, "That creator isn't on your roster.");
  const rest = m[2] || "";
  if (M === "GET" && !rest) return creatorView(loadTalent(t.id));
  if (M === "POST" && rest === "/read-tiktok") { // read again from TikTok, at the quote: the agency's click on its maximum
    const handle = String(t.handle || "").replace(/^@/, "");
    if (!handle) throw E(400, "err.handle", {}, "Write their TikTok handle.");
    if (one("SELECT 1 FROM tiktok_profiles WHERE talent_id=?", t.id)) throw E(409, "err.hasProfile", {}, "Their TikTok profile is read already.");
    const j = readJob(t.id); if (j && ["queued", "running"].includes(j.status)) throw E(409, "err.reading", {}, "Their TikTok profile is being read.");
    const inPkg = packageReady() ? await readProfile(handle) : null;
    let pipeline = null;
    if (!inPkg) {
      const quote = quoteOf(handle);
      if (!body?.buy) return { quote };
      if (!quote.ready) throw E(409, "err.noPipeline", {}, "Nodd can't read new TikTok profiles on this server.");
      if (Number(body.max) !== quote.max) throw E(409, "err.quoteChanged", { max: quote.max.toFixed(2) }, `The price changed: at most $${quote.max.toFixed(2)} now. Check it and click again.`);
      pipeline = { max: quote.max };
    }
    const job = enqueue("read_tiktok", t.id, { talentId: t.id, handle: inPkg ? inPkg.username : handle.toLowerCase(), lang, ...(pipeline ? { pipeline } : {}) });
    return { id: t.id, job: jobView(job) };
  }
  if (M === "GET" && rest === "/reading") return readingOf(t);
  if (M === "POST" && rest === "/style") { // the agency's own line
    if (!SECTIONS[body?.section]) throw E(400, "err.noLine", {}, "That line isn't in the profile.");
    insert("dna", { id: newId("dna"), talent_id: t.id, section: body.section, text: text600(body.text), status: "confirmed", source: "me", created_at: now(), updated_at: now() });
  } else if (M === "POST" && rest === "/style/keep-all") { // "Looks right": every proposed line is kept as it is
    for (const l of all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL AND status!='confirmed'", t.id)) if (SECTIONS[l.section]) update("dna", l.id, { status: "confirmed", updated_at: now() });
  } else {
    const lm = rest.match(/^\/style\/([\w-]+)(\/keep)?$/);
    if (!lm) return undefined;
    const l = lineOf(lm[1]);
    if (l.talent_id !== t.id) throw E(404, "err.noLine", {}, "That line isn't in the profile.");
    if (M === "POST" && lm[2]) update("dna", l.id, { status: "confirmed", updated_at: now() });
    else if (M === "PUT" && !lm[2]) { // changed: a new confirmed line in its place, the old one kept as removed
      const text = text600(body?.text);
      if (text !== l.text) {
        insert("dna", { id: newId("dna"), talent_id: t.id, section: l.section, text, status: "confirmed", source: l.source === "me" ? "me" : "model+me", created_at: l.created_at, updated_at: now() });
        update("dna", l.id, { deleted_at: now() });
      } else update("dna", l.id, { status: "confirmed", updated_at: now() });
    } else if (M === "DELETE" && !lm[2]) update("dna", l.id, { deleted_at: now() });
    else return undefined;
  }
  update("talents", t.id, { updated_at: now() });
  return creatorView(loadTalent(t.id));
}
