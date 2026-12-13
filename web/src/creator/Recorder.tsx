// Her voice recording, in the browser (C1.12): a Romanian text to read aloud, a visible timer up to 2:00 (it stops by
// itself there; at least 0:10), a live level, play back, record again, and upload. Or a file she already has (UploadVoice). MediaRecorder: audio/mp4 on iPhone (Safari 14.3+),
// audio/webm elsewhere; the server keeps it as mp3.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowCounterClockwise, Check, Microphone, Pause, Play, Stop, X } from "@phosphor-icons/react";
import { capiUpload, type Setup } from "./capi";
import { useT } from "../i18n";
import { Spinner } from "../components/Spinner";
import { READ_TEXT_RO } from "./readText";

// ElevenLabs' instant clone takes at least 10 seconds; 1–2 minutes is what they recommend, past 3 minutes adds little
// (the server keeps the first 3 minutes). So 2:00 is asked for, and 0:10 is the least that's taken.
export const TARGET_S = 120, MIN_S = 10, GOOD_S = 60, KEEP_S = 180;
const MIMES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"];
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Bars from levels (0–1), at most n of them. */
export function Bars({ levels, n = 40, color = "currentColor", played = -1 }: { levels: number[]; n?: number; color?: string; played?: number }) {
  const bars = levels.length ? Array.from({ length: n }, (_, i) => { const a = Math.floor(i * levels.length / n), b = Math.max(a + 1, Math.floor((i + 1) * levels.length / n)); return Math.max(...levels.slice(a, b)); }) : Array(n).fill(0.08);
  return (
    <span className="flex h-8 flex-1 items-center gap-[3px]" aria-hidden="true">
      {bars.map((v, i) => <span key={i} className="w-[3px] flex-none rounded-full" style={{ height: `${Math.max(12, Math.min(100, v * 160))}%`, background: color, opacity: played >= 0 && i / n > played ? 0.3 : 1 }} />)}
    </span>
  );
}

type Phase = "idle" | "asking" | "recording" | "recorded" | "uploading" | "error";
export function Recorder({ open, onClose, onDone, onUpload, path = "/setup/voice" }: { open: boolean; onClose: () => void; onDone: (s: Setup) => void; onUpload?: () => void; path?: string }) {
  const { t, te } = useT();
  const [phase, setPhase] = useState<Phase>("idle"), [secs, setSecs] = useState(0), [levels, setLevels] = useState<number[]>([]);
  const [err, setErr] = useState<string | null>(null), [blob, setBlob] = useState<Blob | null>(null), [prog, setProg] = useState(0), [playing, setPlaying] = useState(false), [played, setPlayed] = useState(0);
  const rec = useRef<MediaRecorder | null>(null), stream = useRef<MediaStream | null>(null), ctx = useRef<AudioContext | null>(null), timer = useRef<number | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null), url = useRef<string | null>(null), started = useRef(0), lv = useRef<number[]>([]);

  const cleanup = () => {
    if (timer.current) cancelAnimationFrame(timer.current);
    stream.current?.getTracks().forEach((x) => x.stop()); stream.current = null;
    ctx.current?.close().catch(() => {}); ctx.current = null;
  };
  useEffect(() => () => { cleanup(); if (url.current) URL.revokeObjectURL(url.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!open) { stopPlay(); if (rec.current?.state === "recording") rec.current.stop(); cleanup(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const stopPlay = () => { audio.current?.pause(); setPlaying(false); };
  const start = async () => {
    setErr(null); stopPlay();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") { setErr(t("c.rec.noMic")); setPhase("error"); return; }
    setPhase("asking");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
      stream.current = s;
      const mime = MIMES.find((m) => MediaRecorder.isTypeSupported?.(m));
      const r = new MediaRecorder(s, mime ? { mimeType: mime, audioBitsPerSecond: 128000 } : undefined);
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      r.onstop = () => {
        const b = new Blob(chunks, { type: (r.mimeType || mime || "audio/mp4").split(";")[0] });
        cleanup(); setBlob(b);
        if (url.current) URL.revokeObjectURL(url.current);
        url.current = URL.createObjectURL(b);
        setPhase("recorded");
      };
      // a live level from the microphone, kept for the bars
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = new AC(); ctx.current = ac;
      const an = ac.createAnalyser(); an.fftSize = 512; ac.createMediaStreamSource(s).connect(an);
      const buf = new Uint8Array(an.fftSize);
      lv.current = []; setLevels([]); setSecs(0); setBlob(null);
      started.current = performance.now();
      r.start(1000); rec.current = r; setPhase("recording");
      let last = 0;
      const tick = () => {
        const el = (performance.now() - started.current) / 1000;
        an.getByteTimeDomainData(buf);
        let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128) / 128);
        if (el - last > 0.1) { lv.current.push(peak); last = el; setLevels(lv.current.slice(-60)); }
        setSecs(el);
        if (el >= TARGET_S) { r.stop(); return; }
        timer.current = requestAnimationFrame(tick);
      };
      timer.current = requestAnimationFrame(tick);
    } catch (e) {
      cleanup();
      setErr((e as Error)?.name === "NotAllowedError" ? t("c.rec.denied") : t("c.rec.noMic")); setPhase("error");
    }
  };
  const stop = () => { if (rec.current?.state === "recording") { lv.current = lv.current.slice(); setLevels(lv.current); rec.current.stop(); } };
  const play = () => {
    if (!url.current) return;
    if (playing) { stopPlay(); return; }
    if (!audio.current) { audio.current = new Audio(); audio.current.onended = () => { setPlaying(false); setPlayed(0); }; audio.current.ontimeupdate = () => { const a = audio.current!; setPlayed(a.duration && isFinite(a.duration) ? a.currentTime / a.duration : a.currentTime / Math.max(1, secs)); }; }
    if (audio.current.src !== url.current) audio.current.src = url.current;
    audio.current.play().then(() => setPlaying(true)).catch(() => {});
  };
  const upload = async () => {
    if (!blob) return;
    stopPlay(); setPhase("uploading"); setProg(0);
    try { const s = await capiUpload<Setup>(path, blob, setProg); onDone(s); setPhase("idle"); setBlob(null); onClose(); }
    catch (e) { setErr(te(e)); setPhase("recorded"); }
  };
  if (!open) return null;
  const left = Math.max(0, MIN_S - secs);
  return createPortal(
    <div className="nd c-app fixed inset-0 z-50 flex flex-col bg-bg" role="dialog" aria-modal="true" aria-label={t("c.rec.title")}>
      <div className="c-pad flex items-start justify-between gap-3" style={{ paddingTop: "calc(env(safe-area-inset-top) + 20px)" }}>
        <div className="flex flex-col gap-1">
          <h2 className="display-s m-0">{t("c.rec.title")}</h2>
          <p className="body-s m-0 text-ink-muted">{t("c.rec.how")}</p>
        </div>
        <button className="nd-btn nd-btn--ghost nd-btn--icon h-10 w-10 flex-none" aria-label={t("c.close")} onClick={() => { stop(); onClose(); }}><X /></button>
      </div>
      <div className="c-pad mt-3 min-h-0 flex-1 overflow-y-auto pb-4">
        <div className="nd-card flex flex-col gap-3 p-5" lang="ro">
          {READ_TEXT_RO.map((p, i) => <p key={i} className="body-l m-0">{p}</p>)}
        </div>
      </div>
      <div className="c-bottom flex flex-col gap-3 border-t border-line bg-bg">
        <div className="flex items-center gap-3">
          <span className={`font-mono text-[22px] font-bold tabular-nums ${phase === "recording" ? "text-expired" : ""}`} aria-live="off">{clock(phase === "recorded" || phase === "uploading" ? secs : secs)}</span>
          <span className="caption text-ink-muted">/ {clock(TARGET_S)}</span>
          <Bars levels={phase === "recording" ? levels : lv.current} n={32} color={phase === "recording" ? "var(--expired)" : "var(--ink)"} played={playing ? played : -1} />
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-surface-sunk"><div className="h-full rounded-full" style={{ width: `${Math.min(100, secs / TARGET_S * 100)}%`, background: phase === "recording" ? "var(--expired)" : "var(--accent)" }} /></div>
        {err && <p className="body-s m-0 font-semibold text-expired" role="alert">{err}</p>}
        {(phase === "idle" || phase === "error" || phase === "asking") && <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={start} disabled={phase === "asking"}>{phase === "asking" ? <Spinner /> : <Microphone weight="fill" />}{t("c.rec.start")}</button>}
        {(phase === "idle" || phase === "error") && onUpload && <button type="button" className="caption cursor-pointer border-0 bg-transparent p-0 text-center font-semibold text-ink underline" onClick={() => { onClose(); onUpload(); }}>{t("c.up.instead")}</button>}
        {phase === "recording" && <>
          <p className="caption m-0 text-center text-ink-muted">{left > 0 ? t("c.rec.keepGoing", { s: clock(left) }) : secs < GOOD_S ? t("c.rec.better") : t("c.rec.enough")}</p>
          <button className="nd-btn nd-btn--block c-btn" style={{ background: "var(--ink)", color: "var(--ink-inverse)" }} onClick={stop} disabled={left > 0}><Stop weight="fill" />{t("c.rec.stop")}</button>
        </>}
        {(phase === "recorded" || phase === "uploading") && <>
          <div className="flex gap-3">
            <button className="nd-btn nd-btn--outline c-btn flex-1" onClick={play} disabled={phase === "uploading"}>{playing ? <Pause weight="fill" /> : <Play weight="fill" />}{t(playing ? "c.rec.pause" : "c.rec.listen")}</button>
            <button className="nd-btn nd-btn--outline c-btn flex-1" onClick={start} disabled={phase === "uploading"}><ArrowCounterClockwise />{t("c.rec.again")}</button>
          </div>
          <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={upload} disabled={phase === "uploading" || secs < MIN_S}>{phase === "uploading" ? <><Spinner />{t("c.rec.uploading", { p: Math.round(prog * 100) })}</> : <><Check weight="bold" />{t("c.rec.use")}</>}</button>
        </>}
      </div>
    </div>,
    document.body,
  );
}
