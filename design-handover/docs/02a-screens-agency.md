# Agency web app · what every screen does

46 artboards: 15 screens and their states, designed at 1440 px wide (content up to 1200 px). One staff role; everyone sees the same screens.

**Layout, spacing, colours and exact copy come from the artboard itself** (the canvas link in `HANDOVER.md`, file `project/<name>.dc.html`). This file adds what an artboard can't say: the route, what each control does and where it leads. Sample copy on the artboards is seed data (`15-sample-data.md`).

Routes are the ones written on the canvas. Artboards that share a route are **states of one screen**, not separate pages. Agency-wide interaction (top bar, keyboard, hover, focus, loading) is in `06-motion-and-interaction.md`.

## Row 1 · Access and overview

### 1.01 Sign in · email

- Route: `/sign-in` · Artboard: `project/Main.dc.html` · Screenshot: `screenshots/1.01 Main.png`

Staff sign-in, step 1. Work email field; **Send code** emails a 6-digit code and moves to 1.02. No password anywhere.

### 1.02 Sign in · code

- Route: `/sign-in` · Artboard: `project/D-102-SignInCode.dc.html` · Screenshot: `screenshots/1.02 D-102-SignInCode.png`

Code entry (6 boxes, paste and one-time-code autofill). **Sign in** verifies and lands on /campaigns. **Send a new code** re-sends; only the newest code is valid.

### 1.03 Sign in · wrong code

- Route: `/sign-in` · Artboard: `project/D-103-SignInWrong.dc.html` · Screenshot: `screenshots/1.03 D-103-SignInWrong.png`

Wrong code: boxes outlined in the error colour, inline message under them. Same actions as 1.02.

### 1.04 Campaigns · list view

- Route: `/campaigns` · Artboard: `project/D-104-Campaigns.dc.html` · Screenshot: `screenshots/1.04 D-104-Campaigns.png`

Home. Top bar on every agency screen: Campaigns, Review (count of items waiting on the agency), Roster, **New brief**, staff avatar. Campaign table: campaign, creator, stage + stage detail, due date, status or next action (Your review, Remind Ioana, Pick a creator, Draft, Done). Filters **Active · n / Done · n**; **List / Board** switch. Row opens the campaign at its current stage.

### 1.05 Campaigns · empty

- Route: `/campaigns` · Artboard: `project/D-105-CampaignsEmpty.dc.html` · Screenshot: `screenshots/1.05 D-105-CampaignsEmpty.png`

No campaigns yet: three-step explainer, **New brief**, and a link to add a creator first.

### 1.06 Campaigns · board view

- Route: `/campaigns?view=board` · Artboard: `project/D-106-Board.dc.html` · Screenshot: `screenshots/1.06 D-106-Board.png`

Same campaigns as columns by stage: Brief, Match, Scripts, Videos, Export, Done, with counts. Cards carry the same detail and inline action (e.g. **Remind Ioana**). Not drag-and-drop: stage comes from the campaign's state.

### 1.07 Review tab · by deadline

- Route: `/review` · Artboard: `project/D-107-Review.dc.html` · Screenshot: `screenshots/1.07 D-107-Review.png`

Review: everything waiting on the agency, one list sorted by campaign deadline, numbered, with the action inline (Review 3 scripts, Remind Ioana about Video C, Pick a creator). Keyboard: J next, Enter opens (**Start with Lumo ↵**). Right column lists all campaigns. Items stay until answered.

### 1.08 Review tab · nothing waiting

- Route: `/review` · Artboard: `project/D-108-ReviewEmpty.dc.html` · Screenshot: `screenshots/1.08 D-108-ReviewEmpty.png`

Review with nothing waiting: "Nothing needs you right now" plus what is coming up next per campaign.

## Row 2 · Roster and creator onboarding

### 2.01 Roster

- Route: `/roster` · Artboard: `project/D-201-Roster.dc.html` · Screenshot: `screenshots/2.01 D-201-Roster.png`

Roster table: creator, niches, audience (country · age · followers), past brands, status (Ready / Waiting for creator). **Add creator**. Footnote: only Ready creators can be matched.

### 2.02 Creator entry · Ready

- Route: `/roster/:creatorId` · Artboard: `project/D-202-CreatorReady.dc.html` · Screenshot: `screenshots/2.02 D-202-CreatorReady.png`

Creator entry, Ready. Profile (niches, audience, followers, usual rate shown only as "On file", sign-in email locked: "only Ioana can change it"), style profile (drafted by Nodd, checked by the agency), her twin's looks, her rules **read-only**, past results, **Edit profile**, **Start a campaign with Ioana** (opens a new brief with her as the named creator).

### 2.03 Creator entry · Waiting for creator

- Route: `/roster/:creatorId` · Artboard: `project/D-203-CreatorWaiting.dc.html` · Screenshot: `screenshots/2.03 D-203-CreatorWaiting.png`

Creator entry, Waiting for creator. Profile and style profile, setup checklist with progress (roster filled, style profile checked, invite sent, then the creator's own steps), **Remind Andrei**, **Copy invite link**. Her vault is not visible until she finishes.

### 2.04 Add creator · 1 basics and TikTok

- Route: `/roster/new` · Artboard: `project/D-204-Add1.dc.html` · Screenshot: `screenshots/2.04 D-204-Add1.png`

Add creator, step 1 of 3: TikTok handle, name, email (for invite and sign-in only), usual rate (stored, then only ever shown as "On file"), past brands. **Read his profile ↵** starts the style-profile read.

### 2.05 Add creator · Nodd reading the profile

- Route: `/roster/new` · Artboard: `project/D-205-AddReading.dc.html` · Screenshot: `screenshots/2.05 D-205-AddReading.png`

Nodd reading the TikTok profile: live progress list (found profile and counts, audience, watched N recent videos, hooks/formats/tone/pacing, phrases). Usually under a minute; the agency can leave and the work continues.

### 2.06 Add creator · 2 check the profile

- Route: `/roster/new` · Artboard: `project/D-206-Add2.dc.html` · Screenshot: `screenshots/2.06 D-206-Add2.png`

Step 2 of 3: check the style profile. Every row (niches, audience, hooks, formats, tone, pacing, recurring phrases, what the audience likes) is editable inline. **Looks right ↵**; Shift+Enter goes back.

### 2.07 Add creator · 3 send the invite

- Route: `/roster/new` · Artboard: `project/D-207-Add3.dc.html` · Screenshot: `screenshots/2.07 D-207-Add3.png`

Step 3 of 3: the invite message preview (with the personal link, e.g. nodd.app/i/andrei-p3x) and what the creator will do on her phone. **Send invite to Andrei ↵** creates the Waiting entry (2.03).

## Row 3 · Brief and match

### 3.01 Brief · 1 brief from Lumo

- Route: `/campaigns/new` · Artboard: `project/D-301-Brief1.dc.html` · Screenshot: `screenshots/3.01 D-301-Brief1.png`

New brief, step 1 of 5: paste the brand's brief as written. Nodd reads product, category, goal and placement and states what it read underneath; editing the text re-reads it.

### 3.02 Brief · 2 deadline

- Route: `/campaigns/new` · Artboard: `project/D-302-Brief2.dc.html` · Screenshot: `screenshots/3.02 D-302-Brief2.png`

Step 2: deadline (quick picks or a date). Shows the internal target dates this gives the creator (see conflicts doc: shown, never enforced).

### 3.03 Brief · 3 audience

- Route: `/campaigns/new` · Artboard: `project/D-303-Brief3.dc.html` · Screenshot: `screenshots/3.03 D-303-Brief3.png`

Step 3: audience as chip groups: country, age band, gender.

### 3.04 Brief · 4 brand rules (optional)

- Route: `/campaigns/new` · Artboard: `project/D-304-Brief4.dc.html` · Screenshot: `screenshots/3.04 D-304-Brief4.png`

Step 4, optional: brand rules as a numbered list, **Add a rule**, **S Skip**.

### 3.05 Brief · 5 creator

- Route: `/campaigns/new` · Artboard: `project/D-305-Brief5.dc.html` · Screenshot: `screenshots/3.05 D-305-Brief5.png`

Step 5: did the brand name a creator? "No, let Nodd suggest" or "Yes, Lumo named someone" (search the roster). The left rail summarises every finished step. **Find creators ↵**.

### 3.06 Finding creators

- Route: `/campaigns/:id/match` · Artboard: `project/D-306-Finding.dc.html` · Screenshot: `screenshots/3.06 D-306-Finding.png`

Finding creators: progress list (read brief, checked N Ready creators' rules, who was left out and why, ranking, explaining) beside the brief summary. Creators not Ready are noted as not checked.

### 3.07 Shortlist

- Route: `/campaigns/:id/match` · Artboard: `project/D-307-Shortlist.dc.html` · Screenshot: `screenshots/3.07 D-307-Shortlist.png`

Shortlist: eligible creators ranked with a 0–100 match score; the selected one shows why (audience, past format performance, history with the brand), style summary, and **her rules allow this brief** checks (refused list, exclusivity, twin approved with N looks, usage this month). Left-out creators named with the reason. **Invite Ioana** sends the campaign invite.

### 3.08 Shortlist · named creator not eligible

- Route: `/campaigns/:id/match` · Artboard: `project/D-308-ShortlistNamed.dc.html` · Screenshot: `screenshots/3.08 D-308-ShortlistNamed.png`

Shortlist when the named creator isn't eligible: a banner with the reason from her own rules, then the closest eligible creators.

### 3.09 Shortlist · no eligible creators

- Route: `/campaigns/:id/match` · Artboard: `project/D-309-ShortlistNone.dc.html` · Screenshot: `screenshots/3.09 D-309-ShortlistNone.png`

No eligible creators: reasons grouped with counts, and what would help (widen the audience, wait for a creator to finish setup) with how many would then fit. **Add a creator**, **Edit the brief**.

## Row 4 · Invite and scripts

### 4.01 Campaign · invite sent, waiting

- Route: `/campaigns/:id` · Artboard: `project/D-401-InviteWaiting.dc.html` · Screenshot: `screenshots/4.01 D-401-InviteWaiting.png`

Campaign view, invite sent. Left rail: Invite / Scripts / Videos stages. Shows exactly what the creator sees on her phone, sent time, opened or not, **Remind Ioana** (again after 24 h), **Pick another creator**.

### 4.02 Campaign · Ioana declined

- Route: `/campaigns/:id` · Artboard: `project/D-402-Declined.dc.html` · Screenshot: `screenshots/4.02 D-402-Declined.png`

Invite declined: her reason chips and note; the campaign returns to matching with her excluded. **Back to the shortlist**.

### 4.03 Campaign · scripts being written

- Route: `/campaigns/:id` · Artboard: `project/D-403-Writing.dc.html` · Screenshot: `screenshots/4.03 D-403-Writing.png`

Scripts being written: progress list (read brief and rules, drafted 12 concepts, kept the 3 most different, writing in her voice) and the three concept DNAs as they settle.

### 4.04 Script review

- Route: `/campaigns/:id/scripts/:scriptId` · Artboard: `project/D-404-ScriptReview.dc.html` · Screenshot: `screenshots/4.04 D-404-ScriptReview.png`

Script review (one script): DNA tags (angle, hook, format, emotion, persona), look and who picked it, the full words, on-screen claims, product moment, placement, length. **Approve** or **Open in editor**; no in-place edits. Left rail lists all three with their status and **Send to Ioana** (enabled only when all three are answered).

### 4.05 Editor, script · your request

- Route: `/campaigns/:id/scripts/:scriptId/edit` · Artboard: `project/D-405-EditAgency.dc.html` · Screenshot: `screenshots/4.05 D-405-EditAgency.png`

Script editor after an agency request: versions bar (v1, v2 draft), the draft with the change explained, **Swap look**, **Edit text**, **Approve v2**; chat with Nodd on the right with the request (reason chip + note) as the first card.

### 4.06 Editor, script · swapping the look

- Route: `/campaigns/:id/scripts/:scriptId/edit` · Artboard: `project/D-406-EditLook.dc.html` · Screenshot: `screenshots/4.06 D-406-EditLook.png`

Script editor, swapping the look: a picker of the creator's approved looks only (current marked), **Use Grey hoodie**. Looks change only here, at the script stage.

### 4.07 Editor, script · can't do as asked

- Route: `/campaigns/:id/scripts/:scriptId/edit` · Artboard: `project/D-407-EditCant.dc.html` · Screenshot: `screenshots/4.07 D-407-EditCant.png`

Script editor when Nodd can't do what was asked: one-line reason (breaks a brand rule here) and a v3 "closest alternative". **Keep v2** or **Approve v3**.

### 4.08 Script review · all answered, send

- Route: `/campaigns/:id/scripts` · Artboard: `project/D-408-ScriptAll.dc.html` · Screenshot: `screenshots/4.08 D-408-ScriptAll.png`

All three scripts answered: summary of the three (look + first words) and **Send 3 scripts to Ioana** (one request).

### 4.09 Campaign · scripts sent, waiting

- Route: `/campaigns/:id` · Artboard: `project/D-409-ScriptsSent.dc.html` · Screenshot: `screenshots/4.09 D-409-ScriptsSent.png`

Scripts sent, waiting: each script "Waiting on Ioana", sent time, opened, last reminder, **Remind Ioana**. Each moves on independently.

### 4.10 Campaign · Ioana answered

- Route: `/campaigns/:id` · Artboard: `project/D-410-Answered.dc.html` · Screenshot: `screenshots/4.10 D-410-Answered.png`

Creator answered: per-script status (approved by both, changes requested), videos already being made for approved scripts, and her request on Script C (reason chips, note, the look she picked). **Open in the editor**.

### 4.11 Editor, script · Ioana's request, drafting

- Route: `/campaigns/:id/scripts/:scriptId/edit` · Artboard: `project/D-411-EditIoanaDrafting.dc.html` · Screenshot: `screenshots/4.11 D-411-EditIoanaDrafting.png`

Editor for the creator's request, drafting: progress list (read her reasons, applied her look pick, rewriting, checking rules).

### 4.12 Editor, script · Ioana's request, draft ready

- Route: `/campaigns/:id/scripts/:scriptId/edit` · Artboard: `project/D-412-EditIoanaReady.dc.html` · Screenshot: `screenshots/4.12 D-412-EditIoanaReady.png`

Draft ready for the creator's request: v2 with the change highlighted and explained, look shown as her pick (was …), chat where the agency can adjust. **Send v2 to Ioana** (sending counts as the agency's approval).

## Row 5 · Videos and export

### 5.01 Campaign · videos being made

- Route: `/campaigns/:id` · Artboard: `project/D-501-VideosMaking.dc.html` · Screenshot: `screenshots/5.01 D-501-VideosMaking.png`

Videos being made: one video per script approved by both; per-video status; segment progress (hook, body, call to action, then captions/on-screen text/AI label) and time left.

### 5.02 Video review · quality check

- Route: `/campaigns/:id/videos/:videoId` · Artboard: `project/D-502-VideoReview.dc.html` · Screenshot: `screenshots/5.02 D-502-VideoReview.png`

Video quality check: 9:16 player with captions and AI label, segment markers, the approved script and look. **Request changes**, **Regenerate** (both open the video editor) or **Approve and send**.

### 5.03 Editor, video · regenerating

- Route: `/campaigns/:id/videos/:videoId/edit` · Artboard: `project/D-503-VEditRegen.dc.html` · Screenshot: `screenshots/5.03 D-503-VEditRegen.png`

Video editor, regenerating after a reason (bad lip-sync): versions, segment being re-rendered, layers (captions, on-screen text, b-roll, music) with what changed, look locked. **Check v2** when done.

### 5.04 Editor, video · can't do as asked

- Route: `/campaigns/:id/videos/:videoId/edit` · Artboard: `project/D-504-VEditCant.dc.html` · Screenshot: `screenshots/5.04 D-504-VEditCant.png`

Video editor when the request can't be done (full-body action): reason in one line and a described closest alternative. **Keep v1** or **Render v2**.

### 5.05 Campaign · videos sent, waiting

- Route: `/campaigns/:id` · Artboard: `project/D-505-VideosSent.dc.html` · Screenshot: `screenshots/5.05 D-505-VideosSent.png`

Videos sent: one video waiting on the creator (sent, opened, reminders, **Remind Ioana**) while another is ready for the agency's check (**Check Video C**): videos never wait on each other.

### 5.06 Editor, video · Ioana's request, rendering

- Route: `/campaigns/:id/videos/:videoId/edit` · Artboard: `project/D-506-VEditIoana.dc.html` · Screenshot: `screenshots/5.06 D-506-VEditIoana.png`

Video editor for the creator's request: her reason and note first in the chat, Nodd's proposal, re-rendering only the affected segment, **Check v2**.

### 5.07 Video review · v2 ready for your check

- Route: `/campaigns/:id/videos/:videoId` · Artboard: `project/D-507-VideoV2.dc.html` · Screenshot: `screenshots/5.07 D-507-VideoV2.png`

Quality check of v2 after the creator's request, with the change named. **Approve and send v2**.

### 5.08 Export

- Route: `/campaigns/:id/export` · Artboard: `project/D-508-Export.dc.html` · Screenshot: `screenshots/5.08 D-508-Export.png`

Export: all approved videos with checkboxes, metadata every file carries (creator and twin, approved by both on the same version, placement, labels). **Download 2 videos**. Not every video has to be exported.

### 5.09 Export · finished

- Route: `/campaigns/:id/export` · Artboard: `project/D-509-Exported.dc.html` · Screenshot: `screenshots/5.09 D-509-Exported.png`

Export finished: downloaded files marked, the audit log (who approved what, when), **Download again**, **Back to the campaign**. Nodd never posts anywhere.

### 5.10 Campaign · done

- Route: `/campaigns/:id` · Artboard: `project/D-510-Done.dc.html` · Screenshot: `screenshots/5.10 D-510-Done.png`

Campaign done: all stages complete, exported vs not exported, link to the audit log, **Export Video C too**.

