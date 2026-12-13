# The free part of a film's review, on this machine (nothing leaves it):
#   frames every <step> s (JPEG), the transcript with word timings (faster-whisper "small", CPU), and the mouths:
#   every face seen (MediaPipe face landmarker), how open its lips are in each frame (inner-lip gap over mouth width),
#   where it is visible and where its mouth opens and closes.
# Run: python3 -I server/review.py job.json   → prints JSON
#   job: {"stt": <faster-whisper packages dir>, "stt_models": <dir>, "face": <mediapipe packages dir>, "face_model": <face_landmarker.task>, "face_libs": <dir with libEGL.so.1>,
#         "file": <media>, "out": <dir for frames and mouth.json>, "language": "ro" | "", "step": 0.5, "fps": 12, "whisper": "small",
#         "skip": ["transcript"|"mouths"]}
import json, os, subprocess, sys

J = json.load(open(sys.argv[1]))
OUT = J["out"]
os.makedirs(os.path.join(OUT, "frames"), exist_ok=True)
skip = set(J.get("skip") or [])
res = {"file": J["file"]}


def probe(p):
    o = json.loads(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", p],
                                  capture_output=True, text=True, check=True).stdout)
    v = next((s for s in o.get("streams", []) if s.get("codec_type") == "video"), None)
    return float(o["format"]["duration"]), (v or {}).get("width"), (v or {}).get("height"), any(s.get("codec_type") == "audio" for s in o.get("streams", []))


seconds, W, H, has_audio = probe(J["file"])
res["seconds"] = round(seconds, 3)
step = float(J.get("step") or 0.5)

# 1. frames every <step> s, 360 px wide
for f in os.listdir(os.path.join(OUT, "frames")):
    os.remove(os.path.join(OUT, "frames", f))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", J["file"], "-vf", f"fps=1/{step}:round=down,scale=360:-2", "-q:v", "4",
                os.path.join(OUT, "frames", "f_%04d.jpg")], check=True)
names = sorted(os.listdir(os.path.join(OUT, "frames")))
res["frames"] = [{"t": round(i * step, 2), "file": n} for i, n in enumerate(names) if i * step < seconds]
res["step"] = step

# 2. the transcript, every word with its time
if "transcript" not in skip and has_audio:
    sys.path.insert(0, J["stt"])
    import numpy as np
    from faster_whisper import WhisperModel
    audio = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", J["file"], "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                         capture_output=True, check=True).stdout, np.float32)
    name = J.get("whisper") or "small"
    m = WhisperModel(name, device="cpu", compute_type="int8", download_root=J["stt_models"])
    segs, info = m.transcribe(audio, language=J.get("language") or None, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
    out = []
    for s in segs:
        out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip(),
                    "words": [{"start": round(w.start, 2), "end": round(w.end, 2), "word": w.word.strip(), "p": round(w.probability, 2)} for w in (s.words or [])]})
    res["transcript"] = {"model": name, "language": info.language, "segments": out}
    sys.path.remove(J["stt"])
else:
    res["transcript"] = {"model": None, "language": None, "segments": [], "note": "no sound" if not has_audio else "skipped"}

# 3. the mouths
if "mouths" not in skip and W and H:
    sys.path.insert(0, J["face"])
    import ctypes
    libs = J.get("face_libs")  # libEGL / libGLdispatch from Ubuntu's debs, unpacked here (the machine has no libEGL; MediaPipe loads it)
    if libs and os.path.isdir(libs):
        for lib in ["libGLdispatch.so.0", "libEGL.so.1", "libGLESv2.so.2"]:
            if os.path.exists(os.path.join(libs, lib)):
                ctypes.CDLL(os.path.join(libs, lib), mode=ctypes.RTLD_GLOBAL)
    import numpy as np
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions
    from mediapipe.tasks.python import vision
    fps = float(J.get("fps") or 12)
    w = 480
    h = int(round(H * w / W / 2) * 2)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", J["file"], "-vf", f"fps={fps},scale={w}:{h}", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
                         capture_output=True, check=True).stdout
    n = len(raw) // (w * h * 3)
    opts = vision.FaceLandmarkerOptions(base_options=BaseOptions(model_asset_path=J["face_model"]), running_mode=vision.RunningMode.VIDEO,
                                        num_faces=4, min_face_detection_confidence=0.5, min_face_presence_confidence=0.5, min_tracking_confidence=0.5,
                                        output_face_blendshapes=True)
    tracks = []  # each: {"id", "last": (x, y), "last_i", "pts": [(t, open, jaw, size)]}
    with vision.FaceLandmarker.create_from_options(opts) as lm:
        for i in range(n):
            fr = np.frombuffer(raw, np.uint8, w * h * 3, i * w * h * 3).reshape(h, w, 3)
            r = lm.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(fr)), int(i * 1000 / fps))
            t = round(i / fps, 3)
            used = set()
            for k, L in enumerate(r.face_landmarks or []):
                P = lambda j: np.array([L[j].x * w, L[j].y * h])
                width = np.linalg.norm(P(61) - P(291))
                gap = np.linalg.norm(P(13) - P(14))
                size = np.linalg.norm(P(10) - P(152)) / h  # face height over frame height
                bs = {b.category_name: b.score for b in (r.face_blendshapes[k] if r.face_blendshapes else [])}
                c = (L[1].x, L[1].y)
                best, bd = None, 0.18
                for tr in tracks:
                    if tr["id"] in used or i - tr["last_i"] > fps * 1.5:
                        continue
                    d = ((tr["last"][0] - c[0]) ** 2 + (tr["last"][1] - c[1]) ** 2) ** 0.5
                    if d < bd:
                        best, bd = tr, d
                if best is None:
                    best = {"id": len(tracks) + 1, "pts": []}
                    tracks.append(best)
                used.add(best["id"])
                best["last"], best["last_i"] = c, i
                best["pts"].append((t, round(float(gap / width) if width > 0 else 0.0, 3), round(float(bs.get("jawOpen", 0.0)), 3), round(float(size), 3), round(c[0], 3), round(c[1], 3)))
    OPEN = float(J.get("open") or 0.10)  # inner-lip gap over mouth width; above it the lips are apart
    dt = 1 / fps

    def spans(ts, gap):
        out = []
        for t in ts:
            if out and t - out[-1][1] <= gap + 1e-6:
                out[-1][1] = t
            else:
                out.append([t, t])
        return [[round(a, 2), round(b + dt, 2)] for a, b in out]

    faces = []
    for tr in tracks:
        pts = tr["pts"]
        if len(pts) < max(3, fps * 0.25):
            continue
        visible = spans([p[0] for p in pts], 0.25)
        opened = [s for s in spans([p[0] for p in pts if p[1] >= OPEN], 0.3) if s[1] - s[0] >= 0.12]
        faces.append({"face": tr["id"], "frames": len(pts), "size": round(float(np.median([p[3] for p in pts])), 3),
                      "where": [round(float(np.median([p[4] for p in pts])), 2), round(float(np.median([p[5] for p in pts])), 2)],
                      "visible": visible, "open": opened, "open_max": round(max(p[1] for p in pts), 3)})
    json.dump({"fps": fps, "open_threshold": OPEN, "series": {str(tr["id"]): tr["pts"] for tr in tracks}}, open(os.path.join(OUT, "mouth.json"), "w"))
    res["mouths"] = {"fps": fps, "open_threshold": OPEN, "measure": "inner-lip gap / mouth width (MediaPipe face landmarker)", "faces": faces, "series_file": "mouth.json"}
    sys.path.remove(J["face"])
else:
    res["mouths"] = {"faces": [], "note": "skipped"}

print(json.dumps(res, ensure_ascii=False))
