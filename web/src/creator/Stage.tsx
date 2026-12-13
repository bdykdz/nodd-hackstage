// The twin stage (C1.18 / C3.01) while the twin is a still: her character sheet filling the stage (the close-up first; "Whole
// sheet" shows all of it), and "Tap to hear your voice": the short line made by itself in her new ElevenLabs voice
// (server/voice.js autoSample), or the start of the recording she gave until that line exists.
import { useEffect, useRef, useState } from "react";
import { ArrowsOut, SpeakerHigh, X } from "@phosphor-icons/react";
import { useT } from "../i18n";
import { Bars } from "./Recorder";

const SAMPLE_S = 12;
export function Stage({ sheet, alt, recording, sample, children }: { sheet: string; alt: string; recording?: string | null; sample?: string | null; children?: React.ReactNode }) {
  const { t } = useT();
  const [whole, setWhole] = useState(false), [playing, setPlaying] = useState(false), [lv, setLv] = useState<number[]>([]);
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
  return (
    <div className="relative flex min-h-[340px] flex-1 overflow-hidden" style={{ background: "#D7D6D2" }}>
      <button type="button" onClick={hear} className="absolute inset-0 cursor-pointer border-0 bg-transparent p-0" aria-label={src ? t("c.st.hear") : alt}>
        <img src={sheet} alt={alt} className="h-full w-full" style={whole ? { objectFit: "contain" } : { objectFit: "cover", objectPosition: "22% 18%" }} />
      </button>
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40" style={{ background: "linear-gradient(180deg, rgba(233,232,228,0.92) 0%, rgba(233,232,228,0) 100%)" }} />
      {children}
      <div className="absolute inset-x-0 bottom-12 flex items-center justify-center gap-2">
        {src && <button type="button" onClick={hear} data-voice={sample ? "sample" : "recording"} className="caption inline-flex h-9 cursor-pointer items-center gap-2 rounded-pill border-0 px-4 font-semibold" style={{ background: "rgba(28,29,33,0.82)", color: "#fff" }}>
          {playing ? <><span className="flex h-4 w-9 flex-none [&>span]:!h-4"><Bars levels={lv} n={6} color="#fff" /></span>{t(sample ? "c.st.playingTwin" : "c.st.playing")}</> : <><SpeakerHigh size={16} />{t("c.st.hear")}</>}
        </button>}
        <button type="button" onClick={() => setWhole(!whole)} className="caption inline-flex h-9 cursor-pointer items-center gap-2 rounded-pill border-0 px-3 font-semibold" style={{ background: "rgba(28,29,33,0.82)", color: "#fff" }} aria-pressed={whole}>
          {whole ? <><X size={14} />{t("c.st.close")}</> : <><ArrowsOut size={14} />{t("c.st.whole")}</>}
        </button>
      </div>
    </div>
  );
}
