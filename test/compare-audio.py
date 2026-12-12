# Was our reference audio kept in the clip, or made again? Compares the audio we sent with the clip's sound:
# ffprobe of both, the best-aligned correlation (1.0 = the same samples, near 0 = unrelated), the offset, the onsets
# (beats) of each, and a picture of both waveforms, one above the other.
# Usage: python3 -I test/compare-audio.py <python path> <ours.mp3> <clip.mp4> <out.png>
import sys, json, subprocess
sys.path.insert(0, sys.argv[1])
import numpy as np
from PIL import Image, ImageDraw

ours, clip, out = sys.argv[2], sys.argv[3], sys.argv[4]
SR = 16000


def probe(p):
    return json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,sample_rate,channels",
                                      "-of", "json", p], capture_output=True, text=True).stdout)


def pcm(p):
    b = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-map", "0:a:0", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True).stdout
    return np.frombuffer(b, np.float32).copy()


def onsets(x):
    hop = SR // 100
    e = np.array([np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, len(x) - hop, hop)])
    d = np.diff(e, prepend=e[:1])
    thr = max(1e-4, d.max() * 0.3)
    hits, last = [], -1
    for i, v in enumerate(d):
        if v > thr and i - last > 15: hits.append(round(i / 100, 2)); last = i
    return hits


a, b = pcm(ours), pcm(clip)
n = 1 << int(np.ceil(np.log2(len(a) + len(b))))
A, Bf = np.fft.rfft(a, n), np.fft.rfft(b, n)
cc = np.fft.irfft(A.conj() * Bf, n)
lag = int(np.argmax(np.abs(cc)))
if lag > n // 2: lag -= n
L = min(len(a), len(b))
seg_a = a[max(0, -lag):][:L]; seg_b = b[max(0, lag):][:len(seg_a)]; seg_a = seg_a[:len(seg_b)]
corr = float(np.dot(seg_a, seg_b) / (np.linalg.norm(seg_a) * np.linalg.norm(seg_b) + 1e-12)) if len(seg_a) else 0.0
rms = lambda x: float(20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-12))
report = {"ours": probe(ours), "clip": probe(clip), "best_correlation": round(corr, 3), "offset_s": round(lag / SR, 3),
          "rms_db": {"ours": round(rms(a), 1), "clip": round(rms(b), 1)}, "onsets_s": {"ours": onsets(a), "clip": onsets(b)},
          "reading": "kept (same samples)" if abs(corr) > 0.9 else "partly kept or reshaped" if abs(corr) > 0.5 else "not kept: made again (or unrelated)"}
W, H = 1200, 160
im = Image.new("RGB", (W, 2 * H + 30), (250, 250, 250)); d = ImageDraw.Draw(im)
dur = max(len(a), len(b)) / SR
for k, (x, name) in enumerate([(a, "ours"), (b, "the clip's sound")]):
    y0 = k * (H + 15) + 15
    d.text((4, y0 - 13), f"{name} · {len(x) / SR:.2f} s", fill=(40, 40, 40))
    per = max(1, int(len(x) / (W * len(x) / SR / dur)))
    for px in range(int(W * len(x) / SR / dur)):
        s = x[px * per:(px + 1) * per]
        if len(s): v = float(np.abs(s).max()); d.line([(px, y0 + H / 2 - v * H / 2), (px, y0 + H / 2 + v * H / 2)], fill=(60, 90, 140))
    for t in report["onsets_s"]["ours" if k == 0 else "clip"]: d.line([(t / dur * W, y0), (t / dur * W, y0 + H)], fill=(200, 60, 40))
im.save(out)
print(json.dumps(report, ensure_ascii=False, indent=1))
