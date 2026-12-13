# Flows, end to end

Every flow below runs across both apps. Screen ids are artboard titles (`1.01`–`5.10` agency, `C1.01`–`C3.12` creator). "Nodd" means work the system does (generation, checks, rendering); see `05-integrations.md` for those capabilities.

Long-running Nodd work (reading a profile, finding creators, writing scripts, drafting a version, preparing a twin or look, rendering) **runs in the background**: the screen shows a progress list or percentage, the person can leave, and the result is waiting when they come back.

---

## A. Staff sign-in

1. `1.01` Staff enters a work email → Nodd emails a 6-digit code → `1.02`.
2. `1.02` Correct code → signed in → `/campaigns` (`1.04`, or `1.05` when there are no campaigns). Wrong code → `1.03`. **Send a new code** invalidates the previous code.
3. Only emails belonging to the agency's staff can sign in (seed: `as@northlight.ro`).

## B. Adding a creator (agency, once per creator)

1. `2.01` **Add creator** → `2.04`: TikTok handle, name, email, usual rate, past brands.
2. **Read his profile** → `2.05`: Nodd's style-profile service reads the public TikTok profile and reports progress step by step (profile found with counts, audience, N recent videos watched, hooks/formats/tone/pacing, phrases).
3. → `2.06`: the agency checks and corrects every row of the style profile. **Looks right** → `2.07`.
4. `2.07` shows the invite message with her personal link (`/i/:inviteCode`). **Send invite** emails it → creator entry with status **Waiting for creator** (`2.03`), invite sent time recorded.
5. While waiting, `2.03` shows her setup progress. The first three steps are the agency's; the rest tick as she completes them (sign in and consent, photos and voice, twin ready, rules set). **Remind** (once per 24 h) re-sends the invite. **Copy invite link** copies her link.

## C. Joining Nodd (creator, once)

1. She opens her invite link → `C1.01` (no sign-in yet; the invite identifies her). **Get started**:
   - iPhone Safari, not installed → `C1.02` (instructions; she continues from the installed app, or **Continue in the browser**).
   - Android with an install prompt available → `C1.03` (**Install Nodd** triggers it; **Not now** skips).
   - Already installed, or desktop → straight to sign-in.
2. Sign-in: the code is sent to her invited email automatically → `C1.04`. Wrong code → `C1.05`. A returning creator on a new device or after signing out starts at `C1.06` (email field) → `C1.04`. Unknown email → `C1.07`.
3. `C1.08` **Hold to give consent** (1.2 s). Recorded with date and time in her vault (shown later in `C3.07`). On the agency side, 2.03 ticks "signs in and gives consent".
4. `C1.09`–`C1.12` Photos and voice: three face angles (front, left, right), at least one outfit photo (each becomes a look), one voice recording (~30 s reading a sentence on screen). Each photo is checked for quality on upload; a failed check opens the sheet in `C1.11`. **Make my twin** is enabled only when all required items are uploaded and pass.
5. `C1.13` ask for notifications → `C1.14` allowed or `C1.15` refused. Either way **Continue** → `C1.16`.
6. `C1.16` Nodd prepares the twin: checks the face photos, sets up her voice, prepares each look (see `07-twin-stage-and-media.md`), then her first hello. Real progress drives the percentage and the steps. She can close the app; when done she gets a notification ("Your twin is ready. Come and meet her.") or the fallback message.
7. `C1.17` unlock → `C1.18` her twin on the first look → tap → `C1.19` hello with sound and captions. **Set my rules** → `C1.20`.
8. `C1.20` refused categories, usage limit, exclusivities → **Finish setup** → her roster status becomes **Ready** (`2.02`), the agency can now see her rules (read-only) and looks, and she lands on `C3.01`.

## D. A campaign: brief and match (agency)

1. **New brief** → `3.01` paste the brief. Nodd extracts product, category, goal, placement and shows what it read; the agency edits the text if wrong.
2. `3.02` deadline → `3.03` audience (country, age band, gender) → `3.04` brand rules (optional, **Skip**) → `3.05` named creator or "let Nodd suggest". A brief left part-way is a **Draft** campaign (1.04 "Brief in progress, step 3 of 5").
   - From `2.02` **Start a campaign with Ioana** opens the brief with her preselected as the named creator.
3. **Find creators** → `3.06` matching with progress. Nodd checks every **Ready** creator against the brief:
   - eligibility (hard): Ready status; brief category not in her refused categories; no exclusivity clash with the brand's category; usage limit not reached this month;
   - ranking (soft): audience fit, style fit, past results with this brand;
   - an explanation for each candidate and each left-out creator.
4. Result:
   - `3.07` ranked shortlist with reasons and "her rules allow this brief" checks;
   - `3.08` if the named creator is not eligible: the reason from her rules, then the closest eligible creators;
   - `3.09` if nobody is eligible: reasons grouped with counts and what would help (widen audience, wait for a creator to finish setup, add a creator, edit the brief).
5. **Invite Ioana** → campaign invite created, sent to her (notification or fallback message) → `4.01`.

## E. The invite (both sides)

1. Agency `4.01`: what she sees, sent time, opened or not, **Remind** (24 h), **Pick another creator** (withdraws the invite, back to the shortlist).
2. Creator: the invite is in her Approvals queue (`C2.01`) and opens as a story card `C2.02` with brand, scope (up to 3 videos), placement, due date and "allowed by your rules · no clash with …".
3. **Accept** → agency sees accepted, Nodd starts writing scripts (`4.03`).
   **Decline** → `C2.03` reason chips (Not my kind of brand · Clashes with a deal · Not enough time · Other) + optional note → agency `4.02` with her reasons; the campaign returns to matching with her excluded from this brief's shortlist.

## F. Scripts (both sides)

1. `4.03` Nodd writes: reads the brief and rules, drafts ~12 concepts in her style, keeps the 3 most different (DNA differs on ≥2 dimensions), writes them in her voice, picks a look for each. About 2 minutes.
2. `4.04` the agency reviews each script: **Approve**, or **Open in editor**.
3. Editor (agency request) `4.05`: the agency's request (reason chips from the agency set: Off-brief · Hook too slow · Product too late · Tone off-brand · Claim not approved, plus a note) is the first chat card; Nodd drafts v2 and explains the change; the agency can keep chatting, **Edit text** by hand, **Swap look** (`4.06`, her looks only), and **Approve v2**. If the request can't be done, `4.07`: reason + closest alternative as v3; **Keep v2** or **Approve v3**.
4. When all three are approved by the agency: `4.08` **Send 3 scripts to Ioana** → one request, one notification ("You have 3 scripts to approve") → `4.09` waiting (sent, opened, reminders).
5. Creator: the set appears in `C2.01` as one item; she answers each script in the story viewer (`C2.04`):
   - **Approve** (button or swipe right) → that script is **approved by both** → Nodd starts its video immediately (`4.10`, `5.01`).
   - **Request changes** (button or swipe left) → `C2.05`: script reasons (I'd never say that · Wrong tone · Too salesy · Too long · Wrong look · Claim feels off), "Which look instead?" (her looks), optional note → **Send to agency**.
6. Agency `4.10` shows her answers per script and her request. **Open in the editor** → `4.11` Nodd drafts v2 from her reasons and look pick → `4.12` the agency reviews, can adjust, **Send v2 to Ioana** (counts as agency approval).
7. Creator sees v2 as a revised item (`C2.06`, change highlighted) and answers again. Repeat until approved by both.

## G. Videos (both sides)

1. One video per script approved by both, in the script's look. Rendering progress per segment (`5.01`), then **ready for the agency's check**.
2. `5.02` quality check: **Approve and send** → sent to the creator (notification) → waiting (`5.05`).
   **Request changes** (agency reasons, note) or **Regenerate** (reasons: Glitch · Mispronounced word · Bad lip-sync · Looks unflattering · Doesn't match the card) → video editor (`5.03`), which re-renders what's needed and shows which layers changed; can't-do requests get a reason and an alternative (`5.04`). The new version comes back to the agency's check (`5.07`) before it goes to the creator.
3. Creator: the video is an item in `C2.01`; story card `C2.07` (muted autoplay, **Tap for sound**, AI label, script it came from).
   - **Approve** → **approved by both** → ready to export.
   - **Request changes** → `C2.08`: video reasons (Looks off · Voice sounds off · Lip-sync off · Not how I'd say it), note, **no look picker** → **Send to agency**.
4. Agency: her request opens in the video editor (`5.06`), Nodd proposes, the agency confirms, the affected part is re-rendered → agency check `5.07` → **Approve and send v2** → creator sees `C2.09` with the change named.
5. Each video moves on its own (`5.05`).

## H. Export and done (agency)

1. When at least one video is approved by both, **Export** is available (`5.08`): choose which approved videos to download (not all have to be). Each file carries the metadata listed on the screen (creator and twin, approved by both on the same version, placement, labels).
2. **Download** → files downloaded → `5.09` with the audit log. The agency sends the files to the brand outside Nodd.
3. The campaign is **Done** (`5.10`) once all videos are approved by both and an export has happened. **Export Video C too** exports the rest later.
4. Each video counts in the creator's usage (`C3.10`) (when: see decisions doc, item 6).

## I. The creator's vault (any time after joining)

- **My twin** `C3.01`: idle loop of the current look; tap for her hello; swipe or tap thumbnails to change look (`C3.02`); **Add** → `C3.04` one outfit photo + name → **Add look** → `C3.05` preparing (she can leave; notification when ready) → `C3.06` new look shown and usable for scripts. **Your consent** → `C3.07`.
- **Kill switch** on My twin: hold 1.2 s (`C3.03`); letting go cancels.
- **Rules** `C3.08`: same controls as setup, applied at once (`C3.09` confirmation). The agency's 2.02 updates immediately; matching uses the new rules from now on.
- **Usage** `C3.10`–`C3.12`: this month's count against her limit, reset date, every video made with her twin.

## J. Queues

**Agency Review (`1.07`, count in the top bar):** every item waiting on the agency, one list, sorted by campaign deadline (soonest first). Items: scripts to review, a creator's change request to handle, videos to check, a shortlist to pick from, and items waiting on the creator long enough to remind (shown with **Remind**). An item leaves the list when it's answered. Empty → `1.08` with what's coming next.

**Creator Approvals (`C2.01`, count on the tab):** every item waiting on her, soonest campaign deadline first: invites, a campaign's script set (one item for the set), single videos, and revised versions (marked "Revised"). **Start with …** opens the first one; the story viewer moves through items with the progress bar on top. Empty → `C2.10`.

## K. Notifications and request messages

| Event | To | Text on the design |
|---|---|---|
| Twin ready | Creator | "Your twin is ready. Come and meet her." (C1.13) |
| New look ready | Creator | (C1.14 lists it; wording free) |
| Campaign invite | Creator | (C1.14: "A brand invites you to a campaign") |
| Scripts sent / revised script / video sent | Creator | "You have 3 scripts to approve." (C1.13) |
| Remind | Creator | Same item, again; at most every 24 h |
| Invite to join | Creator (email) | The message on 2.07 |

With notifications off or not installed, each of these goes as a **message with a link** (email by default; see decisions doc, item 4). The link opens the app straight on that item, signed in if she already is.
