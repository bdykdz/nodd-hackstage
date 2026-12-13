// The story viewer (C2.02–C2.09): one item of her queue at a time, the progress bars on top, the answer buttons pinned at
// the bottom; swiping right approves, left asks for changes (the buttons do the same).
// C2.02 invite (Accept / Decline → C2.03 reasons), C2.04 script (Approve / Request changes → C2.05), C2.06 revised script,
// C2.07 video (muted autoplay, Tap for sound; Approve / Request changes → C2.08), C2.09 revised video.
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useMotionValue, useTransform, animate } from "motion/react";
import { Check, ShieldCheck, Sparkle, SpeakerHigh, SpeakerSlash, X } from "@phosphor-icons/react";
import { capi, type InviteItem, type Item as ItemT, type ScriptsItem, type SentScript, type VideoItem } from "../capi";
import { useT } from "../../i18n";
import { Spinner } from "../../components/Spinner";
import { ScriptText } from "../../components/ScriptText";
import { Chips, Sheet } from "../bits";
import { BrandTile, useQueue } from "./Approvals";
import { useCMe } from "../App";

export function Item() {
  const { itemId = "" } = useParams();
  const q = useQuery({ queryKey: ["item", itemId], queryFn: () => capi<ItemT>("GET", `/approvals/${itemId}`), retry: false });
  const { t } = useT(), nav = useNavigate();
  if (q.isError) return <div className="nd c-app c-screen c-pad flex flex-col gap-4 bg-bg pt-10"><p className="body">{t("c.it.gone")}</p><button className="nd-btn nd-btn--outline" onClick={() => nav("/approvals")}>{t("c.it.back")}</button></div>;
  if (!q.data) return <div className="nd c-app min-h-dvh bg-bg" aria-busy="true" />;
  const d = q.data;
  return d.kind === "invite" ? <Invite d={d} /> : d.kind === "scripts" ? <Scripts d={d} /> : <Video d={d} />;
}

/** After an answer: the next item of her queue, or the queue itself. */
function useNext(current: string) {
  const queue = useQueue(), nav = useNavigate(), qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ queryKey: ["cme"] });
    const r = await queue.refetch();
    const next = r.data?.items.find((x) => x.id !== current);
    nav(next ? `/approvals/${next.id}` : "/approvals", { replace: true });
  };
}

function Top({ title, sub, bars, at, dark = false }: { title: string; sub: string; bars: number; at: number; dark?: boolean }) {
  const nav = useNavigate(), { t } = useT();
  return (
    <div className="c-pad relative z-10 flex flex-col gap-3 pt-2.5">
      <div className="flex gap-1">{Array.from({ length: Math.max(1, bars) }, (_, i) => <span key={i} className="h-[3px] flex-1 rounded-full" style={{ background: i <= at ? (dark ? "#fff" : "var(--ink)") : dark ? "rgba(255,255,255,0.4)" : "var(--line-control)" }} />)}</div>
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3 rounded-pill bg-surface py-2 pr-4 pl-2 shadow-[var(--shadow-hairline)]">
          <img src="/c/assets/nodd-symbol.svg" alt="" className="h-9 w-9 flex-none" />
          <span className="min-w-0"><strong className="body block truncate">{title}</strong><span className="caption block truncate text-ink-muted">{sub}</span></span>
        </div>
        <button type="button" aria-label={t("c.close")} onClick={() => nav("/approvals")} className="flex h-12 w-12 flex-none cursor-pointer items-center justify-center rounded-full border-0 bg-surface shadow-[var(--shadow-hairline)]"><X size={20} /></button>
      </div>
    </div>
  );
}

/** Two answer buttons; the card above can be swiped (right = yes, left = no). */
function Answers({ no, yes, onNo, onYes, busy, hint }: { no: string; yes: string; onNo: () => void; onYes: () => void; busy?: boolean; hint?: string }) {
  return (
    <div className="c-bottom flex flex-col gap-3">
      {hint && <p className="caption m-0 text-center text-ink-muted">{hint}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button className="nd-btn nd-btn--outline c-btn" disabled={busy} onClick={onNo}>{no}</button>
        <button className="nd-btn nd-btn--primary c-btn" disabled={busy} onClick={onYes}>{busy ? <Spinner /> : <Check weight="bold" />}{yes}</button>
      </div>
    </div>
  );
}
function Swipe({ children, onLeft, onRight }: { children: React.ReactNode; onLeft: () => void; onRight: () => void }) {
  const x = useMotionValue(0), rot = useTransform(x, [-200, 200], [-4, 4]);
  return (
    <motion.div className="flex min-h-0 flex-1 flex-col" style={{ x, rotate: rot, touchAction: "pan-y" }} drag="x" dragDirectionLock dragConstraints={{ left: 0, right: 0 }} dragElastic={0.6}
      onDragEnd={(_, i) => { const go = (d: number) => i.offset.x * d > 90 || (i.offset.x * d > 30 && i.velocity.x * d > 500); if (go(1)) onRight(); else if (go(-1)) onLeft(); animate(x, 0); }}>
      {children}
    </motion.div>
  );
}

// ---------- C2.02 / C2.03 ----------
function Invite({ d }: { d: InviteItem }) {
  const { t, te, dayLong } = useT(), next = useNext(d.id);
  const [sheet, setSheet] = useState(false), [reasons, setReasons] = useState<string[]>([]), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const answer = async (path: string, body: unknown) => { setBusy(true); setErr(null); try { await capi("POST", `/approvals/${d.id}/${path}`, body); await next(); } catch (e) { setErr(te(e)); setBusy(false); } };
  const rows = [["c.it.brand", [d.brand, d.product].filter(Boolean).join(", ")], ["c.it.scope", t("c.it.upTo", { n: d.scope })], ["c.it.placement", d.placement], ["c.it.due", d.due ? dayLong(d.due) : ""]].filter(([, v]) => v);
  return (
    <div className="nd c-app flex min-h-dvh flex-col bg-bg">
      <div className="relative h-[42dvh] min-h-[260px] overflow-hidden" style={{ borderRadius: "0 0 40px 0", paddingTop: "env(safe-area-inset-top)" }}>
        <div className="absolute inset-0"><BrandTile name={d.brand} big /></div>
        <Top title={d.campaign} sub={t("c.it.newInvite")} bars={1} at={0} dark />
      </div>
      <Swipe onLeft={() => setSheet(true)} onRight={() => answer("accept", {})}>
        <div className="c-pad flex flex-col gap-3 pt-6">
          <span className="overline text-ink-muted">{t("c.it.inviteOver")}</span>
          <h1 className="display-m m-0">{t("c.it.inviteTitle", { brand: d.brand, n: d.scope })}</h1>
          <dl className="body-s m-0 grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "92px minmax(0,1fr)" }}>
            {rows.map(([k, v]) => [<dt key={k + "t"} className="text-ink-muted">{t(k)}</dt>, <dd key={k} className="m-0">{v}</dd>])}
          </dl>
          <p className="caption m-0 flex items-center gap-2"><ShieldCheck size={16} />{d.clashFree.length ? t("c.it.allowedNoClash", { what: d.clashFree.join(", ") }) : t("c.it.allowed")}</p>
          {err && <p role="alert" className="body-s m-0 font-semibold text-expired">{err}</p>}
        </div>
      </Swipe>
      <div className="flex-1" />
      <Answers no={t("c.it.decline")} yes={t("c.it.accept")} onNo={() => setSheet(true)} onYes={() => answer("accept", {})} busy={busy} />
      <Sheet open={sheet} onClose={() => setSheet(false)} title={t("c.it.declineTitle")}
        footer={<button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={!reasons.length || busy} onClick={() => answer("decline", { reasons, note })}>{busy && <Spinner />}{t("c.it.declineGo")}</button>}>
        <Chips set="decline" value={reasons} onChange={setReasons} />
        <div className="nd-field"><label htmlFor="dn">{t("c.it.noteOpt")}</label><textarea id="dn" className="nd-input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
        <p className="caption m-0 text-ink-muted">{t("c.it.agencySees")}</p>
      </Sheet>
    </div>
  );
}

// ---------- C2.04 / C2.05 / C2.06 ----------
function Scripts({ d }: { d: ScriptsItem }) {
  const { t, te, dayShort } = useT(), next = useNext(d.id), qc = useQueryClient(), me = useCMe();
  const waiting = useMemo(() => d.scripts.filter((s) => !s.answer), [d]);
  const [i, setI] = useState(0);
  const s: SentScript | undefined = waiting[Math.min(i, waiting.length - 1)];
  const [sheet, setSheet] = useState(false), [reasons, setReasons] = useState<string[]>([]), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (!waiting.length) next(); }, [waiting.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return <div className="nd c-app min-h-dvh bg-bg" aria-busy="true" />;
  const answer = async (body: Record<string, unknown>) => {
    setBusy(true); setErr(null);
    try {
      await capi("POST", `/approvals/${d.id}/answer`, { conversation: s.conversation, treatment_id: s.treatment_id, ...body });
      setSheet(false); setReasons([]); setNote("");
      if (waiting.length > 1) { await qc.invalidateQueries({ queryKey: ["item", d.id] }); setI(0); setBusy(false); } else await next();
    } catch (e) { setErr(te(e)); setBusy(false); }
  };
  const total = d.scripts.length, pos = d.scripts.indexOf(s);
  const c = s.card && s.card.status === "done" ? s.card : null;
  const meta = [d.placement, c?.format, c?.length].filter(Boolean).join(" · ");
  const lk = s.look?.status === "done" || s.look?.status === "only" ? s.look : null; // the look Nodd chose for this script (its sheet, why)
  return (
    <div className="nd c-app flex h-dvh flex-col bg-bg" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <Top title={d.campaign} sub={[t("c.it.scriptOf", { key: s.key, i: pos + 1, n: total }), d.due ? t("c.it.dueShort", { day: dayShort(d.due) }) : ""].filter(Boolean).join(" · ")} bars={total} at={pos} />
      <Swipe onLeft={() => setSheet(true)} onRight={() => answer({ answer: "approve" })}>
        <div className="c-pad flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pt-4 pb-2">
          <span className="overline text-ink-muted">{t("c.it.scriptOver", { key: s.key })}{s.revised ? ` · ${t("c.it.revisedV", { n: s.n })}` : ""}</span>
          {s.revised && <p className="body-s m-0 rounded-[12px] px-3 py-2" style={{ background: "#FFF1C2" }}>{t("c.it.revisedNote", { n: s.n })}</p>}
          <div className="nd-card p-5"><ScriptText text={s.text} /></div>
          {!!c?.claims?.length && <>
            <span className="overline text-ink-muted">{t("c.it.onScreen")}</span>
            <div className="flex flex-wrap gap-2">{c.claims.map((x) => <span key={x} className="nd-status bg-surface shadow-[var(--shadow-hairline)]">{x}</span>)}</div>
          </>}
          {c?.product && <p className="body-s m-0"><strong>{t("c.it.product")}</strong> {c.product}</p>}
          {s.card?.status === "running" && <p className="caption m-0 flex items-center gap-2 text-ink-muted"><Spinner />{t("c.it.reading")}</p>}
          <div className="nd-card flex items-center gap-4 p-3">
            {lk?.thumb || me.data?.photo ? <img src={lk?.thumb || me.data!.photo!} alt="" className="h-14 w-14 flex-none rounded-[12px] object-cover" style={{ objectPosition: "50% 22%" }} /> : <span className="h-14 w-14 flex-none rounded-[12px] bg-surface-sunk" />}
            <span className="min-w-0"><strong className="body block">{lk?.name ? (lk.status === "done" ? t("c.lk.picked", { name: lk.name }) : lk.name) : c?.look || t("c.it.yourTwin")}</strong>
              <span className="caption block text-ink-muted">{lk?.why || meta}</span></span>
          </div>
          {err && <p role="alert" className="body-s m-0 font-semibold text-expired">{err}</p>}
        </div>
      </Swipe>
      <Answers no={t("c.it.changes")} yes={t("c.it.approve")} onNo={() => setSheet(true)} onYes={() => answer({ answer: "approve" })} busy={busy} hint={t("c.it.swipe")} />
      <Sheet open={sheet} onClose={() => setSheet(false)} title={t("c.it.whatChange")}
        footer={<button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={(!reasons.length && !note.trim()) || busy} onClick={() => answer({ answer: "changes", reasons, note })}>{busy && <Spinner />}{t("c.it.sendAgency")}</button>}>
        <Chips set="script" value={reasons} onChange={setReasons} />
        <div className="nd-field"><label htmlFor="sn">{t("c.it.anythingElse")}</label><textarea id="sn" className="nd-input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </Sheet>
    </div>
  );
}

// ---------- C2.07 / C2.08 / C2.09 ----------
function Video({ d }: { d: VideoItem }) {
  const { t, te, dayShort } = useT(), next = useNext(d.id);
  const [muted, setMuted] = useState(true), v = useRef<HTMLVideoElement>(null);
  const [sheet, setSheet] = useState(false), [reasons, setReasons] = useState<string[]>([]), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const answer = async (body: Record<string, unknown>) => { setBusy(true); setErr(null); try { await capi("POST", `/approvals/${d.id}/answer`, { export_id: d.film.id, ...body }); await next(); } catch (e) { setErr(te(e)); setBusy(false); } };
  const first = d.script.replace(/\*\*[^*]+\*\*\n?/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^-{3,}$/.test(l)).slice(0, 2).join(" ");
  return (
    <div className="nd c-app flex h-dvh flex-col bg-bg">
      <div className="relative min-h-[360px] flex-1 overflow-hidden bg-surface-dark" style={{ borderRadius: "0 0 40px 0" }}>
        <video ref={v} src={d.film.url} className="absolute inset-0 h-full w-full object-cover" autoPlay muted={muted} loop playsInline onClick={() => setMuted((m) => !m)} />
        <div className="relative" style={{ paddingTop: "env(safe-area-inset-top)" }}>
          <Top title={`${d.brand} · ${t("c.it.videoKey", { key: d.key })}`} sub={[t("c.it.videoV", { n: d.n }), d.due ? t("c.it.dueShort", { day: dayShort(d.due) }) : ""].filter(Boolean).join(" · ")} bars={1} at={0} dark />
          <span className="caption c-pad mt-3 ml-6 inline-flex items-center gap-1.5 rounded-pill bg-surface-dark px-3 py-1.5 font-semibold text-ink-inverse"><Sparkle size={14} weight="fill" />{t("c.it.madeWithTwin")}</span>
        </div>
        <button type="button" onClick={() => { setMuted((m) => !m); v.current?.play().catch(() => {}); }} className="body-s absolute right-4 bottom-4 inline-flex cursor-pointer items-center gap-2 rounded-pill border-0 bg-surface-dark px-4 py-2.5 font-semibold text-ink-inverse">
          {muted ? <SpeakerHigh size={18} /> : <SpeakerSlash size={18} />}{muted ? t("c.it.tapSound") : t("c.it.mute")}
        </button>
      </div>
      <div className="c-pad flex flex-col gap-1.5 pt-4">
        <span className="overline text-ink-muted">{t("c.it.fromScript", { key: d.key })}{d.n > 1 ? ` · ${t("c.it.revisedV", { n: d.n })}` : ""}</span>
        {first && <p className="body m-0 line-clamp-3">“{first}”</p>}
        <p className="caption m-0 text-ink-muted">{[d.film.seconds ? `${Math.round(d.film.seconds)} s` : "", d.placement].filter(Boolean).join(" · ")}</p>
        {d.test && <p className="caption m-0 font-semibold text-changes">{t("c.it.testFilm")}</p>}
        {err && <p role="alert" className="body-s m-0 font-semibold text-expired">{err}</p>}
      </div>
      <Answers no={t("c.it.changes")} yes={t("c.it.approve")} onNo={() => setSheet(true)} onYes={() => answer({ answer: "approve" })} busy={busy} />
      <Sheet open={sheet} onClose={() => setSheet(false)} title={t("c.it.whatChange")}
        footer={<button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={(!reasons.length && !note.trim()) || busy} onClick={() => answer({ answer: "changes", reasons, note })}>{busy && <Spinner />}{t("c.it.sendAgency")}</button>}>
        <Chips set="video" value={reasons} onChange={setReasons} />
        <p className="caption m-0 text-ink-muted">{t("c.it.lookStays")}</p>
        <div className="nd-field"><label htmlFor="vn">{t("c.it.anythingElse")}</label><textarea id="vn" className="nd-input" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </Sheet>
    </div>
  );
}
