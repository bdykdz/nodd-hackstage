// C3.01 My twin (twin stage): the look she's on fills the stage above the dark panel, its sheet cut in three frames
// (server/frames.js): her face first, a swipe for the full body from the front and from the back (tap to hear the short
// line in her new voice, or the start of her recording until it exists). Her looks (C3.02): one per outfit, each its own
// sheet made by itself (server/looks.js); the round thumbnails below (the front of each look's sheet) change look; a look
// being made shows its photo and how far it is, one that couldn't be made says so plainly. "+" adds a look (C3.04); a look
// just made opens with "New look ready" (C3.06). She can remove a look (never her first): Nodd won't pick it for new
// scripts. "Edit my twin": new face photos or voice, and her twin is redrawn (server/redraw.js). Her voice plays from the
// stage ("Tap to hear your voice"). No hello clip or kill switch yet.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowsClockwise, Bell, Check, PencilSimple, Plus, ShieldCheck, Trash, Warning } from "@phosphor-icons/react";
import { capi, type Look, type Looks, type Twin as TwinT } from "../capi";
import { useT } from "../../i18n";
import { LangSwitch, Sheet, TabBar } from "../bits";
import { Stage } from "../Stage";
import { ProgressPanel } from "./Preparing";

export function Twin() {
  const { t, te } = useT(), qc = useQueryClient();
  const [sp] = useSearchParams();
  const q = useQuery({ queryKey: ["twin"], queryFn: () => capi<TwinT>("GET", "/twin"), refetchInterval: (x) => { const d = x.state.data;
    return d && ((!d.sheet && d.progress) || d.voice?.state === "making" || d.sample?.state === "making" || d.redraw?.running || (!!d.sheet && !d.frames)
      || d.looks.some((l) => l.state === "making" || (l.state === "waiting" && !!d.sheet) || (l.state === "ready" && !l.frames))) ? 10000 : false; } });
  const d = q.data, looks = d?.looks || [];
  const wanted = sp.get("look");
  const [pick, setPick] = useState(0);
  useEffect(() => { const i = wanted ? looks.findIndex((l) => l.id === wanted) : -1; if (i >= 0) setPick(i); }, [wanted, looks.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const i = Math.min(pick, Math.max(0, looks.length - 1)), look: Look | undefined = looks[i];
  const [removing, setRemoving] = useState<Look | null>(null), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!removing) return;
    setBusy(true); setErr(null);
    try { const r = await capi<Looks>("DELETE", `/looks/${removing.id}`); qc.setQueryData(["twin"], (o: TwinT | undefined) => (o ? { ...o, looks: r.looks } : o)); setRemoving(null); setPick(0); }
    catch (e) { setErr(te(e)); } finally { setBusy(false); }
  };
  const sheet = look ? (look.state === "ready" ? look.sheet || (look.main ? d?.sheet : null) : null) : d?.sheet;
  const frames = look ? (look.state === "ready" ? look.frames || (look.main ? d?.frames : null) : null) : d?.frames; // profile, front, back (a swipe on the stage)
  const justAdded = !!wanted && look?.id === wanted && look.state === "ready" && !look.main;
  const nameOf = (l?: Look) => l?.name || (l?.main ? t("c.lk.main") : t("c.ph.lookN", { n: i + 1 }));
  const head = (
    <div className="c-pad pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between" style={{ paddingTop: "calc(env(safe-area-inset-top) + 40px)" }}>
      <div><h1 className="display-m m-0" style={{ color: "#111214" }}>{t("c.tw.title")}</h1>
        <p className="body-s m-0" style={{ color: "#3A3B40" }}>{d?.madeThisWeek ? t("c.tw.made", { n: d.madeThisWeek }) : t("c.tw.sub")}</p></div>
      <img src="/c/assets/nodd-symbol.svg" alt="nodd" className="h-8 w-8" />
    </div>
  );
  const canAdd = !!d?.sheet && looks.length < (d?.maxLooks || 6);
  return (
    <div className="nd c-app c-dark flex min-h-dvh flex-col" style={{ background: "#0B0C0E" }}>
      <div className="relative flex flex-1 flex-col">
        {sheet ? <Stage key={sheet} frames={frames} sheet={sheet} alt={t("c.tw.alt", { name: d!.name })} recording={d!.recording?.url} sample={d!.sample?.url}>{head}
            {justAdded && <span className="caption pointer-events-none absolute inset-x-0 bottom-24 mx-auto inline-flex h-9 w-max items-center gap-2 rounded-pill px-4 font-semibold" style={{ background: "rgba(28,29,33,0.82)", color: "#fff" }}><Check size={16} weight="bold" />{t("c.lk.newReady")}</span>}
          </Stage>
          : look ? <LookStage l={look} name={nameOf(look)}>{head}</LookStage>
          : <div className="relative flex min-h-[340px] flex-1 flex-col overflow-hidden" style={{ background: "#E4E3DF" }}>
            {d?.front && <img src={d.front} alt="" className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: "50% 20%", filter: `grayscale(${1 - (d.progress?.percent || 0) / 100}) opacity(0.6)` }} />}
            {head}
            {d && !d.progress && <p className="body c-pad relative m-auto text-center" style={{ color: "#3A3B40" }}>{t("c.tw.none")}</p>}
          </div>}
      </div>
      <div className="c-stage-panel relative z-10 -mt-8 flex flex-col gap-4 px-6 pt-6">
        {!d?.sheet && d?.progress ? <><span className="overline" style={{ color: "#B9BAC2" }}>{t("c.pr.title")}</span><ProgressPanel p={d.progress} compact /></> : <>
          <div>
            <h2 className="display-m m-0 flex items-center gap-3 text-white">{look ? nameOf(look) : t("c.tw.look")}
              {look?.isNew && <span className="caption rounded-pill px-2.5 py-1 font-semibold" style={{ background: "#C9CDFB", color: "#111214" }}>{t("c.lk.new")}</span>}</h2>
            <p className="body-s m-0" style={{ color: look?.state === "failed" ? "#FF8A80" : "#B9BAC2" }}>
              {look ? `${t(`c.lk.${look.state}`, { i: i + 1, n: looks.length, pct: look.progress.percent })}${frames && !justAdded ? ` · ${t("c.st.swipe")}` : ""}` : frames ? t("c.st.swipe") : t("c.tw.lookSub")}</p>
          </div>
          {(!!looks.length || canAdd) && <div className="flex flex-wrap gap-3">
            {looks.map((l, k) => <button key={l.id} type="button" onClick={() => setPick(k)} aria-pressed={k === i} aria-label={nameOf(l)} className="relative cursor-pointer rounded-full border-0 bg-transparent p-0">
              {l.thumb ? <img src={l.thumb} alt="" data-thumb="front" className="h-14 w-14 rounded-full object-cover" style={{ objectPosition: "50% 22%", background: "#D7D6D2", boxShadow: k === i ? "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" : undefined }} />
                : <span data-thumb="placeholder" className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "#2A2C31", color: "#8B8D96", boxShadow: k === i ? "0 0 0 2px #0B0C0E, 0 0 0 4px #fff" : undefined }}>
                  {l.state === "failed" ? null : <span className={`h-5 w-5 rounded-full ${l.state === "making" || l.state === "ready" ? "c-spin" : ""}`} style={{ border: "2px solid #5A5C63", borderTopColor: l.state === "waiting" ? "#5A5C63" : "#C9CDFB" }} />}</span>}
              {l.state === "making" && <span className="c-pulse absolute right-0 bottom-0 h-3.5 w-3.5 rounded-full" style={{ background: "#fff", boxShadow: "0 0 0 2px #0B0C0E" }} aria-hidden="true" />}
              {l.state === "failed" && <span className="absolute -top-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full" style={{ background: "#0B0C0E", color: "#FF8A80" }} aria-hidden="true"><Warning size={14} weight="fill" /></span>}
              {l.isNew && l.state === "ready" && <span className="absolute top-0 right-0 h-3.5 w-3.5 rounded-full" style={{ background: "#C9CDFB", boxShadow: "0 0 0 2px #0B0C0E" }} aria-hidden="true" />}
            </button>)}
            {canAdd && <Link to="/twin/looks/new" aria-label={t("c.lk.add")} className="flex h-14 w-14 items-center justify-center rounded-full text-white no-underline" style={{ boxShadow: "inset 0 0 0 1.5px #5A5C63" }}><Plus size={22} /></Link>}
          </div>}
          {look?.state === "failed" && <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t("c.lk.failedWhy")}</p>}
          {(look?.state === "making" || look?.state === "waiting") && <Link to={`/twin/looks/${look.id}`} className="body-s font-semibold text-white">{t("c.lk.seeProgress")}</Link>}
          {look?.removable && <button type="button" onClick={() => setRemoving(look)} className="body-s inline-flex w-max cursor-pointer items-center gap-2 border-0 bg-transparent p-0 font-semibold" style={{ color: "#B9BAC2" }}><Trash size={16} />{t("c.lk.remove")}</button>}
        </>}
        {d?.redraw?.running && <Link to="/twin/edit/preparing" className="flex items-center gap-3 rounded-[16px] px-4 py-3 text-white no-underline" style={{ background: "#1C1D21" }} data-redraw="running">
          <ArrowsClockwise size={20} color="#C9CDFB" className="c-spin flex-none" />
          <span className="body-s min-w-0 flex-1"><strong className="block">{t("c.ed.running")}</strong><span style={{ color: "#B9BAC2" }}>{t("c.ed.runningSub", { pct: d.redraw.percent })}</span></span></Link>}
        {d?.redraw && !d.redraw.running && d.redraw.twin === "failed" && <p className="body-s m-0" style={{ color: "#FF8A80" }}>{t("c.ed.failedNote")}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {d?.sheet && !d.redraw?.running && <Link to="/twin/edit" className="body-s inline-flex items-center gap-2 rounded-pill px-4 py-2.5 font-semibold text-white no-underline" style={{ background: "#1C1D21" }}><PencilSimple size={18} />{t("c.ed.open")}</Link>}
          <Link to="/twin/consent" className="body-s inline-flex items-center gap-2 rounded-pill px-4 py-2.5 font-semibold text-white no-underline" style={{ background: "#1C1D21" }}><ShieldCheck size={18} />{t("c.tw.consent")}</Link>
          <Link to="/settings/notifications" aria-label={t("c.ns.title")} title={t("c.ns.title")} className="inline-flex h-10 w-10 items-center justify-center rounded-full text-white no-underline" style={{ background: "#1C1D21" }}><Bell size={18} /></Link>
          <span className="ml-auto [&_div]:bg-[#1C1D21]"><LangSwitch signedIn /></span>
        </div>
        <TabBar />
      </div>
      <Sheet open={!!removing} onClose={() => setRemoving(null)} title={t("c.lk.removeTitle", { name: removing ? nameOf(removing) : "" })} footer={<div className="flex flex-col gap-3 pt-4">
        <button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={busy} onClick={remove}><Trash />{t("c.lk.removeGo")}</button>
        <button className="nd-btn nd-btn--outline nd-btn--block c-btn" onClick={() => setRemoving(null)}>{t("c.lk.keep")}</button>
      </div>}>
        {removing && <div className="flex items-start gap-4">
          {removing.url && <img src={removing.url} alt="" className="h-24 w-[72px] flex-none rounded-m object-cover" />}
          <span className="body-s text-ink-muted">{t("c.lk.removeBody")}</span>
        </div>}
        {err && <p className="body-s m-0 text-expired" role="alert">{err}</p>}
      </Sheet>
    </div>
  );
}

/** A look that isn't ready: her outfit photo, coming into colour as it's made (C3.05's stage), or plainly not made. */
export function LookStage({ l, name, children }: { l: Look; name: string; children?: React.ReactNode }) {
  const p = l.progress.percent / 100;
  return (
    <div className="relative flex min-h-[340px] flex-1 flex-col overflow-hidden" style={{ background: "#E4E3DF" }}>
      {l.photo && <img src={l.photo} alt={name} className="absolute inset-0 h-full w-full object-cover" style={{ objectPosition: "50% 20%", filter: l.state === "failed" ? "grayscale(1) opacity(0.5)" : `grayscale(${1 - p}) contrast(${0.85 + 0.15 * p}) opacity(${0.55 + 0.45 * p})`, transition: "filter 900ms" }} />}
      <div className="pointer-events-none absolute inset-0" style={{ background: "linear-gradient(180deg, rgba(228,227,223,0.95) 0%, rgba(228,227,223,0) 30%)" }} />
      {l.state === "making" && <span className="c-scan pointer-events-none absolute right-10 left-10 h-[2px]" style={{ background: "var(--accent)", boxShadow: "0 0 12px var(--accent)" }} />}
      {children}
    </div>
  );
}
