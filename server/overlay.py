# Draws on-screen text as full-frame transparent PNGs, one per text, for ffmpeg to lay over the film.
# Usage: python3 -I overlay.py <pillow path> <job.json>
# job.json: {"W","H","font","out_dir","texts":[{"text","size","position","color","box","file"}],"labels":{"texts":[...],"file"}}
# Text is NFC-normalised (so s + combining comma below becomes ș) and drawn with a font that has ă â î ș ț „ ”.
import sys, json, unicodedata
sys.path.insert(0, sys.argv[1])
from PIL import Image, ImageDraw, ImageFont

job = json.load(open(sys.argv[2], encoding="utf-8"))
W, H = job["W"], job["H"]


def rgba(hexcolor, a=255):
    h = hexcolor.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def missing_glyphs(font, text):
    # A character the font lacks draws as the same box as an unassigned code point.
    notdef = font.getmask("￿").getbbox()
    return sorted({c for c in text if not c.isspace() and font.getmask(c).getbbox() == notdef})


def wrap(draw, font, text, max_w):
    lines = []
    for para in text.split("\n"):
        words, cur = para.split(" "), ""
        for w in words:
            t = (cur + " " + w).strip() if cur else w
            if draw.textlength(t, font=font) <= max_w or not cur:
                cur = t
            else:
                lines.append(cur)
                cur = w
        lines.append(cur)
    return lines


def draw_text(t):
    text = unicodedata.normalize("NFC", t["text"])
    px = max(8, round(H * t["size"] / 100))
    font = ImageFont.truetype(job["font"], px)
    miss = missing_glyphs(font, text)
    if miss:
        raise SystemExit("The font has no glyph for: " + " ".join(miss))
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    lines = wrap(d, font, text, W * 0.86)
    asc, desc = font.getmetrics()
    lh = round((asc + desc) * 1.12)
    block_h = lh * len(lines)
    if t["position"] == "top":
        y0 = round(H * 0.12)
    elif t["position"] == "middle":
        y0 = round((H - block_h) / 2)
    else:
        y0 = round(H * 0.80 - block_h)
    widths = [d.textlength(l, font=font) for l in lines]
    if t.get("box"):
        pad = round(px * 0.45)
        bw = max(widths)
        d.rounded_rectangle([(W - bw) / 2 - pad, y0 - pad * 0.6, (W + bw) / 2 + pad, y0 + block_h + pad * 0.6], radius=pad, fill=(0, 0, 0, 150))
    for i, l in enumerate(lines):
        x = (W - widths[i]) / 2
        d.text((x, y0 + i * lh), l, font=font, fill=rgba(t["color"]),
               stroke_width=0 if t.get("box") else max(1, px // 18), stroke_fill=(0, 0, 0, 200))
    im.save(t["file"])


def draw_labels(lb):
    # The AI label (and the approval) in the top-left corner, small, on a dark box, for the whole film.
    px = max(12, round(H * 0.022))
    font = ImageFont.truetype(job["font"], px)
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    x, y, pad = round(W * 0.035), round(H * 0.025), round(px * 0.45)
    asc, desc = font.getmetrics()
    for raw in lb["texts"]:
        text = unicodedata.normalize("NFC", raw)
        miss = missing_glyphs(font, text)
        if miss:
            raise SystemExit("The font has no glyph for: " + " ".join(miss))
        w = d.textlength(text, font=font)
        if x > round(W * 0.035) and x + w + 2 * pad > W * 0.965:  # no room beside: next row
            x, y = round(W * 0.035), y + asc + desc + 2 * pad
        d.rounded_rectangle([x, y, x + w + 2 * pad, y + asc + desc + 2 * pad * 0.7], radius=pad, fill=(0, 0, 0, 160))
        d.text((x + pad, y + pad * 0.7), text, font=font, fill=(255, 255, 255, 255))
        x += w + 2 * pad + round(px * 0.5)
    im.save(lb["file"])


for t in job["texts"]:
    draw_text(t)
draw_labels(job["labels"])
print("ok")
