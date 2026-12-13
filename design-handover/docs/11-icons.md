# Icons

The artboards draw icons as inline SVGs that **stand in for Phosphor icons**. Don't copy the SVG paths: use the Phosphor icon named here. All 42 distinct icons on the 88 screens are listed.

**Weights and sizes** (from the design-system README):
- **Regular** for navigation and UI; **Bold** for the small icons inside status badges; **Fill** only for the active tab in the creator tab bar (and Play).
- Sizes: 18 px in buttons, 14 px in badges, 20 px in list rows and step lists, 22 px in the tab bar, 26–34 px for the large round icons on onboarding screens (notifications, unlock, empty states).
- Colour is always `currentColor`.

| Phosphor icon | Used for | Screens |
|---|---|---|
| Warning | Error messages (wrong code, unknown email, unusable photo) | 1.03, C1.05, C1.07, C1.11 |
| Plus | New brief, Add creator, Add a rule, Add a look | 1.04, 1.05, 1.06, 1.07, 1.08, 2.01, 2.02, 2.03 … |
| ListBullets | Campaigns: List view toggle | 1.04, 1.05, 1.06 |
| Kanban | Campaigns: Board view toggle | 1.04, 1.05, 1.06 |
| Clock | Status "Your review" / "Waiting on …" | 1.04, 2.01, 2.03, 4.01, 4.04, 4.05, 4.06, 4.09 … |
| Bell | Remind buttons | 1.04, 1.06, 1.07, 2.03, 4.01, 4.09, 5.05 |
| Check | Approve, Approved, Ready, Done, ticks in lists and progress | 1.04, 2.01, 2.02, 2.03, 2.05, 2.06, 3.02, 3.03 … |
| CaretRight | Next, Start with …, row chevrons | 1.07, 2.04, 3.01, 3.02, 3.03, 3.04, C1.18, C1.19 … |
| CaretLeft | Back links and breadcrumbs | 2.02, 2.03, 3.06, 3.07, 3.08, 3.09, 4.01, 4.02 … |
| Lock | Locked field (sign-in email "only Ioana can change it") | 2.02 |
| PencilSimple | Edit, Edit text, Changes requested, change notes | 2.02, 2.06, 3.09, 4.02, 4.03, 4.04, 4.05, 4.07 … |
| PaperPlaneTilt | Send invite, Invite Ioana, Send to Ioana, Send to agency | 2.07, 3.07, 3.08, 4.04, 4.08, 4.11, 4.12, C2.05 … |
| X | Close story, Remove rule, Cancel | 3.04, C2.02, C2.03, C2.04, C2.05, C2.06, C2.07, C2.08 … |
| MagnifyingGlass | Find creators | 3.05 |
| Shield | A rule/limit (left out by her rules, can't-do because of a rule), Rules tab | 3.07, 4.07, 5.04, C1.20, C2.01, C2.10, C3.01, C3.02 … |
| ShieldCheck | Rule check passed, refused category locked, consent promises | 3.07, 3.08, 5.08, C1.18, C1.19, C1.20, C2.02, C2.03 … |
| ArrowsLeftRight | Swap look | 4.05, 4.07, 4.12 |
| ArrowUp | Send a chat message to Nodd | 4.05, 4.06, 4.07, 4.11, 4.12, 5.03, 5.04, 5.06 |
| Sparkle | AI label ("Made with … approved AI twin") | 5.02, 5.03, 5.04, 5.05, 5.06, 5.07, 5.08, 5.09 … |
| Play | Play video / play voice recording (Fill weight) | 5.02, 5.07, C1.10, C1.11, C1.12 |
| ArrowClockwise | Regenerate, Render v2 | 5.02, 5.04, 5.07 |
| Stack | Video layers list | 5.03, 5.04, 5.06 |
| DownloadSimple | Download / export | 5.08, 5.09, 5.10 |
| Export | iPhone Share button (install steps) | C1.02 |
| PlusSquare | Add to Home Screen (install steps) | C1.02 |
| House | Home Screen (install steps) | C1.02, C1.03 |
| ArrowDown | "Share is in the bar below" pointer | C1.02 |
| FileText | Requests open on the right card | C1.03 |
| Bell | Notifications (C1.03, C1.13) | C1.03, C1.13 |
| Camera | Add photo, Retake | C1.09, C1.11, C3.04 |
| Microphone | Record your voice | C1.09 |
| Envelope | Email (Send code, invites) | 1.01, C1.14 |
| BellSlash | Notifications are off | C1.15 |
| Info | Info notes | C1.15 |
| Lock | Unlock ring on the reveal (large, Light weight) | C1.17 |
| SpeakerHigh | Tap to hear her, Tap for sound | C1.18, C2.07, C2.08, C2.09, C3.01 |
| Power | Kill switch, "Only you can switch her off" | C1.18, C1.19, C3.01, C3.02, C3.03, C3.06 |
| User | Tab: My twin (Fill when active) | C2.01, C2.10, C3.01, C3.02, C3.03, C3.06, C3.08, C3.09 … |
| CheckSquare | Tab: Approvals (Fill when active) | C2.01, C2.10, C3.01, C3.02, C3.03, C3.06, C3.08, C3.09 … |
| ChartBar | Tab: Usage | C2.01, C2.10, C3.01, C3.02, C3.03, C3.06, C3.08, C3.09 … |
| Image | Choose from library | C3.04 |
| FilmStrip | No videos yet (usage empty) | C3.11 |

**Not icons** (build as plain SVG or CSS, as drawn in the artboards): the Nodd symbol and wordmark (use the files in `images/logos/`), brand marks in campaign rows (lowercase brand name on a tile), the speaking bars, the voice waveform, progress rings and bars, the unlock ring, the photo-slot dashed outlines.
