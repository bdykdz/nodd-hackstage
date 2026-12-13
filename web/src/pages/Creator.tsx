// 2.02 a Ready creator · 2.03 a creator whose setup isn't finished. The profile, the style profile the agency checks (Nodd's
// proposed lines are kept, changed or removed; the agency can add its own), the twin, the creator's rules (read only) and
// past campaigns. Followers come from the TikTok package; audience isn't in it.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowLeft, CaretLeft, CaretRight, Check, PencilSimple, Plus, Sparkle, Warning, X } from "@phosphor-icons/react";
import { api, type CreatorPage, type Review, type StyleLine } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { Face, ReadyBadge } from "./Roster";
import { first } from "./Campaign";
import { compact } from "./AddCreator";
import { useT } from "../i18n";
import { CreatorInvite } from "../components/CreatorInvite";
import { TikTokProfile } from "../components/TikTokProfile";

export function Creator() {
  const { id = "" } = useParams(), qc = useQueryClient(), { t, te, dayMonth, dayMonthYear, lang } = useT();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({ queryKey: ["creator", id], queryFn: () => api<CreatorPage>("GET", `/roster/${id}`), refetchInterval: (x) => { const c = x.state.data; // her looks and a redraw move by themselves
    return c && (c.redraw?.running || c.looks.some((l) => l.state === "making" || (l.state === "ready" && !l.frames)) || (!!c.twin && !c.twinFrames && c.vaulted)) ? 5000 : false; } });
  const d = q.data;
  const [editing, setEditing] = useState(false);
  const act = useMutation({
    mutationFn: ({ m, path, body }: { m: string; path: string; body?: unknown }) => api<CreatorPage>(m, `/roster/${id}${path}`, body),
    onSuccess: (x) => { qc.setQueryData(["creator", id], x); qc.invalidateQueries({ queryKey: ["roster"] }); },
  });
  const edit = editing || !!d?.proposed;
  // 2.02 "Her twin and looks": one row, one item per look, the main twin first; each a small carousel of its sheet's three frames
  const items: CreatorPage["looks"] = !d ? [] : d.looks.length ? d.looks
    : d.twin ? [{ id: "main", name: null, state: "ready", why: null, sheet: null, photo: null, url: null, main: true, frames: d.twinFrames }]
    : d.autoTwin && ["prompt", "drawing"].includes(d.autoTwin.state) ? [{ id: "main", name: null, state: "making", why: null, sheet: null, photo: null, url: null, main: true, frames: null }]
    : [];
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : d && (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8">
            <div className="body-s flex items-center gap-1 text-ink-muted">
              <Link to="/roster" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.roster")}</Link> / {d.name}
            </div>
            <div className="flex items-center gap-6">
              <Face c={d} size={120} />
              <div className="flex flex-col gap-2">
                <h1 className="display-l m-0">{d.name}</h1>
                <span className="flex flex-wrap items-center gap-3"><ReadyBadge ready={d.ready} /><span className="body-s text-ink-muted">{t("creator.joined", { date: dayMonth(d.joined) })}</span></span>
              </div>
            </div>

            <div className="nd-card flex flex-col gap-3 p-6">
              <span className="label">{t("creator.profile")}</span>
              <Facts rows={[
                [t("roster.niches"), d.niches || "—"],
                [t("roster.audience"), d.audience || <span className="text-ink-muted">{t("roster.notKnown")}</span>],
                [t("creator.followers"), (d.followers != null ? compact(d.followers, lang) : null) || <span className="text-ink-muted">{t("roster.notKnown")}</span>],
                ...(d.handle ? [[t("creator.handle"), d.handle] as [string, string]] : []),
              ]} />
            </div>

            <div className="nd-card flex flex-col gap-4 p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="label">{t("creator.style")} <span className="caption font-normal text-ink-muted">· {t("creator.styleBy")}</span></span>
                {!d.proposed && <button className="nd-btn nd-btn--ghost h-9" onClick={() => setEditing(!editing)}>{editing ? <><Check />{t("creator.done")}</> : <><PencilSimple />{t("creator.edit")}</>}</button>}
              </div>
              {d.reading && (
                <div className="nd-alert nd-alert--info"><span className="nd-alert__icon"><Spinner /></span>
                  <span className="nd-alert__text">{t("creator.readingNow")}</span>
                  <span className="nd-alert__actions"><Link className="nd-btn nd-btn--ghost h-9" to={`/roster/new?reading=${d.id}`}>{t("creator.readingOpen")}</Link></span>
                </div>
              )}
              {!d.reading && !d.tiktokProfile && d.handle && <ReadAgain id={d.id} handle={d.handle} />}
              {!!d.proposed && (
                <div className="nd-alert nd-alert--info"><span className="nd-alert__icon"><Sparkle weight="fill" /></span>
                  <span className="nd-alert__text">{t("creator.proposed", { n: d.proposed, first: first(d.name) })}</span>
                  <span className="nd-alert__actions"><button className="nd-btn nd-btn--primary h-9" disabled={act.isPending} onClick={() => act.mutate({ m: "POST", path: "/style/keep-all" })}>{act.isPending ? <Spinner /> : <Check />}{t("creator.looksRight")}</button></span>
                </div>
              )}
              <div className="flex flex-col">
                {d.style.map((s, i) => (
                  <div key={s.key} className={`flex flex-wrap gap-x-6 gap-y-2 py-3 ${i ? "border-t border-line" : ""}`}>
                    <span className="body-s w-[170px] flex-none text-ink-muted">{t(`style.${s.key}`)}</span>
                    <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-1.5">
                      {!s.lines.length && !edit && <span className="body-s text-ink-muted">—</span>}
                      {s.lines.map((l) => <Line key={l.id} l={l} edit={edit} busy={act.isPending}
                        keep={() => act.mutate({ m: "POST", path: `/style/${l.id}/keep` })}
                        change={(text) => act.mutate({ m: "PUT", path: `/style/${l.id}`, body: { text } })}
                        remove={() => act.mutate({ m: "DELETE", path: `/style/${l.id}` })} />)}
                      {edit && <AddLine busy={act.isPending} add={(text) => act.mutate({ m: "POST", path: "/style", body: { section: s.key, text } })} />}
                    </div>
                  </div>
                ))}
              </div>
              {act.isError && <span className="body-s text-changes" role="alert">{te(act.error)}</span>}
            </div>
            {d.tiktokProfile && <TikTokProfile p={d.tiktokProfile} />}
          </section>

          <section className="flex min-w-0 flex-[1_1_520px] flex-col gap-6 p-8">
            {!d.vaulted && <CreatorInvite id={d.id} name={d.name} />}
            {!d.vaulted && (
              <div className="nd-card flex flex-col gap-4 p-6">
                <span className="label">{t("creator.setupTitle")}</span>
                <ol className="m-0 flex list-none flex-col gap-3 p-0">
                  {d.setup.map((s, i) => {
                    const now = !s.done && d.setup.slice(0, i).every((x) => x.done);
                    return (
                      <li key={s.k} className={`body flex items-center gap-3 ${s.done ? "" : now ? "font-semibold" : "text-ink-muted"}`}>
                        {s.done ? <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Check weight="bold" size={14} /></span>
                          : <span className="flex h-6 w-6 flex-none items-center justify-center rounded-full" style={{ boxShadow: "inset 0 0 0 2px var(--line-control)" }}>{now && <span className="h-2.5 w-2.5 rounded-full bg-ink" />}</span>}
                        {t(s.k, { first: first(d.name) })}
                      </li>
                    );
                  })}
                </ol>
                <span className="body-s text-ink-muted">{t("creator.setupNote", { first: first(d.name) })}</span>
              </div>
            )}
            {d.vaulted && <>
            <div className="nd-card flex flex-col gap-4 p-6">
              <span className="label">{t("creator.twin")}</span>
              <Redraw r={d.redraw} first={first(d.name)} />
              {items.length ? <Looks looks={items} first={first(d.name)} inApp={!!d.onboarding} /> : <>
              {d.autoTwin?.state === "failed" ? <span className="body-s text-changes">{t("twin.auto.failed", { why: d.autoTwin.why || "—" })}</span>
                : <span className="body-s text-ink-muted">{t("creator.noTwin")} {d.origin === "real" ? t("twin.auto.when") : ""}</span>}
              <span className="caption text-ink-muted">{d.origin === "real" ? t("lk.none", { first: first(d.name) }) : t("creator.looksLater")}</span></>}
            </div>
            <div className="nd-card flex flex-col gap-3 p-6">
              <span className="label">{t("creator.rules")} <span className="caption font-normal text-ink-muted">· {t("creator.rulesBy")}</span></span>
              <Facts rows={[
                [t("creator.refused"), d.rules.refused.length ? d.rules.refused.join(", ") : t("brief.none")],
                [t("creator.permission"), d.rules.synthetic ? t("allow.synthetic") : d.rules.until ? dayMonthYear(d.rules.until) : "—"],
                [t("creator.exclusive"), d.rules.exclusive.length ? d.rules.exclusive.map((e) => [e.brand, e.category && t("creator.forCat", { cat: e.category }), e.until && t("creator.until", { date: dayMonthYear(e.until) })].filter(Boolean).join(" ")).join("; ") : t("brief.none")],
              ]} />
            </div>
            </>}
            {!!d.past.length && (
              <div className="nd-card flex flex-col gap-3 p-6">
                <span className="label">{t("creator.past")}</span>
                <Facts rows={d.past.map((p) => [p.brand, <Link key={p.id} to={`/campaigns/${p.id}`} className="text-ink">{p.title || t("creator.campaign")}</Link>])} />
              </div>
            )}
            <div className="mt-auto flex flex-wrap items-center justify-end gap-3">
              <Link className="nd-btn nd-btn--primary" to={`/campaigns/new?creator=${d.id}`} aria-disabled={!d.ready} style={d.ready ? undefined : { opacity: 0.45, pointerEvents: "none" }}><Plus />{t("creator.start", { first: first(d.name) })}</Link>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

/** Her looks, read only (2.02 "Her twin and looks", as the design has it: one row of portraits, each named): one per outfit
 *  she gave in the creator app, made by itself, her main twin first. Each item is a small carousel of its sheet's three
 *  frames (server/frames.js): face, then the full body from the front and from the back (arrows, dots, a swipe). Being made
 *  or couldn't be made is said plainly. The whole sheet is never shown here. Nodd picks one per script. */
function Looks({ looks, first: name, inApp }: { looks: CreatorPage["looks"]; first: string; inApp: boolean }) {
  const { t } = useT();
  return (
    <div className="flex flex-col gap-3" aria-label={t("creator.twin")}>
      {inApp && <span className="caption text-ink-muted">{t("lk.readOnly", { first: name })} · {t("lk.note")}</span>}
      <div className="-mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-1">
        {looks.map((l) => (
          <div key={l.id} className="flex w-[calc((100%-2rem)/3)] min-w-[168px] flex-none snap-start flex-col gap-1.5" data-look-state={l.state}>
            {l.state === "ready" && l.frames ? <Frames frames={l.frames} label={l.name || t("lk.main")} />
              : <div className="flex aspect-[3/4] w-full flex-col items-center justify-center gap-2 rounded-m bg-surface-sunk p-4 text-center">
                {l.state === "failed" ? <Warning size={22} className="text-changes" /> : <Spinner />}
                <span className={`caption ${l.state === "failed" ? "text-changes" : "text-ink-muted"}`}>{l.state === "failed" ? t("lk.failed", { why: l.why || "—" }) : l.state === "ready" ? t("lk.preparing") : l.state === "making" ? t("lk.making") : t("lk.waiting")}</span>
              </div>}
            <span className="caption truncate font-semibold">{l.name || t("lk.main")}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
const FRAME_KEYS = ["lk.f.profile", "lk.f.front", "lk.f.back"] as const;
/** One look's three frames: face first; arrows (on hover or focus), dots, a swipe, ← → when focused. */
function Frames({ frames, label }: { frames: string[]; label: string }) {
  const { t } = useT();
  const [k, setK] = useState(0), [x0, setX0] = useState<number | null>(null);
  const go = (n: number) => setK(Math.max(0, Math.min(frames.length - 1, n)));
  return (
    <div className="group relative aspect-[3/4] w-full overflow-hidden rounded-m bg-surface-sunk outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="group" aria-roledescription="carousel"
      aria-label={`${label} · ${t("lk.frames")}`} onKeyDown={(e) => { if (e.key === "ArrowRight") go(k + 1); if (e.key === "ArrowLeft") go(k - 1); }}
      onTouchStart={(e) => setX0(e.touches[0].clientX)} onTouchEnd={(e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; setX0(null); if (Math.abs(dx) > 30) go(dx < 0 ? k + 1 : k - 1); }}>
      <div className="flex h-full" style={{ width: `${frames.length * 100}%`, transform: `translateX(-${(k * 100) / frames.length}%)`, transition: "transform 300ms cubic-bezier(.2,.8,.2,1)" }}>
        {frames.map((f, i) => <img key={f} src={f} alt={`${label} · ${t(FRAME_KEYS[i])}`} data-frame={i + 1} draggable={false} loading="lazy" className="h-full select-none object-cover" style={{ width: `${100 / frames.length}%`, objectPosition: i ? "50% 30%" : "50% 20%" }} aria-hidden={i !== k} />)}
      </div>
      {k > 0 && <button type="button" onClick={() => go(k - 1)} aria-label={t("lk.prev")} className="nd-btn nd-btn--icon absolute top-1/2 left-2 h-8 w-8 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" style={{ background: "rgba(255,255,255,0.9)", color: "var(--ink)" }}><CaretLeft weight="bold" /></button>}
      {k < frames.length - 1 && <button type="button" onClick={() => go(k + 1)} aria-label={t("lk.next")} className="nd-btn nd-btn--icon absolute top-1/2 right-2 h-8 w-8 -translate-y-1/2 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" style={{ background: "rgba(255,255,255,0.9)", color: "var(--ink)" }}><CaretRight weight="bold" /></button>}
      <div className="absolute inset-x-0 bottom-2 flex justify-center">
        <div className="flex items-center gap-1.5 rounded-pill px-2 py-1" style={{ background: "rgba(17,18,20,0.45)" }}>
          {frames.map((_, i) => <button key={i} type="button" onClick={() => go(i)} aria-label={t(FRAME_KEYS[i])} aria-current={i === k} className="h-1.5 cursor-pointer rounded-full border-0 p-0 transition-all" style={{ width: i === k ? 14 : 6, background: i === k ? "#fff" : "rgba(255,255,255,0.55)" }} />)}
        </div>
      </div>
    </div>
  );
}
/** "Edit my twin" in her app: the twin being redrawn from new photos (and/or her voice made again), or why it didn't work. */
function Redraw({ r, first: name }: { r: CreatorPage["redraw"]; first: string }) {
  const { t } = useT();
  if (!r) return null;
  if (r.running) return (
    <div className="nd-alert nd-alert--info" data-redraw="running"><span className="nd-alert__icon"><Spinner /></span>
      <span className="nd-alert__text">{r.photos ? t("lk.redraw", { first: name, pct: r.percent }) : t("lk.redrawVoice", { first: name })}
        {r.photos && r.voiceState === "making" && <span className="block">{t("lk.redrawVoice", { first: name })}</span>}
        {!!r.looks?.of && r.twin === "looks" && <span className="block">{t("lk.redrawLooks", { n: r.looks.done, of: r.looks.of })}</span>}</span>
    </div>
  );
  if (r.twin === "failed") return <div className="nd-alert"><span className="nd-alert__icon"><Warning weight="fill" /></span><span className="nd-alert__text">{t("lk.redrawFailed", { first: name, why: r.why || "—" })}</span></div>;
  return null;
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="m-0 flex flex-col gap-2.5">
      {rows.map(([k, v], i) => <div key={i} className="flex gap-6"><dt className="body-s w-[150px] flex-none text-ink-muted">{k}</dt><dd className="body-s m-0 min-w-0">{v}</dd></div>)}
    </dl>
  );
}

function Line({ l, edit, busy, keep, change, remove }: { l: StyleLine; edit: boolean; busy: boolean; keep: () => void; change: (t: string) => void; remove: () => void }) {
  const { t } = useT();
  const [text, setText] = useState<string | null>(null);
  if (text != null) return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { change(text); setText(null); } }}>
      <input className="nd-input h-10 flex-1" value={text} autoFocus onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setText(null)} aria-label={t("creator.changeLine")} />
      <button type="submit" className="nd-btn nd-btn--primary nd-btn--icon h-10 w-10" disabled={busy || !text.trim()} aria-label={t("creator.save")}><Check /></button>
      <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon h-10 w-10" onClick={() => setText(null)} aria-label={t("common.cancel")}><X /></button>
    </form>
  );
  return (
    <motion.div layout className="group flex items-start gap-2">
      <span className={`body-s min-w-0 flex-1 ${l.proposed ? "rounded-s bg-accent-soft/40 px-2 py-0.5" : ""}`}>{l.text}{l.proposed && <span className="caption ml-2 text-ink-muted">{t("creator.proposedTag")}</span>}</span>
      {edit && <span className="flex flex-none gap-1">
        {l.proposed && <button className="nd-btn nd-btn--ghost nd-btn--icon h-8 w-8" disabled={busy} onClick={keep} aria-label={t("creator.keep")} title={t("creator.keep")}><Check /></button>}
        <button className="nd-btn nd-btn--ghost nd-btn--icon h-8 w-8" disabled={busy} onClick={() => setText(l.text)} aria-label={t("creator.changeLine")} title={t("creator.changeLine")}><PencilSimple /></button>
        <button className="nd-btn nd-btn--ghost nd-btn--icon h-8 w-8" disabled={busy} onClick={remove} aria-label={t("creator.remove")} title={t("creator.remove")}><X /></button>
      </span>}
    </motion.div>
  );
}

function AddLine({ busy, add }: { busy: boolean; add: (t: string) => void }) {
  const { t } = useT();
  const [text, setText] = useState<string | null>(null);
  if (text == null) return <button className="nd-btn nd-btn--ghost h-8 self-start px-2" onClick={() => setText("")}><Plus />{t("creator.addLine")}</button>;
  return (
    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { add(text); setText(null); } }}>
      <input className="nd-input h-10 flex-1" value={text} autoFocus onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setText(null)} aria-label={t("creator.addLine")} />
      <button type="submit" className="nd-btn nd-btn--primary nd-btn--icon h-10 w-10" disabled={busy || !text.trim()} aria-label={t("common.add")}><Check /></button>
      <button type="button" className="nd-btn nd-btn--ghost nd-btn--icon h-10 w-10" onClick={() => setText(null)} aria-label={t("common.cancel")}><X /></button>
    </form>
  );
}

/** A creator on the roster without their TikTok profile (e.g. a reading that failed): read it, at the quote, on the agency's click. */
function ReadAgain({ id, handle }: { id: string; handle: string }) {
  const { t, te } = useT(), nav = useNavigate();
  type Q = { low: number; high: number; max: number; minutes: [number, number]; clips: number; ready: boolean };
  const [q, setQ] = useState<Q | null>(null);
  const ask = useMutation({ mutationFn: (buy: boolean) => api<{ quote?: Q; job?: unknown }>("POST", `/roster/${id}/read-tiktok`, buy ? { buy: true, max: q?.max } : {}),
    onSuccess: (r) => { if (r.quote) setQ(r.quote); else nav(`/roster/new?reading=${id}`); } });
  return (
    <div className="nd-alert nd-alert--info flex-wrap">
      <span className="nd-alert__text">{q ? t("creator.readQuote", { handle, low: q.low.toFixed(2), high: q.high.toFixed(2), max: q.max.toFixed(2), from: q.minutes[0], to: q.minutes[1] }) : t("creator.readNone", { handle })}
        {ask.isError && <span className="block text-changes">{te(ask.error)}</span>}</span>
      <span className="nd-alert__actions">
        <button className="nd-btn nd-btn--primary h-9" disabled={ask.isPending || (!!q && !q.ready)} onClick={() => ask.mutate(!!q)}>{ask.isPending ? <Spinner /> : null}{q ? t("creator.readBuy", { max: q.max.toFixed(2) }) : t("creator.readAsk")}</button>
      </span>
    </div>
  );
}
