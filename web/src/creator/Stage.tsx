// The twin stage (C1.18 / C3.01) while the twin is a still: her twin's sheet, cut in its three frames (server/frames.js),
// fills the stage: the face first, then a swipe (or the dots, or ← →) for the full body from the front and from the back.
// "Tap to hear your voice" plays the short line made by itself in her new ElevenLabs voice (server/voice.js autoSample), or
// the start of the recording she gave until that line exists. Until a sheet's frames exist (a few seconds after it's made)
// the stage shows the sheet's close-up.
import { useEffect, useRef, useState } from "react";
import { SpeakerHigh } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Bars } from "./Recorder";

const SAMPLE_S = 12;
const FRAME_KEYS = ["c.st.f.profile", "c.st.f.front", "c.st.f.back"] as const;
export function Stage({ frames, sheet, alt, recording, sample, children }: { frames?: string[] | null; sheet: string; alt: string; recording?: string | null; sample?: string | null; children?: React.ReactNode }) {
  const { t } = useT();
  const [playing, setPlaying] = useState(false), [lv, setLv] = useState<number[]>([]);
  const a = useRef<HTMLAudioElement | null>(null), iv = useRef<number | null>(null);
  const halt = () => { if (iv.current) clearInterval(iv.current); iv.current = null; setPlaying(false); };
  useEffect(() => () => { a.current?.pause(); if (iv.current) clearInterval(iv.current); }, []);
  const src = sample || recording;
  const hear = () => {
    if (!src) return;
    if (playing) { a.current?.pause(); setPlaying(false); return; }
    if (!a.current || a.current.dataset.src !== src) { a.current?.pause(); a.current = new Audio(src); a.current.dataset.src = src; a.current.onended = halt; a.current.onpause = halt; }
    a.current.currentTime = 0;
    a.current.play().then(() => {
      setPlaying(true);
      iv.current = window.setInterval(() => { // a little movement in the bars while it plays; stops after the sample
        if (!a.current || (!sample && a.current.currentTime >= SAMPLE_S)) { a.current?.pause(); return; }
        setLv(Array.from({ length: 6 }, () => 0.2 + Math.random() * 0.5));
      }, 140);
    }).catch(() => {});
  };
  const pics = frames && frames.length === 3 ? frames : null;
  const [k, setK] = useState(0), [drag, setDrag] = useState(0);
  const go = (n: number) => { if (pics) setK(Math.max(0, Math.min(2, n))); };
  useEffect(() => { // ← → on a keyboard
    const on = (e: KeyboardEvent) => { if (e.target instanceof HTMLInputElement) return; if (e.key === "ArrowRight") go(k + 1); if (e.key === "ArrowLeft") go(k - 1); };
    window.addEventListener("keydown", on); return () => window.removeEventListener("keydown", on);
  });
  const touch = useRef<{ x: number; y: number; h: boolean | null } | null>(null), moved = useRef(false);
  const swipe = pics ? {
    onTouchStart: (e: React.TouchEvent) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, h: null }; moved.current = false; },
    onTouchMove: (e: React.TouchEvent) => {
      const s = touch.current; if (!s) return;
      const dx = e.touches[0].clientX - s.x, dy = e.touches[0].clientY - s.y;
      if (s.h == null && Math.abs(dx) + Math.abs(dy) > 8) s.h = Math.abs(dx) > Math.abs(dy);
      if (s.h) { moved.current = true; setDrag((k === 0 && dx > 0) || (k === 2 && dx < 0) ? dx / 3 : dx); }
    },
    onTouchEnd: () => { const d = drag; touch.current = null; setDrag(0); if (Math.abs(d) > 50) go(d < 0 ? k + 1 : k - 1); },
  } : {};
  const tap = () => { if (moved.current) { moved.current = false; return; } hear(); };
  return (
    <div className="relative flex min-h-[340px] flex-1 overflow-hidden" style={{ background: "#D7D6D2" }} {...swipe}>
      <button type="button" onClick={tap} className="absolute inset-0 cursor-pointer overflow-hidden border-0 bg-transparent p-0" aria-label={src ? t("c.st.hear") : alt}>
        {pics ? <div className="flex h-full" style={{ width: "300%", transform: `translateX(calc(${-k * 100 / 3}% + ${drag}px))`, transition: drag ? "none" : "transform 320ms cubic-bezier(.2,.8,.2,1)" }}>
            {pics.map((p, i) => <img key={p} src={p} alt={`${alt} · ${t(FRAME_KEYS[i])}`} data-frame={i + 1} draggable={false} className="h-full w-1/3 select-none" style={{ objectFit: "cover", objectPosition: i === 0 ? "50% 20%" : "50% 30%" }} aria-hidden={i !== k} />)}
          </div>
          : <img src={sheet} alt={alt} className="h-full w-full" style={{ objectFit: "cover", objectPosition: "22% 18%" }} />}
      </button>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40" style={{ background: "linear-gradient(180deg, rgba(233,232,228,0.92) 0%, rgba(233,232,228,0) 100%)" }} />
      {children}
      <div className="absolute inset-x-0 bottom-12 flex flex-col items-center gap-3">
        {src && <button type="button" onClick={hear} data-voice={sample ? "sample" : "recording"} className="caption inline-flex h-9 cursor-pointer items-center gap-2 rounded-pill border-0 px-4 font-semibold" style={{ background: "rgba(28,29,33,0.82)", color: "#fff" }}>
          {playing ? <><span className="flex h-4 w-9 flex-none [&>span]:!h-4"><Bars levels={lv} n={6} color="#fff" /></span>{t(sample ? "c.st.playingTwin" : "c.st.playing")}</> : <><SpeakerHigh size={16} />{t("c.st.hear")}</>}
        </button>}
        {pics && <div className="flex items-center gap-1.5 rounded-pill px-2.5 py-1.5" style={{ background: "rgba(28,29,33,0.55)" }} role="tablist" aria-label={t("c.st.frames")}>
          {pics.map((_, i) => <button key={i} type="button" role="tab" aria-selected={i === k} aria-label={t(FRAME_KEYS[i])} onClick={() => go(i)}
            className="h-2 cursor-pointer rounded-full border-0 p-0 transition-all" style={{ width: i === k ? 18 : 8, background: i === k ? "#fff" : "rgba(255,255,255,0.5)" }} />)}
        </div>}
      </div>
    </div>
  );
}
