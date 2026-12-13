# The mouth, measured frame by frame (docs/craft/editing.md, "Laying a reading on a mouth": lines go where the mouth
# opens and closes, never on the old sound or on timings).
#   python3 -I server/mouth.py <python path> <model.task> job.json  → prints a JSON report
# job: {"src": video, "from": s, "to": s (optional), "strip": png (optional), "strip_at": [times] (optional),
#       "envelope": true (optional: each row gets voice_db, the film's own speech level at that frame)}
# Per frame (MediaPipe Face Landmarker, the largest face): lip gap = inner-lip distance (landmarks 13–14) over mouth
# width (61–291), and the model's own jawOpen blendshape. Windows: frames where the lip gap is over a threshold set from
# this clip (a third of the way from its closed level to its open level), joined across gaps under 0.25 s, at least 0.15 s.
import sys, json, subprocess
sys.path.insert(0, sys.argv[1])
import numpy as np
import mediapipe as mp
from mediapipe.tasks import python as mpt
from mediapipe.tasks.python import vision

MODEL, J = sys.argv[2], json.load(open(sys.argv[3]))

def probe(p):
    o = json.loads(subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate",
                                   "-of", "json", p], capture_output=True, text=True).stdout)["streams"][0]
    n, d = o["r_frame_rate"].split("/")
    return int(o["width"]), int(o["height"]), float(n) / float(d)

W, H, fps = probe(J["src"])
t0 = float(J.get("from") or 0)
args = ["ffmpeg", "-v", "error", "-ss", f"{t0}", "-i", J["src"]]
if J.get("to") is not None: args += ["-t", f"{float(J['to']) - t0}"]
args += ["-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
raw = subprocess.run(args, capture_output=True).stdout
frames = np.frombuffer(raw, np.uint8).reshape(-1, H, W, 3)
opts = vision.FaceLandmarkerOptions(base_options=mpt.BaseOptions(model_asset_path=MODEL), running_mode=vision.RunningMode.VIDEO,
                                    num_faces=3, output_face_blendshapes=True, min_face_detection_confidence=0.3, min_tracking_confidence=0.3)
rows = []
with vision.FaceLandmarker.create_from_options(opts) as lm:
    for i, f in enumerate(frames):
        t = t0 + i / fps
        r = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(f)), int(round(t * 1000)))
        if not r.face_landmarks:
            rows.append({"t": round(t, 3), "face": False}); continue
        # the largest face
        k = max(range(len(r.face_landmarks)), key=lambda j: (max(p.x for p in r.face_landmarks[j]) - min(p.x for p in r.face_landmarks[j])))
        L = r.face_landmarks[k]
        P = lambda n: np.array([L[n].x * W, L[n].y * H])
        gap = np.linalg.norm(P(13) - P(14)); width = np.linalg.norm(P(61) - P(291))
        face_h = np.linalg.norm(P(10) - P(152))
        bs = {c.category_name: c.score for c in r.face_blendshapes[k]} if r.face_blendshapes else {}
        xs = [p.x * W for p in L]; ys = [p.y * H for p in L]
        rows.append({"t": round(t, 3), "face": True, "gap": round(float(gap / max(width, 1e-6)), 4), "gap_face": round(float(gap / max(face_h, 1e-6)), 4),
                     "jaw": round(float(bs.get("jawOpen", 0)), 4), "face_px": round(float(face_h), 1),
                     "box": [int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))], "mouth": [int(P(61)[0]), int(P(13)[1]), int(P(291)[0]), int(P(14)[1])]})

g = np.array([r.get("gap", np.nan) for r in rows], float)
ok = ~np.isnan(g)
windows, thr = [], None
if ok.sum() > 5:
    lo, hi = np.nanpercentile(g, 10), np.nanpercentile(g, 95)
    thr = float(J.get("threshold") or lo + (hi - lo) / 3)
    on = np.where(ok, g > thr, False)
    i = 0
    while i < len(on):
        if on[i]:
            j = i
            while j < len(on) and on[j]: j += 1
            windows.append([i, j]); i = j
        else: i += 1
    merged = []
    for a, b in windows:
        if merged and (a - merged[-1][1]) / fps < 0.25: merged[-1][1] = b
        else: merged.append([a, b])
    windows = [{"opens": round(t0 + a / fps, 3), "closes": round(t0 + b / fps, 3), "seconds": round((b - a) / fps, 3),
                "peak_gap": round(float(np.nanmax(g[a:b])), 3)} for a, b in merged if (b - a) / fps >= 0.15]

sync, env = None, None
if J.get("sync") or J.get("strip") or J.get("envelope"):  # how well the sound's speech follows the mouth, on the frames where the face is seen
    # speech envelope per frame: 300–3400 Hz energy (dB) of the film's own sound, at the frame times
    sr = 16000
    a = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t0}", "-i", J["src"]] + (["-t", f"{float(J['to']) - t0}"] if J.get("to") is not None else []) +
                                     ["-vn", "-ac", "1", "-ar", str(sr), "-af", "highpass=f=300,lowpass=f=3400", "-f", "f32le", "-"], capture_output=True).stdout, np.float32)
    hop = sr / fps
    env = np.array([10 * np.log10(np.mean(a[int(i * hop):int(i * hop + hop)] ** 2) + 1e-10) if int(i * hop + hop) <= len(a) else -100 for i in range(len(rows))])
    out = []
    for rng in J.get("sync") or []:  # [from, to, name]
        i0, i1 = int(round((rng[0] - t0) * fps)), int(round((rng[1] - t0) * fps))
        gg, ee = g[i0:i1], env[i0:i1]
        m = ~np.isnan(gg)
        if m.sum() < 8: out.append({"name": rng[2] if len(rng) > 2 else None, "from": rng[0], "to": rng[1], "error": "face not seen"}); continue
        x = np.where(m, gg, np.nanmean(gg)); y = np.maximum(ee, np.percentile(ee, 10))
        x = (x - x.mean()) / (x.std() + 1e-9); y = (y - y.mean()) / (y.std() + 1e-9)
        best = None
        for lag in range(-8, 9):  # sound later than the mouth = positive lag (frames)
            if lag >= 0: c = float(np.mean(x[:len(x) - lag] * y[lag:])) if len(x) - lag > 4 else 0
            else: c = float(np.mean(x[-lag:] * y[:len(y) + lag])) if len(x) + lag > 4 else 0
            if best is None or c > best[1]: best = (lag, c)
        c0 = float(np.mean(x * y))
        # speech in the sound: frames within 15 dB of the range's loudest; mouth: frames over the threshold
        sp = np.where(ee > ee.max() - 15)[0]; mo = np.where(np.where(m, gg, 0) > (thr or 0))[0]
        out.append({"name": rng[2] if len(rng) > 2 else None, "from": rng[0], "to": rng[1], "corr_at_0": round(c0, 3), "best_lag_s": round(best[0] / fps, 3), "corr_best": round(best[1], 3),
                    "speech": [round(rng[0] + sp[0] / fps, 2), round(rng[0] + (sp[-1] + 1) / fps, 2)] if len(sp) else None,
                    "mouth": [round(rng[0] + mo[0] / fps, 2), round(rng[0] + (mo[-1] + 1) / fps, 2)] if len(mo) else None})
    sync = out or None
    if J.get("envelope"):  # the speech level at each frame (dB, 300–3400 Hz of the film's own sound), for finding where its lines are spoken
        for r, v in zip(rows, env): r["voice_db"] = round(float(v), 1)

if J.get("strip"):
    from PIL import Image, ImageDraw
    at = J.get("strip_at") or [t0 + k / fps for k in range(0, len(frames), max(1, int(fps / 4)))]
    tiles = []
    for t in at:
        i = int(round((t - t0) * fps))
        if not (0 <= i < len(frames)): continue
        r = rows[i]
        im = Image.fromarray(frames[i])
        if r.get("face"):  # a crop around the face, so the lips can be seen
            x0, y0, x1, y1 = r["box"]; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 + (y1 - y0) * 0.15; s = max(x1 - x0, y1 - y0) * 0.75
            im = im.crop((int(cx - s), int(cy - s * 0.6), int(cx + s), int(cy + s * 0.9)))
        im = im.resize((200, int(200 * im.height / max(1, im.width))))
        tile = Image.new("RGB", (200, im.height + 18), (255, 255, 255)); tile.paste(im, (0, 18))
        dr = ImageDraw.Draw(tile); sp = env[i] if env is not None else None
        dr.text((3, 3), f"{t:.2f}s lips {r.get('gap', '-')}" + (f" voice {sp:.0f}dB" if sp is not None else ""), fill=(0, 0, 0))
        if sp is not None: dr.rectangle([0, 15, int(200 * max(0, min(1, (sp + 60) / 50))), 17], fill=(200, 60, 40))
        tiles.append(tile)
    cols = int(J.get("cols") or 10)
    th = max(t.height for t in tiles) if tiles else 10
    sheet = Image.new("RGB", (cols * 202, ((len(tiles) + cols - 1) // cols) * (th + 2)), (255, 255, 255))
    for k, t in enumerate(tiles): sheet.paste(t, ((k % cols) * 202, (k // cols) * (th + 2)))
    sheet.save(J["strip"])

print(json.dumps({"sync": sync, "fps": fps, "frames": len(rows), "faces": int(ok.sum()), "threshold": None if thr is None else round(thr, 4), "windows": windows,
                  "rows": rows if J.get("rows", True) else None}))
