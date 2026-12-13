# Design system additions: the twin stage

The design system artifact (tokens, `nd-` components) covers the light theme. The twin-stage screens added later use a few values and component variants that exist only inside those artboards. Add these to the codebase's design tokens and components **beside** the existing ones, so they're defined once. Values are taken from the artboards (C1.16–C1.19, C3.01–C3.06).

## New tokens

| Token | Value | Use |
|---|---|---|
| `stage-panel` | `#0B0C0E` | The control panel under the twin; the reveal background |
| `stage-panel-radius` | 30 px (= `radius-xl`), top corners only | Panel shape |
| `stage-on-panel` | `#F4F4F1` | Text and light controls on the panel |
| `stage-on-panel-muted` | `#A4A5AD` | Meta lines on the panel |
| `stage-ink` | `#111214` | Headings on the studio colour |
| `stage-ink-muted` | `rgba(17,18,20,0.74)` | Secondary text on the studio colour |
| `stage-pill` | `rgba(17,18,20,0.78)` + white text | "Tap her to hear her", "Speaking…", "New look ready" pills |
| `stage-light` | `radial-gradient(circle at 50% 30%, rgba(255,255,255,0.38), rgba(255,255,255,0) 58%)` | Soft light behind her head |
| `studio-neutral` | `#D6D4CE` | Studio while she's being made |
| `studio-drained` | `#CFCFCB` | Target of the kill-switch drain |
| `studio-<look>` | per look, computed (`07-twin-stage-and-media.md`); sample: `#DECBB0`, `#9DB3CD`, `#CCD6A2` | Studio colour of each look |
| `stage-progress-line` | `#2639D9` (accent) with glow `0 0 14px 3px rgba(38,57,217,0.35)` | The "being made" edge line |

## Component variants

**Tab bar, dark** (`nd-tabbar` on the stage)
- Background `rgba(28,29,33,0.92)`, height 64 px, pill shape, outline `0 0 0 1px rgba(255,255,255,0.06)`.
- Inactive tab: `#9A9BA3`; active tab: white text on a `rgba(255,255,255,0.12)` pill, icon Fill weight.
- Count badge: accent `#2639D9`, white 11 px bold text.

**Kill switch, dark** (`nd-kill` on the stage)
- Track: `rgba(255,255,255,0.07)` with inset `0 0 0 1.5px rgba(255,255,255,0.2)`, height 56 px, pill.
- Knob 48 px: `stage-on-panel` with an ink Power icon.
- Label: white, 16 px semibold, "Hold to switch off your twin".
- Holding: fill `stage-on-panel` grows left to right; knob turns sky `#C5D3FF`; label "Keep holding…" in ink.

**Look thumbnail** (on the panel)
- 56 px circle on the look's studio colour, showing the cut-out cropped to head and shoulders.
- Selected: ring `0 0 0 2px stage-panel, 0 0 0 4px stage-on-panel`.
- New: 12 px sky dot at top right with a 2 px panel-coloured ring.
- Add: 56 px circle with inset `1.5px rgba(255,255,255,0.35)` and a Plus icon.

**Buttons on the panel**
- Primary: background `stage-on-panel`, ink text, 56 px, pill ("Set my rules").
- Outline: transparent with inset `1.5px rgba(255,255,255,0.5)`, light text ("Back to My twin").

**Look name and meta** (on the panel)
- Name: Unbounded 800, 34 px, line-height 1.05, letter-spacing −0.03em, white, one line. Optional "New" tag: sky background, ink, 12 px bold, 24 px pill.
- Meta: 14 px, `stage-on-panel-muted`.

**Captions** (the twin speaking; also used on video cards)
- White boxed text: background `#FFFFFF`, ink, 17 px weight 800, line-height 1.75, padding 3 px 9 px, radius 7 px, box decoration cloned across lines; centred.

**Stage header** (on the studio colour)
- Overline in `stage-ink-muted`, title Unbounded 800 26 px in `stage-ink`, Nodd symbol (ink with accent check) on the right; back link 15 px semibold ink when the screen is pushed (C3.05).

## Corrections to the design-system README

The README still says the creator app is light everywhere and that the creator's approval moment is dark. The final design is: **approval cards are light**, and **only the twin-stage screens** use the studio colour with the dark panel above.
