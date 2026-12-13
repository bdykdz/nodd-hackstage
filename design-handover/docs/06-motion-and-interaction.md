# Motion and interaction

Every interaction with its trigger, timing, easing, what changes, and its reduced-motion version. Timings use the design-system tokens (the design system artifact's `project/tokens.css`):

| Token | Value |
|---|---|
| `duration-instant` | 120 ms |
| `duration-quick` | 200 ms |
| `duration-move` | 320 ms |
| `duration-moment` | 1200 ms |
| `ease-standard` | cubic-bezier(0.2, 0, 0, 1) |
| `ease-enter` | cubic-bezier(0.05, 0.7, 0.1, 1) |
| `ease-exit` | cubic-bezier(0.3, 0, 0.8, 0.15) |

**Reference implementation:** the **prototype artifact** (link in `HANDOVER.md`; read its `index.html`) implements the My twin stage: swipe, colour blend, tap to speak with captions, pointer depth, the kill-switch hold, and the reveal. Its numbers are the ones below; reading its script is the fastest way to see them working.

**Libraries:** none are required. Gestures with springs, a bottom-sheet primitive and accessible switch/dialog primitives are the needs; pick what fits the codebase (the design was imagined with Motion, Vaul, Radix primitives and Phosphor icons). The unlock ring is plain SVG; no animation runtime is needed.

## Springs

Gestures settle with springs so they carry the finger's speed. Values are for a standard mass-spring model (mass 1); if the chosen library uses duration and bounce instead, the equivalents are given. Always pass the gesture's release velocity as the spring's initial velocity.

| Gesture | Stiffness | Damping | Equivalent | Notes |
|---|---|---|---|---|
| Story card snap-back (released below the threshold) | 400 | 32 | ~0.3 s, no visible bounce | |
| Story card leaving (approve / request changes) | | | `duration-move`, `ease-exit`, keeps release velocity | Rotation continues to ±12° as it leaves |
| Look swipe commit or cancel | 300 | 30 | ~0.35 s, no bounce | Beyond the first/last look, drag resistance 0.35 (rubber band) |
| Bottom sheet open | 380 | 36 | ~0.32 s, no bounce | Close by dragging down past 25 % of its height or a flick > 0.5 px/ms |
| Bottom sheet close | 380 | 40 | ~0.28 s | |
| Press-and-hold release before the end | 500 | 40 | ~0.42 s ease-out | Kill switch and consent |
| Tab bar active pill moving between tabs | 500 | 38 | ~0.25 s | |

Nothing else uses springs; everything else is a timed fade or move with the tokens above.

**Global rules**
- **Reduced motion** (`prefers-reduced-motion: reduce`): every movement becomes a cross-fade of `duration-quick`; loops become stills; nothing auto-moves.
- **Motion has meaning in three places only**, all creator-side: meeting the twin, swiping through looks, the kill switch. Everything else is quick feedback: no bounces, no confetti, no celebrations (the approve stamp is the one small exception).
- **Haptics are never required.** Use them only as a bonus where the platform allows.

---

## Agency web app

| Interaction | Spec |
|---|---|
| Hover | One step up the surface scale |
| Press | scale 0.97 over `duration-instant` |
| Keyboard focus | 2 px accent ring, 2 px offset; never removed |
| Disabled | opacity 0.45, not focusable as a button action |
| Loading button | keeps its width; label replaced by a spinner or progress text |
| Page/section changes | fade + 8 px rise over `duration-quick`, `ease-enter` |
| Layout changes (list ↔ board, items leaving Review) | layout move over `duration-move`, `ease-standard` |
| Progress lists (2.05, 3.06, 4.03, 4.11, 5.01) | each step ticks when its real event arrives; current step shows a small spinner; no fake timers |
| Keyboard | Steppers (2.04–2.07, 3.01–3.05): Enter = next, Shift+Enter = back, S = skip on 3.04. Review (1.07): J/K next/previous, Enter opens, A approves where an approve exists |
| Small screens | below 1024 px show a "works best on a larger screen" note; not designed for phones |

---

## Creator app · everywhere

| Interaction | Spec |
|---|---|
| Press | scale 0.97 over `duration-instant` |
| Screen push / back | slide 24 px + fade over `duration-move`, `ease-enter` in, `ease-exit` out |
| Tabs | cross-fade over `duration-quick`; tab bar never moves |
| Toasts ("Fast food is refused…", "New look ready") | fade + 8 px rise over `duration-quick`; auto-hide after 3 s; announced to screen readers (`role=status`) |
| Bottom sheets (C1.11, C2.03, C2.05, C2.08) | slide up over `duration-move`, `ease-enter`; scrim fades in over `duration-quick`; drag down or tap the scrim to close; focus moves into the sheet |
| Code boxes (C1.04) | auto-advance, paste fills all six, one-time-code autofill; error shakes nothing (just the error colour and message) |
| Resend countdown (C1.04) | a 60 s cooldown on re-sending a code (shown as "Resend in 0:42"); it never expires the code itself |

### Press and hold (consent C1.08, kill switch C3.03)

- Duration `duration-moment` (1.2 s), linear fill from the knob to the end of the pill.
- Releasing early: the fill returns over 420 ms with an ease-out, nothing is recorded.
- Completion: commit the action once; ignore further input until the result is shown.
- Keyboard: holding Space or Enter does the same; screen readers get a clear label ("Press and hold to give consent") and the result announced.
- Kill switch extras (twin stage): see "Kill switch" below.

### Story viewer (Approvals: C2.02–C2.09)

- Full-screen cards, one item at a time; progress bars on top (done / current / to come).
- **Swipe right = Approve, swipe left = Request changes.** The card follows the finger with rotation up to ±8°; commit past 30 % of the width or a fast flick, otherwise spring back.
- Approve may play the **stamp**: the card tilts and leaves over `duration-move`, `ease-exit`. Then the next item slides in.
- **The buttons are always there** and do the same thing; gestures start away from the screen edges (so they don't fight system back-swipes).
- Video cards autoplay muted with captions; **Tap for sound** unmutes (sound only ever after a tap).

---

## Creator app · the twin stage

Applies to C1.16–C1.19, C3.01–C3.03, C3.05, C3.06. Layout and media: `07-twin-stage-and-media.md`.

### Idle (always, when a twin is on screen)
- Play the look's **idle loop** (muted, inline, looping, no controls).
- Until a loop exists, or if it fails: the look's cut-out **still** with a breathing fallback: scale 1 + 0.009·sin, period 4.2 s, plus −1.6 px vertical drift, origin bottom centre.
- Reduced motion: the still only.

### Depth
- Two layers move against each other: the soft light behind her (−16 px × x, −12 px × y) and the twin (+9 px × x, +6 px × y), where x, y ∈ [−1, 1].
- Source: device tilt (±15° of tilt maps to ±1), smoothed (move 8 % of the way to the target each frame). On iPhone the motion sensor needs a permission prompt: ask on a tap, never on load. No permission, or no sensor: a slow automatic drift (x = 0.45·sin(t/3.1 s), y = 0.3·cos(t/3.9 s)). On desktop: the pointer position.
- Reduced motion: off.

### Swiping between looks (C3.01 → C3.02 → next look)
- Horizontal drag anywhere on the stage (not on the panel). Offset `o = dx / 300 px`, clamped to ±1.
- The current look moves by `o × 330 px`; the next look comes in from one slot away (330 px). For each, with `d = |x| / 330`: scale `1 − 0.2·d`, opacity `1 − 0.75·d`.
- The studio background colour blends from the current look's colour to the next by `min(1, |o|)` (interpolate in OKLCH for an even blend).
- Commit when `|o| > 0.18` or the flick is faster than 0.5 px/ms: finish over `duration-move` with an ease-out; otherwise spring back. Thumbnails and ← → keys change look with the same animation.
- On commit: the look name changes with a rise (18 px → 0, opacity 0 → 1, 500 ms, `ease-enter`); the meta line updates ("Look 2 of 3").
- While swiping, preload the neighbouring looks' first frames so a swipe never shows a blank.
- Reduced motion: thumbnails/arrows only, cross-fade.

### Tap to hear her (C1.18 → C1.19, C3.01)
- Tap on the twin: cross-fade from the idle loop to the look's **hello clip** with sound (≤150 ms, start on its first frame), then back to idle when it ends.
- Captions appear word by word, timed from the voice step's word timestamps (fallback: 260 ms per word). Caption style: white boxed text, as on the designs.
- The pill changes to "Speaking with your voice" with animated bars; the "Tap her to hear her" hint disappears after the first tap.
- A tap while speaking restarts nothing (ignore, or stop: either is fine).

### Kill switch (C3.03)
- The hold progress `p` (0 → 1 over 1.2 s) drives, together:
  - the pill fill and "Keep holding…" label (knob turns sky),
  - the twin: grayscale(p), brightness(1 − 0.25·p),
  - the studio colour blending toward neutral grey #CFCFCB by `p`,
  - the idle loop's playback speed `1 − 0.92·p` (it visibly slows; keep it muted).
- Let go early: everything returns over 420 ms, ease-out.
- Completion: freeze the frame, then the vault closes (two dark panels meet in the middle over 750 ms, `ease-enter`). What happens after is a product decision; see `01-scope-and-decisions.md`, item 3.

### Reveal (C1.17 → C1.18)
- Dark screen. Unlock ring draws over 1.1 s (`ease-standard`); the shackle opens at 1.15 s (350 ms).
- At 1.45 s the overlay fades over 500 ms while the twin arrives: opacity 0 → 1, scale 0.94 → 1, blur 16 px → 0 over 1.3 s, ease-out cubic; the studio colour fades in with her.
- The tap hint appears at about 3 s.
- Reduced motion: cross-fade straight to C1.18.

### Being made (C1.16, C3.05)
- She appears in colour from the top down: a colour copy of the cut-out clipped to `progress` of its height over a faint grey copy, with a thin accent line at the edge. Each real progress update animates over 600 ms, `ease-standard`.
- The percentage and steps update from real progress; "time left" comes from the backend's estimate, not a client timer.

### New look ready (C3.06)
- The stage switches to the new look (same as a committed swipe), the "New look ready" pill fades in, the New tag shows until she has viewed the look once.
