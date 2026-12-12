# A made-up 30 s 9:16 film for test cards (scenario "stand_in"), loosely following the last test hand-over's beats:
# 21:40, 23:15, 03:40, 05:10 (four phones), 06:00 (the empty hall, a still shot), then a coiled cable on grey.
# In the still 06:00 shot a wall sign fades in, light on dark, misspelled the way video models do: "CASA DE PATRA"
# (meant: "CASĂ DE PIATRĂ"), with a clean frame before it — the case the editing doc's word repair is for.
# Nothing in it is a real person. Usage: python3 -I test/make-stand-in.py <python path> <out.mp4>
import sys, subprocess, wave, os
sys.path.insert(0, sys.argv[1])
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SECS = 720, 1280, 24, 30
FONT = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
out = sys.argv[2]
rng = np.random.default_rng(3)


def grad(top, bottom):
    t = np.linspace(0, 1, H)[:, None, None]
    return np.broadcast_to(np.array(top) * (1 - t) + np.array(bottom) * t, (H, W, 3)).astype(np.float32)


def hall(top, bottom, tables=True, garland=False):
    im = Image.fromarray(grad(top, bottom).astype(np.uint8))
    d = ImageDraw.Draw(im)
    if tables:
        for i, (x, y) in enumerate([(150, 900), (520, 940), (330, 1080), (90, 1150), (600, 1160)]):
            d.ellipse([x - 90, y - 30, x + 90, y + 30], fill=(235, 230, 220) if not garland else (150, 160, 180))
    if garland:
        for k in range(5):
            d.arc([-100 + k * 180, 80, 120 + k * 180, 260], 20, 160, fill=(170, 150, 120), width=6)
    d.rectangle([180, 1180, 540, 1280], fill=(25, 22, 20))  # the DJ desk
    return np.asarray(im, np.float32)


scenes = {  # (start, end): base picture
    (0, 5): hall((120, 60, 30), (60, 30, 20)),
    (5, 10): hall((70, 30, 90), (30, 15, 50)),
    (10, 15): hall((110, 80, 60), (50, 35, 30)),
    (15, 20): hall((90, 40, 40), (40, 20, 25)),
    (20, 26): hall((40, 60, 95), (20, 30, 55), garland=True),
}
coil = Image.new("RGB", (W, H), (128, 128, 130))
cd = ImageDraw.Draw(coil)
for r in range(150, 60, -14): cd.ellipse([W / 2 - r, H / 2 - r, W / 2 + r, H / 2 + r], outline=(20, 20, 22), width=9)
coil = np.asarray(coil, np.float32)
# the sign: wrong words, light on the dark wall of the 06:00 shot
sign = Image.new("L", (W, H), 0)
ImageDraw.Draw(sign).text((W / 2, 420), "CASA DE PATRA", font=ImageFont.truetype(FONT, 64), fill=255, anchor="mm")
sign = np.asarray(sign, np.float32)[..., None] / 255
sign_mask_rows = slice(380, 460)

p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                      "-i", out + ".wav", "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", out],
                     stdin=subprocess.PIPE)
# sound first: muffled party music (low chords) until 20 s, a short warm connect tone at each beat, near silence at dawn, a hum at the end
sr = 48000
tt = np.arange(SECS * sr) / sr
music = (np.sin(2 * np.pi * 110 * tt) + 0.6 * np.sin(2 * np.pi * 138.6 * tt) + 0.5 * np.sin(2 * np.pi * 164.8 * tt)) * 0.08 * (tt < 20)
music *= 0.6 + 0.4 * (np.sin(2 * np.pi * 2 * tt) > 0)
tone = np.zeros_like(tt)
for b in [1.0, 6.0, 11.0, 16.0, 21.5]:
    k = (tt >= b) & (tt < b + 0.25)
    tone[k] += 0.25 * np.sin(2 * np.pi * 660 * (tt[k] - b)) * np.exp(-(tt[k] - b) * 12)
room = rng.normal(0, 0.004, tt.shape) + 0.02 * np.sin(2 * np.pi * 60 * tt) * (tt >= 26)
audio = np.clip(music + tone + room, -1, 1)
with wave.open(out + ".wav", "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes((audio * 32767).astype(np.int16).tobytes())
for i in range(SECS * FPS):
    t = i / FPS
    if t >= 26: f = coil.copy()
    else:
        (a, b), base = next((k, v) for k, v in scenes.items() if k[0] <= t < k[1])
        f = base.copy()
        if a < 20:  # people and party lights move in the busy beats
            x = int(360 + 220 * np.sin(t * 1.3)); y = int(700 + 60 * np.cos(t * 0.9))
            f[y - 120:y + 120, x - 40:x + 40] = f[y - 120:y + 120, x - 40:x + 40] * 0.35 + np.array([200, 170, 150]) * 0.65
            if a == 15:  # four phones, screens lit, no writing
                for k in range(4): f[560:640, 120 + k * 140:180 + k * 140] = [210, 225, 240]
        else:  # 06:00: still; the light changes slowly; the sign fades in from 21.0 to 21.5 s
            f *= 1 + 0.02 * (t - 20) / 6
            al = min(1, max(0, (t - 21.0) / 0.5))
            f = f * (1 - sign * al) + 230 * sign * al
    f += rng.normal(0, 1.4, f.shape)
    p.stdin.write(np.clip(f, 0, 255).astype(np.uint8).tobytes())
p.stdin.close(); p.wait()
os.remove(out + ".wav")
print(out)
