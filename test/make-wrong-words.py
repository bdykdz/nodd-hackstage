# Makes a short, nearly still test shot where light words fade in on a darker ground (for the word-repair test).
# Usage: python3 -I test/make-wrong-words.py <python path> <font> <out.mp4> [words]
import sys, subprocess
sys.path.insert(0, sys.argv[1])
import numpy as np
from PIL import Image, ImageDraw, ImageFont
W, H, FPS, N = 480, 270, 24, 72
words = sys.argv[4] if len(sys.argv) > 4 else "Pret mic"
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:H, 0:W]
base = np.stack([30 + 40 * xx / W, 35 + 25 * yy / H, 60 + 30 * (xx + yy) / (W + H)], 2)  # a dark wall, a soft gradient
base[200:, :] += (20 * np.sin(xx[200:, :] / 9))[..., None]                                # texture near the floor: the still band
txt = Image.new("L", (W, H), 0)
ImageDraw.Draw(txt).text((W / 2, 100), words, font=ImageFont.truetype(sys.argv[2], 56), fill=255, anchor="mm")
txt = np.asarray(txt, np.float32)[..., None] / 255
p = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                      "-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-shortest", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", sys.argv[3]], stdin=subprocess.PIPE)
for i in range(N):
    a = min(1, max(0, (i - 24) / 12))                 # words fade in from 1.0 s to 1.5 s
    light = 1 + 0.03 * i / N                           # slow light change
    f = base * light + rng.normal(0, 1.5, base.shape)
    f = f * (1 - txt * a) + 235 * txt * a
    dx = 1 if i % 30 > 20 else 0                       # tiny drift
    p.stdin.write(np.clip(np.roll(f, dx, 1), 0, 255).astype(np.uint8).tobytes())
p.stdin.close(); p.wait()
