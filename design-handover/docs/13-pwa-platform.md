# Creator app: platform notes (installable web app)

The creator app is a PWA designed at 390 × 844. These are the platform behaviours the screens rely on.

## Install (C1.02, C1.03)
- **Web app manifest:** name "Nodd", display `standalone`, theme and background colour `#111214`, icons from `images/app-icons/` (192, 512, 512 maskable; `apple-touch-icon-180.png` via `<link rel="apple-touch-icon">`; `favicon-32.png`).
- **Android/Chrome:** capture the browser's install prompt event and fire it from **Install Nodd** (C1.03). If no prompt is available (already installed, unsupported browser), skip C1.03.
- **iPhone/Safari:** there is no prompt; show the instructions (C1.02) only in Safari and only when not running standalone. **Continue in the browser** skips.
- **Already installed or desktop:** skip both and go to sign-in.

## Sessions and links
- Keep her signed in for a long time on her device; sign-out only from settings outside this milestone's scope.
- **On iPhone the installed app and Safari have separate storage**, so she may sign in twice. That's why install comes before sign-in.
- Every request link (invite, scripts, video, look ready) opens the app straight on that item. If not signed in: sign in, then continue to the item.
- A link never approves anything by itself (a rule in the current-state doc).

## Notifications (C1.13–C1.15)
- Web Push. Ask for permission only when she taps **Turn on notifications** (never on load). On iPhone this works only in the installed app.
- Allowed → C1.14. Refused or dismissed → C1.15; requests then arrive as an email with a link (default channel; see decisions doc, item 4).

## Layout
- Respect the notch and home indicator (`viewport-fit=cover` with safe-area insets). **No fake status bar.**
- Full-height layout that survives the mobile browser bars (dynamic viewport height).
- Tap targets ≥ 44 px; primary buttons 56 px tall.
- Inputs at 16 px so iPhone doesn't zoom.

## Media
- Camera and library both allowed for photos (a file input that offers the camera), with an instant quality check (C1.11, C3.04).
- Voice: record ~30 s in the browser (microphone permission asked on the record button).
- Video: autoplay only muted and inline; sound after a tap ("Tap for sound", "Tap her to hear her").
- Twin clips: transparent video in two encodings (see `07-twin-stage-and-media.md`).

## Device motion (twin depth)
- Optional. On iPhone it needs a permission prompt triggered by a tap; otherwise use the automatic drift. Never required for anything to work.

## Accessibility
- Every swipe has a button doing the same thing.
- Press-and-hold works with keyboard (hold Space/Enter) and has clear labels.
- Text contrast ≥ 4.5:1 (including on the studio colours: checked for ink text).
- Reduced motion respected everywhere (`06-motion-and-interaction.md`).
- Captions for everything the twin says.
