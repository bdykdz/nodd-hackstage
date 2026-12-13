# The twin: media pipeline and stage

How the creator's twin is produced and shown on the **twin stage** (C1.16–C1.19, C3.01–C3.03, C3.05, C3.06). Nothing here assumes a specific vendor or stack: it states what each asset must be and how it's used. The generation steps reuse the same capabilities as the campaign videos (image-to-video, voice in her voice, lip-sync): see `05-integrations.md`.

## What the twin is

- Not a 3D model and not generated live on the phone. It's a small set of **pre-made short clips per look**, generated once when the look is prepared, stored by Nodd, played by the app.
- Made only from **her own approved photos and voice**. Nothing is trained or kept in a third-party tool; outputs are stored by Nodd, tied to her vault, and deleted with the look.
- The design shows her as a cut-out standing on a flat colour. **Transparency is required**, because during a swipe two looks are on screen over a blending background.

## Assets per look

| Asset | Spec | Used for |
|---|---|---|
| **Cut-out still** | One frame (the idle loop's first frame, or the outfit photo before a loop exists), background removed. WebP with alpha, ~600 × 796, framed like the loop | Thumbnails, loading poster, reduced motion, the "being made" effect, fallback |
| **Idle loop** | 4 s, 9:16 (720 × 1280 is plenty), 30 fps, transparent background. Subtle breathing and blinking, still camera, neutral pose. **First and last frames match** so it loops without a jump. Muted | Every twin stage screen |
| **Hello clip** | 3–4 s, same framing, transparent, with audio in her voice saying the look's line. **Starts and ends on the same neutral pose as the idle loop** so the cross-fade is invisible | Tap to hear her (C1.19, C3.01) |
| **Studio colour** | One colour per look, from the outfit (below) | Stage background, thumbnail ring |
| **Hello line text + word timings** | The words and per-word times from the voice step | Captions |

The very first hello (`C1.19`: "Hi Ioana! I'm your twin. I'll only ever say what you approve.") belongs to the first look.

### Framing (all looks must match, or swipes jump)
- Portrait cut-out, head near the top (top of hair at about 8 % of the frame height), cut at the waist at the bottom edge.
- She's centred horizontally; same scale across looks.

## How the assets are made (per look)

1. **Input:** the outfit photo (passed the quality check), her three face photos, her voice sample.
2. **Idle loop:** image-to-video from the outfit photo with a "subtle breathing and blinking, neutral expression, static camera, plain background" instruction, requesting matching first and last frames (or making the loop seamless afterwards by cross-fading the tail into the head).
3. **Hello clip:** generate the line in her voice → lip-sync onto a clip starting from the idle loop's first frame.
4. **Background removal:** segment her out of every frame (a video-matting or per-frame segmentation model), producing alpha. Clean stray fragments (keep the largest connected shape).
5. **Encode twice** (browsers differ on transparent video):
   - **HEVC with alpha** in `.mov`/`.mp4` for Safari (iPhone).
   - **VP9 with alpha** in `.webm` for Chrome/Android.
   - Serve the right one by feature detection; keep each clip under ~1.5 MB.
6. **Cut-out still:** first frame of the idle loop with alpha, WebP.
7. **Studio colour:** take the outfit's dominant colour, convert to OKLCH, set lightness to about 0.82–0.86 and cap chroma so it reads as a soft studio wall; check dark ink text (#111214) on it reaches at least 4.5:1. The designs use:

| Look | Studio colour |
|---|---|
| White tee | `#DECBB0` |
| Grey hoodie | `#9DB3CD` |
| Linen shirt | `#CCD6A2` |
| While being made (neutral) | `#D6D4CE` |
| Kill switch drained (neutral) | `#CFCFCB` |

8. Mark the look **ready**; notify her ("Your new look is ready" / for the first twin "Your twin is ready").

The twin preparation in onboarding (`C1.16`) runs this for every look, plus the voice setup and the first hello. The progress steps on screen are: Face, Voice, Looks (n of N), First hello.

## Playback rules

- `muted`, `playsinline`, `loop` for idle; autoplay is allowed only muted. Sound only after a tap.
- Preload the current look's loop and the neighbours' stills (and ideally loops) for instant swipes.
- If a clip fails to load or decode: show the cut-out still with the breathing fallback (`06-motion-and-interaction.md`).
- Reduced motion: still only, no breathing, no depth.

## Stage layout (390 × 844 reference)

| Layer (back to front) | Spec |
|---|---|
| Studio colour | Fills the whole screen, edge to edge. No vignette, no darkening anywhere on her |
| Soft light | Radial highlight behind her head: white at 38 % opacity at (50 %, 30 %), fading to transparent by 58 % |
| Twin | The look's clip or still, 377 × 500, top 96 px, horizontally centred, anchored bottom-centre |
| Headings on the colour | Ink `#111214`; secondary text ink at 74 % opacity; the Nodd symbol in ink with the accent check |
| Hint / speaking pill | Ink at 78 % with white text, centred at top 462 px |
| Captions | White boxed text, 17 px, centred, top ~392 px |
| Control panel | `#0B0C0E` from y = 520 px to the bottom, top corners rounded 30 px. She stands behind it (its top edge overlaps her waist) |
| On the panel | Look name (display 34 px, white), meta line (14 px, #A4A5AD), look thumbnails (56 px circles on their studio colours, selected ring), the kill switch (dark variant), the tab bar (dark variant) |

Use the safe areas on real phones: the panel extends under the home indicator; the header respects the notch.

The **light** screens with her own photos (C1.09–C1.12, C3.04) and the approval cards (C2.x) are not twin stage screens.

## Demo plan (this milestone)

- **Available now in this pack:** Ioana's three cut-out stills (`images/ioana/twin-cutout-*.webp`), her outfit and profile photos, the studio colours.
- **Not yet produced:** the idle loops and hello clips (3 + 3 for Ioana). Until they exist, the app runs on the cut-out stills with the breathing fallback; the hello plays captions only. This is the same behaviour as the prototype and needs no special code path beyond the fallback.
- **Biggest risk:** voice and lip-sync quality (English is the product language; Ioana is Romanian). Generate her demo clips early.
