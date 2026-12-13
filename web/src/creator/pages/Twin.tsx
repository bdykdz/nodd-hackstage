// C3.01 My twin (twin stage): her twin's character sheet filling the stage above the dark panel ("Whole sheet" shows all
// of it; tap to hear the short line in her new voice, or the start of her recording until it exists), her looks (the outfits she gave; each becomes a look of the twin later),
// her voice (made by itself from her recording: ready / being made / couldn't be made). While the twin is being made the
// stage shows its progress. No hello clip, swiping between look twins or kill switch yet.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, Microphone, ShieldCheck } from "@phosphor-icons/react";
import { capi, type Twin as TwinT } from "../capi";
import { useT } from "../../i18n";
import { LangSwitch, TabBar } from "../bits";
import { Stage } from "../Stage";
import { ProgressPanel } from "./Preparing";

export function Twin() {
  const { t } = useT();
  const q = useQuery({ queryKey: ["twin"], queryFn: () => capi<TwinT>("GET", "/twin"), refetchInterval: (x) => (x.state.data && (!x.state.data.sheet && x.state.data.progress || x.state.data.voice?.state === "making" || x.state.data.sample?.state === "making") ? 5000 : false) });
  const d = q.data;
  const [pick, setPick] = useState(0);
  const look = d?.looks[pick];
  const head = (
    <div className="c-pad pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between" style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}>
      <div><h1 className="display-m m-0" style={{ color: "#111214" }}>{t("c.tw.title")}</h1>
        <p className="body-s m-0" style={{ color: "#3A3B40" }}>{d?.madeThisWeek ? t("c.tw.made", { n: d.madeThisWeek }) : t("c.tw.sub")}</p></div>
      <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />
    </div>
  );
  return (
    <div className="nd c-app c-dark flex min-h-dvh flex-col" style={{ background: "#0B0C0E" }}>
      {d?.sheet ? <Stage sheet={d.sheet} alt={t("c.tw.alt", { name: d.name })} recording={d.recording?.url} sample={d.sample?.url}>{head}</Stage>
        : <div className="relative flex min-h-[340px] flex-1 flex-col overflow-hidden" style={{ background: "#E4E3DF" }}>
          {d?.front && <img src={d.front} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: "50% 20%", filter: `grayscale(${1 - (d.progress?.percent || 0) / 100}) opacity(0.6)` }} />}
          {head}
          {d && !d.progress && <p className="body c-pad relative m-auto text-center" style={{ color: "#3A3B40" }}>{t("c.tw.none")}</p>}
        </div>}
      <div className="c-stage-panel relative z-10 -mt-8 flex flex-col gap-4 px-6 pt-6">
        {!d?.sheet && d?.progress ? <><span className="overline" style={{ color: "#B9BAC2" }}>{t("c.pr.title")}</span><ProgressPanel p={d.progress} compact /></> : <>
          <div>
            <h2 className="display-m m-0 text-white">{look?.name || t("c.tw.look")}</h2>
            <p className="body-s m-0" style={{ color: "#B9BAC2" }}>{d?.looks.length ? t("c.tw.lookOf", { i: pick + 1, n: d.looks.length }) : t("c.tw.lookSub")}</p>
          </div>
          {!!d?.looks.length && <div className="flex gap-3">
            {d.looks.map((l, i) => <button key={l.id} type="button" onClick={() => setPick(i)} aria-pressed={i === pick} aria-label={l.name || t("c.ph.lookN", { n: i + 1 })} className="cursor-pointer rounded-full border-0 bg-transparent p-0">
              <img src={l.url} alt="" className="h-14 w-14 rounded-full object-cover" style={{ boxShadow: i === pick ? "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" : undefined }} /></button>)}
          </div>}
        </>}
        <VoiceRow d={d} />
        <div className="flex items-center gap-3">
          <Link to="/twin/consent" className="body-s inline-flex items-center gap-2 rounded-pill px-4 py-2.5 font-semibold text-white no-underline" style={{ background: "#1C1D21" }}><ShieldCheck size={18} />{t("c.tw.consent")}</Link>
          <Link to="/settings/notifications" aria-label={t("c.ns.title")} title={t("c.ns.title")} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-white no-underline" style={{ background: "#1C1D21" }}><Bell size={18} /></Link>
          <span className="ml-auto [&_div]:bg-[#1C1D21]"><LangSwitch signedIn /></span>
        </div>
        <TabBar />
      </div>
    </div>
  );
}

function VoiceRow({ d }: { d?: TwinT }) {
  const { t } = useT();
  if (!d?.voice && !d?.recording) return null;
  const s = d.voice?.state;
  return (
    <div className="flex items-center gap-3 rounded-[16px] px-4 py-3" style={{ background: "#1C1D21" }}>
      <Microphone size={20} color="#C9CDFB" className="flex-none" />
      <span className="body-s min-w-0 flex-1 text-white"><strong className="block">{t("c.tw.voice")}</strong>
        <span style={{ color: s === "failed" ? "#FF8A80" : "#B9BAC2" }}>{t(s === "done" ? (d.sample?.url ? "c.tw.voiceSample" : d.sample?.state === "making" ? "c.tw.sampleMaking" : "c.tw.voiceReady") : s === "making" ? "c.tw.voiceMaking" : s === "failed" ? "c.pr.voiceFailed" : "c.tw.voiceGiven")}</span></span>
      {(d.sample?.url || d.recording) && <AudioBtn url={d.sample?.url || d.recording!.url} />}
    </div>
  );
}
function AudioBtn({ url }: { url: string }) {
  const { t } = useT();
  const [a] = useState(() => new Audio());
  const [on, setOn] = useState(false);
  a.onended = () => setOn(false);
  return <button type="button" className="caption h-9 flex-none cursor-pointer rounded-pill border-0 px-4 font-semibold" style={{ background: "#F4F3EF", color: "#111214" }}
    onClick={() => { if (on) { a.pause(); setOn(false); } else { if (a.dataset.src !== url) { a.src = url; a.dataset.src = url; } a.play().then(() => setOn(true)).catch(() => {}); } }}>{t(on ? "c.rec.pause" : "c.tw.listen")}</button>;
}
