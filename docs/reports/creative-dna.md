# Creative DNA: what the colleague built, and how it could feed Nodd

Written 2026-12-13 by an agent, read-only research: no code changed. Sources were the two projects in `~/imports`, the restored
CreatorIntel database (`creatorintel-db`, 127.0.0.1:5434, read through `CREATORINTEL_URL` with read-only transactions) and the
ads-library dump file (read with `pg_restore` to a scratch file, not restored anywhere). No personal data is copied here:
creators are not named, no transcripts, bios, captions or ad copy are quoted. Counts are from the database or dump as of
2026-12-13 01:00 UTC, before @selly was added (see the end).

"Creative DNA" in the colleague's work means three different things, in two projects:

| Thing | Project | What it is about | Size today | Fresh as of |
|---|---|---|---|---|
| **Creator style profile** (Pipeline A) | `hackstage_influencer_scrapper` (CreatorIntel) | one creator: how they hook, structure, talk, joke, edit, integrate brands, each claim citing clip moments | 4 creators, 200 posts, 174 analysed clips, 9 profiles | 2026-12-12 |
| **Trend archive, "creative brain"** (Pipeline B) | same project | reusable cultural references written as ad-script templates: film quotes, memes, viral formats, TikTok trends | 445 trends, 217 trend signals | classics 2026-12-12 (model knowledge); live signals one scrape, 2026-12-12 |
| **Ad DNA** | `hackstage_ads_library` (AdIntel RO) | one TikTok ad shown in Romania: hook, angle, format, structure, CTA, why it works; clustered into concepts and scored | 238 ads, 147 canonical analysed, 18 concepts | 2026-12-11 |

Nodd already uses the first one (the "TikTok package": adding a creator reads the profile and Claude proposes the six style
rows). The other two are not used.

---

## 1. CreatorIntel (Pipeline A): creator style profile

**How it is produced.** `creatorintel run-creator @handle`: Apify `clockworks/tiktok-scraper` fetches the 50 latest public posts
with video (bio, avatar, links, following counts stripped before disk) → ffprobe + PySceneDetect measure cuts and shot lengths
(code) → OpenAI `whisper-1` transcribes in Romanian with word timings (prompt-leak filter) → Gemini 3.8 Flash watches each clip at
3 fps with the code transcript and returns a schema-validated `clip_v1` analysis → code computes creator-only speech metrics and
all statistics → Gemini synthesises the profile, and code drops any claim whose evidence (`<video_id>@MM:SS.s`) points at an
unknown clip or past a clip's end → everything is upserted into Postgres, each step's cost into `runs`.

**Tables and counts (restored DB):**

| Table | Rows | One row is |
|---|---|---|
| `creators` | 4 | username, display name, verified, seller flag |
| `creator_snapshots` | 4 | followers, hearts, video count on a day |
| `videos` | 200 | a post: caption, date, duration, pinned/ad/sponsored/slideshow flags, hashtags, music, redacted raw JSON |
| `video_snapshots` | 210 | plays, likes, shares, comments count, saves at a scrape |
| `media` | 877 | a file on disk (video, cover, subtitles, audio, proxy), path only; the files are in the colleague's `data/`, not in the DB |
| `clip_measurements` | 174 | cuts, cuts per 10 s, shot lengths, fps, resolution |
| `transcripts` | 174 | text plus word-timed segments, WPM, time to first word, speech share |
| `video_analysis` | 179 | 174 canonical (`variant='B'`) + 5 stability re-runs; promoted `format`, `topic`, `hook_type`, `primary_tone` and the full `parsed` JSON (hook with `ends_at`, beats with roles, on-screen text, cast size, settings, edit vs speech pacing, music, CTA, sponsored, verbatim-checked notable phrases) |
| `creator_speech` | 174 | creator-only WPM and share of words |
| `creator_reports` | 13 | 4 `phase2` stats reports + 9 `style_profile` versions (history by content hash) |
| `runs` | 18 | one pipeline step: status, params, stats, `est_cost_usd` |

**What a style profile looks like** (`creator_reports.content_json`, version `style_profile_v1`):
- `stats` (computed in code): sample, topics, formats, hook types, hook on-screen patterns, primary tone, humor mechanics,
  rhythm (cuts, shot length, WPM, first word), structure (beat sequences, punchline position), language markers, cast size,
  CTA share, original-sound share, creator-on-screen share, "what works" (top vs bottom view quartiles).
- `signature_phrases`: n-grams counted by code across clips, grouped by Gemini, only from the candidate list.
- `synthesis`: 13 sections of claims (`persona_summary`, `content_pillars`, `hook_patterns`, `structure_patterns`,
  `humor_and_tone`, `voice_and_language`, `recurring_characters_and_bits`, `production_style`, `brand_integrations`,
  `what_works_hypotheses`, `writing_guidelines_do`, `writing_guidelines_avoid`, `open_questions`). Each claim is
  `{claim, evidence: ["<video_id>@00:00.6", …], strength: strong|moderate|weak}`, written in Romanian. The latest profile kept
  38/38 claims and 144/144 citations after the code check.
- `evidence_check`, `limitations`, `sources`, `llm_cost_usd`; and `content_md`, a readable version linking each cited moment.

**Costs and time (from `runs`, 2026-12-12):** per creator ~$1.2–2.0 (scrape ~$0.23–0.25, transcription + clip analysis
$0.37–1.42 depending on clip length, profile $0.12–0.46; the $0.46 one used gpt-5.5), 20–60 min, most of it the Apify
download. Gemini 3.8 Flash prices double on 2027-01-01; `whisper-1` shuts down on 2027-02-26 (the pipeline needs a successor
with word timestamps).

**Known limits (the colleague's own):** the clip taxonomy was designed on a comedy creator, other niches fall into `other`;
the "what works" quartiles are ~12 clips each, so those claims are capped at weak/moderate; the model rates almost everything
`confidence = high`.

## 2. CreatorIntel (Pipeline B): the trend archive ("creative brain")

**How it is produced.** `creatorintel trends-update`:
- *Classics*: one Gemini call per category, 15 categories (films 70s–90s, 2000s, 2010s–20s; TV; memes 2000–12 and 2013–19;
  viral videos; TikTok 2019–22 and 2023–26; music; games; sports; famous ads; challenges; internet formats), 20–35 entries each,
  each call told the names already generated. Pure model knowledge, cached per category on disk. **Not verified.**
- *Current*: Apify `hyperbach/tiktok-creative-center-scraper` (TikTok Creative Center: US and GB hashtags over 7 and 30 days,
  US top videos 7 days), creator identities stripped; Gemini turns the signals into trend entries that must cite the hashtags or
  video ids behind them, and entries without matching signals are dropped. Scope is global (US/GB); no Romanian archive.

**Tables:**

| Table | Rows | One row is |
|---|---|---|
| `trends` | 445 | one reusable reference: `name`, `kind` (movie_quote, meme_format, tiktok_format, catchphrase, movie_scene, viral_video, challenge, ad_campaign, sports/music/tv/game moment, tiktok_sound, hashtag_trend), `status` (evergreen, dated, declining, revived, peaking, rising, current), `source_work`, years, `summary`, `mechanics`, `script_template` (with `[PRODUS]`/`[CREATOR]` placeholders), `reference_line` (≤12 words, enforced in code), `ad_fit`, `example_ad_angles[]`, humor mechanics, emotions, formats, audience, `recognizability` 1–5, `ip_risk` + notes, tags, `confidence`, `evidence` JSON |
| `trend_signals` | 217 | a hashtag or video × country × period × day: rank, posts, views, direction, stage, momentum; 62 of them linked to a trend |

Breakdown: 429 rows from model knowledge (`llm_knowledge`), 16 from the Creative Center scrape (`tiktok_creative_center`: 12
TikTok formats, 3 meme formats, 1 declining; statuses peaking/rising). IP risk: 359 low, 68 medium, 18 high. Confidence: 442
"high", 3 "medium" (uninformative, as the colleague notes). The text fields are in Romanian; names are the original titles.

A classic row, in shape: a meme format, evergreen, recognizability 4, IP risk low, formats `{pov, skit, talking_head}`; a
one-sentence summary of the meme; `mechanics` ("excessive dramatisation of a trivial problem, resolved by the brand"); a two-line
script template with `[PRODUS]`; `ad_fit` naming product categories; two example ad angles.
A current row: a seasonal TikTok format, status peaking, citing three hashtags and their max views, captured 2026-12-12.

**Freshness and cost.** Built once on 2026-12-12 (classics ~$0.98–1.21 one-off; each refresh ~$0.13 Apify + ~$0.06 Gemini).
`trend_signals` has a single day, so direction and momentum over time are not there yet; nothing schedules a refresh.

## 3. AdIntel RO (`hackstage_ads_library`): ad DNA

**What it is.** A Python PoC (CLI, FastAPI, Streamlit) that scrapes the TikTok Commercial Content Library for ads shown in
Romania (Apify `lexis-solutions/tiktok-ads-scraper`), downloads the videos, dedupes them (sha256 + pHash + text), has Gemini
3.8 Flash write an "ad DNA" per ad (hook 3 s at 5 fps + whole video at 1 fps, schema `ad_dna_v2`), embeds hook and concept
(`gemini-embedding-2`, 768 dims, pgvector), clusters concepts with HDBSCAN and names them with Gemini, and scores each ad with a
**proxy** (RO reach 0.45, days running 0.30, still active 0.10, variants 0.15; percentiles within product category; there is no
CTR or spend in the Ad Library). Its main output for a script writer is `POST /v1/fewshot`: brief in → k similar high-scoring
ads + a Romanian prompt block that asks to reuse hook type, pacing and structure, never wording, slogans, brands or visuals.

**State on this server.** Not running and not restored: no `adintel-db` container, port 5433 free. The data exists as two
`pg_dump` files in its `data/exports/` (latest `adintel_20261211_2315.dump`, 1.3 MB), plus 427 MB of 360×640 videos and 33 MB
of keyframes in `data/`. Its `.env` (chmod 600) was not read.

**Tables (row counts from the latest dump):**

| Table | Rows | One row is |
|---|---|---|
| `ads` | 238 | an ad: advertiser (a business), dates, days running, active, impressions ranges total and RO, landing domain, raw JSON |
| `ad_snapshots` | 240 | an ad on a day: status, impressions (2 days: 2026-12-10/11) |
| `media` | 167 | a downloaded video: size, duration, fps, cuts per 10 s, keyframes with pHash |
| `duplicates` | 16 | ad → its canonical copy |
| `ad_analysis` | 153 | ad × prompt version (148 `ad_dna_v2`, 5 `v1`): the DNA JSON plus columns `hook_text`, `hook_on_screen_text`, `hook_type`, `angle`, `format`, `emotion`, `product_category`, `presenter_type`, `cta_type`, `concept_summary` (generalised, no brand), `why_it_works`, `confidence`, transcript |
| `embeddings` | 296 | hook and concept vectors per ad |
| `concepts` / `ad_concepts` | 40 / 277 | named clusters per clustering run (the latest run has 18 concepts, 125 ads grouped) |
| `scores` | 435 | score history per run with explainable components |
| `runs` | 34 | step ledger with cost |

**What's in it (from its REPORT.md).** 147 canonical ads from 69 advertisers; 95 in Romanian, 48 English pan-EU campaigns; two
populations (big brands with 1M+ RO impressions making 10–20 s cinematic spots, brand in the first second; small online shops
making ~30 s product demos with a problem or result hook and the offer up front). 80 of 95 Romanian ads have on-screen text in
the first 3 s. Formats: product demo 56, cinematic brand film 27, motion 15, UGC selfie 13, TV cut-down 9, influencer
endorsement 6 (the highest mean proxy score, 0.64), skit 6.

**Cost.** Whole PoC ~$1.91 (runs ledger: ingests $0.12–0.17 each, analysis $0.31–0.51 per batch, naming ~$0.03 per clustering);
~$9.4 per 1,000 ads at 2026 prices, ~$15.5 from 2027. A daily refresh was designed (`run-daily`) but never scheduled. Its own
`INFLUENCER_SPEC.md` describes a creator variant that CreatorIntel later built separately.

**Rules the colleague attached.** Creatives belong to their advertisers: internal analysis of structure only, never republish
videos or reuse their copy (the few-shot block is worded to enforce this); the score is a proxy and must be labelled so; the API
has no auth (keep it on localhost).

## 4. Nodd's own talent DNA, and how Nodd's models get context

- **Style rows** (`dna` table, six `SECTIONS` in `server/talents.js`): hooks, formats, tone, pacing, recurring phrases, what
  their audience likes. Each line is plain text with `status` (proposed/confirmed), `source` (model/me), `job_id`. Four older
  sections (think, look, sound, move) are still in the table for older talents. Today: 2 creators added from the package,
  84 confirmed and 88 proposed lines across all talents.
- **Where rows come from** (`server/tiktok.js`, job `read_tiktok`): Nodd reads the latest `style_profile` from the package and
  sends its `content_md` (≤60k chars) to Claude, which proposes "a handful of short, concrete lines per row, each drawn from the
  profile". The citations survive only inside Claude's reading: the stored lines carry no evidence, and 7 of the 13 profile
  sections (persona, pillars, recurring bits, brand integrations, writing do's and don'ts, open questions) have no row of their
  own, so they're either folded into the six or lost.
- **What the author sees** (`server/craft.js`, `talentBlocks` → `talentContext`): the brief, the music note, the talent block
  (name, kind, niches, life, **confirmed** DNA lines by section, banned topics, exclusivities, consents), brand, wishes and files.
  Nothing else about the creator: no stats, no clip evidence, no profile.
- **What it can ask for**: `@@READ <title>` returns one of the owner's craft notes (`docs/craft/notes/*.md`, 11 notes for the
  author; `docs/craft/director-notes`, 17 for the director). The notes are the owner's writing, offered, never pushed into the
  instructions. `@@CRITIC`, `@@VIEWER`, `@@COLLEAGUE` call readers whose prompts are the owner's words; the author's and
  director's system prompts (TREATMENT_SYSTEM, DIRECTOR_SYSTEM) are the owner's too and are not to be changed.
- **The house rule that matters here** (AGENT_RULES): creative decisions belong to the model and the owner; no fixed templates,
  style rules or quality scores in the software. The trend archive's `script_template`, `ad_fit` and `recognizability`, and the
  ads library's proxy score and few-shot block, are exactly that kind of thing. They can be offered as material to consult;
  putting them into a prompt by default would go against the rule.

## 5. Integration options, ranked by value / effort

| # | Option | Value | Effort | Money | Owner's decision needed |
|---|---|---|---|---|---|
| 1 | **Evidence behind each style row.** When Claude proposes rows, also ask for the clip refs each line rests on (the profile already has them, verified); store them on the line (`dna.evidence` JSON). On the creator page, "seen in" opens the cited moments (cover + time, or the public TikTok URL at that second). The agency checks lines against the clips instead of trusting them. | High: makes the six rows checkable, which is what the agency is asked to do | Small: schema column, one schema field in `ROWS_SCHEMA`, a UI link (en+ro strings); re-read the 2 existing creators (~1 Claude call each) | ~$0.10–0.30 in Claude per re-read | Whether the agency UI may link to the public TikTok clip (no media is re-hosted); whether the refs go to the author too (I'd say no: rows are who they are on screen, not a film) |
| 2 | **Give the author the creator's whole profile on request.** A craft-note-like lookup: the author asks for "the creator's profile" and gets the package's `content_md` (or the synthesis sections the rows drop: recurring bits, brand integrations, do's and don'ts). Nothing is pushed into the prompt. | Medium–high: recurring bits and how they already integrate brands are the most useful material for an ad with a real creator | Small–medium: `@@READ` resolves titles from a folder; a virtual note per cast talent needs code in `craftNoteByTitle` and the list of titles the author is offered | none (text already in the DB) | The author only learns notes exist from its prompt (`@@READ … one of the craft notes`); offering a new kind of note may need the owner's wording, and TREATMENT_SYSTEM can't be edited by agents |
| 3 | **Trends as a reference the author can consult**, like the craft notes: "what's peaking on TikTok this week" (the 16 Creative Center rows: name, summary, mechanics, evidence) and, on a query, classics filtered by format and low IP risk. Without the `script_template` field, so it's a reference, not a template. | Medium: timely cultural material; the classics are model knowledge Claude already has, so the real gain is the live part | Medium: a lookup over `trends` via psql (as `tiktok.js` does), a way to ask (same prompt question as #2), and a scheduled `trends-update` to keep it live | ~$0.19 per refresh (Apify + Gemini, colleague's keys) — weekly ≈ $0.80/month | Whether to show templates at all (the house rule says no fixed templates); whether paid refreshes run on a schedule and on whose keys; US/GB-only signals for Romanian ads; IP risk is a model guess, ads with film quotes need a legal check |
| 4 | **Ads library as reference for the director or the critic**: the critic (or a new reader) could compare a treatment with how ads in the same product category in Romania open and pace (hook types, on-screen text in 3 s, length, cuts/10 s), as numbers and generalised `concept_summary` lines, never ad copy. | Medium: grounds "will this stop a thumb in RO" in real local data | Medium–large: restore the dump into a new DB (could be a second database in `creatorintel-db`), pgvector search needs a paid embedding of each brief (tiny) or a plain SQL filter by `product_category`; the critic's prompt is the owner's rubric | restore free; embeddings ~$0.0001/brief; keeping it fresh ~$1/100 ads | Whether a reader should see market data at all (the critic is told to read the idea "as what it's trying to be"); the proxy score must not become a quality score in Nodd; copyright: advertisers' creatives are for internal structure analysis only |
| 5 | **Numbers for the director**: the package's computed rhythm (median cuts per 10 s, shot length, WPM, time to first word) for the cast creator, as facts the director can ask for, e.g. so a creator who talks from frame 0 at 180 WPM isn't directed into a slow open. | Medium | Small (already in `content_json.stats`) | none | Same question as #2 (how the director asks for it; DIRECTOR_SYSTEM is the owner's) |
| 6 | **Keep a creator's rows current**: `tiktok_profiles.report_sha` is stored; when a newer profile appears in the package (after a re-run), propose only the new lines. | Low–medium now | Small | the re-run itself ~$1.2–2 per creator | When and how often to re-run creators (paid) |
| 7 | **Matching trends to creators** (pgvector is installed, unused): "which trend fits this creator's formats and humor". | Speculative | Large | embeddings, small | Whether Nodd should suggest anything at all at idea time (the beginnings are deliberately unprompted) |

**Suggested order:** 1 (cheap, makes the existing feature trustworthy), then 2 and 5 together (same "ask for it" mechanism,
no money), then decide on 3 and 4 with the owner, since both are paid to keep fresh and both carry the template/score question.

## 6. Questions for the owner

1. Style rows with evidence: may the agency's creator page link each line to the public TikTok clip and second it came from?
2. May the author (and director) ask for a creator's full profile or their numbers, and how should that be worded in your
   prompts (agents can't change TREATMENT_SYSTEM / DIRECTOR_SYSTEM)?
3. Trends: useful to the author at all? If yes, live part only or classics too, with or without the script templates, and is a
   weekly paid refresh (~$0.19 each, colleague's Apify/Gemini keys) authorised?
4. Ads library: should any of Nodd's models see Romanian ad-market data, and if so which one (critic, director, a new reader)?
   It isn't restored on this server; restoring it is free but is a decision.
5. Price/model dates to plan for: Gemini 3.8 Flash doubles on 2027-01-01, `whisper-1` ends 2027-02-26 (the creator pipeline's
   transcription and its word timings depend on it).

## 7. Added the same night: @selly

The colleague's Pipeline A was run once on @selly (owner-authorised, colleague's keys, public data only), 2026-12-13
01:01–01:15 UTC: 50 posts scraped (3 slideshows), 47 clips analysed, 0 errors; profile kept 41/41 claims and 153/154 citations.
Cost from `runs`: scrape $0.2458, transcription + clip analysis $1.2876, profile $0.1311 → **$1.6645** (estimate was $1.32;
clips were longer than the pilot's). The package now has 5 creators. Selly was then added through Nodd's own
`POST /api/agency/roster/add` (talent `tal_75ed17ad0220`); Claude proposed 31 rows in Romanian in ~13 s ($0.0816).
