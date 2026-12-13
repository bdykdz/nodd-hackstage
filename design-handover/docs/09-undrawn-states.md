# States nobody drew

The screens show the happy path and the key in-between states. Everything else uses one of these patterns, built from the design system's components, so they look the same everywhere. Copy follows the product voice: plain, warm, direct, sentence case, no blame, say what to do next.

## 1. Loading data
- Show nothing for the first 300 ms (most loads finish before), then **skeleton blocks** in `surface-sunk` shaped like the layout (rows, cards, the twin stage's panel), with a slow opacity pulse (1.2 s, 0.6 ↔ 1). Reduced motion: no pulse.
- Never a full-page spinner. On the twin stage, show the studio colour and the look's cut-out still immediately (they're small), then swap in the loop.

## 2. Long-running work
- Use the existing **progress list** pattern (2.05, 3.06, 4.03, 4.11, 5.01, C1.16, C3.05) for anything that takes more than a few seconds: real steps, real percentages, "you can leave, we'll let you know".

## 3. Buttons while an action runs
- The button keeps its width, shows a small spinner (or progress text), and is disabled until the result.
- **Approve / answer actions are optimistic:** the UI moves on at once (the next story card, the status chip). If the server fails, roll back and show the error banner (below) with **Try again**.

## 4. Errors

| Situation | Pattern | Example copy |
|---|---|---|
| A field is wrong | Inline under the field: Warning icon + text in the error colour (as 1.03, C1.07) | "That code doesn't match. Use the newest email from Nodd." |
| An action failed (network or server) | Agency: alert banner (default error style) at the top of the content area with **Try again**. Creator: a banner pinned just above the bottom buttons or tab bar with **Try again**. Whatever she typed is kept. | "Couldn't send that. Check your connection and try again." |
| Background work failed (profile read, matching, script writing, drafting, twin or look preparation, rendering, export) | The progress list's current step turns into a Warning line with one plain reason and **Try again** (plus the screen's natural next step, e.g. **Edit the brief**). The item's status chip elsewhere shows "Failed · try again", never silently stuck. | "Couldn't read @andrei.tech: the account is private." |
| Twin or look preparation failed because of a photo | Take her back to the photo with the C1.11 sheet and the reason. | "This photo won't work. It's too dark to see your face." |
| Not found / not allowed | A centred message with one way back. | Agency: "This campaign isn't available." → Campaigns. Creator: "This link isn't for you." → Approvals. |
| Already answered (an old link) | Show the card read-only with its status instead of the buttons. | "You approved this on Thursday." |
| Session expired | Sign in again, then return to where she was. | (sign-in screens as designed) |

## 5. Offline (creator app)
- A slim banner under the header: "You're offline. You can look around; answers need a connection."
- Answer buttons and swipes are disabled while offline (no queued answers: approvals must be deliberate and confirmed by the server).
- Already-loaded screens and the current look's still keep working.

## 6. Empty states
Designed: 1.05 (no campaigns), 1.08 (nothing to review), C2.10 (all caught up), C3.11 (no videos). Others follow the same shape (round icon, one-line title, one sentence, one action):
- Roster with no creators: "No creators yet" · "Add a creator and Nodd reads their style from TikTok." · **Add creator**.
- Export with no approved videos: "Nothing to export yet" · "Videos appear here once you and the creator have both approved them."
- Audit log with nothing recorded: "No decisions yet".

## 7. Long and large content
- Names and titles in tables, rows and cards: one line with an ellipsis, full text on hover/focus. Campaign cards on the board may use two lines.
- Script words, reasons and notes on review and approval screens are **never truncated**; the area scrolls. In queue rows, notes show three lines with "more".
- Counts in badges over 99 show "99+". Followers: "184k", "1.2M".
- Story viewer with more than 10 items: the progress bars become a counter ("3 of 14").
- More than 3 looks: the thumbnail row scrolls sideways (snap to items), **Add** stays last. No limit is designed; allow up to 8.
- Many campaigns: the list scrolls; board columns scroll on their own.

## 8. Dates and time
- Within a week: relative ("today", "yesterday", "Thursday", "waiting 2 days"). Beyond: "Fri 18 Dec". Always in the viewer's time zone.
- "Waiting N days", "sent yesterday at 14:20", "opened" all come from stored timestamps.

## 9. Permissions
- Camera denied: "Nodd can't use your camera. Choose a photo from your library instead, or allow the camera in your phone's Settings." The library option stays available.
- Microphone denied: "Nodd needs your microphone to record your voice. Allow it in your phone's Settings, then try again." (Voice is required to continue.)
- Notifications: as designed (C1.15).
- Motion sensor denied or missing: the twin uses the automatic drift; say nothing.

## 10. Media fallbacks
- A twin clip that fails to load or play: the look's cut-out still with the breathing fallback; no error shown.
- A campaign video that fails to load: the preview frame with "Couldn't load the video · Try again".
- Browsers without transparent-video support: stills (see `07-twin-stage-and-media.md`).
