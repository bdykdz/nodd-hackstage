# Gap analysis: the design handover against the code (2026-12-13)

Step 1 of HANDOVER.md "How to work". Compared every screen in docs/02a, 02b and every flow in docs/03 with the code on
branch comfy-provider (commit 2d0308a). STATE.md and the owner's rules win where they differ from the handover (money,
consent, languages EN + RO, "the creator's approval of a script generates its video").

**done** = works with real data and behaviour · **partly** = the screen exists but parts of it are missing or different ·
**mocked** = drawn with fake data · **missing** = nothing yet. Nothing in the agency app is mocked: every screen built so far
reads real data.

Paths: server files in `server/`, agency pages in `web/src/pages/`.

## Agency web app (1.01–5.10)

| Screen | State | Where | What's missing |
|---|---|---|---|
| 1.01 Sign in · email | done | SignIn.tsx, server/auth.js | |
| 1.02 Sign in · code | done | SignIn.tsx | |
| 1.03 Sign in · wrong code | done | SignIn.tsx | |
| 1.04 Campaigns · list | partly | Campaigns.tsx, agency.js campaignOf | "Remind Ioana" status (needs creator invites, now built server-side; see below) |
| 1.05 Campaigns · empty | done | Campaigns.tsx | |
| 1.06 Campaigns · board | done | Campaigns.tsx (?view=board) | |
| 1.07 Review · by deadline | done | Review.tsx, agency.js /review | "A" approve straight from the list |
| 1.08 Review · nothing waiting | done | Review.tsx | |
| 2.01 Roster | partly | Roster.tsx, agency-roster.js | audience (country · age) isn't in the TikTok package; "Waiting for creator" wording |
| 2.02 Creator · Ready | partly | Creator.tsx | looks: **done 2026-12-13** ("The twin and looks": each look's sheet, name, state, read only; server/looks.js); **frames 2026-12-13**: one row, one item per look (main twin first), each a carousel of its three frames (profile → front → back: arrows, dots, swipe, keys), never the whole sheet; "Twin being redrawn" / "couldn't be redrawn" when the creator edits her twin; header picture = frame 1 of the main twin after vault setup (server/frames.js `profileFrame`, also roster 2.01 and campaign pages); past results' performance notes |
| 2.03 Creator · Waiting | partly | Creator.tsx | Remind / Copy invite link, the creator's own setup steps (built tonight, see "Built tonight") |
| 2.04 Add creator · 1 | done | AddCreator.tsx, tiktok.js | |
| 2.05 Add creator · reading | done | AddCreator.tsx, tiktok.js (job read_tiktok) | |
| 2.06 Add creator · 2 check | done | Creator.tsx ("Looks right") | lives on the creator page, not inside the stepper |
| 2.07 Add creator · 3 invite | missing → built tonight | | |
| 3.01–3.05 New brief | done (another agent is changing it tonight) | NewBrief.tsx, agency.js | 3.03 chips are three fixed choices; brand assets; draft campaigns ("step 3 of 5") aren't saved |
| 3.06 Finding creators | done | Match.tsx, match.js | |
| 3.07 Shortlist | done | Match.tsx | audience figures, usage this month |
| 3.08 Named not eligible | done | Match.tsx | |
| 3.09 Nobody eligible | partly | Match.tsx | "Edit the brief" |
| 4.01 Invite sent, waiting | missing → built tonight (on the match page) | | |
| 4.02 Declined | missing → built tonight (on the match page) | | |
| 4.03 Scripts being written | done | Campaign.tsx, scripts.js | progress motion/ETA (another agent tonight) |
| 4.04 Script review | done | Campaign.tsx, agency-campaign.js (cards) | "Send to Ioana" in the rail (Campaign.tsx: after merge). **2026-12-13:** the look Nodd picked for the version (its sheet, "Look: … · picked by Nodd", the one-line why), ScriptPanel.tsx |
| 4.05 Editor · your request | done | ScriptEditor.tsx | reason chips (the request is free text) |
| 4.06 Editor · swap the look | missing | | looks exist now (server/looks.js), but the owner's decision is that Nodd picks the look, not the agency: a swap control isn't built (question) |
| 4.07 Editor · can't do | partly | ScriptEditor.tsx | the author says so in its own words in the chat; no "Keep v2 / Approve v3" pair |
| 4.08 All answered, send | missing → built tonight | | |
| 4.09 Scripts sent, waiting | missing → partly tonight | | shown in the script editor and the send page; the Campaign.tsx rail after merge |
| 4.10 Ioana answered | missing → partly tonight | | her answers show in the script editor and in Review; Campaign.tsx after merge |
| 4.11 Editor · her request, drafting | missing → partly tonight | | her request card + "Draft from her request" (same endpoint as the agency's request) |
| 4.12 Editor · her request, draft ready | missing → partly tonight | | "Send vN to her" (counts as the agency's approval) |
| 5.01 Videos being made | done | VideoPanel.tsx, agency-videos.js | segment progress / time left (another agent tonight) |
| 5.02 Video quality check | partly | VideoPanel.tsx | Request changes / Regenerate (5.03–5.06) |
| 5.03 Editor, video · regenerating | partly | VideoEditor.tsx, editor/*, server/editor.js | the editor (2026-12-13): timeline of the film's pieces and sound, layers (text, brand pictures, HTML, captions), versions, "Changes with Nodd" rail, export as v(n+1) back to the check. Not yet: regenerating a segment from the editor (re-render of the body only) |
| 5.04 Editor, video · can't do | partly | editor/NoddRail.tsx | what Nodd can't do from the hand-over is said per graphic ("not laid: why"); words not in the hand-over are dropped and said. No "Keep v1 / Render v2" choice for new footage yet |
| 5.05 Videos sent, waiting | missing → server tonight | | the creator's answer is stored and shown in Review; panel after merge (VideoPanel.tsx). An editor export becomes the film the creator is sent (exportOf) |
| 5.06 Editor, video · her request | partly | VideoEditor.tsx | the editor opens on her video; her request is not yet shown first in the Nodd rail |
| 5.07 Video v2 check | partly | VideoPanel.tsx | "the change named" |
| 5.08 Export | done | Export.tsx, agency-videos.js | C2PA line removed as decided (decision 5); paid-partnership tag not burned in |
| 5.09 Export · finished | done | Export.tsx | |
| 5.10 Campaign · done | done | Campaign.tsx | |

## Creator app (C1.01–C3.12)

Before tonight: **nothing** (`/c` and `/c/*` answered 404 "Not here yet"). "Tonight" is what was built on branch worktree-agent-a2ddbc09c4ebc0868 and checked by the smoke test (creator gate and flows) and by screenshots at 390×844 on throwaway data. Paths are under `web/src/creator/`; the API is `server/creator.js` (`/api/creator/*`). The creator app is a second Vite entry (`web/c/index.html`, `web/vite.creator.config.ts`, built into `web/dist-c` by the same `npx vite build`), served at `/c`.

| Screen | Before | Tonight | Where (tonight) |
|---|---|---|---|
| C1.01 Invite landing | missing | done | web/src/creator/pages/Invite.tsx, server/creator.js |
| C1.02 Install · iPhone | missing | done; **fixed 2026-12-13**: shown on any phone browser while not installed (also before sign-in and for a signed-in browser session), skippable for the visit; iPhone in Chrome or an in-app browser gets "Open Nodd in Safari first" with a copy-link button | creator/pages/Install.tsx, creator/platform.ts |
| C1.03 Install · Android | missing | done (fires the browser's install prompt when there is one, else the ⋮ menu steps) | creator/pages/Install.tsx |
| C1.04 Sign in · code | missing | done | creator/pages/SignIn.tsx |
| C1.05 Sign in · wrong code | missing | done | creator/pages/SignIn.tsx |
| C1.06 Sign in · returning, email | missing | done | creator/pages/SignIn.tsx |
| C1.07 Sign in · email not found | missing | done | creator/pages/SignIn.tsx |
| C1.08 Consent, hold to agree | missing | done | creator/pages/Consent.tsx (the record names anthropic, openai, higgsfield, elevenlabs, as the 4th promise says; an older hold without ElevenLabs is asked again) |
| C1.09–C1.12 Photos and voice | missing | done 2026-12-13: face ×3, outfits (named looks, up to 6), upload ring, a first quality check on the phone (too small / too dark → C1.11 sheet), the voice recorded in the browser (2:00 asked, at least 0:10 = ElevenLabs' minimum, a Romanian text to read, timer, listen, record again, upload) or a file she already has (audio or a video with sound, listened to first; past 3:00 only the first 3:00 kept, and she's told) | creator/pages/Photos.tsx, creator/Recorder.tsx, creator/readText.ts, server/onboarding.js |
| C1.13–C1.15 Notifications | missing | done as screens: the real permission ask, the answer recorded; **2026-12-13: push wired** (service worker, VAPID, subscribe on "Turn on", iPhone-not-installed said plainly) | creator/pages/Notify.tsx, web/src/push.ts, server/push.js |
| C1.16 Twin being prepared | missing | done: live from the real steps (face prompt, voice clone, sheet n of 2, ready), failures said plainly | creator/pages/Preparing.tsx |
| C1.17–C1.19 Meet your twin | missing | done: unlock ring, the sheet on the stage, her looks, "Tap to hear your voice" plays a short line made by itself in her new ElevenLabs voice (eleven_v4, ~100 characters), her recording until then (no hello clip, no word captions) | creator/pages/Meet.tsx, creator/Stage.tsx |
| C1.20 Set your rules | missing | done (same component as C3.08, "Finish setup") | creator/pages/Rules.tsx |
| C2.01 Approvals · several | missing | done | creator/pages/Approvals.tsx |
| C2.02 Campaign invite | missing | done | creator/pages/Item.tsx |
| C2.03 Decline campaign | missing | done | creator/pages/Item.tsx |
| C2.04 Script approval | missing | done (the script as the author wrote it + the card's fields) | creator/pages/Item.tsx |
| C2.05 Request changes, script | missing | done (no look picker: no looks yet) | creator/pages/Item.tsx |
| C2.06 Script revised | missing | done ("v2 · revised", no word-level highlight) | creator/pages/Item.tsx |
| C2.07 Video approval | missing | done | creator/pages/Item.tsx |
| C2.08 Request changes, video | missing | done | creator/pages/Item.tsx |
| C2.09 Video revised | missing | done ("v2 · revised") | creator/pages/Item.tsx |
| C2.10 All caught up | missing | done | creator/pages/Approvals.tsx |
| C3.01 My twin | missing | partly → more (2026-12-13): **frames 2026-12-13**: the stage shows frame 1 (face) of the look, swipe/dots for front and back, no "Whole sheet" button; look thumbnails are frame 2 (front), a neutral ring while a look is made; the "Your voice" card is gone; **"Edit my twin"** (new face photos and/or voice → twin and every look redrawn, voice cloned again, after one confirm with the cost; server/redraw.js, creator/pages/Photos.tsx edit mode, Preparing.tsx edit mode). Before that: the sheet fills the stage, **her looks each with its own sheet and state (being made / ready / couldn't be made), "+" to add, remove** (server/looks.js), her voice state + listen (the sample in her new voice), progress while the twin is made; no hello clip, no kill switch | creator/pages/Twin.tsx |
| C3.02 Swiping between looks | missing | **done 2026-12-13**: thumbnails change look; **since the frames (2026-12-13) a swipe on the stage moves between the look's three frames** (profile, front, back), the looks menu below changes look | creator/pages/Twin.tsx |
| C3.03 Kill switch hold | missing | missing (decision 3 marked "ask Alex") | |
| C3.04–C3.06 Add a look | missing | **done 2026-12-13**: photo (camera or library) with the quick check, a name, Add look → its sheet is made by itself (Claude fills the owner's sheet prompt for that outfit, Codex draws one sheet) → live progress (C3.05) → My twin on the new look with "New look ready" (C3.06); remove a look (not the first); failures said plainly. No push notification when ready. | creator/pages/AddLook.tsx, LookPreparing.tsx, Twin.tsx, server/looks.js |
| C3.07 My consent | missing | done | creator/pages/MyConsent.tsx |
| C3.08 Rules | missing | done (live) | creator/pages/Rules.tsx |
| C3.09 Rules · just locked | missing | done (toast + "Refused just now") | creator/pages/Rules.tsx |
| C3.10–C3.12 Usage | missing | partly (videos approved by both; limit stored, not used by matching yet) | creator/pages/Usage.tsx |

## Flows (docs/03)

| Flow | Before | Notes |
|---|---|---|
| A Staff sign-in | done | Better Auth email OTP, AGENCY_EMAILS |
| B Adding a creator | partly | 2.04–2.06 done; the invite (B4–B5) built tonight (no email sent tonight) |
| C Joining Nodd | missing → mostly | invite, install, sign-in, consent, photos + voice, notifications (ask only), twin being made, the reveal, rules; the twin and her ElevenLabs voice are made by themselves after "Make my twin" |
| D Brief and match | done | drafts aren't kept part-way |
| E The invite | missing → done | real campaign invite for creators who can sign in (real, with an email); synthetic creators are still picked at once |
| F Scripts | partly → mostly | agency side done; tonight: send to the creator, her approve / request changes, revised versions, her approval starts the video (within the cap) |
| G Videos | partly | made, checked, approved by the agency; tonight: the creator's approve / request changes. Video editor (5.03–5.06) partly: timeline, layers, captions, Nodd proposals and export as a new version |
| H Export and done | done | export still uses the agency's approval alone; her video answer is stored and shown, not yet required for export (question for the owner) |
| I The vault | missing → partly | My twin (still), consent, rules, usage; looks (a sheet per outfit, add/remove) done 2026-12-13; kill switch missing |
| J Queues | partly | Review done; creator Approvals built tonight |
| K Notifications and messages | missing → mostly | 2026-12-13: Web Push for both apps, every event in section K plus the agency's (server/notify.js), an inbox per person, mute; no request emails (the owner: no emails) |

## Capabilities (docs/05)

| # | Capability | Exists? | Where |
|---|---|---|---|
| 1 | Style profile from a TikTok handle | yes, from the CreatorIntel package (a local Postgres restored from the colleague's dump), not live TikTok | server/tiktok.js (read_tiktok job), CREATORINTEL_URL |
| 2 | Brief reading | yes | agency.js readBrief (Claude, low effort) |
| 3 | Matching | yes (rules: plain + Claude; ranking by Claude) | server/match.js |
| 4 | Script writing and editing | yes (three scripts, the author conversation, readers, card) | scripts.js, craft.js, agency-campaign.js |
| 5 | Twin and look preparation | partly: the twin is a character sheet, made by itself from her app photos (server/autotwin.js: Claude prompt + 2 Codex sheets) or by the agency; **a sheet per look (outfit), made by itself (server/looks.js: Claude fills the sheet prompt for the outfit + 1 Codex sheet); Nodd picks the look per script and the video uses its sheet**; a first photo check on the phone; no cut-outs, no idle/hello clips | autotwin.js, looks.js, onboarding.js, imagecards.js |
| 6 | Video generation | yes: Higgsfield (Seedance 2.5) through the producer, voice lines re-read by ElevenLabs, auto edit, export | clips.js, higgsfield.js, producer.js, autoedit.js, edits.js |
| 7 | Sign-in | agency yes; creators built tonight (same Better Auth, emails on talents.email) | server/auth.js |
| 8 | Email | sign-in code yes (Resend); invite built tonight (not sent tonight); request messages no | server/mail.js |
| 9 | Push notifications | yes (2026-12-13): Web Push with VAPID (`web-push`), both PWAs, inbox + mute; fake sender in tests | server/push.js, server/notify.js, web/public{,-c}/sw.js, web/src/push.ts |
| 10 | Export, labels, audit | yes (visible "Generat cu AI" label, audit log); no C2PA, no paid-partnership tag | edits.js, agency-videos.js |
| 11 | Private storage of her media | partly: files need the agency session from outside; tonight the creator gets only her own pictures and films through /api/creator/ | server/index.js, server/creator.js |
| — | Voice (her voice for lines) | yes, ElevenLabs (eleven_v4 readings, voice changer, instant clone); her voice is cloned by itself from her 2-minute app recording (0 credits) and set as her talent voice | voice.js (autoVoice), onboarding.js |

## Push notifications (2026-12-13, the owner's ask; not in the handover's screens)

| Piece | State | Where | Notes |
|---|---|---|---|
| Creator: C1.13 asks, subscribes this phone | done | creator/pages/Notify.tsx | iPhone in a tab: plain note + "How to add Nodd" |
| Creator: Settings · Notifications (switch, pause all, per kind, recent) | done (not drawn) | creator/pages/NotifySettings.tsx, the bell on C3.01 | built in the DS (nd-card, nd-switch) |
| Agency: bell with the inbox | done (not drawn) | components/Notifications.tsx (InboxBell) | 10-messages.md said no staff messages; the owner asked for them |
| Agency: user menu, turn on / off, pause, per kind | done (not drawn) | components/Notifications.tsx (UserMenu) | the avatar opens it |
| Agency app installable (manifest, icons) | done | web/public/manifest.webmanifest | needed for push on iPad/iPhone |
| Events (creator 11, agency 16 kinds) | done | server/notify.js | look events fire from looks.js once that branch is merged |
| Email fallback when push is off | missing | | the owner: no emails |

## After the merge (screens that need files other agents own tonight)

- 4.04 "Send to Ioana" in the campaign rail, 4.09/4.10 per-script status and her request on the campaign page: Campaign.tsx.
  Tonight the send is its own page (4.08, `/campaigns/:id/scripts`) and the answers show in the script editor and Review.
- 5.05 / 5.06 the creator's video answer on the campaign page: VideoPanel.tsx. Tonight: stored, shown in Review.
- Brand assets, progress/ETA, markdown rendering: other agents.
