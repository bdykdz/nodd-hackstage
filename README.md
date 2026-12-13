<img src="assets/icon.svg" width="72" height="72" alt="Nodd">

# Nodd

**Licensed AI twins of real creators, making short video ads, with the creator approving every script.**

Nodd is a content engine for talent and influencer agencies in Romania. An agency signs a creator once. The creator builds a consented *digital twin* (face, outfits, voice) from their phone. From then on, the agency can turn a brand brief into finished, vertical, Romanian-language video ads featuring that creator. They come in a few minutes instead of a shoot day, and each one is made only after the creator says yes to the script.

- **Live:** https://nodd.bdycot.com: agency app at `/app`, creator app at `/c` (behind Cloudflare Access; ask us for a login).
- **Built in:** about 48 hours (12–13 Dec 2026) by one person directing Claude Code. There are 150+ commits, and the end-to-end smoke test has 333 checks.

### Screenshots

*From the real app, with a demo creator (Mihai) and a demo brand (HAI).*

**Agency app (`/app`)**

| Style profile drafted by Nodd, checked line by line | Brand rules read from the brief |
|---|---|
| ![Style profile](docs/screenshots/agency-style-profile.jpg) | ![Brief rules](docs/screenshots/agency-brief-rules.jpg) |
| **A script in the creator's style, with angle, hook and look** | **Campaign: scripts, answers, videos made on approval** |
| ![Script](docs/screenshots/agency-script.jpg) | ![Campaign](docs/screenshots/agency-campaign.jpg) |

**Creator app (`/c`, mobile PWA)**

| Photos, outfits, voice | Twin being made | Approvals inbox | Swipe to approve |
|---|---|---|---|
| ![Photos](docs/screenshots/creator-photos.jpg) | ![Preparing](docs/screenshots/creator-preparing.jpg) | ![Approvals](docs/screenshots/creator-approvals.jpg) | ![Script](docs/screenshots/creator-script.jpg) |

---

## Contents

1. [The problem](#the-problem)
2. [What Nodd does](#what-nodd-does)
3. [The two apps](#the-two-apps)
4. [How a video gets made](#how-a-video-gets-made)
5. [Trust and safety: consent, money, control](#trust-and-safety-consent-money-control)
6. [Architecture](#architecture)
7. [AI models and providers](#ai-models-and-providers)
8. [Run it locally](#run-it-locally)
9. [Tests](#tests)
10. [Repository map](#repository-map)
11. [How it was built](#how-it-was-built)
12. [Known limits](#known-limits)

---

## The problem

Brands want lots of short, native-feeling TikTok and Reels ads from creators people trust. Creators are the bottleneck: every ad means scheduling, a shoot, an edit, revisions, and a creator who can only be in one place at a time. Generic AI video avatars are fast, but they are not *anyone*, so audiences don't care. Using a real person's face and voice without tight consent and control is a legal and ethical minefield.

**Nodd's bet:** an agency can scale a creator's output with an AI twin, *if* the creator stays in control. They give explicit consent naming each AI provider, set their own rules (banned topics, brands, exclusivities), and approve every script before a single paid frame is generated.

## What Nodd does

| For the agency | For the creator |
|---|---|
| Add a creator from their TikTok handle. Nodd reads their public videos and drafts a **style profile** (tone, hooks, recurring bits, phrases, audience). Without TikTok, the profile can be written by hand or drafted by Claude. | Accepts an invite on their phone, gives **consent** (which providers may see their face and voice, until when), and uploads 3 face photos, their outfits and a voice sample. |
| Paste a **brand brief**. Nodd reads it into REQUIRED / ALLOWED / NOT TO BE CLAIMED and **matches** creators to it, explaining why. | Nodd builds their **twin**: a character sheet per outfit ("look"), split into profile, front and back frames, plus a voice clone. |
| Gets **three scripts** per creator, written in that creator's own voice. A critic and a "cold viewer" review each one. The agency approves, edits with the AI, or rejects. | Gets scripts in an **Approvals** inbox: swipe right to approve, left to ask for changes (with reasons and a note). |
| Once the creator approves, the **video is made automatically**: pictures, storyboard, director, video clips, the creator's voice, edit, export. A per-film spending cap applies. | Sets **rules** (topics, brands, exclusivities), sees **usage** (where their twin appeared), edits their twin, and gets **push notifications**. |
| Reviews the film, leaves notes, opens it in a built-in **video editor** (timeline, text, brand assets, captions, "ask Nodd" edits), and exports. | Can withdraw consent. Twins of a creator with no valid consent are locked, on the server too. |

## The two apps

**Agency app (`/app`), desktop web.**
- **Campaigns:** a board of every campaign. Each campaign page shows the brief, the matched creators, the scripts and the videos, with a live status per creator ("waiting on Mihai", "Mihai asked for changes", "approved by Mihai").
- **Roster:** creators. Each creator page shows the style profile, audience, twin and looks carousel, rules and consent.
- **Brands:** products, restrictions and brand assets.
- **Script editor:** versioned scripts, chat with the author model, the critic's notes and the viewer's notes.
- **Review:** a queue of films to check.
- **Video editor:** a multi-track timeline. Overlays are rendered with headless Chromium and the result goes back as a new film version.
- **Live updates:** over Server-Sent Events, so no refreshing. Push notifications go to the agency team.

**Creator app (`/c`), an installable mobile PWA.**
- **Onboarding:** invite, email code, consent (press and hold), photos, outfits, voice (record or upload), then the twin being prepared.
- **My twin:** swipe through profile, front and back frames per look; add looks; "Edit my twin" to replace photos or voice. A redraw shows its cost before you confirm.
- **Approvals:** a full-screen script card with swipe gestures and a revised-version flow.
- **Rules, usage, my consent, notification settings.** Web Push includes iPhone (Home Screen) guidance.

UI copy is available in **English and Romanian** throughout.

## How a video gets made

```
brief ──► read (Claude) ──► match creators ──► invite
                                   │
                    three scripts per creator (author ⇄ critic ⇄ cold viewer)
                                   │
                         agency approves / edits / rejects
                                   │
                    sent to the creator ──► creator approves (or asks for changes ↺)
                                   │                       ── nothing paid before this point
                                   ▼
 producer pipeline (one job, resumable):
   pictures ─► set pictures ─► storyboard ─► director ─► critic ─► price
        ─► video clips (Higgsfield, image-to-video from the twin's look sheet)
        ─► listening (speech-to-text on every clip) ─► the creator's voice (ElevenLabs, cloned)
        ─► edit (cut, pace, lip-sync check, music) ─► export (vertical MP4)
                                   │
                   agency review ─► video editor ─► final export
```

- **Look selection.** Nodd picks, per script, which outfit sheet of the creator fits. That sheet is what Higgsfield animates.
- **Listening.** Every generated clip is transcribed (ElevenLabs Scribe) and compared with the script. Lines the model didn't actually say are re-voiced in the creator's cloned voice and placed on the mouth.
- **Other voices.** Characters other than the creator (e.g. "grandma on the phone") are cast from a voice library by Claude, with the choice remembered per character.
- **Resumable.** Every step is a stored job. A server restart picks up where it left off and never buys anything twice.

## Trust and safety: consent, money, control

These are enforced in the server, not just the UI:

- **Consent per provider.** A real person's photo or voice is sent only to providers named in that person's active consent (for example Anthropic, OpenAI, ElevenLabs, Higgsfield). Expired or withdrawn consent locks the twin. OpenRouter is used for video only and never receives real faces.
- **The creator approves first.** The agency cannot start a video for an in-app creator; the server refuses with a 409 until the creator has approved that exact script version.
- **Paid steps need an explicit approval.** One click, or the creator's approval, buys one whole film within its cap. Nothing paid is ever retried automatically, and an unclear provider answer is counted as spent and reported.
- **Spending caps.** Each film has a cap (default $15, editable, logged), plus a global cap as a safety net, both checked before every clip, picture and voice reading. Every API call, with its cost, is written to a ledger.
- **Images can't be swapped silently.** Every image is write-once with a stored SHA-256. A changed file is refused when served or sent to a model.
- **Creative decisions belong to the model and the people.** There are no template scripts and no hard-coded "quality scores". The prompts that define the craft live in [`server/prompts.js`](server/prompts.js) and the craft notes in [`docs/craft/`](docs/craft).
- **GDPR.** The TikTok data package is minimised and never enriched. Keys live only in `.env` and never reach the browser.

## Architecture

```
┌──────────────── web/ (Vite, React 19, TS, Tailwind 4) ────────────────┐
│  /app  agency SPA            /c  creator PWA (service worker, push)   │
│  TanStack Query ◄── SSE live updates (/api/events, /api/creator/events)
└───────────────────────────────┬───────────────────────────────────────┘
                                │ JSON + SSE
┌──────────────── server/ (Node 26, node:http, no framework) ───────────┐
│ auth (Better Auth, email OTP) · agency-*.js · creator.js · onboarding │
│ jobs.js: SQLite-backed job queue (lanes: claude ×12, codex ×2, video) │
│ producer.js ─ pictures · director · critic · clips · onmouth · edit   │
│ stt.js · voice.js · cast.js · revoice.js · looks.js · frames.js       │
│ editor.js + overlay-render.js (headless Chromium) · filmcap.js         │
│ notify.js + push.js (Web Push/VAPID) · live.js (SQLite triggers → SSE) │
└───────┬──────────────────┬───────────────────┬────────────────────────┘
        │ node:sqlite (WAL)│ FFmpeg / Python    │ HTTPS
   data/nodd.db       mouth.py, letters.py   Anthropic · Higgsfield · ElevenLabs
   data/media/        (MediaPipe, OpenCV)    OpenRouter · Codex CLI · Resend
```

- **One process, one SQLite file.** Jobs, costs, consents, versions and the event log all live in `data/nodd.db`. Every table write fires a TEMP trigger that feeds the SSE live-update stream, so no module has to remember to notify anyone.
- **Everything is versioned:** briefs, scripts, treatments, twins, looks, films and exports. Nothing is deleted.
- **i18n:** every server error is a key with EN and RO text (`E(status, key, vars)`); the UI uses `T()`.

## AI models and providers

| Where | Model / service | Why |
|---|---|---|
| Brief reading, matching, scripts (author, critic, cold viewer), director, look choice, style profiles, editor "ask Nodd" | **Claude Opus 5.5** (Anthropic API, adaptive thinking, structured JSON output) | Taste and judgment in Romanian; long context for the creator's whole style profile |
| Image-to-video from the twin | **Higgsfield** | Accepts real, consented faces |
| Video steps without real faces | **Seedance 2.5, Gemini** via OpenRouter | Never sent faces |
| Twin character sheets and looks | **OpenAI Codex** (GPT image), **Nano Banana** (Google Antigravity) as a fallback | Consistent multi-angle sheets from 3 photos |
| Voice clone and readings | **ElevenLabs** (`eleven_v4`, instant voice clone) | The creator's own voice, with consent |
| Speech-to-text (Romanian, word timestamps) | **ElevenLabs Scribe v2** | Replaced local Whisper, which hallucinated on Romanian |
| Lip and face checks | **MediaPipe, OpenCV** (local) | Free, local, no data leaves |

## Run it locally

Requirements: **Node 26+** (uses `node:sqlite`), **FFmpeg**, and Python 3 with `mediapipe`, `opencv-python` and `numpy` for the lip-sync checks.

```bash
git clone https://github.com/bdykdz/nodd-hackstage && cd nodd-hackstage
npm install && (cd web && npm install)
cp .env.example .env          # fill in the keys you have (see below)
(cd web && npm run build)     # builds both apps into web/dist
npm start                     # http://127.0.0.1:4317  →  /app  and  /c
```

`.env` keys (all optional for browsing; each feature says plainly when its key is missing):

| Key | Used for |
|---|---|
| `ANTHROPIC_API_KEY` | every Claude call |
| `HIGGSFIELD_API_KEY` | video clips of the twin |
| `ELEVENLABS_API_KEY` | voice clone, readings, speech-to-text |
| `OPENROUTER_API_KEY` | video steps without faces |
| `AGENCY_EMAILS` | who may sign in to `/app` (comma-separated) |
| `BETTER_AUTH_SECRET` | sessions |
| `RESEND_API_KEY`, `RESEND_FROM` | sign-in code emails (without them, codes are printed to the server log) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web Push |
| `PUBLIC_URL` | the public address the app prints and trusts |

For UI development with hot reload, run `cd web && npm run dev` (agency) or `npm run dev:c` (creator).

## Tests

```bash
node test/smoke.mjs     # ~5 min, 333 checks, throwaway data folder, nothing leaves the machine
```

The smoke test starts a real server on a fresh database, with every paid provider replaced by a fake (`NODD_FAKE_*`, `NODD_NO_CLAUDE`, `NODD_FAKE_PUSH`). It drives both apps through their APIs. Among other things, it checks:
- auth and the agency/creator separation;
- consent gating per provider;
- the creator-approval gate (409);
- per-film caps;
- send-once on paid steps;
- push notifications (one per event, the right recipient and the right link);
- SSE live updates;
- look picking and frame splitting;
- the editor's exports;
- that the exact prompts in `server/prompts.js` still match the docs word for word.

## Repository map

```
server/            Node backend (one file per domain; index.js wires routes)
  producer.js        the video pipeline (phases above)
  agency*.js         agency API: campaigns, roster, brands, videos
  creator.js         creator API (her session only)
  onboarding.js      invite → consent → photos/voice → twin
  autotwin.js looks.js frames.js sheet-split.js   twin and looks, split into 3 frames
  stt.js voice.js cast.js revoice.js onmouth.js   listening and voices
  editor*.js overlay-render.js                    video editor
  filmcap.js jobs.js live.js notify.js push.js    caps, queue, SSE, notifications
  prompts.js         the craft prompts, verbatim
web/src/
  pages/             agency screens        creator/pages/   creator PWA screens
  editor/            timeline editor        i18n/            EN + RO
design-handover/   the designer's 46-screen handover, design system, gap list (GAP.md)
docs/              the film-making method (way.md), craft notes, reports
test/smoke.mjs     the end-to-end test
STATE.md           a detailed, dated log of every feature, decision and open question
```

## How it was built

- **Team and tools.** Nodd was built by one person directing **Claude Code** (Claude Opus 5.5), mostly in short Romanian prompts and screenshots from a phone. Several Claude agents often worked in parallel on separate git worktrees, for example push notifications, the video editor, the voices fix and the twin carousel at the same time. Their work was merged after the smoke test passed.
- **The design.** It came from a designer's handover (46 screens plus a build spec). [`design-handover/GAP.md`](design-handover/GAP.md) tracks every screen against the build.
- **Decisions.** Every decision the owner made (money rules, consent rules, which provider and why) is written down with its date in [`STATE.md`](STATE.md).

## Known limits

- The live instance runs a handful of real creators (with signed consent) and some synthetic demo talents. Video generation costs real money, so the public demo is behind Cloudflare Access.
- Two creators in one campaign, an email fallback for push, and native app wrappers are designed but not built.
- iPhone push requires adding the creator app to the Home Screen (an iOS limitation).
- Higgsfield render time is minutes, not seconds; the apps show live progress.

---

*Nodd: the creator nods, the twin films.*
