// Her voice from a file she already has (C1.12, "I already have a recording"): a voice memo, an audio file, or a video with
// her speaking (the sound is taken out on the server). Listened to here before it's used; the same checks as a recording
// made in the app (at least 10 seconds, not silent), and past 3 minutes only the first 3 minutes are kept (she's told).
import { useEffect, useRef, useState } from "react";
import { Check, FileAudio, FileVideo, Pause, Play, Swap } from "@phosphor-icons/react";
import { capiUpload, type Setup } from "./capi";
import { useT } from "../i18n";
import { Spinner } from "../components/Spinner";
import { Sheet } from "./bits";
import { clock, KEEP_S, MIN_S } from "./Recorder";

export const VOICE_ACCEPT = "audio/*,video/*,.m4a,.mp3,.wav,.aac,.ogg,.oga,.opus,.webm,.mp4,.mov,.caf";
const MAX_MB = 100;

export function UploadVoice({ file, onClose, onPick, onDone, path = "/setup/voice" }: { file: File | null; onClose: () => void; onPick: () => void; onDone: (s: Setup) => void; path?: string }) {
  const { t, te } = useT();
  const [len, setLen] = useState<number | null | "?">(null), [playing, setPlaying] = useState(false), [busy, setBusy] = useState(false), [prog, setProg] = useState(0), [err, setErr] = useState<string | null>(null);
  const el = useRef<HTMLMediaElement | null>(null);
  const video = !!file && (file.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(file.name));
  useEffect(() => {
    setLen(null); setPlaying(false); setErr(null); setProg(0);
    if (!file) return;
    const u = URL.createObjectURL(file);
    const m = document.createElement(video ? "video" : "audio");
    m.preload = "metadata"; (m as HTMLVideoElement).playsInline = true;
    m.onloadedmetadata = () => setLen(isFinite(m.duration) && m.duration > 0 ? m.duration : "?");
    m.onerror = () => setLen("?");
    m.onended = () => setPlaying(false); m.onpause = () => setPlaying(false);
    m.src = u; el.current = m;
    return () => { m.pause(); m.removeAttribute("src"); URL.revokeObjectURL(u); el.current = null; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps
  const play = () => {
    const m = el.current; if (!m) return;
    if (playing) { m.pause(); return; }
    m.play().then(() => setPlaying(true)).catch(() => setLen("?"));
  };
  const big = !!file && file.size > MAX_MB * 1024 * 1024;
  const short = typeof len === "number" && len < MIN_S;
  const use = async () => {
    if (!file) return;
    el.current?.pause(); setBusy(true); setErr(null); setProg(0);
    try { const s = await capiUpload<Setup>(`${path}?from=upload`, file, setProg); onDone(s); onClose(); }
    catch (e) { setErr(te(e)); }
    finally { setBusy(false); }
  };
  const Icon = video ? FileVideo : FileAudio;
  return (
    <Sheet open={!!file} onClose={() => { if (!busy) onClose(); }} title={t("c.up.title")} footer={<div className="flex flex-col gap-3 pt-4">
      {err && <p className="body-s m-0 font-semibold text-expired" role="alert">{err}</p>}
      <div className="flex gap-3">
        <button className="nd-btn nd-btn--outline c-btn flex-1" onClick={play} disabled={busy || len === "?" || len === null}>{playing ? <Pause weight="fill" /> : <Play weight="fill" />}{t(playing ? "c.rec.pause" : "c.rec.listen")}</button>
        <button className="nd-btn nd-btn--outline c-btn flex-1" onClick={() => { el.current?.pause(); onPick(); }} disabled={busy}><Swap />{t("c.up.another")}</button>
      </div>
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={use} disabled={busy || big || short}>
        {busy ? <><Spinner />{t("c.rec.uploading", { p: Math.round(prog * 100) })}</> : <><Check weight="bold" />{t("c.rec.use")}</>}
      </button>
    </div>}>
      {file && <>
        <div className="flex items-center gap-4">
          <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Icon size={22} weight="fill" /></span>
          <span className="body-s min-w-0 flex-1"><strong className="label block truncate pb-0.5">{file.name}</strong>
            <span className="text-ink-muted">{[typeof len === "number" ? clock(len) : null, `${Math.max(0.1, Math.round(file.size / 1024 / 1024 * 10) / 10)} MB`, video ? t("c.up.video") : null].filter(Boolean).join(" · ")}</span></span>
        </div>
        {big ? <p className="body-s m-0 font-semibold text-expired">{t("c.up.big", { mb: MAX_MB })}</p>
          : short ? <p className="body-s m-0 font-semibold text-expired">{t("c.up.short", { len: clock(len as number), min: MIN_S })}</p>
          : typeof len === "number" && len > KEEP_S + 0.5 ? <p className="body-s m-0">{t("c.up.long", { len: clock(len), keep: clock(KEEP_S) })}</p>
          : len === "?" ? <p className="body-s m-0 text-ink-muted">{t("c.up.cantPlay")}</p>
          : <p className="body-s m-0 text-ink-muted">{t("c.up.check")}</p>}
        <p className="caption m-0 text-ink-muted">{t("c.up.tip")}</p>
      </>}
    </Sheet>
  );
}
