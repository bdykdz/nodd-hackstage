# Repairing words the model wrote wrong inside a nearly still shot (docs/craft/editing.md, "Repairing words").
# The doc's relabel(), kept as it does it: the clean background from a frame before the words appear, tiny camera drift
# followed by phase correlation on a still band, slow light changes followed on a ring around the letters, the right
# words drawn with the same fade as the wrong ones. Changed only in how frames move: they stream through FFmpeg pipes
# (rgb24), so the clip isn't all held in memory; the clean and the last frame are read in a first pass.
# Everything from clean_i to the end of the shot is lettered; frames outside the shot pass through untouched.
# Encoded at CRF 12, the sound copied. A new file; the source clip is never changed.
# Usage: python3 -I relabel.py <python path> <job.json>  → prints a JSON report (or {"error"}).
import sys, json, subprocess, unicodedata
sys.path.insert(0, sys.argv[1])
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont

job = json.load(open(sys.argv[2], encoding="utf-8"))
w, h = job["w"], job["h"]


def frames(src):
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", src, "-map", "0:v:0", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    n = w * h * 3
    try:
        while True:
            b = p.stdout.read(n)
            if len(b) < n: break
            yield np.frombuffer(b, np.uint8).reshape(h, w, 3)
    finally:
        p.stdout.close(); p.wait()


def letters_mask(words, font_file, core_box):
    """The right words at 4x size, white on black, fitted to the old words' width, centred on them; shrunk with Lanczos; 0..1."""
    words = unicodedata.normalize("NFC", words)
    probe = ImageFont.truetype(font_file, 100)
    missing = probe.getmask("\U0010ffff"); missing = (missing.size, bytes(missing))
    miss = [c for c in sorted(set(words) - set(" \n")) if (probe.getmask(c).size, bytes(probe.getmask(c))) == missing]
    if miss: raise ValueError("this font has no " + " ".join(repr(c) for c in miss))
    x0, y0, x1, y1 = core_box
    big = Image.new("L", (w * 4, h * 4), 0)
    d = ImageDraw.Draw(big)
    bb = d.multiline_textbbox((0, 0), words, font=probe, align="center")
    size = max(4, round(100 * (x1 - x0) * 4 / max(1, bb[2] - bb[0])))
    font = ImageFont.truetype(font_file, size)
    d.multiline_text(((x0 + x1) * 2, (y0 + y1) * 2), words, font=font, fill=255, anchor="mm", align="center")
    return np.asarray(big.resize((w, h), Image.Resampling.LANCZOS), np.float32) / 255


def prepare(clean, last, box):
    # docs/craft/editing.md relabel(), first half, as written
    roi = np.zeros(clean.shape[:2], bool); roi[box[1]:box[3], box[0]:box[2]] = True
    core = (roi & (last.mean(2) - cv2.GaussianBlur(clean.mean(2), (0, 0), 1) > 12)).astype(np.uint8)      # where bad letters are brighter
    core = cv2.morphologyEx(core, cv2.MORPH_OPEN, np.ones((3, 3)))
    mask = cv2.dilate(core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15)))
    soft = cv2.GaussianBlur(mask.astype(np.float32), (0, 0), 3)[..., None]
    inner = cv2.erode(core, np.ones((5, 5))) > 0                                                           # solid middle of strokes
    ring = (cv2.dilate(mask, np.ones((31, 31))) > 0) & (mask == 0) & roi                                   # background just around them
    if not inner.any() or not ring.any(): raise ValueError("no bright letters found in the box, or no background around them")
    return core, soft, inner, ring


def one_frame(x8, clean, soft, inner, ring, T, rng, rows):
    # docs/craft/editing.md relabel(), the loop body, as written
    r0, r1 = rows
    x = x8.astype(np.float32)
    (dx, dy), _ = cv2.phaseCorrelate(clean[r0:r1].mean(2), x[r0:r1].mean(2))
    if max(abs(dx), abs(dy)) >= 4: dx = dy = 0
    c = cv2.warpAffine(clean, np.float32([[1, 0, dx], [0, 1, dy]]), x.shape[1::-1], borderMode=cv2.BORDER_REPLICATE)
    c += np.median(x[ring] - c[ring], 0)                                                               # follow slow light changes
    a = float(np.clip(np.median((x[inner] - c[inner]) / (255 - c[inner]).clip(1)), 0, 1))              # how faded-in the old letters were
    bg = x * (1 - soft) + c * soft + rng.normal(0, .6, x.shape) * soft                                  # a little grain, so it isn't a smooth patch
    return np.clip(bg * (1 - T * a) + 252 * T * a, 0, 255).astype(np.uint8), a, (dx, dy)               # new letters take the old fade


def check(src, s0, s1, ci, li, box):
    """Before an automatic repair: do the doc's conditions hold? The shot nearly still, nothing passing in front of the words,
    a clean frame before them, light letters on a darker ground. Picks the still band (rows) itself. Returns what it found."""
    clean = last = None
    for i, f in enumerate(frames(src)):
        if i == ci: clean = f.astype(np.float32)
        if i == li: last = f.astype(np.float32); break
    if clean is None or last is None: return {"ok": False, "why": ["the clip has fewer frames than the shot asks for"]}
    why = []
    try:
        core, soft, inner, ring = prepare(clean, last, box)
    except ValueError:
        return {"ok": False, "why": ["no light letters on a darker ground appear in the box between the clean frame and the last one (dark letters, or words already there in the clean frame)"]}
    # the still band: the 8%-high band outside the box with the most detail in the clean frame
    bh = max(16, h // 12)
    g = np.abs(np.diff(clean.mean(2), axis=1)).mean(1)
    best, rows = -1.0, None
    for r0 in range(0, h - bh, max(4, bh // 4)):
        if r0 < box[3] + 8 and r0 + bh > box[1] - 8: continue
        v = float(g[r0:r0 + bh].mean())
        if v > best: best, rows = v, (r0, r0 + bh)
    if rows is None: return {"ok": False, "why": ["no part of the picture outside the box to follow camera drift with"]}
    x0, y0, x1, y1 = box
    ys, xs = np.nonzero(core); cb = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    if cb[0] <= x0 + 1 or cb[1] <= y0 + 1 or cb[2] >= x1 - 1 or cb[3] >= y1 - 1:
        return {"ok": False, "tight": True, "why": ["the letters reach the edge of the box, so part of them may be outside it (the box must be looser)"], "core_box": cb}
    letters = cv2.dilate(core, np.ones((9, 9))) > 0
    around = np.zeros((h, w), bool); around[y0:y1, x0:x1] = True; around &= ~letters
    outside = np.ones((h, w), bool); outside[max(0, y0 - 20):y1 + 20, max(0, x0 - 20):x1 + 20] = False
    drift, change_out, change_box, prev = 0.0, 0.0, 0.0, None
    for i, f in enumerate(frames(src)):
        if i < s0: continue
        if i > s1: break
        x = f.astype(np.float32)
        (dx, dy), _ = cv2.phaseCorrelate(clean[rows[0]:rows[1]].mean(2), x[rows[0]:rows[1]].mean(2))
        drift = max(drift, abs(dx), abs(dy))
        if i >= ci:
            change_out = max(change_out, float(np.abs(x.mean(2)[outside] - clean.mean(2)[outside]).mean()))
            if prev is not None: change_box = max(change_box, float(np.percentile(np.abs(x.mean(2)[around] - prev[around]), 99)))
            prev = x.mean(2)
    if drift >= 4: why.append(f"the camera moves {drift:.1f} px against the still band (the doc's repair follows only tiny drift)")
    if change_out > 18: why.append(f"the shot isn't nearly still: the picture outside the words changes by {change_out:.0f} levels on average")
    if change_box > 60: why.append(f"something passes in front of the words or the ground around them changes (a jump of {change_box:.0f} levels between frames)")
    contrast = float(last.mean(2)[core > 0].mean() - last.mean(2)[ring].mean())
    return {"ok": not why, "why": why, "still_rows": list(rows), "core_box": cb,
            "measures": {"max_drift_px": round(drift, 2), "change_outside": round(change_out, 1), "change_around_words": round(change_box, 1), "letters_brighter_by": round(contrast, 1)}}


if job.get("check"):
    try:
        print(json.dumps(check(job["src"], *job["shot"], job["clean_i"], job["last_i"], job["box"]), ensure_ascii=False))
    except (ValueError, RuntimeError) as e:
        print(json.dumps({"error": str(e)}, ensure_ascii=False)); sys.exit(2)
    sys.exit(0)

try:
    src, (s0, s1), ci, li, box, rows = job["src"], job["shot"], job["clean_i"], job["last_i"], job["box"], job["still_rows"]
    if not (s0 <= ci <= li <= s1): raise ValueError("the clean frame must come first in the shot and the last frame after it")
    clean = last = None
    for i, f in enumerate(frames(src)):  # first pass: the clean frame and the last frame
        if i == ci: clean = f.astype(np.float32)
        if i == li: last = f.astype(np.float32); break
    if clean is None or last is None: raise ValueError("the clip has fewer frames than the shot asks for")
    core, soft, inner, ring = prepare(clean, last, box)
    ys, xs = np.nonzero(core)
    core_box = (int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1)
    T = letters_mask(job["words"], job["font_file"], core_box)[..., None]
    rng = np.random.default_rng(1)
    enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", job["fps"], "-i", "-",
                            "-i", src, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", "-c:a", "copy",
                            "-movflags", "+faststart", job["out"]], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    span = s1 - ci
    want = sorted({ci, ci + span // 6, ci + span // 3, ci + span // 2, li, s1})
    pad = 24
    cx0, cy0, cx1, cy1 = max(0, box[0] - pad), max(0, box[1] - pad), min(w, box[2] + pad), min(h, box[3] + pad)
    rows_out, fades, drift, n = [], [], 0.0, 0
    for i, f in enumerate(frames(src)):  # second pass: letter the shot, pass everything else through
        out = f
        if ci <= i <= s1:
            out, a, (dx, dy) = one_frame(f, clean, soft, inner, ring, T, rng, rows)
            fades.append(round(a, 3)); drift = max(drift, abs(dx), abs(dy))
            if i in want: rows_out.append((i, f[cy0:cy1, cx0:cx1].copy(), out[cy0:cy1, cx0:cx1].copy()))
        enc.stdin.write(np.ascontiguousarray(out).tobytes()); n += 1
    enc.stdin.close()
    err = enc.stderr.read().decode()[-600:]
    if enc.wait(): raise RuntimeError("ffmpeg: " + err)
    # the frames around the words, before | after, to look at one by one
    cw, ch = cx1 - cx0, cy1 - cy0
    sheet = Image.new("RGB", (cw * 2 + 30, (ch + 22) * len(rows_out)), (24, 24, 24))
    d = ImageDraw.Draw(sheet)
    for k, (i, a8, b8) in enumerate(rows_out):
        y = k * (ch + 22)
        d.text((4, y + 4), f"frame {i} · {i / job['fps_n']:.2f} s   before | after", fill=(220, 220, 220))
        sheet.paste(Image.fromarray(a8), (0, y + 20)); sheet.paste(Image.fromarray(b8), (cw + 30, y + 20))
    sheet.save(job["sheet"])
    print(json.dumps({"frames": n, "lettered": len(fades), "core_box": core_box, "fade_first": fades[:1], "fade_last": fades[-1:],
                      "max_drift_px": round(float(drift), 2), "sheet_frames": [r[0] for r in rows_out]}))
except (ValueError, RuntimeError) as e:
    print(json.dumps({"error": str(e)}, ensure_ascii=False))
    sys.exit(2)
