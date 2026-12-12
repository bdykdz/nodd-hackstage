# Text on screen, built to docs/craft/editing.md: each text is drawn by Pillow as a transparent PNG (letters(), as in the doc),
# placed in the frame, checked against a safe margin, and laid over the film by FFmpeg. The "Generat cu AI" label is drawn here too.
# Usage: python3 -I letters.py <pillow path> <job.json>   → prints a JSON report.
# job: {"W","H","safe","texts":[{text,font_file,size_px,color,box,box_color,position,x,y,corners,file}],
#       "labels":{"texts","font_file","file"}, "still": {"frame","out","show":[text indexes]} (optional)}
import sys, json, unicodedata
sys.path.insert(0, sys.argv[1])
from PIL import Image, ImageDraw, ImageFont

job = json.load(open(sys.argv[2], encoding="utf-8"))
W, H = job["W"], job["H"]
# The safe area: {"l","t","r","b"}, shares of the frame to keep text out of. For a vertical film the server sends
# top 7%, bottom 20% and right 10% (TikTok/Reels buttons and caption), left 5%; otherwise 5% on every side.
SAFE = job.get("safe", 0.05)
if not isinstance(SAFE, dict): SAFE = {"l": SAFE, "t": SAFE, "r": SAFE, "b": SAFE}
L, T, R, B = round(W * SAFE["l"]), round(H * SAFE["t"]), W - round(W * SAFE["r"]), H - round(H * SAFE["b"])
LL, LT, LR = round(W * 0.05), round(H * 0.05), W - round(W * 0.05)  # the AI label keeps its place (top left, 5%)


def missing_in(font, text):
    # The doc's check: a glyph whose mask equals the font's "missing" glyph isn't in the font.
    missing = font.getmask("\U0010ffff"); missing = (missing.size, bytes(missing))
    out = []
    for c in sorted(set(text) - set(" \n")):
        m = font.getmask(c)
        if (m.size, bytes(m)) == missing: out.append(c)
    return out


def keep_together(words, font, max_w):
    """A number and what belongs to it stay on one line: "49 de lei", "2 metri", "30 %". A number takes the next word
    (and the one after "de"); if the group is wider than the space, its words wrap on their own."""
    out, i = [], 0
    while i < len(words):
        g = [words[i]]
        if any(c.isdigit() for c in words[i]) and i + 1 < len(words) and not any(c.isdigit() for c in words[i + 1]):
            g.append(words[i + 1])
            if words[i + 1].lower() == "de" and i + 2 < len(words): g.append(words[i + 2])
        joined = " ".join(g)
        if len(g) > 1 and font.getlength(joined) <= max_w: out.append(joined); i += len(g)
        else: out.append(words[i]); i += 1
    return out


def letters(text, font_file, size, max_w, color=(255, 255, 255, 255), out="t.png", box=None):
    # docs/craft/editing.md letters(), kept as it is; added: every missing letter named at once, and an optional box behind.
    font = ImageFont.truetype(str(font_file), size)
    miss = missing_in(font, text)
    if miss: raise ValueError("this font has no " + " ".join(repr(c) for c in miss))
    lines, cur = [], ""
    for para in text.split("\n"):
        for word in keep_together(para.split(), font, max_w):
            if cur and font.getlength(f"{cur} {word}") > max_w: lines.append(cur); cur = word
            else: cur = f"{cur} {word}".strip()
        lines.append(cur); cur = ""
    if max(font.getlength(l) for l in lines) > max_w: raise ValueError("a word is wider than the space")
    step, pad = round(size * 1.22), size // 3
    im = Image.new("RGBA", (round(max(font.getlength(l) for l in lines)) + 2 * pad, step * len(lines) + 2 * pad))
    d = ImageDraw.Draw(im)
    if box: d.rounded_rectangle([0, 0, im.width - 1, im.height - 1], radius=pad, fill=box)
    for i, l in enumerate(lines): d.text((im.width / 2, pad + i * step), l, font=font, fill=color, anchor="ma")
    im.save(out); return im, lines


def rgba(h, a=255):
    h = h.lstrip("#"); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def perspective(im, quad):
    # Plain words onto four corners (tl, tr, br, bl), as the doc says: Image.transform with PERSPECTIVE.
    import numpy as np
    xs, ys = [p[0] for p in quad], [p[1] for p in quad]
    x0, y0 = int(min(xs)), int(min(ys))
    w, h = int(max(xs)) - x0 + 1, int(max(ys)) - y0 + 1
    src = [(0, 0), (im.width, 0), (im.width, im.height), (0, im.height)]
    dst = [(x - x0, y - y0) for x, y in quad]
    A, b = [], []
    for (X, Y), (u, v) in zip(dst, src):  # maps output (X,Y) to input (u,v)
        A.append([X, Y, 1, 0, 0, 0, -u * X, -u * Y]); b.append(u)
        A.append([0, 0, 0, X, Y, 1, -v * X, -v * Y]); b.append(v)
    coeffs = np.linalg.solve(np.array(A, float), np.array(b, float)).tolist()
    return im.transform((w, h), Image.Transform.PERSPECTIVE, coeffs, Image.Resampling.BICUBIC), x0, y0


def edge_report(x0, y0, x1, y1):
    if x0 <= 0 or y0 <= 0 or x1 >= W or y1 >= H:
        return False, True, "touches the frame's edge"
    out = [f"{n} by {v} px" for n, v in (("left", L - x0), ("top", T - y0), ("right", x1 - R), ("bottom", y1 - B)) if v > 0]
    if out: return False, False, "outside the safe area: " + ", ".join(out)
    return True, False, "inside the safe area"


def draw_text(t):
    text = unicodedata.normalize("NFC", t["text"])
    box = None if t.get("box", "none") == "none" else (0, 0, 0, 150) if t["box"] == "shade" else rgba(t.get("box_color") or "#000000")
    pos = t.get("position", "bottom")
    max_w = 100000 if pos == "corners" else R - L
    im, lines = letters(text, t["font_file"], t["size_px"], max_w, rgba(t["color"]), t["file"], box)
    if pos == "corners":
        ink = im.getbbox() if not box else (0, 0, im.width, im.height)
        im, x, y = perspective(im.crop(ink), t["corners"])
        im.save(t["file"])
    else:
        w, h = im.size
        ink0 = im.getbbox() or (0, 0, w, h)
        x = round((L + R - w) / 2)  # centred in the safe area
        if pos == "top": y = max(round(H * 0.12), T - ink0[1])
        elif pos == "middle": y = round((T + B - h) / 2)
        elif pos == "custom": x, y = round(W * t["x"] / 100 - w / 2), round(H * t["y"] / 100 - h / 2)
        elif SAFE["b"] >= 0.15: y = B - round(H * 0.01) - ink0[3]  # vertical platforms: just above the line their buttons and caption start at
        else: y = min(round(H * 0.72), B - round(H * 0.01) - ink0[3])  # the doc's H*0.72 (higher if the text is tall)
    ink = im.getbbox() or (0, 0, 1, 1)
    inside, touches, say = edge_report(x + ink[0], y + ink[1], x + ink[2], y + ink[3])
    return {"x": x, "y": y, "w": im.width, "h": im.height, "ink": [x + ink[0], y + ink[1], x + ink[2], y + ink[3]],
            "lines": lines, "inside_safe": inside, "touches_edge": touches, "edge": say}


def draw_labels(lb):
    # "Generat cu AI", small and readable, full frame, inside the safe margin, top left; later "Aprobat de [name]" beside it.
    px = max(14, round(H * 0.022))
    font = ImageFont.truetype(lb["font_file"], px)
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x, y, pad = LL, LT, round(px * 0.45)
    asc, desc = font.getmetrics()
    for raw in lb["texts"]:
        text = unicodedata.normalize("NFC", raw)
        miss = missing_in(font, text)
        if miss: raise ValueError("the label font has no " + " ".join(repr(c) for c in miss))
        w = d.textlength(text, font=font)
        if x > LL and x + w + 2 * pad > LR:
            x, y = LL, y + asc + desc + 2 * pad
        d.rounded_rectangle([x, y, x + w + 2 * pad, y + asc + desc + 1.4 * pad], radius=pad, fill=(0, 0, 0, 170))
        d.text((x + pad, y + 0.7 * pad), text, font=font, fill=(255, 255, 255, 255))
        x += w + 2 * pad + round(px * 0.5)
    im.save(lb["file"])
    return {"px": px, "box": im.getbbox()}


try:
    report = {"texts": []}
    for i, t in enumerate(job["texts"]):
        try: report["texts"].append(draw_text(t))
        except ValueError as e: raise ValueError(f"Text {i + 1}: {e}")
    if job.get("labels"): report["labels"] = draw_labels(job["labels"])
    st = job.get("still")
    if st:  # a still: the frame, the texts on screen at that moment, and the label
        fr = Image.open(st["frame"]).convert("RGBA").resize((W, H))
        for i in st["show"]:
            t, r = job["texts"][i], report["texts"][i]
            fr.alpha_composite(Image.open(t["file"]).convert("RGBA"), (max(0, r["x"]), max(0, r["y"])), (max(0, -r["x"]), max(0, -r["y"])))
        if job.get("labels"): fr.alpha_composite(Image.open(job["labels"]["file"]).convert("RGBA"))
        fr.convert("RGB").save(st["out"])
    print(json.dumps(report, ensure_ascii=False))
except ValueError as e:
    print(json.dumps({"error": str(e)}, ensure_ascii=False))
    sys.exit(2)
