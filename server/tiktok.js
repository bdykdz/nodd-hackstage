// The TikTok package (the colleague's CreatorIntel database, restored into a local Postgres; CREATORINTEL_URL in .env):
// public TikTok metadata and analyses of a creator's videos, with no bio, avatar or comments. Adding a creator (2.04–2.06)
// reads their profile from it, and Claude proposes the six style rows from its style profile (text only, no pictures).
// Nothing here posts, follows or scrapes. A handle that isn't in the package is read from TikTok by the colleague's pipeline
// (server/tiktok-pipeline.js), paid, only after the agency's click on its quote; then the same reading follows.
import { execFile } from "node:child_process";
import { db, insert, newId, now, one, getSetting, setSetting } from "./db.js";
import { askJSON } from "./claude.js";
import { enqueue, registerHandler, setLive } from "./jobs.js";
import { SECTIONS } from "./talents.js";
import { T, LANGS } from "./i18n.js";
import { fakePackage, fakePipeline, fakeRunsSince, pipelineOf, runPipeline } from "./tiktok-pipeline.js";

db.exec(`CREATE TABLE IF NOT EXISTS tiktok_profiles(  -- what the package says about a creator on the roster, as read when added
  talent_id TEXT PRIMARY KEY, creator_id TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT, verified INTEGER,
  fans INTEGER, hearts INTEGER, video_count INTEGER, captured_on TEXT, median_views INTEGER, engagement REAL,
  clips INTEGER, topics TEXT, report_sha TEXT, read_at TEXT NOT NULL)`);
if (!db.prepare("PRAGMA table_info(talents)").all().some((c) => c.name === "audience")) db.exec("ALTER TABLE talents ADD COLUMN audience TEXT"); // who watches them, from the style profile
const AUDIENCE = "audience: who watches them, in one or two short lines (who it speaks to, what they come for and react to), drawn from the profile; no numbers, ages or places the profile doesn't support.";
const setAudience = (talentId, a) => { if (a && String(a).trim()) db.prepare("UPDATE talents SET audience=COALESCE(NULLIF(audience,''), ?), updated_at=? WHERE id=?").run(String(a).trim(), now(), talentId); };
if (!db.prepare("PRAGMA table_info(tiktok_profiles)").all().some((c) => c.name === "profile")) db.exec("ALTER TABLE tiktok_profiles ADD COLUMN profile TEXT"); // the style profile, compacted (profileOf)

const URL_ = () => process.env.CREATORINTEL_URL;
export const packageReady = () => fakePipeline() || /^postgres(ql)?:\/\//.test(URL_() || ""); // the smoke test: "off", with a fake package
/** One query against the package; returns the parsed JSON the query builds (or null). */
function q(sql, ...args) {
  return new Promise((resolve, reject) => {
    if (!URL_()) return reject(new Error("The TikTok package isn't set up (CREATORINTEL_URL)."));
    const vars = args.flatMap((a, i) => ["-v", `a${i + 1}=${a}`]);
    // the query goes in on stdin, so psql fills in :'a1' (quoted for SQL) itself
    const ch = execFile("psql", [URL_(), "-X", "-At", "-v", "ON_ERROR_STOP=1", ...vars, "-f", "-"], { maxBuffer: 64 << 20, timeout: 30000 }, (err, out) => {
      if (err) return reject(new Error(`The TikTok package didn't answer: ${String(err.message).slice(0, 200)}`));
      const s = out.trim(); resolve(s ? JSON.parse(s) : null);
    });
    ch.stdin.end(sql);
  });
}
const clean = (h) => String(h || "").trim().replace(/^@/, "").toLowerCase();

/** Every creator in the package, with whether they're on the roster already. */
export async function packageList() {
  if (fakePipeline()) return [...fakePackage.values()].map((p) => ({ handle: p.username, name: p.display_name, verified: false, fans: p.fans,
    talent: one("SELECT talent_id FROM tiktok_profiles WHERE username=?", p.username)?.talent_id || null }));
  const rows = await q(`SELECT coalesce(json_agg(x ORDER BY x.fans DESC NULLS LAST), '[]') FROM (
    SELECT c.username, c.display_name, c.verified, s.fans FROM creators c
    LEFT JOIN LATERAL (SELECT fans FROM creator_snapshots WHERE creator_id=c.creator_id ORDER BY captured_on DESC LIMIT 1) s ON true) x`);
  return rows.map((r) => ({ handle: r.username, name: r.display_name, verified: !!r.verified, fans: r.fans,
    talent: one("SELECT talent_id FROM tiktok_profiles WHERE username=?", r.username)?.talent_id || null }));
}

/** A creator's profile and their latest style profile, or null when the package doesn't have them. */
export async function readProfile(handle) {
  if (fakePipeline()) return fakePackage.get(clean(handle)) || null;
  return q(`SELECT row_to_json(x) FROM (
    SELECT c.creator_id, c.username, c.display_name, c.verified, s.fans, s.hearts, s.video_count, s.captured_on,
      r.content_md, r.content_sha, r.n_clips, r.content_json->'stats'->'sample' sample, r.content_json->'stats'->'topics' topics,
      r.content_json->'stats' stats, r.content_json->'synthesis' synthesis, r.content_json->'signature_phrases' phrases, r.generated_at,
      (SELECT count(*) FROM videos v WHERE v.creator_id=c.creator_id) videos
    FROM creators c
    LEFT JOIN LATERAL (SELECT * FROM creator_snapshots WHERE creator_id=c.creator_id ORDER BY captured_on DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT * FROM creator_reports WHERE creator_id=c.creator_id AND kind='style_profile' ORDER BY generated_at DESC LIMIT 1) r ON true
    WHERE lower(c.username) = :'a1') x`, clean(handle));
}

/** The package's `runs` rows (one per pipeline step, with its cost) for a handle since a time: what a reading cost. */
export async function runsSince(handle, iso) {
  if (fakePipeline()) return fakeRunsSince(clean(handle));
  return q(`SELECT coalesce(json_agg(json_build_object('step', step, 'status', status, 'usd', est_cost_usd::float8) ORDER BY id), '[]')
    FROM runs WHERE params->>'handle' = :'a1' AND started_at >= (:'a2')::timestamptz - interval '5 seconds'`, clean(handle), iso);
}

/** What Nodd keeps of the package's style profile for the creator page: the numbers, the claims with their strength and how many
 *  clip moments back each, the phrases they say. No clip ids or quotes from clips (the package is minimised; linking clips is an open question). */
export function profileOf(p) {
  const st = p?.stats || {}, rh = st.rhythm || {}, med = (k) => rh[k]?.median ?? null;
  const dist = (xs) => (Array.isArray(xs) ? xs : []).map((x) => ({ value: x.value, share: x.share, n: x.n_clips }));
  const syn = p?.synthesis || {};
  return {
    from: st.sample?.date_from || null, to: st.sample?.date_to || null, clips: st.sample?.n_clips ?? p?.n_clips ?? null, sponsored: st.sample?.n_sponsored ?? null,
    rhythm: { duration_s: med("duration_s"), wpm: med("creator_wpm"), cuts_per_10s: med("cuts_per_10s"), shot_s: med("shot_median_s"), first_word_s: med("first_word_s"),
      own_words: med("creator_share_of_words"), speak_first_second: rh.clips_speaking_in_first_second ?? null, with_speech: rh.clips_with_speech ?? null },
    topics: dist(st.topics), formats: dist(st.formats), hooks: dist(st.hook_types), tone: dist(st.primary_tone),
    sections: Object.entries(syn).filter(([, v]) => Array.isArray(v)).map(([key, v]) => ({ key, claims: v.map((c) => ({ text: String(c.claim || ""), strength: c.strength || null, n: (c.evidence || []).length })) })),
    phrases: (Array.isArray(p?.phrases) ? p.phrases : []).map((x) => ({ text: x.canonical, note: x.note || null, n: x.n_clips ?? null })).filter((x) => x.text),
    at: p?.generated_at || null,
  };
}

const ROWS_SCHEMA = { type: "object", additionalProperties: false, required: ["niches", "audience", ...Object.keys(SECTIONS)], properties: {
  niches: { type: "string" }, audience: { type: "string" }, ...Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, { type: "array", items: { type: "string" } }])) } };

/** 2.05: Nodd reads the creator from the package, and Claude proposes the six rows from their style profile. */
registerHandler("read_tiktok", async ({ talentId, handle, lang, pipeline }, job) => {
  const steps = [], L = LANGS[lang] || "English";
  const keep = (s) => { setLive(job.id, s); if (pipeline) db.prepare("UPDATE tiktok_pipeline_runs SET steps=? WHERE job_id=?").run(JSON.stringify(s), job.id); };
  if (pipeline) { // not in the package: the paid reading the agency clicked for, once
    const { usd } = await runPipeline({ job, talentId, handle, max: pipeline.max, runsSince, show: (s) => keep(s.filter((x) => x.state !== "info").concat(s.filter((x) => x.state === "info"))) });
    steps.push({ ...T("add.pRead", { usd: usd.toFixed(2) }), state: "done" });
  }
  const done = (t) => { steps.push({ ...t, state: "done" }); keep([...steps]); };
  const nowStep = (t, next = []) => keep([...steps, { ...t, state: "now" }, ...next.map((x) => ({ ...x, state: "todo" }))]);
  const later = [T("add.watch"), T("add.rows"), T("add.phrases")];
  nowStep(T("add.find", { handle }), later);
  const p = await readProfile(handle);
  if (!p) throw new Error(pipeline ? `The reading finished, but the TikTok package has no profile for @${handle}.` : `@${handle} isn't in the TikTok package.`);
  db.prepare("DELETE FROM tiktok_profiles WHERE talent_id=?").run(talentId); // a job resumed after a restart reads again
  insert("tiktok_profiles", { talent_id: talentId, creator_id: p.creator_id, username: p.username, display_name: p.display_name, verified: p.verified ? 1 : 0,
    fans: p.fans, hearts: p.hearts, video_count: p.video_count, captured_on: p.captured_on, median_views: p.sample?.median_views_non_pinned ?? null,
    engagement: p.sample?.median_engagement_rate ?? null, clips: p.n_clips, topics: JSON.stringify(p.topics || []), report_sha: p.content_sha, profile: JSON.stringify(profileOf(p)), read_at: now() });
  done(T("add.found", { fans: p.fans ?? 0, videos: p.video_count ?? 0 }));
  if (!p.content_md) throw new Error(`The package has no style profile for @${handle} yet.`);
  done(T("add.watched", { n: p.n_clips || 0 }));
  nowStep(T("add.rows"), [T("add.phrases")]);
  const { data, usd } = await askJSON({
    purpose: "style rows from TikTok", talentId, jobId: job.id, effort: "medium", schema: ROWS_SCHEMA,
    system: [
      "An agency is adding a creator to its roster. Below is a style profile written from an analysis of their public TikTok videos.",
      `Propose their style profile for Nodd, in six rows: ${Object.entries(SECTIONS).map(([k, v]) => `${k} = ${v}`).join("; ")}.`,
      "A handful of short, concrete lines per row, each drawn from the profile; nothing the profile doesn't support. Phrases they say stay in their own words and language.",
      `niches: their niches in a few words. ${AUDIENCE} Write in ${L}, except the phrases.`,
    ].join("\n"),
    content: [{ type: "text", text: `@${p.username} (${p.display_name || ""})\n\n<<<PROFILE\n${p.content_md.slice(0, 60000)}\nPROFILE>>>` }],
  });
  done(T("add.rows"));
  let n = 0;
  for (const s of Object.keys(SECTIONS)) for (const text of data[s] || []) {
    insert("dna", { id: newId("dna"), talent_id: talentId, section: s, text, status: "proposed", source: "model", job_id: job.id, created_at: now(), updated_at: now() });
    n++;
  }
  db.prepare("UPDATE talents SET category=COALESCE(NULLIF(category,''), ?), updated_at=? WHERE id=?").run(data.niches || null, now(), talentId);
  setAudience(talentId, data.audience);
  done(T("add.phrases"));
  return { lines: n, usd, tiktokUsd: pipeline ? pipelineOf(job.id)?.usd ?? null : null };
});

// Creators read before the profile was kept: fill it in once from the package (free; a read, nothing posted).
if (packageReady() && !fakePipeline()) setTimeout(async () => {
  for (const r of db.prepare("SELECT talent_id, username FROM tiktok_profiles WHERE profile IS NULL").all()) {
    try { const p = await readProfile(r.username); if (p) db.prepare("UPDATE tiktok_profiles SET profile=? WHERE talent_id=?").run(JSON.stringify(profileOf(p)), r.talent_id); }
    catch (e) { console.error(`TikTok profile for @${r.username}: ${e.message}`); }
  }
}, 2000).unref();

// ---- Demo: a creator added with no TikTok handle (the owner, 2026-12-13: "for this demo, Read their profile without a
// handle doesn't scrape; generate a mock style profile and the data that would have been extracted, so the creator isn't
// left incomplete; not the same mock for everyone, be creative"). Claude invents a plausible Romanian TikTok creator for
// the name given: the numbers, the package's style profile (claims, phrases, distributions) and Nodd's six style rows.
// Nothing is scraped and nothing about the real person is looked up. tiktok_profiles.mock marks it in the database.
if (!db.prepare("PRAGMA table_info(tiktok_profiles)").all().some((c) => c.name === "mock")) db.exec("ALTER TABLE tiktok_profiles ADD COLUMN mock INTEGER");
const SEEDS = ["street food", "fitness la sală de cartier", "gaming", "skincare pentru bărbați", "DIY și renovări", "viață de student", "comedie de familie",
  "mașini și tuning", "fashion second-hand", "cafea de specialitate", "pescuit", "tech și gadgeturi", "parenting", "călătorii low-cost", "muzică și cover-uri",
  "fotbal de cartier", "gătit tradițional", "productivitate și antreprenoriat", "animale de companie", "dans", "make-up artistic", "istorie povestită", "satiră politică ușoară",
  "outdoor și drumeții", "barbering", "board games", "plante de apartament", "finanțe personale", "pranks", "ASMR", "horror povestit", "viață la țară", "skateboarding", "cosplay"];
const pick = (n) => [...SEEDS].sort(() => Math.random() - 0.5).slice(0, n);
const DIST = { type: "array", items: { type: "object", additionalProperties: false, required: ["value", "share", "n"], properties: { value: { type: "string" }, share: { type: "number" }, n: { type: "integer" } } } };
const SEC_KEYS = ["persona_summary", "content_pillars", "hook_patterns", "structure_patterns", "humor_and_tone", "voice_and_language", "recurring_characters_and_bits", "production_style", "brand_integrations", "what_works_hypotheses", "writing_guidelines_do", "writing_guidelines_avoid", "open_questions"];
const MOCK_SCHEMA = { type: "object", additionalProperties: false,
  required: ["username", "display_name", "verified", "fans", "hearts", "video_count", "median_views", "engagement", "clips", "sponsored", "rhythm", "topics", "formats", "hooks", "tone", "sections", "phrases", "niches", "audience", ...Object.keys(SECTIONS).map((k) => `row_${k}`)],
  properties: {
    username: { type: "string" }, display_name: { type: "string" }, verified: { type: "boolean" }, fans: { type: "integer" }, hearts: { type: "integer" }, video_count: { type: "integer" },
    median_views: { type: "integer" }, engagement: { type: "number" }, clips: { type: "integer" }, sponsored: { type: "integer" },
    rhythm: { type: "object", additionalProperties: false, required: ["duration_s", "wpm", "cuts_per_10s", "shot_s", "first_word_s", "own_words", "speak_first_second", "with_speech"],
      properties: Object.fromEntries(["duration_s", "wpm", "cuts_per_10s", "shot_s", "first_word_s", "own_words"].map((k) => [k, { type: "number" }]).concat([["speak_first_second", { type: "integer" }], ["with_speech", { type: "integer" }]])) },
    topics: DIST, formats: DIST, hooks: DIST, tone: DIST,
    sections: { type: "array", items: { type: "object", additionalProperties: false, required: ["key", "claims"], properties: { key: { type: "string", enum: SEC_KEYS },
      claims: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "strength", "n"], properties: { text: { type: "string" }, strength: { type: "string", enum: ["strong", "moderate", "weak"] }, n: { type: "integer" } } } } } } },
    phrases: { type: "array", items: { type: "object", additionalProperties: false, required: ["text", "note", "n"], properties: { text: { type: "string" }, note: { type: "string" }, n: { type: "integer" } } } },
    niches: { type: "string" }, audience: { type: "string" }, ...Object.fromEntries(Object.keys(SECTIONS).map((k) => [`row_${k}`, { type: "array", items: { type: "string" } }])),
  } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

registerHandler("mock_tiktok", async ({ talentId, name, brands, lang }, job) => {
  const L = LANGS[lang] || "English", steps = [];
  const done = (t) => { steps.push({ ...t, state: "done" }); setLive(job.id, [...steps]); };
  const nowStep = (t, next = []) => setLive(job.id, [...steps, { ...t, state: "now" }, ...next.map((x) => ({ ...x, state: "todo" }))]);
  nowStep(T("add.find", { handle: name }), [T("add.watch"), T("add.rows"), T("add.phrases")]);
  const seeds = pick(3), clips = 38 + Math.floor(Math.random() * 13);
  const { data, usd } = await askJSON({
    purpose: "demo TikTok profile", talentId, jobId: job.id, effort: "medium", schema: MOCK_SCHEMA,
    system: [
      "This is a product demo. An agency adds a Romanian TikTok creator to its roster; Nodd would normally read their public TikTok videos and write a style profile.",
      "Here there is no TikTok data, so invent a plausible, specific, vivid fictional Romanian TikTok creator for the name given: their niche, persona, recurring bits, how they open videos, how they talk, what their audience reacts to.",
      "Be creative and particular, not generic: a real-feeling person with quirks, running jokes, a signature catchphrase or two, a particular setting. Make them clearly different from a typical lifestyle creator.",
      `Numbers must be coherent with each other (hearts ≈ 20–80 × fans, median views vs fans, engagement 0.02–0.15, ${clips} clips analysed, shares in each distribution summing to about 1 with n = share × clips).`,
      "rhythm: medians over their clips (duration in s, words per minute of their own speech, cuts per 10 s, typical shot length in s, first word in s, own_words = their share of the words 0–1), speak_first_second and with_speech are clip counts.",
      "topics/formats/hooks/tone: 3–6 values each, short snake_case English labels like the analyser uses (e.g. talking_head, skit, bold_claim, playful).",
      `sections: every key once (${SEC_KEYS.join(", ")}), 2–4 claims each, written in Romanian like the analyser writes, each with a strength and the number of clip moments that back it.`,
      "phrases: 12–20 things they say again and again, in Romanian as they'd say them, each with a short Romanian note and how many clips it appears in.",
      `Then Nodd's six style rows: ${Object.entries(SECTIONS).map(([k, v]) => `row_${k} = ${v}`).join("; ")}; a handful of short concrete lines each, drawn from the profile you invented, in ${L} (phrases stay in Romanian). niches: a few words, in ${L}. The ${AUDIENCE.replace("drawn from the profile", "consistent with the creator you invented")} In ${L}.`,
      "username: a believable TikTok handle for them (lowercase, no @). Don't use real public figures.",
    ].join("\n"),
    content: [{ type: "text", text: `Name: ${name}${brands ? `\nBrands they've worked with (the agency says): ${brands}` : ""}\nIdeas you may use or ignore: ${seeds.join("; ")}` }],
  });
  const today = new Date(), from = new Date(today - 88 * 864e5);
  const profile = { from: from.toISOString().slice(0, 10), to: today.toISOString().slice(0, 10), clips: data.clips || clips, sponsored: data.sponsored, rhythm: data.rhythm,
    topics: data.topics, formats: data.formats, hooks: data.hooks, tone: data.tone, sections: data.sections, phrases: data.phrases, at: now() };
  await sleep(1500);
  db.prepare("DELETE FROM tiktok_profiles WHERE talent_id=?").run(talentId);
  insert("tiktok_profiles", { talent_id: talentId, creator_id: `mock_${talentId}`, username: data.username, display_name: data.display_name, verified: data.verified ? 1 : 0,
    fans: data.fans, hearts: data.hearts, video_count: data.video_count, captured_on: profile.to, median_views: data.median_views, engagement: data.engagement, clips: profile.clips,
    topics: JSON.stringify(data.topics.map((x) => ({ value: x.value, share: x.share, n_clips: x.n }))), report_sha: null, profile: JSON.stringify(profile), mock: 1, read_at: now() });
  db.prepare("UPDATE talents SET handle=COALESCE(handle, ?), updated_at=? WHERE id=?").run(`@${data.username}`, now(), talentId);
  done(T("add.found", { fans: data.fans ?? 0, videos: data.video_count ?? 0 }));
  await sleep(1200); done(T("add.watched", { n: profile.clips }));
  nowStep(T("add.rows"), [T("add.phrases")]); await sleep(1200); done(T("add.rows"));
  let n = 0;
  for (const s of Object.keys(SECTIONS)) for (const text of data[`row_${s}`] || []) {
    insert("dna", { id: newId("dna"), talent_id: talentId, section: s, text, status: "proposed", source: "model", job_id: job.id, created_at: now(), updated_at: now() });
    n++;
  }
  db.prepare("UPDATE talents SET category=COALESCE(NULLIF(category,''), ?), updated_at=? WHERE id=?").run(data.niches || null, now(), talentId);
  setAudience(talentId, data.audience);
  done(T("add.phrases"));
  return { lines: n, usd, mock: true };
});

// Creators whose style profile was made before it gave the audience: work it out once from what Nodd already holds (the
// kept style profile and the six rows); one short Claude call each, made once, never retried by itself.
const AUD_SCHEMA = { type: "object", additionalProperties: false, required: ["audience"], properties: { audience: { type: "string" } } };
registerHandler("audience_fill", async ({ talentId, lang }, job) => {
  const t = one("SELECT name, category FROM talents WHERE id=?", talentId), tp = one("SELECT username, profile FROM tiktok_profiles WHERE talent_id=?", talentId);
  const rows = db.prepare("SELECT section, text FROM dna WHERE talent_id=? AND status!='removed' ORDER BY section").all(talentId);
  const { data, usd } = await askJSON({
    purpose: "audience from the style profile", talentId, jobId: job.id, effort: "low", schema: AUD_SCHEMA,
    system: `An agency has a creator on its roster with the style profile below (from their TikTok videos). ${AUDIENCE} Write in ${LANGS[lang] || "English"}.`,
    content: [{ type: "text", text: `${t?.name || ""}${tp?.username ? ` (@${tp.username})` : ""}${t?.category ? ` · ${t.category}` : ""}\n\n${rows.map((r) => `${r.section}: ${r.text}`).join("\n")}\n\n<<<PROFILE\n${(tp?.profile || "").slice(0, 40000)}\nPROFILE>>>` }],
  });
  setAudience(talentId, data.audience);
  return { usd };
});
if (!process.env.NODD_NO_CLAUDE && !fakePipeline()) setTimeout(() => {
  for (const r of db.prepare("SELECT t.id FROM talents t JOIN tiktok_profiles tp ON tp.talent_id=t.id WHERE (t.audience IS NULL OR t.audience='') AND tp.profile IS NOT NULL").all()) {
    if (getSetting(`audience:${r.id}`)) continue; // once per creator
    setSetting(`audience:${r.id}`, { at: now() });
    console.log(`audience: working it out for ${r.id} from the style profile`);
    enqueue("audience_fill", r.id, { talentId: r.id, lang: "en" });
  }
}, 3000).unref();
