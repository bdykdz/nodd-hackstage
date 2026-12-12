// The TikTok package (the colleague's CreatorIntel database, restored into a local Postgres; CREATORINTEL_URL in .env):
// public TikTok metadata and analyses of a creator's videos, with no bio, avatar or comments. Adding a creator (2.04–2.06)
// reads their profile from it, and Claude proposes the six style rows from its style profile (text only, no pictures).
// Nothing here posts, follows or scrapes; a handle that isn't in the package can't be read yet.
import { execFile } from "node:child_process";
import { db, insert, newId, now, one } from "./db.js";
import { askJSON } from "./claude.js";
import { registerHandler, setLive } from "./jobs.js";
import { SECTIONS } from "./talents.js";
import { T, LANGS } from "./i18n.js";

db.exec(`CREATE TABLE IF NOT EXISTS tiktok_profiles(  -- what the package says about a creator on the roster, as read when added
  talent_id TEXT PRIMARY KEY, creator_id TEXT NOT NULL, username TEXT NOT NULL, display_name TEXT, verified INTEGER,
  fans INTEGER, hearts INTEGER, video_count INTEGER, captured_on TEXT, median_views INTEGER, engagement REAL,
  clips INTEGER, topics TEXT, report_sha TEXT, read_at TEXT NOT NULL)`);

const URL_ = () => process.env.CREATORINTEL_URL;
export const packageReady = () => /^postgres(ql)?:\/\//.test(URL_() || ""); // the smoke test sets it to "off"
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
  const rows = await q(`SELECT coalesce(json_agg(x ORDER BY x.fans DESC NULLS LAST), '[]') FROM (
    SELECT c.username, c.display_name, c.verified, s.fans FROM creators c
    LEFT JOIN LATERAL (SELECT fans FROM creator_snapshots WHERE creator_id=c.creator_id ORDER BY captured_on DESC LIMIT 1) s ON true) x`);
  return rows.map((r) => ({ handle: r.username, name: r.display_name, verified: !!r.verified, fans: r.fans,
    talent: one("SELECT talent_id FROM tiktok_profiles WHERE username=?", r.username)?.talent_id || null }));
}

/** A creator's profile and their latest style profile, or null when the package doesn't have them. */
export async function readProfile(handle) {
  return q(`SELECT row_to_json(x) FROM (
    SELECT c.creator_id, c.username, c.display_name, c.verified, s.fans, s.hearts, s.video_count, s.captured_on,
      r.content_md, r.content_sha, r.n_clips, r.content_json->'stats'->'sample' sample, r.content_json->'stats'->'topics' topics,
      (SELECT count(*) FROM videos v WHERE v.creator_id=c.creator_id) videos
    FROM creators c
    LEFT JOIN LATERAL (SELECT * FROM creator_snapshots WHERE creator_id=c.creator_id ORDER BY captured_on DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT * FROM creator_reports WHERE creator_id=c.creator_id AND kind='style_profile' ORDER BY generated_at DESC LIMIT 1) r ON true
    WHERE lower(c.username) = :'a1') x`, clean(handle));
}

const ROWS_SCHEMA = { type: "object", additionalProperties: false, required: ["niches", ...Object.keys(SECTIONS)], properties: {
  niches: { type: "string" }, ...Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, { type: "array", items: { type: "string" } }])) } };

/** 2.05: Nodd reads the creator from the package, and Claude proposes the six rows from their style profile. */
registerHandler("read_tiktok", async ({ talentId, handle, lang }, job) => {
  const steps = [], L = LANGS[lang] || "English";
  const done = (t) => { steps.push({ ...t, state: "done" }); setLive(job.id, [...steps]); };
  const nowStep = (t, next = []) => setLive(job.id, [...steps, { ...t, state: "now" }, ...next.map((x) => ({ ...x, state: "todo" }))]);
  const later = [T("add.watch"), T("add.rows"), T("add.phrases")];
  nowStep(T("add.find", { handle }), later);
  const p = await readProfile(handle);
  if (!p) throw new Error(`@${handle} isn't in the TikTok package.`);
  db.prepare("DELETE FROM tiktok_profiles WHERE talent_id=?").run(talentId); // a job resumed after a restart reads again
  insert("tiktok_profiles", { talent_id: talentId, creator_id: p.creator_id, username: p.username, display_name: p.display_name, verified: p.verified ? 1 : 0,
    fans: p.fans, hearts: p.hearts, video_count: p.video_count, captured_on: p.captured_on, median_views: p.sample?.median_views_non_pinned ?? null,
    engagement: p.sample?.median_engagement_rate ?? null, clips: p.n_clips, topics: JSON.stringify(p.topics || []), report_sha: p.content_sha, read_at: now() });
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
      `niches: their niches in a few words. Write in ${L}, except the phrases.`,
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
  done(T("add.phrases"));
  return { lines: n, usd };
});
