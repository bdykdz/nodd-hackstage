# Nodd · implementation handover

**Start here.** This is the handover for implementing both Nodd apps (agency web app and creator phone app) as designed on 13 December 2026. It's written for Claude working in the codebase.

The design lives in **four claude.ai artifacts**: read them directly with your artifact and Docs tools. This package holds only what the artifacts don't: specs written during the design work, decisions on conflicts, the images, and screenshots. It's **stack-agnostic**: it says what to build and how it behaves, not which libraries or services to use. Decide those from the codebase.

## The four artifacts

| Artifact | Link | What's in it | How to read it |
|---|---|---|---|
| **Nodd · app design** (the design canvas) | https://claude.ai/artifact/3pHwjzRjxCbCrEgrfoBGnD | All 88 screens as static HTML/CSS artboards, the canvas index with every artboard's title, size and position, the agency routes notes, and a copy of the design-system CSS the artboards use | `list_files` on the link, then `read_file` with `paths` (up to 32 per call): `project/canvas.json` (titles like "4.04 Script review" map ids to files), `project/<name>.dc.html` per screen, `project/ds/nodd/tokens.css` and `project/ds/nodd/components/bundle.css` |
| **Nodd** (the design system) | https://claude.ai/artifact/EYoXH9i5GCqLdgAoEzcEna | Tokens, the `nd-` component stylesheet, the brand README (voice, colour, type, spacing, shape, motion, icons, accessibility), one guideline per component | `read_file`: `project/README.md`, `project/tokens.json`, `project/tokens.css`, `project/components/bundle.css`, `project/components/<Name>/README.md` and `preview.html` |
| **Nodd · current state** (the designer's doc) | https://claude.ai/artifact/MjCXGEbtzeUiLnTmuB6pF6 | What Nodd is, the rules that hold everywhere, the campaign flow, design language, sample content, open questions | Claude Docs tools: `read` the link, then read its tab. Ignore its canvas-working sections (see `docs/01-scope-and-decisions.md`) |
| **Nodd · My twin prototype** | https://claude.ai/artifact/DYApegqwFrNNxoxtS8ShPd | Working reference for the twin stage: swipe between looks, tap to hear her, depth, the kill-switch hold, the reveal | `read_file` `index.html` (plus `tee.webp`, `hoodie.webp`, `linen.webp`) |

**If you can't open them** (no artifact/Docs tools in this environment, or no access), stop and ask Alex: he shares them from claude.ai, or sends the full export package instead.

The links serve the live version. If a design changes after this handover, Alex will say which screens.

## What's in this package

| Path | Contents |
|---|---|
| `docs/01-scope-and-decisions.md` | The milestone, **which source wins**, clarifications, and 15 decisions on conflicts and gaps. Read first |
| `docs/02a-screens-agency.md`, `docs/02b-screens-creator.md` | Per screen: route, artboard file, screenshot, what it does and where each control leads |
| `docs/03-flows.md` | Every flow across both apps, the Review and Approvals queues, notifications |
| `docs/04-data-model.md` | Entities, fields, reason-chip sets, state machines |
| `docs/05-integrations.md` | What the system does behind the screens, as contracts (style profile, matching, scripts, twin, video, sign-in, email, push, export) |
| `docs/06-motion-and-interaction.md` | Every interaction and animation with timings, springs, reduced motion |
| `docs/07-twin-stage-and-media.md` | How the twin is produced (clips, transparency, encoding) and laid out |
| `docs/08-adaptive-layout.md` | Rules for screen sizes other than the drawn ones |
| `docs/09-undrawn-states.md` | Loading, errors, failures, offline, empty, long content, permissions |
| `docs/10-messages.md` | Email and notification wording |
| `docs/11-icons.md` | Every icon on the artboards mapped to its Phosphor icon |
| `docs/12-design-system-additions.md` | Twin-stage tokens and dark component variants not yet in the design system |
| `docs/13-pwa-platform.md` | Creator app as an installable web app: install, sessions, push, layout, media |
| `docs/14-acceptance-checklist.md` | The click-through that defines "done" |
| `docs/15-sample-data.md` | Seed data, reconciled across all screens |
| `images/` | Logos, app icons, Ioana's photos and her three twin cut-outs (the artboards' images can't be downloaded through the tools) |
| `images/blob-map.json` | Maps each `/_blob/<id>` path inside the artboards to a file in `images/` |
| `screenshots/` | One PNG per screen, named by screen id, with real fonts and images: compare your build against these |

## How to work

1. **Gap analysis first.** Read `docs/01`, skim the current-state doc, then compare every screen and flow (`docs/02a`, `02b`, `03`) with the codebase. Write a table marked **done / mocked / partly done / missing**, plus which capabilities in `docs/05` exist already. Nobody knows exactly what's built (the roster may exist with mock data only), so this table is the real starting point.
2. **Confirm existing integrations**, above all the TikTok style-profile service built by another teammate (`docs/05` §1). Map its real inputs, outputs and progress to screens 2.04–2.06 before building onboarding.
3. **Build by flow, in demo order**, each working on both sides before the next:
   1. Sign-in (both apps), the data model and seed data
   2. Adding a creator (agency) + joining Nodd (creator), with the style profile
   3. Brief and match
   4. Invite and scripts, including both editors
   5. Videos and export
   6. The creator's vault, then the twin stage polish
4. **Start the twin media early**, in parallel (`docs/07`). Until Ioana's clips exist, the app runs on the cut-out stills in `images/ioana/`.
5. **Build with the design system's components**, not copies of artboard markup. Follow an artboard's detail when it's clearly deliberate; when two artboards draw the same element slightly differently, use the component.
6. **Check against `docs/14-acceptance-checklist.md`** and the screenshots.

## Keep it in context

Put this package in the repository (for example `design-handover/`) and add one line to the project's `CLAUDE.md`, so every session finds it:

> Design handover for Nodd lives in `design-handover/`. Start with `HANDOVER.md`; source precedence is in `docs/01-scope-and-decisions.md`.

## Notes on the artboards

- They're static HTML with inline styles. The `<script src="./support.js">` line and the `<x-dc>` / `<helmet>` tags belong to the design tool: ignore them.
- Icons are inline SVG stand-ins for Phosphor (`docs/11-icons.md`).
- Fonts: Unbounded (display, 800), Geist (interface), Geist Mono (timecodes), from Google Fonts.
- Images use `/_blob/<id>` paths that only resolve inside the canvas; use `images/blob-map.json`.
