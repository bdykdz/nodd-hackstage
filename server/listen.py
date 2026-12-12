# What a film says, heard on this machine (faster-whisper, large-v3-turbo, CPU): every word with its time.
# Nothing leaves the machine. Run: python3 -I server/listen.py <stt packages dir> <models dir> <media file> <language>
# Prints JSON: {"segments": [{"start", "end", "text", "words": [{"start", "end", "word", "p"}]}], "seconds", "model"}
import json, subprocess, sys

sys.path.insert(0, sys.argv[1])
import numpy as np
from faster_whisper import WhisperModel

MODEL = "large-v3-turbo"
audio = np.frombuffer(subprocess.run(["ffmpeg", "-v", "error", "-i", sys.argv[3], "-vn", "-ac", "1", "-ar", "16000", "-f", "f32le", "-"],
                                     capture_output=True, check=True).stdout, np.float32)
m = WhisperModel(MODEL, device="cpu", compute_type="int8", download_root=sys.argv[2])
segs, info = m.transcribe(audio, language=sys.argv[4] or None, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
out = []
for s in segs:
    out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip(),
                "words": [{"start": round(w.start, 2), "end": round(w.end, 2), "word": w.word.strip(), "p": round(w.probability, 2)} for w in (s.words or [])]})
print(json.dumps({"segments": out, "seconds": round(len(audio) / 16000, 2), "model": MODEL, "language": info.language}, ensure_ascii=False))
