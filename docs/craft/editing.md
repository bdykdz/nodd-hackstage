# Editing

## What editing is for, here
The video model makes the film whole: picture, voices, music, sound. Editing doesn't remake it. It does four things:
1. lays the exact words on (the required line, a price, a name), which the model can't be trusted with;
2. repairs words the model wrote wrong inside a still shot;
3. puts the repaired sound back under the untouched picture (each spoken line in the talent's own voice, laid on the mouth);
4. adds the "Generat cu AI" label, and later "Aprobat de [name]".
Every result is a new file. The model's clip is never changed.

## Text on screen
Draw the text with Pillow as a transparent PNG and lay it over the film with FFmpeg. Romanian letters, quotes, % and line breaks then never meet FFmpeg's text parser, and every glyph can be checked.
- Ș and ț have a comma below (U+0218/0219, U+021A/021B), not a cedilla (ş ţ). Normalise to NFC; turn cedillas into commas and say so.
- Refuse a font that lacks a letter: compare each glyph's mask with the font's "missing" glyph.
- A free font with all Romanian letters: Source Sans 3 (Bold for short lines).
- Keep wording, font, size, place and times in a data file (edit.json), so the words can be changed without filming again.
- Say whether the text touches the frame's edge; keep it inside a safe margin.
- Words that live in the world (a sign, a wall, a screen) may still be laid on in editing and belong to the scene: on a wall, behind someone, arriving on a beat. Plain words on a still sign can be warped onto four corners (Pillow Image.transform with PERSPECTIVE).

```python
from PIL import Image, ImageDraw, ImageFont

def letters(text, font_file, size, max_w, color=(255, 255, 255, 255), out="t.png"):
    font = ImageFont.truetype(str(font_file), size)
    missing = font.getmask("\U0010ffff"); missing = (missing.size, bytes(missing))
    for c in set(text) - set(" \n"):
        m = font.getmask(c)
        if (m.size, bytes(m)) == missing: raise ValueError(f"this font has no {c!r}")
    lines, cur = [], ""
    for para in text.split("\n"):
        for word in para.split():
            if cur and font.getlength(f"{cur} {word}") > max_w: lines.append(cur); cur = word
            else: cur = f"{cur} {word}".strip()
        lines.append(cur); cur = ""
    if max(font.getlength(l) for l in lines) > max_w: raise ValueError("a word is wider than the space")
    step, pad = round(size * 1.22), size // 3
    im = Image.new("RGBA", (round(max(font.getlength(l) for l in lines)) + 2 * pad, step * len(lines) + 2 * pad))
    d = ImageDraw.Draw(im)
    for i, l in enumerate(lines): d.text((im.width / 2, pad + i * step), l, font=font, fill=color, anchor="ma")
    im.save(out); return out

def overlay(film, png, out, start, end, x="(W-w)/2", y="H*0.72", fade=.2):
    ff("-i", film, "-loop", "1", "-t", end - start, "-i", png, "-filter_complex",
       f"[1:v]format=rgba,fade=in:d={fade}:alpha=1,fade=out:st={end - start - fade}:d={fade}:alpha=1,setpts=PTS+{start}/TB[t];"
       f"[0:v][t]overlay=x={x}:y={y}:enable='between(t,{start},{end})':eof_action=pass[v]",
       "-map", "[v]", "-map", "0:a?", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out)
```

## Repairing words the model wrote wrong
Video models misspell Romanian in the picture: a breve dropped, ț turned into t, letters swapped. If the shot is nearly still, nothing passes in front of the words, and there is a clean frame of the same shot before the words appear, this fixes it with no new purchase: it takes the clean background from that frame, follows tiny camera drift and slow light changes, and draws the right words with the same fade as the wrong ones.

```python
import numpy as np, cv2
def relabel(frames, clean_i, last_i, box, letters_mask, still_rows):
    """Give it ONLY this shot's frames: it letters everything from clean_i to the end.
       frames: uint8 (n,h,w,3), changed in place. box: (x0,y0,x1,y1) around the bad words. letters_mask: (h,w) 0..1, the right words, white.
       still_rows: (r0, r1), a band elsewhere in the picture used to follow tiny camera drift."""
    clean, last = frames[clean_i].astype(np.float32), frames[last_i].astype(np.float32)
    roi = np.zeros(clean.shape[:2], bool); roi[box[1]:box[3], box[0]:box[2]] = True
    core = (roi & (last.mean(2) - cv2.GaussianBlur(clean.mean(2), (0, 0), 1) > 12)).astype(np.uint8)      # where bad letters are brighter
    core = cv2.morphologyEx(core, cv2.MORPH_OPEN, np.ones((3, 3)))
    mask = cv2.dilate(core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    soft = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 3)[..., None]
    inner = cv2.erode(core, np.ones((5, 5))) > 0                                                           # solid middle of strokes
    ring = (cv2.dilate(mask, np.ones((31, 31))) > 0) & (mask == 0) & roi                                   # background just around them
    if not inner.any() or not ring.any(): raise ValueError("no bright letters found in the box, or no background around them")
    T, rng, (r0, r1) = letters_mask[..., None].astype(np.float32), np.random.default_rng(1), still_rows
    for i in range(clean_i, len(frames)):
        x = frames[i].astype(np.float32)
        (dx, dy), _ = cv2.phaseCorrelate(clean[r0:r1].mean(2), x[r0:r1].mean(2))
        if max(abs(dx), abs(dy)) >= 4: dx = dy = 0
        c = cv2.warpAffine(clean, np.float32([[1, 0, dx], [0, 1, dy]]), x.shape[1::-1], borderMode=cv2.BORDER_REPLICATE)
        c += np.median(x[ring] - c[ring], 0)                                                               # follow slow light changes
        a = float(np.clip(np.median((x[inner] - c[inner]) / (255 - c[inner]).clip(1)), 0, 1))              # how faded-in the old letters were
        bg = x * (1 - soft) + c * soft + rng.normal(0, .6, x.shape) * soft                                  # a little grain, so it isn't a smooth patch
        frames[i] = np.clip(bg * (1 - T * a) + 252 * T * a, 0, 255).astype(np.uint8)                       # new letters take the old fade
```
For letters_mask: draw the right words at 4x size, white on black, in a font close to the model's, fitted to the old words' width; shrink with Lanczos; divide by 255. Read and write frames through FFmpeg pipes (-f rawvideo -pix_fmt rgb24), encode at CRF 12, copy the sound. It works for light letters on a darker ground and keeps all frames in memory, so short clips only. Look at the result frame by frame around the words.
If the film has no still shot with a clean frame, the words can't be repaired this way: cover them with the right ones in a box, or accept them and tell me.

## Laying a reading on a mouth
What the voice test taught us (2026-12-12). The video model speaks every line in a voice of its own, even when it is given a voice file, and the Voice Changer keeps the model's accent and broken Romanian. So each line is repaired with the talent's own readings (ElevenLabs v4 in their voice), line by line:
1. A reading card for each line on its own, several takes each (three worked). v4 has no speed setting; a pace can only be asked in words, in brackets before the line.
2. Measure each line's mouth from frames, not from the sound: every frame around where the mouth opens and where it closes ("Frames of the mouth" in Replace a spoken line). The model's sound and the mouth didn't agree: the sound said a line ran 0.1 s past the mouth, and the frames showed 0.3 s.
3. Pick for each line the take closest to its window. Place it where the mouth opens; its end has to match where the mouth closes. That matters most in a close-up, where the mouth is the picture.
4. If it is a little long, speed it up by at most 10% without changing the pitch (ffmpeg rubberband, formants kept). More than that sounds robotic.
5. Over the same room sound, at the same speech level, the picture copied untouched, a new version; the film stays.
6. If a line still doesn't fit its mouth, say so rather than squeeze it. The fix is upstream: the director gives each line clearly more time than a natural reading takes.

## The AI label
"Generat cu AI", small and readable, over the whole film from the very first frame, with no fade-in. It is part of every export, so no route can skip it. When the talent's approver approves, "Aprobat de [name]" goes beside it.

## Joining several clips (only if a film is ever made of several requests)
Decide one frame rate and size, convert every clip on the way in, keep times in seconds, and let frames round.

```python
import json, pathlib, re, subprocess, imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()

def ff(*a):
    r = subprocess.run([FF, "-v", "error", "-y", *map(str, a)], capture_output=True)
    if r.returncode: raise RuntimeError(r.stderr.decode()[-600:])

def info(f):
    """imageio's FFmpeg brings no ffprobe; FFmpeg's own report is enough."""
    t = subprocess.run([FF, "-hide_banner", "-i", str(f)], capture_output=True, text=True).stderr
    d, v = re.search(r"Duration: (\d+):(\d+):([\d.]+)", t), re.search(r"Video:.*?(\d{2,5})x(\d{2,5})", t)
    return {"seconds": int(d[1]) * 3600 + int(d[2]) * 60 + float(d[3]), "w": int(v[1]), "h": int(v[2]), "audio": "Audio:" in t}

def join(cuts, out, w=720, h=1280, fps=24):
    """cuts: [(file, from_s, to_s)]. Hard cuts; each clip's own sound, with 10 ms edges so joins don't click."""
    args, f = [], []
    for i, (src, a, b) in enumerate(cuts):
        args += ["-i", src]
        n = round((b - a) * fps); d = n / fps                              # whole frames, so sound and picture agree
        f.append(f"[{i}:v]trim={a}:{b + 1},setpts=PTS-STARTPTS,fps={fps},trim=end_frame={n},scale={w}:{h}:force_original_aspect_ratio=increase,"
                 f"crop={w}:{h},setsar=1[v{i}]")
        sound = f"[{i}:a]atrim={a}:{b},asetpts=PTS-STARTPTS,aresample=48000," if info(src)["audio"] else "anullsrc=r=48000:cl=stereo,"
        f.append(f"{sound}aformat=channel_layouts=stereo,apad,atrim=0:{d},afade=in:d=0.01,afade=out:st={max(0, d - .01)}:d=0.01[a{i}]")
    f.append("".join(f"[v{i}][a{i}]" for i in range(len(cuts))) + f"concat=n={len(cuts)}:v=1:a=1[v][a]")
    ff(*args, "-filter_complex", ";".join(f), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "18", "-preset", "medium",
       "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-movflags", "+faststart", out)
```
Joining crops the middle: a landscape clip in a vertical film loses its sides, so ask me: crop or bars.

## Useful one-liners
crop for a reaction:    crop=1040:585:640:90,scale=...
hold a frame longer:    tpad=stop_mode=clone:stop_duration=0.8
slow a silent moment:   setpts=1.25*PTS     (never stretch speech)
gentle softening, for an oversharp clip:   unsharp=7:7:-0.45:7:7:-0.25,eq=saturation=0.92:contrast=0.97:gamma=1.02
(A heavy "old phone" look reads as dated. A modern phone look comes from a wide view, deep focus and who is holding it, not from noise.)

## Checking an export
A program can check: size, duration, frame count, sound present and not silent, no unintended black, the required words and the label present.
loudness:   ffmpeg -i f.mp4 -vn -af loudnorm=I=-15:TP=-1.5:print_format=json -f null -     (read the input_* values)
picture unchanged after sound work:   ffmpeg -i f.mp4 -map 0:v -c copy -f md5 -     (same hash before and after)
silence:    ffmpeg -i f.mp4 -af volumedetect -f null -
-15 LUFS and -1.5 dBTP is a working default, not a delivery spec. A program can't check a finished gesture, a clipped consonant, or whether it's funny: show me stills of each text moment and the label, and the film.
