# Creator app · what every screen does

42 artboards for the creator's phone app (an installable web app, designed at 390 × 844). Three groups: **C1 onboarding** (once per creator), **C2 approvals** (answering campaigns), **C3 her vault** (My twin, looks, consent, rules, usage). After onboarding the app has four tabs: My twin, Approvals (with a count), Rules, Usage.

**Layout, spacing, colours and exact copy come from the artboard itself** (canvas file `project/<name>.dc.html`). This file adds the route, what each control does and where it leads.

Routes here are **suggestions** (the canvas has none for the creator app); keep them unless the codebase has a reason not to. Artboards that share a route are states of one screen. Twin-stage screens follow `07-twin-stage-and-media.md`; other sizes `08-adaptive-layout.md`.

## C1 · Onboarding

### C1.01 Invite landing

- Route: `/i/:inviteCode` · Artboard: `project/D-c101-InviteLanding.dc.html` · Screenshot: `screenshots/C1.01 D-c101-InviteLanding.png`

Opened from the invite link (no sign-in yet): who invited her, Nodd in one line, the three setup steps, her email. **Get started** goes to install (C1.02/C1.03 by platform; skip if already installed or on desktop).

### C1.02 Add to Home Screen · iPhone

- Route: `/install` · Artboard: `project/D-c102-InstallIphone.dc.html` · Screenshot: `screenshots/C1.02 D-c102-InstallIphone.png`

iPhone install instructions (Share → Add to Home Screen → open from the Home Screen and sign in there). **Continue in the browser** skips. Shown only on iOS Safari when not installed.

### C1.03 Add to Home Screen · Android

- Route: `/install` · Artboard: `project/D-c103-InstallAndroid.dc.html` · Screenshot: `screenshots/C1.03 D-c103-InstallAndroid.png`

Android install: **Install Nodd** triggers the browser's real install prompt; **Not now** skips.

### C1.04 Sign in · code

- Route: `/sign-in` · Artboard: `project/D-c104-SignInCode.dc.html` · Screenshot: `screenshots/C1.04 D-c104-SignInCode.png`

Code sign-in for the invited email (sent automatically from the invite). 6 boxes, resend countdown, the invite card. **Sign in**.

### C1.05 Sign in · wrong code

- Route: `/sign-in` · Artboard: `project/D-c105-SignInWrong.dc.html` · Screenshot: `screenshots/C1.05 D-c105-SignInWrong.png`

Wrong code: error colour on the boxes, message, **Send a new code**.

### C1.06 Sign in · returning, email

- Route: `/sign-in` · Artboard: `project/D-c106-SignInEmail.dc.html` · Screenshot: `screenshots/C1.06 D-c106-SignInEmail.png`

Returning sign-in (any later session or device): email field, **Send code** → C1.04.

### C1.07 Sign in · email not found

- Route: `/sign-in` · Artboard: `project/D-c107-SignInNotFound.dc.html` · Screenshot: `screenshots/C1.07 D-c107-SignInNotFound.png`

Email not found: field in error, message telling her to use the invited email.

### C1.08 Consent, hold to agree

- Route: `/setup/consent` · Artboard: `project/D-c108-Consent.dc.html` · Screenshot: `screenshots/C1.08 D-c108-Consent.png`

Consent: three promises, **Hold to give consent** (press and hold, duration-moment). Completion records consent with the date in her vault.

### C1.09 Photos and voice · partly filled

- Route: `/setup/photos` · Artboard: `project/D-c109-UploadPartial.dc.html` · Screenshot: `screenshots/C1.09 D-c109-UploadPartial.png`

Photos and voice, partly filled: face (front, left, right), outfits (each outfit becomes a look; at least one), voice recording (~30 s, read the sentence shown). Empty slots are tap targets (camera or library). **Make my twin** disabled with what is still needed.

### C1.10 Photos and voice · uploading

- Route: `/setup/photos` · Artboard: `project/D-c110-UploadUploading.dc.html` · Screenshot: `screenshots/C1.10 D-c110-UploadUploading.png`

An upload in progress (progress ring on the tile); button disabled until it finishes.

### C1.11 Photos and voice · photo unusable

- Route: `/setup/photos` · Artboard: `project/D-c111-UploadUnusable.dc.html` · Screenshot: `screenshots/C1.11 D-c111-UploadUnusable.png`

A photo failed the quality check: bottom sheet with the reason and **Retake photo** / **Choose another photo**.

### C1.12 Photos and voice · ready

- Route: `/setup/photos` · Artboard: `project/D-c112-Upload.dc.html` · Screenshot: `screenshots/C1.12 D-c112-Upload.png`

Everything filled: **Make my twin** starts twin preparation → C1.13.

### C1.13 Turn on notifications · before

- Route: `/setup/notifications` · Artboard: `project/D-c113-Notify.dc.html` · Screenshot: `screenshots/C1.13 D-c113-Notify.png`

Ask for notifications right before the wait. **Turn on notifications** triggers the real permission prompt; **Not now** skips.

### C1.14 Turn on notifications · allowed

- Route: `/setup/notifications` · Artboard: `project/D-c114-NotifyOn.dc.html` · Screenshot: `screenshots/C1.14 D-c114-NotifyOn.png`

Allowed: what she will be notified about. **Continue** → C1.16.

### C1.15 Turn on notifications · refused

- Route: `/setup/notifications` · Artboard: `project/D-c115-NotifyOff.dc.html` · Screenshot: `screenshots/C1.15 D-c115-NotifyOff.png`

Refused: requests will arrive as a message with a link. **Continue** → C1.16.

### C1.16 Twin being prepared

- Route: `/setup/preparing` · Artboard: `project/D-c116-Preparing.dc.html` · Screenshot: `screenshots/C1.16 D-c116-Preparing.png`

Twin being prepared (twin stage): percent, time left, four steps (face, voice, looks n of N, first hello), she appears in colour as progress comes in. She can close the app; a notification brings her back to C1.17.

### C1.17 Meet your twin · unlocking

- Route: `/setup/meet` · Artboard: `project/D-c117-MeetUnlocking.dc.html` · Screenshot: `screenshots/C1.17 D-c117-MeetUnlocking.png`

Reveal, first moment: dark screen, unlock ring fills, then C1.18.

### C1.18 Meet your twin

- Route: `/setup/meet` · Artboard: `project/D-c118-MeetTwin.dc.html` · Screenshot: `screenshots/C1.18 D-c118-MeetTwin.png`

Meet your twin (twin stage): her twin on the first look's studio colour, idle loop, **Tap her to hear her**, reassurances, her looks, **Set my rules**.

### C1.19 Meet your twin · speaking

- Route: `/setup/meet` · Artboard: `project/D-c119-MeetSpeaking.dc.html` · Screenshot: `screenshots/C1.19 D-c119-MeetSpeaking.png`

After the tap: the hello clip plays with sound, captions word by word, "Speaking with your voice".

### C1.20 Set your rules

- Route: `/setup/rules` · Artboard: `project/D-c120-Rules.dc.html` · Screenshot: `screenshots/C1.20 D-c120-Rules.png`

Set your rules: refused categories as switches (each change applies at once), usage limit per month, exclusivity. **Finish setup** makes her Ready on the roster and opens the app (C3.01).

## C2 · Approvals

### C2.01 Approvals · several waiting

- Route: `/approvals` · Artboard: `project/D-c201-Approvals.dc.html` · Screenshot: `screenshots/C2.01 D-c201-Approvals.png`

Approvals tab: one queue of everything waiting on her, soonest campaign deadline first (video, script set, invite), revised items marked. **Start with …** opens the first item in the story viewer.

### C2.02 Campaign invite

- Route: `/approvals/:itemId` · Artboard: `project/D-c202-Invite.dc.html` · Screenshot: `screenshots/C2.02 D-c202-Invite.png`

Invite story card: brand, scope, placement, due date, "allowed by your rules" check. **Accept** or **Decline**.

### C2.03 Decline campaign

- Route: `/approvals/:itemId` · Artboard: `project/D-c203-Decline.dc.html` · Screenshot: `screenshots/C2.03 D-c203-Decline.png`

Decline sheet: decline reason chips (multi-select), optional note, **Decline campaign**. The agency sees the reasons (4.02).

### C2.04 Script approval

- Route: `/approvals/:itemId` · Artboard: `project/D-c204-ScriptApproval.dc.html` · Screenshot: `screenshots/C2.04 D-c204-ScriptApproval.png`

Script story card (one of the set): the whole script by hook/body/call to action with timings, on-screen text, product moment, look thumbnail, placement, format, length. **Approve** or **Request changes**; swipe right/left does the same.

### C2.05 Request changes, script

- Route: `/approvals/:itemId` · Artboard: `project/D-c205-ScriptChanges.dc.html` · Screenshot: `screenshots/C2.05 D-c205-ScriptChanges.png`

Request changes sheet for a script: script reason chips, "Which look instead?" picker (her approved looks), optional note, **Send to agency**.

### C2.06 Script approval · revised

- Route: `/approvals/:itemId` · Artboard: `project/D-c206-ScriptRevised.dc.html` · Screenshot: `screenshots/C2.06 D-c206-ScriptRevised.png`

A revised script (v2): changed words highlighted, a note naming what changed, her look pick marked. Same answers.

### C2.07 Video approval · first version

- Route: `/approvals/:itemId` · Artboard: `project/D-c207-VideoFirst.dc.html` · Screenshot: `screenshots/C2.07 D-c207-VideoFirst.png`

Video story card, first version: muted autoplay with captions, AI label, **Tap for sound**, the approved script it came from, length, placement, look. **Approve** or **Request changes**.

### C2.08 Request changes, video

- Route: `/approvals/:itemId` · Artboard: `project/D-c208-VideoChanges.dc.html` · Screenshot: `screenshots/C2.08 D-c208-VideoChanges.png`

Request changes sheet for a video: video reason chips, optional note, no look picker ("your look stays the same at this stage"), **Send to agency**.

### C2.09 Video approval · revised

- Route: `/approvals/:itemId` · Artboard: `project/D-c209-VideoRevised.dc.html` · Screenshot: `screenshots/C2.09 D-c209-VideoRevised.png`

A revised video (v2) with the change named. Same answers.

### C2.10 Approvals · all caught up

- Route: `/approvals` · Artboard: `project/D-c210-ApprovalsEmpty.dc.html` · Screenshot: `screenshots/C2.10 D-c210-ApprovalsEmpty.png`

Approvals, nothing waiting: "All caught up" and this month's approved count.

## C3 · Her vault

### C3.01 My twin

- Route: `/twin` · Artboard: `project/D-c301-MyTwin.dc.html` · Screenshot: `screenshots/C3.01 D-c301-MyTwin.png`

My twin (twin stage): idle loop of the current look on its studio colour, look name and position, look thumbnails + **Add**, hold-to-switch-off, tab bar. Tap her: hello clip. Swipe or thumbnails: change look.

### C3.02 My twin · swiping between looks

- Route: `/twin` · Artboard: `project/D-c302-TwinSwiping.dc.html` · Screenshot: `screenshots/C3.02 D-c302-TwinSwiping.png`

Mid-swipe between two looks (the outgoing look slides out, the next slides in, the colour blends).

### C3.03 My twin · holding the kill switch

- Route: `/twin` · Artboard: `project/D-c303-TwinKillHold.dc.html` · Screenshot: `screenshots/C3.03 D-c303-TwinKillHold.png`

Kill switch held: fill grows over duration-moment, the twin and studio drain to grey and her loop slows; letting go reverses it.

### C3.04 Add a look · upload

- Route: `/twin/looks/new` · Artboard: `project/D-c304-AddLook.dc.html` · Screenshot: `screenshots/C3.04 D-c304-AddLook.png`

Add a look: one outfit photo (camera or library) with an instant quality verdict, **Retake** / **Choose another**, name the look, **Add look**.

### C3.05 Add a look · being prepared

- Route: `/twin/looks/:lookId` · Artboard: `project/D-c305-LookPreparing.dc.html` · Screenshot: `screenshots/C3.05 D-c305-LookPreparing.png`

Look being prepared (twin stage): percent, time left, steps; she can leave; notified when ready.

### C3.06 Add a look · added

- Route: `/twin` · Artboard: `project/D-c306-LookAdded.dc.html` · Screenshot: `screenshots/C3.06 D-c306-LookAdded.png`

Look added: My twin on the new look with "New look ready" and a New tag; Nodd can now pick it for scripts.

### C3.07 My consent

- Route: `/twin/consent` · Artboard: `project/D-c307-Consent.dc.html` · Screenshot: `screenshots/C3.07 D-c307-Consent.png`

Her consent: when and how it was given, the three promises, what Nodd keeps (counts of photos and recordings).

### C3.08 Rules

- Route: `/rules` · Artboard: `project/D-c308-Rules.dc.html` · Screenshot: `screenshots/C3.08 D-c308-Rules.png`

Rules tab: same controls as C1.20, live (no Save), read-only on the agency side.

### C3.09 Rules · category just locked

- Route: `/rules` · Artboard: `project/D-c309-RulesLocked.dc.html` · Screenshot: `screenshots/C3.09 D-c309-RulesLocked.png`

A category just refused: the row shows "Refused just now" and a toast confirms it applies to every campaign from now on.

### C3.10 My usage

- Route: `/usage` · Artboard: `project/D-c310-Usage.dc.html` · Screenshot: `screenshots/C3.10 D-c310-Usage.png`

Usage: this month's count against her limit (bar of 10), reset date, every video made with her twin (brand, video, placement, date). Counts only, no money.

### C3.11 My usage · empty

- Route: `/usage` · Artboard: `project/D-c311-UsageEmpty.dc.html` · Screenshot: `screenshots/C3.11 D-c311-UsageEmpty.png`

Usage, no videos yet.

### C3.12 My usage · near the limit

- Route: `/usage` · Artboard: `project/D-c312-UsageNearLimit.dc.html` · Screenshot: `screenshots/C3.12 D-c312-UsageNearLimit.png`

Usage near the limit: notice that after the last video Nodd won't match her to new briefs until the reset date.

