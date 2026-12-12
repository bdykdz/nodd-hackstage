# Replacing a badly spoken line in a clip's sound, keeping all the other sound.
#   python3 -I server/line.py <python path> job.json   → prints a JSON report
# job "fix":    the clip's sound is decoded once (its own rate and channels). Inside the stretch [from, to] only:
#   mode "fill":   the stretch is removed and the hole filled with the quiet background from right next to it
#                  (the quietest 0.4 s within 3 s on either side, or the place you chose), played forward and back so
#                  the joins are continuous;
#   mode "speech": over music or noise, only the speech frequencies are lowered (150–4000 Hz by default), the rest stays;
#   then the recording (trimmed) is laid in at its place, to a tenth of a second, as loud as the original speech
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


def room_tone(orig, sr, a, b, at):
    """The quiet background next to the stretch: a 0.4 s window (yours, or the quietest within 3 s each side)."""
    L = int(sr * 0.4)
    if at is not None:
        s = int(round(at * sr))
        if s < 0 or s + L > len(orig) or (s < b and s + L > a): fail("The background you chose must be 0.4 s outside the stretch, inside the clip.")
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


def sheet(path, sr, orig, out, a, b, rec_span, report):
    from PIL import Image, ImageDraw
    asc = lambda t: t.replace("–", "-").replace("—", "-")
    pad = int(sr * 1.0)
    s, e = max(0, a - pad), min(len(orig), b + pad)
    W, H = 1400, 150
    im = Image.new("RGB", (W, 3 * H + 60), (250, 250, 250)); d = ImageDraw.Draw(im)
    X = lambda i: (i - s) / max(1, e - s) * W
    rows = [("before", orig), ("after", out), ("difference (what changed)", out - orig)]
    for k, (name, x) in enumerate(rows):
        y0 = k * (H + 20) + 18
        d.rectangle([X(a), y0, X(b), y0 + H], fill=(255, 236, 214))
        if rec_span and k == 1: d.rectangle([X(rec_span[0]), y0 + H - 6, X(rec_span[1]), y0 + H], fill=(60, 140, 90))
        d.text((4, y0 - 15), asc(f"{name}  ·  {s / sr:.2f}–{e / sr:.2f} s  ·  stretch {a / sr:.2f}–{b / sr:.2f} s (shaded)"), fill=(40, 40, 40))
        m = np.abs(x[s:e]).max(axis=1)
        per = max(1, len(m) // W)
        for px in range(min(W, len(m) // per)):
            v = float(m[px * per:(px + 1) * per].max())
            d.line([(px, y0 + H / 2 - v * H / 2), (px, y0 + H / 2 + v * H / 2)], fill=(60, 90, 140) if k < 2 else (180, 60, 40))
    d.text((4, 3 * H + 62 - 14), asc(report), fill=(40, 40, 40))
    im.save(path)


if J["job"] == "fix":
    sr, ch, codec = probe_audio(J["src"])
    orig = decode(J["src"], sr, ch)
    a, b = int(round(J["from"] * sr)), int(round(J["to"] * sr))
    if not (0 <= a < b <= len(orig)): fail(f"The stretch must lie inside the sound (0–{len(orig) / sr:.2f} s).")
    e = int(sr * EDGE)
    out = orig.copy()
    rep = {"sample_rate": sr, "channels": ch, "codec_in": codec, "from": J["from"], "to": J["to"], "mode": J["mode"],
           "original_speech_db": speech_level(orig[a:b], sr)}
    if J["mode"] == "fill":
        s, why = room_tone(orig, sr, a, b, J.get("fill_at"))
        tone = orig[s:s + int(sr * 0.4)]
        fill = pingpong(tone, b - a)
        seg = fill.copy()
        r = ramp(e)[:, None]
        seg[:e] = orig[a:a + e] * (1 - r) + fill[:e] * r
        seg[-e:] = fill[-e:] * (1 - r) + orig[b - e:b] * r
        out[a:b] = seg
        rep["fill"] = {"from": round(s / sr, 3), "to": round((s + len(tone)) / sr, 3), "why": why, "level_db": round(rms_db(tone), 1)}
    else:
        lo, hi, g_db = float(J.get("lo", 150)), float(J.get("hi", 4000)), float(J.get("duck_db", -24))
        P = int(sr * 0.05)
        s0, s1 = max(0, a - P), min(len(orig), b + P)
        low = filt(orig[s0:s1], sr, lo, hi, 10 ** (g_db / 20))[a - s0:b - s0]
        r = ramp(e)[:, None]
        low[:e] = orig[a:a + e] * (1 - r) + low[:e] * r
        low[-e:] = low[-e:] * (1 - r) + orig[b - e:b] * r
        out[a:b] = low
        rep["speech_lowered"] = {"lo_hz": lo, "hi_hz": hi, "by_db": g_db}
    rec_span = None
    R = J.get("rec")
    if R:
        rx = decode(R["path"], sr, ch)
        r0, r1 = int(round((R.get("from") or 0) * sr)), int(round(R["to"] * sr)) if R.get("to") is not None else len(rx)
        rx = rx[max(0, r0):min(len(rx), r1)]
        if len(rx) < sr * 0.1: fail("The recording (as trimmed) is shorter than 0.1 s.")
        rr = ramp(e)[:, None]; rx[:e] *= rr; rx[-e:] *= rr[::-1]
        rec_db = speech_level(rx, sr)
        target = rep["original_speech_db"]
        match = (target - rec_db) if (target is not None and rec_db is not None) else 0.0
        gain = match + float(R.get("adjust_db") or 0)
        rx = rx * 10 ** (gain / 20)
        if R.get("room_db") is not None: rx = room_echo(rx, sr, float(R["room_db"]), float(R.get("room_s") or 0.35))
        p = int(round(R["at"] * sr))
        dry_end = p + int(round((min(len(decode(R["path"], sr, ch)), r1) - max(0, r0))))
        if p < a or dry_end > b + 1:
            fail(f"The recording ({(dry_end - p) / sr:.2f} s) placed at {R['at']:.1f} s ends at {dry_end / sr:.2f} s; it must lie inside the stretch {J['from']:.2f}–{J['to']:.2f} s. Trim it, move it, or widen the stretch.")
        tail = rx[: b - p].copy()  # an echo tail is cut at the end of the stretch, with a fade
        if len(rx) > b - p and len(tail) > e: tail[-e:] *= ramp(e)[::-1][:, None]
        out[p:p + len(tail)] += tail
        rec_span = (p, dry_end)
        rep["recording"] = {"at": R["at"], "seconds": round((dry_end - p) / sr, 3), "speech_db": None if rec_db is None else round(rec_db, 1),
                            "matched_by_db": round(match, 1), "adjust_db": float(R.get("adjust_db") or 0), "gain_db": round(gain, 1),
                            "room": None if R.get("room_db") is None else {"wet_db": float(R["room_db"]), "decay_s": float(R.get("room_s") or 0.35)},
                            "level_after_db": speech_level(out[p:dry_end], sr)}
    peak = float(np.abs(out[a:b]).max())
    if peak > 1.0: fail(f"Inside the stretch the sound would clip ({20 * np.log10(peak):+.1f} dBFS). Lower the recording.")
    same_outside = bool(np.array_equal(out[:a], orig[:a]) and np.array_equal(out[b:], orig[b:]))
    if not same_outside: fail("Something outside the stretch changed; nothing was kept.")
    rep.update({"peak_in_stretch_db": round(20 * np.log10(peak + 1e-12), 1), "outside_unchanged_before_encoding": same_outside,
                "seconds": round(len(orig) / sr, 3)})
    if rep["original_speech_db"] is not None: rep["original_speech_db"] = round(rep["original_speech_db"], 1)
    if rep.get("recording") and rep["recording"]["level_after_db"] is not None: rep["recording"]["level_after_db"] = round(rep["recording"]["level_after_db"], 1)
    write_wav(J["out_wav"], out, sr)
    # the WAV is 16-bit: outside the stretch it must still be the original's samples (the original decodes to 16-bit-exact values for AAC/PCM at this depth only approximately, so compare after the same rounding)
    q = lambda x: np.clip(np.round(x * 32767), -32768, 32767)
    rep["outside_same_16bit"] = bool(np.array_equal(q(out[:a]), q(orig[:a])) and np.array_equal(q(out[b:]), q(orig[b:])))
    txt = f"{J['mode']}: " + (f"background from {rep['fill']['from']}–{rep['fill']['to']} s ({rep['fill']['why']})" if J["mode"] == "fill" else f"speech band {rep['speech_lowered']['lo_hz']:.0f}–{rep['speech_lowered']['hi_hz']:.0f} Hz lowered {rep['speech_lowered']['by_db']} dB")
    if rep.get("recording"): txt += f"  ·  recording at {R['at']:.1f} s, {rep['recording']['gain_db']:+.1f} dB (matched {rep['recording']['matched_by_db']:+.1f}, yours {rep['recording']['adjust_db']:+.1f})"
    sheet(J["sheet"], sr, orig, out, a, b, rec_span, txt)
    print(json.dumps(rep))

elif J["job"] == "verify":
    sr, ch, _ = probe_audio(J["src"])
    a0 = decode(J["src"], sr, ch); a1 = decode(J["out"], sr, ch)
    a, b = int(round(J["from"] * sr)), int(round(J["to"] * sr))
    n = min(len(a0), len(a1))
    # the encoder may shift by a few samples: try every shift up to ±2048 on both parts outside the stretch at once;
    # a periodic sound matches at many shifts, so among the near-best the smallest shift wins
    m0, m1 = a0.mean(axis=1), a1.mean(axis=1)
    segs = [(s_, e_) for s_, e_ in ((2048, a), (b, n - 2048)) if e_ - s_ > sr * 0.02]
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
    for s, e in ((0, a), (b, n - max(0, lag))):
        if e - s > sr * 0.05:
            o, w = a0[s:e], sh(a1, s, e)
            m = min(len(o), len(w))
            parts.append((rms_db(o[:m]), rms_db(o[:m] - w[:m])))
    worst = max((d - s for s, d in parts), default=None)
    print(json.dumps({"shift_samples": lag, "outside": [{"sound_db": round(s, 1), "difference_db": round(d, 1)} for s, d in parts],
                      "difference_below_sound_db": None if worst is None else round(-worst, 1), "seconds_in": round(len(a0) / sr, 3), "seconds_out": round(len(a1) / sr, 3)}))
