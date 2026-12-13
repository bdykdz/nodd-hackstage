// 3.06 finding creators · 3.07 shortlist · 3.08 the creator the brand named isn't eligible · 3.09 nobody fits.
// The work runs on the server (server/match.js); this page follows it and shows the result.
import { useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowsClockwise, Check, CheckCircle, Info, PaperPlaneTilt, Sparkle, Warning } from "@phosphor-icons/react";
import { api, type Match as Data, type Pick, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { BriefCard, Steps } from "../components/Bits";
import { useT } from "../i18n";
import { Declined, InviteWaiting, type CampaignInviteT } from "../components/CampaignInvite";

const initials = (n: string) => n.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
const first = (n: string) => n.split(" ")[0];
const cap = (x: string) => (x ? x[0].toUpperCase() + x.slice(1) : x);

export function Match() {
  const { id = "" } = useParams(), nav = useNavigate(), qc = useQueryClient(), { t, te } = useT();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({
    queryKey: ["match", id], queryFn: () => api<Data>("GET", `/campaigns/${id}/match`),
    refetchInterval: (query) => (["queued", "running"].includes(query.state.data?.job?.status ?? "") ? 1200 : false),
  });
  const again = useMutation({ mutationFn: () => api<Data>("POST", `/campaigns/${id}/match`), onSuccess: (d) => qc.setQueryData(["match", id], d) });
  const d = q.data as (Data & { invite?: CampaignInviteT | null; declined?: string[] }) | undefined, job = d?.job;
  const res0 = job?.status === "done" ? job.result : null; // a creator who declined this campaign is left out of its shortlist (4.02)
  const res = res0 && { ...res0, shortlist: res0.shortlist.filter((c) => !d?.declined?.includes(c.id)) };
  const [hideDeclined, setHideDeclined] = useState(false);
  const brand = d?.campaign.brand || t("brief.theBrand");

  if (d?.picked) return <Navigate to="/campaigns" replace />;
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? (
        <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap">
          {d?.invite?.status === "waiting" ? <InviteWaiting campaignId={d.campaign.id} inv={d.invite} brand={brand} title={d.campaign.title} brief={d.brief} /> : <>
          {d?.invite?.status === "declined" && !hideDeclined && <div className="w-full px-8 pt-8"><Declined inv={d.invite} onBack={() => setHideDeclined(true)} /></div>}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={res ? (res.shortlist.length ? "list" : "none") : "finding"} className="flex min-w-0 flex-1 flex-wrap"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              {!job || job.status !== "done" ? (
                <Finding d={d!} brand={brand} failed={job?.status === "failed" ? job.error || t("match.stoppedPlain") : !job ? t("match.notStarted") : null} retry={() => again.mutate()} retrying={again.isPending} />
              ) : res && res.shortlist.length ? (
                <Shortlist d={d!} res={res} brand={brand} onPicked={(r) => { qc.invalidateQueries(); if (!r?.invited) nav("/campaigns"); }} />
              ) : res ? <Nobody d={d!} res={res} brand={brand} retry={() => again.mutate()} retrying={again.isPending} onPicked={() => { qc.invalidateQueries(); nav(`/campaigns/${id}`); }} /> : null}
            </motion.div>
          </AnimatePresence></>}
        </div>
      )}
    </div>
  );
}

function Crumb({ brand }: { brand: string }) {
  const { t } = useT();
  return (
    <div className="body-s flex items-center gap-1 text-ink-muted">
      <Link to="/campaigns" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.campaigns")}</Link> / {t("match.new")} · {brand}
    </div>
  );
}

function Finding({ d, brand, failed, retry, retrying }: { d: Data; brand: string; failed: string | null; retry: () => void; retrying: boolean }) {
  const { t } = useT();
  const steps = d.job?.steps ?? [];
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <Crumb brand={brand} />
        <h1 className="display-l m-0">{t("match.finding")}</h1>
        <span className="body-l text-ink-muted">{t("match.findingSub", { brand })}</span>
        <Steps steps={steps.length ? steps : [{ k: "m.readingBrief", state: "now" }]} />
        {failed && (
          <div className="nd-alert" role="alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>{t("match.stopped")}</strong> {failed}</span>
            <span className="nd-alert__actions"><button className="nd-btn nd-btn--outline" onClick={retry} disabled={retrying}>{retrying ? <Spinner /> : <ArrowsClockwise />}{t("common.tryAgain")}</button></span></div>
        )}
      </section>
      <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8">{d.brief && <BriefCard brief={d.brief} />}</section>
    </>
  );
}

function Shortlist({ d, res, brand, onPicked }: { d: Data; res: NonNullable<NonNullable<Data["job"]>["result"]>; brand: string; onPicked: (r?: { invited?: boolean }) => void }) {
  const list = res.shortlist;
  const [sel, setSel] = useState(list[0].id);
  const c = list.find((x) => x.id === sel) ?? list[0];
  const { t, tc, te } = useT();
  const pick = useMutation({ mutationFn: (talent_id: string) => api<{ invited?: boolean }>("POST", `/campaigns/${d.campaign.id}/pick`, { talent_id }), onSuccess: (r) => onPicked(r) });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input, textarea")) return;
      const i = list.findIndex((x) => x.id === sel);
      if (e.key === "j" || e.key === "ArrowDown") { setSel(list[Math.min(list.length - 1, i + 1)].id); e.preventDefault(); }
      if (e.key === "k" || e.key === "ArrowUp") { setSel(list[Math.max(0, i - 1)].id); e.preventDefault(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [list, sel]);
  const named = res.named && !res.named.eligible ? res.named : null;
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <Crumb brand={brand} />
        <div className="flex flex-col gap-2">
          <h1 className="display-l m-0">{t("match.shortlist")}</h1>
          <span className="body-s text-ink-muted">{t("match.ranked", { n: list.length, brand })}</span>
        </div>
        {named && (
          <div className="flex items-start gap-3 rounded-m bg-surface-sunk p-4">
            <span className="nd-avatar flex-none">{initials(named.name)}</span>
            <div className="flex flex-col gap-0.5"><span className="label">{t("match.namedNot", { brand, name: named.name, first: first(named.name) })}</span>
              <span className="body-s">{named.why ? t("match.ownRules", { first: first(named.name), why: tc(named.why) }) : ""} {t("match.closest")}</span></div>
          </div>
        )}
        <div className="flex flex-col gap-1" role="listbox" aria-label={t("match.shortlist")}>
          {list.map((x, i) => (
            <button key={x.id} type="button" role="option" aria-selected={x.id === c.id} onClick={() => setSel(x.id)}
              className="grid items-center gap-3 p-4 text-left transition-colors hover:bg-surface"
              style={{ gridTemplateColumns: "48px minmax(0,1fr) auto", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)",
                background: x.id === c.id ? "var(--surface)" : "transparent", boxShadow: x.id === c.id ? "inset 0 0 0 2px var(--ink)" : "none" }}>
              <Face p={x} size={48} />
              <span className="flex min-w-0 flex-col gap-0.5"><span className="label">{x.name}{i === 0 ? ` · ${t("match.top")}` : ""}{x.named ? ` · ${t("match.namedBy", { brand })}` : ""}</span><span className="body-s text-ink-muted">{x.line}</span></span>
              <span className="title">{x.score}</span>
            </button>
          ))}
        </div>
        {!!res.leftOut.length && (
          <div className="nd-alert nd-alert--info"><span className="nd-alert__icon"><Info /></span>
            <span className="nd-alert__text"><strong>{t("match.leftOut", { n: res.leftOut.length })}</strong> {res.leftOut.map((l) => `${l.name}: ${tc(l.why)}`).join(". ")}.</span></div>
        )}
        {!!res.notReady.length && <span className="body-s text-ink-muted">{t("match.notChecked", { n: res.notReady.length, names: res.notReady.map((x) => x.name).join(", ") })}</span>}
      </section>
      <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 border-l border-line bg-surface p-8">
        <AnimatePresence mode="wait">
          <motion.div key={c.id} className="flex flex-1 flex-col gap-6" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.16 }}>
            <div className="flex flex-wrap gap-6">
              {c.photo ? <img src={c.photo} alt="" className="block h-[290px] w-[220px] object-cover" style={{ objectPosition: "center 30%", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)" }} />
                : <span className="nd-avatar h-[290px] w-[220px] text-[40px]" style={{ borderRadius: "var(--radius-m)" }}>{initials(c.name)}</span>}
              <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div><h2 className="display-m m-0">{c.name}</h2><span className="body-s text-ink-muted">{[c.line, c.handle && `@${c.handle.replace(/^@/, "")}`].filter(Boolean).join(" · ")}</span></div>
                  <div className="nd-match__score">{c.score}<small>{t("match.match")}</small></div>
                </div>
                {!!c.why.length && <ul className="nd-match__why m-0">{c.why.map((w) => <li key={w}><Sparkle weight="fill" /><span>{w}</span></li>)}</ul>}
                {!!c.tags.length && <div className="nd-tags">{c.tags.map((g) => <span key={g.k} className="nd-tag"><b>{t(`tag.${g.k}`)}</b>{g.v}</span>)}</div>}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <span className="overline text-ink-muted">{t("match.allow", { first: first(c.name) }).toUpperCase()}</span>
              <ul className="body-s m-0 grid list-none gap-2.5 p-0" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
                {c.allow.map((a) => <li key={a.k} className="flex items-center gap-2"><CheckCircle weight="fill" className="flex-none text-approved" />{tc(a)}</li>)}
              </ul>
              {c.possible.map((p) => <div key={p} className="nd-alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>{t("match.look")}</strong> {p}.</span></div>)}
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-line pt-5">
              <span className="body-s flex-[1_1_260px] text-ink-muted">{t("match.agree", { brand, first: first(c.name) })}</span>
              {pick.isError && <span className="body-s w-full text-changes" role="alert">{te(pick.error)}</span>}
              <button type="button" className="nd-btn nd-btn--primary" disabled={pick.isPending} onClick={() => pick.mutate(c.id)}>{pick.isPending ? <Spinner /> : <PaperPlaneTilt />}{t("match.invite", { first: first(c.name) })}</button>
            </div>
          </motion.div>
        </AnimatePresence>
      </section>
    </>
  );
}

function Face({ p, size }: { p: Pick; size: number }) {
  return p.photo ? <img src={p.photo} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size, objectPosition: "center 22%" }} />
    : <span className="nd-avatar" style={{ width: size, height: size, background: "var(--surface-sunk)", fontSize: 16 }}>{initials(p.name)}</span>;
}

function Nobody({ d, res, brand, retry, retrying, onPicked }: { d: Data; res: NonNullable<NonNullable<Data["job"]>["result"]>; brand: string; retry: () => void; retrying: boolean; onPicked: () => void }) {
  const { t, tc, te } = useT();
  const [sel, setSel] = useState<string | null>(null);
  const chosen = res.leftOut.find((x) => x.id === sel);
  const pick = useMutation({ mutationFn: (talent_id: string) => api("POST", `/campaigns/${d.campaign.id}/pick`, { talent_id, manual: true }), onSuccess: onPicked });
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <Crumb brand={brand} />
        <h1 className="display-l m-0">{t("match.none")}</h1>
        <span className="body-l text-ink-muted">{res.checked ? t("match.noneSub", { n: res.checked }) : t("match.emptyRoster")}</span>
        {!!res.reasons.length && (
          <div className="nd-card p-2">
            <table className="w-full border-collapse"><tbody>
              {res.reasons.map((r, i) => (
                <tr key={i} className={i ? "border-t border-line" : ""}>
                  <td className="label w-[140px] px-4 py-3 align-top">{t("match.creators", { n: r.names.length })}</td>
                  <td className="body-s px-4 py-3">{cap(tc(r.why))}<br /><span className="text-ink-muted">{r.names.join(", ")}</span></td>
                </tr>
              ))}
            </tbody></table>
          </div>
        )}
      </section>
      <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8">
        {!!res.help.length && (
          <div className="nd-card flex flex-col gap-4 p-6">
            <span className="label">{t("match.help")}</span>
            <div className="body flex flex-col gap-3">{res.help.map((h) => (
              <div key={tc(h)} className="flex items-center justify-between gap-3"><span>{tc(h)}</span><span className="nd-status nd-status--new">{t("match.wouldFit", { n: h.fits })}</span></div>
            ))}</div>
          </div>
        )}
        {!!res.leftOut.length && (
          <div className="nd-card flex flex-col gap-3 p-6">
            <div className="flex flex-col gap-1"><span className="label">{t("match.manual")}</span><span className="body-s text-ink-muted">{t("match.manualSub")}</span></div>
            <div role="radiogroup" aria-label={t("match.manual")} className="flex flex-col">
              {res.leftOut.map((x) => (
                <button key={x.id} type="button" role="radio" aria-checked={sel === x.id} onClick={() => setSel(x.id)}
                  className="flex items-center gap-3 rounded-m px-3 py-2.5 text-left transition-colors"
                  style={{ background: sel === x.id ? "var(--surface-sunk)" : "transparent", boxShadow: sel === x.id ? "inset 0 0 0 2px var(--ink)" : "none" }}>
                  <Face p={{ ...x, photo: x.photo ?? null } as unknown as Pick} size={40} />
                  <span className="flex min-w-0 flex-col gap-0.5"><span className="label">{x.name}{x.handle ? <span className="caption ml-2 text-ink-muted">@{x.handle.replace(/^@/, "")}</span> : null}</span>
                    <span className="body-s text-ink-muted">{t("match.leftBecause", { why: tc(x.why) })}</span></span>
                </button>
              ))}
            </div>
            {chosen && <div className="nd-alert" role="note"><span className="nd-alert__icon"><Warning /></span>
              <span className="nd-alert__text">{t("match.manualWarn", { first: first(chosen.name), why: tc(chosen.why) })}</span></div>}
            {pick.isError && <span className="body-s text-changes" role="alert">{te(pick.error)}</span>}
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className={`nd-btn ${chosen ? "nd-btn--outline" : "nd-btn--primary"}`} onClick={retry} disabled={retrying}>{retrying ? <Spinner /> : <ArrowsClockwise />}{t("match.again")}</button>
          {chosen && <button type="button" className="nd-btn nd-btn--primary" disabled={pick.isPending} onClick={() => pick.mutate(chosen.id)}>{pick.isPending ? <Spinner /> : <Check />}{t("match.pickAnyway", { first: first(chosen.name) })}</button>}
        </div>
      </section>
    </>
  );
}
