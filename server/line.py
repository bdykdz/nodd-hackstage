# Replacing a badly spoken line in a clip's sound, keeping all the other sound.
#   python3 -I server/line.py <python path> job.json   → prints a JSON report
# job "fix":    the clip's sound is decoded once (its own rate and channels). One or several lines ("lines": each a stretch
#   [from, to] with its recording and, if measured from the frames, where the mouth closes), over the same room sound. Inside the stretches only:
#   mode "fill":   the stretch is removed and the hole filled with the quiet background from right next to it
#                  (the quietest 0.4 s within 3 s on either side, or the place you chose), played forward and back so
#                  the joins are continuous;
#   mode "speech": over music or noise, only the speech frequencies are lowered (150–4000 Hz by default), the rest stays;
#   then the recording (trimmed, sped up at most 10% with the pitch unchanged) is laid in at its place, to a hundredth of a second, as loud as the original speech
#   (speech-band level of the loudest moments, measured on both), plus your adjustment, with a little room echo if
#   you ask for it. Edges inside the stretch are 10 ms fades. Every sample outside the stretch is checked to be the
#   original's, exactly, before the WAV is written. A picture shows before / after around the stretch.
# job "verify": after the clip is muxed (picture copied, sound encoded), how far the encoded sound outside the stretch
#   is from the original (the encoder's own loss), and the level inside.
import sys, json, subprocess, wave
sys.path.insert(0, sys.argv[1])
import numpy as np

J = json.load(open(sys.argv[2]))
EDGE = 0.010


def fail(msg):
    print(json.dumps({"error": msg})); sys.exit(1)


def probe_audio(p):
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=sample_rate,channels,codec_name",
                          "-of", "json", p], capture_output=True, text=True).stdout
    s = (json.loads(out).get("streams") or [None])[0]
    if not s: fail(f"{p} has no sound")
    return int(s["sample_rate"]), int(s["channels"]), s.get("codec_name")


def decode(p, sr, ch):
    b = subprocess.run(["ffmpeg", "-v", "error", "-i", p, "-map", "0:a:0", "-ac", str(ch), "-ar", str(sr), "-f", "f32le", "-"], capture_output=True)
    if b.returncode: fail(f"can't read the sound of {p}: {b.stderr.decode()[-300:]}")
    return np.frombuffer(b.stdout, np.float32).reshape(-1, ch).astype(np.float64)


def band_gain(n, sr, lo, hi, gain):
    """Gain per FFT bin: `gain` inside [lo, hi], 1 outside, with a third-of-an-octave slope at each side."""
    f = np.fft.rfftfreq(n, 1 / sr)
    g = np.ones_like(f)
    lf = np.log2(np.maximum(f, 1))
    w = 1 / 3
    inside = np.clip(np.minimum((lf - np.log2(lo)) / w + 0.5, (np.log2(hi) - lf) / w + 0.5), 0, 1)
    return 1 - (1 - gain) * inside


def filt(x, sr, lo, hi, gain):
    n = len(x)
    X = np.fft.rfft(x, axis=0)
    return np.fft.irfft(X * band_gain(n, sr, lo, hi, gain)[:, None], n, axis=0)


def speech_level(x, sr):
    """Active speech level (dBFS): the speech band (150–4000 Hz), 50 ms frames, the mean power of frames within 20 dB of the loudest."""
    if len(x) < sr * 0.05: return None
    b = filt(x.mean(axis=1, keepdims=True), sr, 150, 4000, 0.0)  # keeps only what's outside the band…
    b = x.mean(axis=1, keepdims=True) - b                         # …so this is the band itself
    fr = int(sr * 0.05)
    p = np.array([np.mean(b[i:i + fr] ** 2) for i in range(0, len(b) - fr + 1, fr)])
    if not len(p) or p.max() <= 1e-12: return None
    top = p[p >= p.max() / 100]
    return float(10 * np.log10(top.mean()))


def rms_db(x):
    return float(10 * np.log10(np.mean(x ** 2) + 1e-20))


def ramp(n):
    return np.sin(np.linspace(0, np.pi / 2, n)) ** 2 if n > 0 else np.zeros(0)


def room_tone(orig, sr, a, b, at, spans=None):
    """The quiet background next to the stretch: a 0.4 s window (yours, or the quietest within 3 s each side).
    Yours may sit between two stretches (e.g. a pause between two lines of the same shot), as long as it touches none."""
    L = int(sr * 0.4)
    if at is not None:
        s = int(round(at * sr))
        if s < 0 or s + L > len(orig) or any(s < y and s + L > x for x, y in (spans or [(a, b)])): fail("The background you chose must be 0.4 s outside every stretch, inside the clip.")
        return s, "your choice"
    best = None
    step = int(sr * 0.05)
    for lo, hi in ((max(0, a - 3 * sr), a - L), (b, min(len(orig) - L, b + 3 * sr))):
        for s in range(int(lo), int(hi) + 1, step):
            r = rms_db(orig[s:s + L])
            if best is None or r < best[0]: best = (r, s)
    if best is None: fail("There is no 0.4 s of sound next to the stretch to take the background from.")
    return best[1], "the quietest 0.4 s next to the stretch"


def pingpong(tone, n):
    out, fwd = [], True
    while sum(len(t) for t in out) < n:
        out.append(tone if fwd else tone[::-1]); fwd = not fwd
    return np.concatenate(out)[:n]


def room_echo(x, sr, wet_db, decay_s, seed=7):
    """A little room: decaying noise (RT60 = decay_s) convolved with the recording, `wet_db` below it."""
    n = int(sr * decay_s * 1.2)
    rng = np.random.default_rng(seed)
    t = np.arange(n) / sr
    ir = rng.standard_normal(n) * np.exp(-6.91 * t / decay_s)
    ir[: int(sr * 0.004)] = 0  # first reflections a few ms after the voice
    ir /= np.sqrt(np.sum(ir ** 2)) + 1e-12
    m = len(x) + n - 1
    N = 1 << int(np.ceil(np.log2(m)))
    wet = np.fft.irfft(np.fft.rfft(x, N, axis=0) * np.fft.rfft(ir, N)[:, None], N, axis=0)[:m]
    wet *= 10 ** (wet_db / 20) * np.sqrt(np.mean(x ** 2) / (np.mean(wet[: len(x)] ** 2) + 1e-20))
    out = wet.copy(); out[: len(x)] += x
    return out


def write_wav(p, x, sr):
    y = np.clip(np.round(x * 32767), -32768, 32767).astype("<i2")
    with wave.open(p, "wb") as w:
        w.setnchannels(x.shape[1]); w.setsampwidth(2); w.setframerate(sr); w.writeframes(y.tobytes())


def sheet(path, sr, orig, out, spans, rec_spans, report):
    from PIL import Image, ImageDraw
    asc = lambda t: t.replace("–", "-").replace("—", "-")
    pad = int(sr * 1.0)
    a, b = min(x[0] for x in spans), max(x[1] for x in spans)
    s, e = max(0, a - pad), min(len(orig), b + pad)
    W, H = 1400, 150
    im = Image.new("RGB", (W, 3 * H + 60), (250, 250, 250)); d = ImageDraw.Draw(im)
    X = lambda i: (i - s) / max(1, e - s) * W
    rows = [("before", orig), ("after", out), ("difference (what changed)", out - orig)]
    names = ", ".join(f"{x0 / sr:.2f}-{x1 / sr:.2f}" for x0, x1 in spans)
    for k, (name, x) in enumerate(rows):
        y0 = k * (H + 20) + 18
        for x0, x1 in spans: d.rectangle([X(x0), y0, X(x1), y0 + H], fill=(255, 236, 214))
        if k == 1:
            for r0, r1 in rec_spans: d.rectangle([X(r0), y0 + H - 6, X(r1), y0 + H], fill=(60, 140, 90))
        d.text((4, y0 - 15), asc(f"{name}  ·  {s / sr:.2f}–{e / sr:.2f} s  ·  {'stretches' if len(spans) > 1 else 'stretch'} {names} s (shaded)"), fill=(40, 40, 40))
        m = np.abs(x[s:e]).max(axis=1)
        per = max(1, len(m) // W)
        for px in range(min(W, len(m) // per)):
            v = float(m[px * per:(px + 1) * per].max())
            d.line([(px, y0 + H / 2 - v * H / 2), (px, y0 + H / 2 + v * H / 2)], fill=(60, 90, 140) if k < 2 else (180, 60, 40))
    d.text((4, 3 * H + 62 - 14), asc(report), fill=(40, 40, 40))
    im.save(path)


def decode_rec(R, sr, ch):
    """The recording as trimmed, then sped up by R["tempo"] (1.00–1.10) with rubberband: pitch and formants unchanged."""
    tempo = float(R.get("tempo") or 1.0)
    if not (1.0 <= tempo <= 1.1001): fail("The speed-up is at most 10% (tempo 1.00–1.10).")
    chain = [f"atrim=start={float(R.get('from') or 0):.4f}" + (f":end={float(R['to']):.4f}" if R.get("to") is not None else ""), "asetpts=PTS-STARTPTS"]
    if tempo > 1.0: chain.append(f"rubberband=tempo={tempo:.4f}:formant=preserved:pitchq=quality:window=short")
    b = subprocess.run(["ffmpeg", "-v", "error", "-i", R["path"], "-map", "0:a:0", "-af", ",".join(chain), "-ac", str(ch), "-ar", str(sr), "-f", "f32le", "-"], capture_output=True)
    if b.returncode: fail(f"can't read the recording {R['path']}: {b.stderr.decode()[-300:]}")
    return np.frombuffer(b.stdout, np.float32).reshape(-1, ch).astype(np.float64), tempo


if J["job"] == "fix":
    # one or several lines, each in its own stretch with its own recording, over the same room sound
    sr, ch, codec = probe_audio(J["src"])
    orig = decode(J["src"], sr, ch)
    lines = J.get("lines") or [{"from": J["from"], "to": J["to"], "rec": J.get("rec")}]
    lines = sorted(lines, key=lambda L: L["from"])
    spans = []
    for L in lines:
        a, b = int(round(L["from"] * sr)), int(round(L["to"] * sr))
        if not (0 <= a < b <= len(orig)): fail(f"A stretch must lie inside the sound (0–{len(orig) / sr:.2f} s).")
        if spans and a < spans[-1][1]: fail(f"The stretches {spans[-1][0] / sr:.2f}–{spans[-1][1] / sr:.2f} s and {L['from']:.2f}–{L['to']:.2f} s overlap.")
        spans.append((a, b))
    A, B = spans[0][0], spans[-1][1]
    e = int(sr * EDGE)
    out = orig.copy()
    rep = {"sample_rate": sr, "channels": ch, "codec_in": codec, "from": round(A / sr, 3), "to": round(B / sr, 3), "mode": J["mode"], "lines": []}
    if J["mode"] == "fill":  # the same room sound for every line: one 0.4 s of quiet background outside all the stretches
        s0, why = room_tone(orig, sr, A, B, J.get("fill_at"), spans)
        tone = orig[s0:s0 + int(sr * 0.4)]
        rep["fill"] = {"from": round(s0 / sr, 3), "to": round((s0 + len(tone)) / sr, 3), "why": why, "level_db": round(rms_db(tone), 1)}
    else:
        lo, hi, g_db = float(J.get("lo", 150)), float(J.get("hi", 4000)), float(J.get("duck_db", -24))
        rep["speech_lowered"] = {"lo_hz": lo, "hi_hz": hi, "by_db": g_db}
    rec_spans = []
    for L, (a, b) in zip(lines, spans):
        lr = {"from": L["from"], "to": L["to"], "original_speech_db": speech_level(orig[a:b], sr)}
        r = ramp(e)[:, None]
        if J["mode"] == "fill":
            seg = pingpong(tone, b - a)
            seg[:e] = orig[a:a + e] * (1 - r) + seg[:e] * r
            seg[-e:] = seg[-e:] * (1 - r) + orig[b - e:b] * r
            out[a:b] = seg
        else:
            P = int(sr * 0.05)
            q0, q1 = max(0, a - P), min(len(orig), b + P)
            low = filt(orig[q0:q1], sr, lo, hi, 10 ** (g_db / 20))[a - q0:b - q0]
            low[:e] = orig[a:a + e] * (1 - r) + low[:e] * r
            low[-e:] = low[-e:] * (1 - r) + orig[b - e:b] * r
            out[a:b] = low
        R = L.get("rec")
        if R:
            rx, tempo = decode_rec(R, sr, ch)
            if len(rx) < sr * 0.1: fail("A recording (as trimmed) is shorter than 0.1 s.")
            rr = ramp(e)[:, None]; rx[:e] *= rr; rx[-e:] *= rr[::-1]
            dry_len = len(rx)
            rec_db = speech_level(rx, sr)
            target = lr["original_speech_db"]
            match = (target - rec_db) if (target is not None and rec_db is not None) else 0.0
            gain = match + float(R.get("adjust_db") or 0)
            rx = rx * 10 ** (gain / 20)
            if R.get("room_db") is not None: rx = room_echo(rx, sr, float(R["room_db"]), float(R.get("room_s") or 0.35))
            p = int(round(R["at"] * sr))
            if p < a or p + dry_len > b + 1:
                fail(f"The recording ({dry_len / sr:.2f} s{f', sped up {round((tempo - 1) * 100, 1):g}%' if tempo > 1 else ''}) placed at {R['at']:.2f} s ends at {(p + dry_len) / sr:.2f} s; it must lie inside the stretch {L['from']:.2f}–{L['to']:.2f} s. Trim it, move it, speed it up (at most 10%), or widen the stretch.")
            tail = rx[: b - p].copy()  # an echo tail is cut at the end of the stretch, with a fade
            if len(rx) > b - p and len(tail) > e: tail[-e:] *= ramp(e)[::-1][:, None]
            out[p:p + len(tail)] += tail
            rec_spans.append((p, p + dry_len))
            end = (p + dry_len) / sr
            lr["recording"] = {"at": R["at"], "seconds": round(dry_len / sr, 3), "ends_at": round(end, 3), "tempo": tempo, "sped_up_percent": round((tempo - 1) * 100, 1),
                               "pitch_unchanged": True, "speech_db": None if rec_db is None else round(rec_db, 1),
                               "matched_by_db": round(match, 1), "adjust_db": float(R.get("adjust_db") or 0), "gain_db": round(gain, 1),
                               "room": None if R.get("room_db") is None else {"wet_db": float(R["room_db"]), "decay_s": float(R.get("room_s") or 0.35)},
                               "level_after_db": speech_level(out[p:p + dry_len], sr)}
            if lr["recording"]["level_after_db"] is not None: lr["recording"]["level_after_db"] = round(lr["recording"]["level_after_db"], 1)
            if L.get("mouth_closes") is not None:  # measured from the frames: how far the reading runs past (or short of) the mouth
                lr["recording"]["mouth_closes"] = float(L["mouth_closes"]); lr["recording"]["past_mouth_s"] = round(end - float(L["mouth_closes"]), 3)
        if lr["original_speech_db"] is not None: lr["original_speech_db"] = round(lr["original_speech_db"], 1)
        rep["lines"].append(lr)
    peak = max(float(np.abs(out[a:b]).max()) for a, b in spans)
    if peak > 1.0: fail(f"Inside a stretch the sound would clip ({20 * np.log10(peak):+.1f} dBFS). Lower the recording.")
    inside = np.zeros(len(orig), bool)
    for a, b in spans: inside[a:b] = True
    same_outside = bool(np.array_equal(out[~inside], orig[~inside]))
    if not same_outside: fail("Something outside the stretches changed; nothing was kept.")
    rep.update({"peak_in_stretch_db": round(20 * np.log10(peak + 1e-12), 1), "outside_unchanged_before_encoding": same_outside, "seconds": round(len(orig) / sr, 3)})
    # one line: the report keeps its old shape too
    if len(lines) == 1:
        rep["original_speech_db"] = rep["lines"][0]["original_speech_db"]
        if "recording" in rep["lines"][0]: rep["recording"] = rep["lines"][0]["recording"]
    write_wav(J["out_wav"], out, sr)
    q = lambda x: np.clip(np.round(x * 32767), -32768, 32767)
    rep["outside_same_16bit"] = bool(np.array_equal(q(out[~inside]), q(orig[~inside])))
    txt = f"{J['mode']}: " + (f"background from {rep['fill']['from']}–{rep['fill']['to']} s ({rep['fill']['why']})" if J["mode"] == "fill" else f"speech band {rep['speech_lowered']['lo_hz']:.0f}–{rep['speech_lowered']['hi_hz']:.0f} Hz lowered {rep['speech_lowered']['by_db']} dB")
    for n, lr in enumerate(rep["lines"], 1):
        rc = lr.get("recording")
        if rc: txt += f"  ·  {n}: at {rc['at']:.2f} s, {rc['gain_db']:+.1f} dB" + (f", +{rc['sped_up_percent']:g}% speed" if rc["tempo"] > 1 else "")
    sheet(J["sheet"], sr, orig, out, spans, rec_spans, txt)
    print(json.dumps(rep))

elif J["job"] == "verify":
    sr, ch, _ = probe_audio(J["src"])
    a0 = decode(J["src"], sr, ch); a1 = decode(J["out"], sr, ch)
    stretches = J.get("stretches") or [[J["from"], J["to"]]]
    cuts = sorted((int(round(x * sr)), int(round(y * sr))) for x, y in stretches)
    n = min(len(a0), len(a1))
    outside, prev = [], 0
    for x, y in cuts: outside.append((prev, x)); prev = y
    outside.append((prev, n))
    # the encoder may shift by a few samples: try every shift up to ±2048 on both parts outside the stretch at once;
    # a periodic sound matches at many shifts, so among the near-best the smallest shift wins
    m0, m1 = a0.mean(axis=1), a1.mean(axis=1)
    segs = [(max(2048, s_), min(n - 2048, e_)) for s_, e_ in outside]
    segs = [(s_, e_) for s_, e_ in segs if e_ - s_ > sr * 0.02]
    def score(lag):
        num = den1 = den2 = 0.0
        for s_, e_ in segs:
            x, y = m0[s_:e_], m1[s_ + lag:e_ + lag]
            num += float(np.dot(x, y)); den1 += float(np.dot(x, x)); den2 += float(np.dot(y, y))
        return num / (np.sqrt(den1 * den2) + 1e-20)
    sc = {lag: score(lag) for lag in range(-2048, 2049)} if segs else {0: 1.0}
    top = max(sc.values())
    lag = min((l for l, v in sc.items() if v >= top - 1e-4), key=abs)
    sh = lambda arr, s, e: arr[max(0, s + lag):max(0, e + lag)]
    parts = []
    for s, e in [(s_, min(e_, n - max(0, lag))) for s_, e_ in outside]:
        if e - s > sr * 0.05:
            o, w = a0[s:e], sh(a1, s, e)
            m = min(len(o), len(w))
            parts.append((rms_db(o[:m]), rms_db(o[:m] - w[:m])))
    worst = max((d - s for s, d in parts), default=None)
    print(json.dumps({"shift_samples": lag, "outside": [{"sound_db": round(s, 1), "difference_db": round(d, 1)} for s, d in parts],
                      "difference_below_sound_db": None if worst is None else round(-worst, 1), "seconds_in": round(len(a0) / sr, 3), "seconds_out": round(len(a1) / sr, 3)}))
