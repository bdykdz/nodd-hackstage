# Layout at other screen sizes

Every artboard is drawn at one size: agency at 1440 px wide, creator at 390 × 844. These rules say how each screen adapts, so nothing is improvised per screen. The artboards stay the reference at their own size.

## Agency web app

| Width | Behaviour |
|---|---|
| ≥ 1440 px | As drawn. Content column max 1200 px (`content-max`), centred. The top bar spans the full width. |
| 1024–1439 px | Content column fills the width with 32 px side gutters (`space-8`). Multi-column layouts keep their fixed side panels and let the main column shrink (see below). |
| < 1024 px | Show a slim notice under the top bar: "Nodd works best on a larger screen." Everything still works; side panels may stack under the main column. Not designed for phones. |

**Panels with fixed widths** (the main column flexes):
- Campaign view (4.x, 5.x): left rail with Invite / Scripts / Videos stays 320–360 px.
- Editors (4.05–4.07, 4.11–4.12, 5.03–5.04, 5.06): chat panel on the right stays 360–400 px; the content pane takes the rest.
- Steppers (2.04–2.07, 3.01–3.05): the step rail stays as drawn; the form column flexes up to its drawn width.

**Tables** (1.04, 2.01, 3.07 lists): when space runs out, truncate text cells with an ellipsis (full text on hover/focus) before wrapping. Below 1200 px, hide the lowest-priority column: Past brands on the roster, Creator on the campaigns list (it's also on the campaign row's stage text).

**Heights:** agency pages scroll as a whole; the top bar (64 px) stays fixed. In the editors, each pane scrolls on its own and its action bar (Approve, Send…) stays pinned to the bottom of that pane.

## Creator app (phone)

Supported range: **360–430 px wide, 640–932 px tall** (from iPhone SE to the largest iPhones and common Android phones). Portrait only (set `orientation: portrait` in the manifest).

**Everywhere**
- Side padding stays 24 px (`space-6`); content is fluid in between. Grids (the three photo tiles, look thumbnails) share the width; nothing scales text down.
- Each screen is **header + content + pinned bottom** (buttons or the tab bar). The bottom stays pinned above the home indicator (safe-area inset); the header respects the notch. When content is taller than the space between them, the **content scrolls**, never the whole screen with the buttons.
- The floating tab bar keeps 16 px side insets and 20 px above the bottom safe area.
- Browser zoom and large text up to 200 % must not hide anything (content scrolls).

**Story cards (C2.02–C2.09)**
- Progress bars and the brand pill sit 10 px below the top safe area; the answer buttons 32 px above the bottom safe area.
- Script cards (C2.04–C2.06): the script card area scrolls if the script is long; buttons never move.
- Video cards (C2.07–C2.09): the video frame takes the height left after the header and the script block, keeping 9:16 (cropped to centre if the space is wider), minimum 360 px tall; below that, the script block collapses to one line with "more".

**Onboarding pictures** (C1.01–C1.15): illustrations and photo grids shrink with the width; on short screens (≤ 700 px) the step lists tighten their spacing by one step before anything scrolls.

**Twin stage** (C1.16–C1.19, C3.01–C3.03, C3.05, C3.06): positions are computed from the screen, not fixed at the drawn coordinates:
- **Panel height = its content's height** (look name, meta line, thumbnails, kill switch, tab bar: 324 px as drawn; the Meet screens' panel with reassurances, looks and the button is the same). Panel top = screen bottom − panel height − bottom safe area.
- **Twin:** height = clamp(380 px, panel top − 110 px + 76 px, 560 px); width = height × 0.754; centred; her bottom edge sits 76 px below the panel's top edge (she stands behind it).
- **Header** stays at the top safe area + 56 px; the hint/speaking pill sits 22 px above the panel top; captions sit above the pill.
- **Studio colour** always fills the whole screen. On wider phones she stays centred; there's no letterboxing.
- On very short screens (< 700 px), the thumbnails row moves into the panel's top line next to the look name, keeping the twin at least 380 px tall.

**Sheets** (C1.11, C2.03, C2.05, C2.08): height fits their content up to 90 % of the screen; above that the sheet's content scrolls and its button stays pinned.
