# Data model and states

What the screens need to show, as entities, fields and states. It's **stack-agnostic**: no database, ORM or API shape is implied. Map it onto whatever the codebase already has; where an existing model covers an entity, extend it rather than duplicating it. Field names are descriptive, not prescriptive.

## Entities

### Agency and staff
- **Agency**: name (Northlight Talent).
- **StaffUser**: name, initials (AS), email. One role.

### Creator (the roster entry; owned by the agency)
- name, email (invite and sign-in; locked to the creator once she has joined), TikTok handle
- niches, audience (main country, age band and share, gender share, followers), past brands
- usual rate (stored; never displayed in figures after entry, only "On file")
- status: `waiting_for_creator` → `ready` (derived from her setup progress; see C below)
- joined at, invite (see CreatorInvite)
- style profile (see StyleProfile)
- past results (per past campaign: brand, campaign, videos, performance note such as "1.8× her usual views") — displayed on 2.02 and used in ranking; source is seed data for this milestone

### CreatorInvite (joining Nodd)
- creator, invite code (the link `/i/:inviteCode`), sent at, opened at, reminders (timestamps; next allowed 24 h after the last)

### StyleProfile (owned by the agency, produced by the style-profile service)
- profile stats: followers, public video count, platform
- audience: countries, age bands, gender split
- usual hooks, formats, tone, pacing (typical length and cut speed), recurring phrases, what her audience likes, niches
- read status and steps (for 2.05), checked by (staff) and at; each row editable

### Vault (owned by the creator)
- **Consent**: given at, method ("hold to agree"), the three promises it covered (text version)
- **Twin**: status `not_started | collecting | preparing | ready | off`; face photos (front, left, right); voice recording; preparation progress (percent, steps, eta); first-hello clip
- **Look** (many): name, source outfit photo, quality check result, status `uploading | unusable(reason) | preparing | ready`, studio colour, media (cut-out still, idle loop, hello clip; see `07-twin-stage-and-media.md`), created at, new-until (for the "New" tag)
- **Rules**: refused categories (switches; the design shows Alcohol, Gambling, Politics, Fast food), usage limit per month (10), exclusivities (brand + category, e.g. Orzo, oat milk); updated at
- **Notification preference**: push permission state; fallback channel (email)
- **Setup progress**: signed in, consented, photos and voice done, twin ready, rules set → drives roster status and 2.03

### Campaign
- brand (name, short mark for list/board), campaign name, created by, created at
- brief: raw text as pasted, extracted product / category / goal / placement, deadline, audience (country, age, gender), brand rules (ordered list), named creator (optional), brief step reached (for drafts)
- scope: up to 3 videos
- creator (once invited), stage (derived; see state machine), done at
- match result (see Match)

### Match
- run at, progress steps (3.06), candidates (creator, score 0–100, ranked reasons, style summary, rule checks with pass/fail lines, usage this month), left out (creator, reason), suggestions when nobody fits (3.09: action + how many would then fit)

### CampaignInvite (the creator's yes/no to a campaign)
- campaign, creator, sent at, opened at, reminders, status `waiting | accepted | declined | withdrawn`, decline reasons (chips) and note, answered at

### Script
- campaign, label (A, B, C), versions, current state (see state machine)
- **ScriptVersion**: number, created by (`nodd | agency_edit`), words split into hook / body / call to action (with timings where known), on-screen claims, product moment, look (+ picked by `nodd | agency | creator`), placement, format (from the fixed library), length, DNA (angle, hook, format, emotion, persona), change summary and diff from the previous version, agency answer, creator answer

### Video
- campaign, script, look, versions, current state (see state machine)
- **VideoVersion**: number, built from script version, segments (hook / body / call to action with time ranges and render status), layers (captions, on-screen text, b-roll, music: content + changed flag), duration, aspect 9:16, AI label and paid-partnership tag burned in, render progress (segment + percent + eta), media file and preview frame, agency answer, creator answer

### ChangeRequest (opens an editor)
- target (script or video, version), from `agency | creator`, kind `request_changes | regenerate`, reasons (from the right chip set), note, look pick (scripts, creator only), created at
- the editor **chat**: ordered messages (request card, Nodd drafts with explanation, staff messages, "can't do" with reason + alternative)

### Export
- campaign, by, at, videos included, files produced (with embedded metadata), downloads

### AuditEntry
- campaign, actor (staff or creator), action (approved, requested changes, regenerated, sent, exported, accepted, declined…), target + version, at. Shown in 5.09 and counted in 5.10.

### UsageEntry
- creator, video, brand, placement, counted at (see decisions doc, item 6). Monthly count vs limit; reset on the 1st.

## Reason chip sets (fixed lists)

| Set | Chips | Where |
|---|---|---|
| Script, creator | I'd never say that · Wrong tone · Too salesy · Too long · Wrong look · Claim feels off | C2.05 |
| Video, creator | Looks off · Voice sounds off · Lip-sync off · Not how I'd say it | C2.08 |
| Script/video, agency | Off-brief · Hook too slow · Product too late · Tone off-brand · Claim not approved | 4.05 |
| Regenerate, agency | Glitch · Mispronounced word · Bad lip-sync · Looks unflattering · Doesn't match the card | 5.02–5.03 |
| Decline campaign | Not my kind of brand · Clashes with a deal · Not enough time · Other | C2.03 |

## State machines

### Campaign invite

```mermaid
stateDiagram-v2
  [*] --> waiting: agency invites (3.07)
  waiting --> accepted: creator accepts (C2.02)
  waiting --> declined: creator declines with reasons (C2.03)
  waiting --> withdrawn: agency picks another creator (4.01)
  declined --> [*]: campaign back to matching, creator excluded
  withdrawn --> [*]: campaign back to matching
  accepted --> [*]: scripts start
```

### Script (per script, versions inside)

```mermaid
stateDiagram-v2
  [*] --> writing: invite accepted
  writing --> agency_review: v1 written (4.03 → 4.04)
  agency_review --> agency_editing: Open in editor / request (4.05–4.07)
  agency_editing --> agency_approved: Approve vN
  agency_review --> agency_approved: Approve (4.04)
  agency_approved --> creator_review: all 3 agency-approved, sent together (4.08)
  creator_review --> approved_by_both: creator approves (C2.04)
  creator_review --> creator_requested_changes: creator requests changes (C2.05)
  creator_requested_changes --> agency_editing_for_creator: Open in the editor (4.10 → 4.11)
  agency_editing_for_creator --> creator_review: Send vN+1 (counts as agency approval, 4.12)
  approved_by_both --> [*]: video starts
```

### Video (per video, versions inside)

```mermaid
stateDiagram-v2
  [*] --> queued: script approved by both
  queued --> rendering
  rendering --> agency_check: render done (5.02)
  agency_check --> creator_review: Approve and send
  agency_check --> editing: Request changes / Regenerate (5.03, 5.04)
  editing --> rendering: new version
  creator_review --> approved_by_both: creator approves (C2.07, C2.09)
  creator_review --> creator_requested_changes: creator requests changes (C2.08)
  creator_requested_changes --> editing: agency opens it (5.06)
  approved_by_both --> exported: included in an export (5.09)
```

### Campaign stage (derived, used by 1.04, 1.06 and 1.07)

| Stage (board column) | When |
|---|---|
| Brief (Draft) | brief not finished |
| Match | brief finished, no accepted invite (finding, shortlist, invite waiting or declined) |
| Scripts | invite accepted and not all scripts approved by both |
| Videos | all scripts approved by both and not all videos approved by both |
| Export | all videos approved by both, nothing exported yet |
| Done | all videos approved by both and at least one export done |

The list's **status** column shows who is waiting: "Your review" (agency), "Waiting on Ioana" (creator), "Pick a creator", "Draft", "Done".

### Twin and look

```mermaid
stateDiagram-v2
  [*] --> collecting: consent given
  collecting --> preparing: Make my twin (all photos and voice pass checks)
  preparing --> ready: face, voice, looks and first hello done
  ready --> off: kill switch completed
```

Look: `uploading → unusable(reason)` (retake) or `uploading → preparing → ready`.

### Roster status (derived)

`waiting_for_creator` until consent + twin ready + rules set; then `ready`.
