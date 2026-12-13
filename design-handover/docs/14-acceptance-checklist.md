# Acceptance checklist

The milestone is done when every screen below can be reached **with real data and real behaviour** (no hard-coded screens), looks like its screenshot, and does what its section in `02a-screens-agency.md` / `02b-screens-creator.md` says. The walkthrough follows the demo story from `15-sample-data.md`; tick each screen id as you see it working.

Use two browsers or devices side by side: the agency app on a laptop, the creator app on a phone (or a phone-sized window, installed as a PWA where possible).

## 1. Agency gets in
- [ ] 1.01 → 1.02 sign in with a code; 1.03 a wrong code shows the error; **Send a new code** invalidates the old one.
- [ ] 1.05 with an empty database; 1.04 and 1.06 with seed data (list/board switch keeps the same campaigns, stages derived from state).
- [ ] 1.07 lists what waits on the agency, sorted by deadline; J/K/Enter work; 1.08 when nothing waits.

## 2. Add Andrei, then onboard a creator
- [ ] 2.01 roster; **Add creator** → 2.04 → 2.05 real progress from the style-profile service → 2.06 every row editable → 2.07 invite sent (email arrives with the personal link).
- [ ] 2.03 shows his setup steps; **Remind** disabled for 24 h after a reminder; **Copy invite link** works.
- [ ] Creator phone: C1.01 from the link → C1.02 (iPhone Safari) or C1.03 (Android prompt) → C1.04 code arrives → C1.05 wrong code → C1.06/C1.07 returning sign-in and unknown email.
- [ ] C1.08 consent by press-and-hold (release early cancels); 2.03 ticks.
- [ ] C1.09 → C1.10 → C1.11 (a dark photo fails the check; retake works) → C1.12 **Make my twin**.
- [ ] C1.13 → C1.14 (allow) and C1.15 (refuse) both lead to C1.16.
- [ ] C1.16 real progress; leave the app, get notified (or emailed), come back.
- [ ] C1.17 reveal → C1.18 idle twin on its studio colour → C1.19 tap: hello with sound and captions.
- [ ] C1.20 rules → **Finish setup** → C3.01; the agency's 2.02 now shows **Ready**, her rules read-only and her looks.

## 3. Brief and match (Lumo)
- [ ] 3.01 paste the brief; "Nodd read" line correct; editing the text re-reads it.
- [ ] 3.02 → 3.03 → 3.04 (also **Skip**) → 3.05; leaving mid-way leaves a **Draft** on 1.04.
- [ ] 3.06 real progress → 3.07 ranked shortlist with reasons and rule checks; Maria Dobre left out with her reason.
- [ ] 3.08 with Maria as the named creator; 3.09 with a brief nobody fits (e.g. Velo).
- [ ] **Invite Ioana** → 4.01.

## 4. Invite
- [ ] Creator: C2.01 shows the invite; C2.02 story card with the rules check.
- [ ] Decline path: C2.03 reasons + note → 4.02 shows them; the campaign is back at matching without her. (Reset, invite again.)
- [ ] Accept → 4.03 starts on the agency side.

## 5. Scripts
- [ ] 4.03 real progress; three scripts with different DNA, looks picked.
- [ ] 4.04 Approve Script A; open B in the editor: 4.05 request → v2 with explanation; 4.06 swap the look (only her looks); 4.07 a rule-breaking request returns a reason + alternative; approve.
- [ ] **Send to Ioana** disabled until all three are answered; 4.08 → 4.09 waiting with sent/opened/reminders.
- [ ] Creator: C2.01 one item for the set; C2.04 approve by button **and** by swipe; C2.05 request changes on C with reasons, look pick, note.
- [ ] Agency 4.10 shows her answers; 4.11 drafting → 4.12 v2 with highlight and her look → **Send v2**.
- [ ] Creator: C2.06 revised card with the change highlighted → approve.

## 6. Videos
- [ ] 5.01 videos start as soon as each script is approved by both, with segment progress.
- [ ] 5.02 quality check; **Regenerate** with a reason → 5.03; a full-body request → 5.04 alternative.
- [ ] **Approve and send** → creator C2.07 (muted autoplay, **Tap for sound**, AI label visible).
- [ ] C2.08 request changes (no look picker) → agency 5.06 → 5.07 → **Approve and send v2** → creator C2.09 → approve.
- [ ] 5.05: one video waiting on her never blocks checking another.

## 7. Export and done
- [ ] 5.08 choose 2 of 3 → download; files carry the labels and metadata.
- [ ] 5.09 audit log lists every decision in order.
- [ ] 5.10 done; **Export Video C too** works later.
- [ ] Creator C3.10 shows the videos (counted per decision 6), C3.11 empty state on a fresh creator, C3.12 near the limit.

## 8. Her vault
- [ ] C3.01 idle twin; tap → hello; C3.02 swipe and thumbnails change the look with the colour blend; ← → keys on desktop.
- [ ] C3.03 hold the kill switch: drains and slows; release early restores; full hold → decision 3.
- [ ] C3.04 add a look (photo check, name) → C3.05 progress, leave and get notified → C3.06 new look, then usable in the next campaign's scripts.
- [ ] C3.07 consent details.
- [ ] C3.08 refuse "Fast food" → C3.09 toast; the agency's 2.02 updates; a fast-food brief no longer matches her.
- [ ] C2.10 when nothing waits.

## 9. Everywhere
- [ ] Reduced motion: no movement, stills instead of loops, cross-fades only.
- [ ] Keyboard focus visible on every control; press-and-hold works with the keyboard.
- [ ] No money figures anywhere except the 2.04 input.
- [ ] No "reject" anywhere; nothing expires.
- [ ] Every count, "n of N", time-waited and date comes from data.
