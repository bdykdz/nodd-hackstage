# Integrations and system capabilities

Everything the screens need that isn't UI: what goes in, what comes out, which screens depend on it, and the states the UI must handle. **No vendor or stack is assumed.** Some of these may already exist in the codebase or in a teammate's service; the first job is to find out (see `HANDOVER.md`, "How to work", step 2).

Every long-running capability must report **progress as named steps or a percentage** and finish **in the background** (the person can leave the screen).

---

## 1. Style profile from a TikTok handle (another teammate's service)

Screens: 2.04 → 2.05 → 2.06, and its results on 2.02, 2.03, 3.07, scripts.

- **In:** a TikTok handle (without @).
- **Progress events** (2.05 shows them in order): profile found (followers, public video count) → audience read (countries, age band, gender split) → N most recent videos watched → hooks, formats, tone and pacing worked out → recurring phrases and what the audience responds to.
- **Out:** niches; audience (main country, age band and share, gender split, followers); usual hooks; formats; tone; pacing (typical length range and cut speed); recurring phrases; what the audience likes.
- **Errors the UI must handle** (no dedicated screens; show an inline error on 2.04 using the design system's alert banner): handle not found, private account, too few public videos, service unavailable. The agency can retry or continue and fill the profile by hand on 2.06.
- **Before building onboarding:** confirm this contract against the teammate's real implementation (inputs, output fields, progress reporting, latency, errors). Adapt the mapping, not the screens.

## 2. Brief reading

Screen: 3.01 (and the summaries on 3.02–3.06, 4.03).
- **In:** the pasted brief text.
- **Out:** product (name, size, price if given), category, goal (one line), placement (brand's account or the creator's, paid partnership or not). Re-run when the text changes.
- **UI:** the "Nodd read: …" line; the agency corrects by editing the text.

## 3. Matching

Screens: 3.06–3.09, 1.07 ("Pick a creator").
- **In:** the brief (category, audience, brand, brand rules), all creators.
- **Hard eligibility (must be deterministic):** status Ready; brief category not in her refused categories; no exclusivity on the brief's category with another brand; monthly usage limit not reached.
- **Ranking:** a 0–100 score from audience fit (brief audience vs her audience), style fit (her style profile vs the brief's tone and goal), past results with this brand.
- **Out:** ranked candidates with 2–3 plain reasons each and the rule checks shown on 3.07; left-out creators with one reason each; when nobody fits, grouped reasons with counts and suggestions with "N would fit" (3.09); for a named creator who isn't eligible, the reason from her rules (3.08).
- **Progress steps** as on 3.06.

## 4. Script writing and editing ("Nodd")

Screens: 4.03, 4.04–4.07, 4.10–4.12, and the creator's C2.04–C2.06.
- **Writing (in):** brief, brand rules, her style profile, her rules, her ready looks, the fixed format library.
- **Writing (out):** exactly 3 scripts. Process shown on 4.03: ~12 concepts in her style → keep the 3 most different (DNA differs on ≥ 2 dimensions) → write each in her voice. Each script: DNA, words split into hook / body / call to action with timings, on-screen claims, product moment, placement, format, length, and a look picked from her ready looks.
- **Checks on every version:** brand rules and her rules (refused categories, exclusivity). A violating request is not applied; instead return a one-line reason and the closest compliant alternative as the next version (4.07).
- **Editing (in):** the current version, the change request (reasons, note, look pick), and the chat so far. **(out):** a new draft version, a one-line explanation of what changed, the diff for highlighting.
- **Hand edits:** "Edit text" lets the agency edit the words directly; the result is a new version, checked like any other.

## 5. Twin and look preparation

Screens: C1.09–C1.16, C1.18–C1.19, C3.04–C3.06. Full asset spec in `07-twin-stage-and-media.md`.
- **Photo quality check (fast, on upload):** pass, or fail with a reason the creator understands ("too dark to see your face and the outfit", blurry, face not visible, more than one person). Used by C1.11 and C3.04.
- **Voice sample:** ~30 s reading a sentence shown on screen; check it's usable (length, loudness, one voice).
- **Preparation (background):** per look, produce the cut-out still, idle loop, hello clip and studio colour; set up her voice for later generation; produce the first hello. Report progress (percent, steps: Face, Voice, Looks n of N, First hello; time left).

## 6. Video generation and editing

Screens: 5.01–5.07, C2.07–C2.09.
- **In:** the approved script version, its look, her voice, brand rules.
- **Out:** a 9:16 video (~15 s) built from segments (hook, body, call to action) and layers (captions, on-screen text, b-roll, music), with the **AI label and paid-partnership tag burned in from the first render**, plus a preview frame.
- **Progress per segment** with percent and time left (5.01).
- **Changes:** regenerate with a reason, or a change request; the editor shows which segment is re-rendered and which layers changed (5.03, 5.06). If only part of a video can't be re-rendered on its own with the available tools, re-render the whole clip and keep the copy ("Only the hook was re-rendered") only when it's true.
- **Can't-do detection** for requests the twin can't perform (full-body action such as dancing): reason + described alternative, rendered only when the agency confirms (5.04).

## 7. Sign-in

Screens: 1.01–1.03, C1.04–C1.07.
- Email → 6-digit code, emailed. Only the newest code is valid. Re-send cooldown 60 s.
- Agency: only staff emails. Creator: only the email on her invite/roster entry (C1.07 otherwise).
- Long-lived sessions on the creator's phone (she stays signed in). On iPhone the installed app and Safari keep separate sessions.

## 8. Email

- Staff and creator sign-in codes.
- The creator's **invite to join** (2.07 text with her personal link) and reminders.
- **Request messages** when push isn't available (campaign invite, scripts, videos, twin/look ready, reminders), each with a link straight to the item.

## 9. Push notifications

Screens: C1.13–C1.15.
- Web Push from the installed app (on iPhone only after Add to Home Screen). Ask only from the C1.13 button.
- Events in `03-flows.md`, section K. Tapping a notification opens the app on that item.

## 10. Export, labels and audit

Screens: 5.08–5.10.
- Download selected approved videos (one file each or a zip). Each file carries the metadata listed on 5.08 (creator and twin, approved by both on the same version, placement) and the visible labels. For the "C2PA credentials" line on 5.08, see `01-scope-and-decisions.md`, item 5.
- The audit log records every decision (see `04-data-model.md`).

## 11. Storage and privacy of the creator's media

- Her photos, voice and generated twin media are private to her vault and the campaigns she approves; not public URLs (use expiring signed links or equivalent).
- Not used to train anything; not left stored in third-party generation tools.
- Removing a look removes its media (removal UI is out of scope for this milestone).
