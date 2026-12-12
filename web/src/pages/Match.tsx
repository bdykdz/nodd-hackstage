// 3.06 finding creators · 3.07 shortlist · 3.08 the creator the brand named isn't eligible · 3.09 nobody fits.
// The work runs on the server (server/match.js); this page follows it and shows the result.
import { Fragment, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { ArrowLeft, ArrowsClockwise, Check, CheckCircle, Info, PaperPlaneTilt, Sparkle, Warning } from "@phosphor-icons/react";
import { api, type Match as Data, type Pick, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";

const initials = (n: string) => n.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
const first = (n: string) => n.split(" ")[0];
const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function Match() {
  const { id = "" } = useParams(), nav = useNavigate(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({
    queryKey: ["match", id], queryFn: () => api<Data>("GET", `/campaigns/${id}/match`),
    refetchInterval: (query) => (["queued", "running"].includes(query.state.data?.job?.status ?? "") ? 1200 : false),
  });
  const again = useMutation({ mutationFn: () => api<Data>("POST", `/campaigns/${id}/match`), onSuccess: (d) => qc.setQueryData(["match", id], d) });
  const d = q.data, job = d?.job, res = job?.status === "done" ? job.result : null;
  const brand = d?.campaign.brand || "the brand";

  if (d?.picked) return <Navigate to="/campaigns" replace />;
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? (
        <main className="p-8"><p className="body text-changes" role="alert">{(q.error as Error).message}</p></main>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={res ? (res.shortlist.length ? "list" : "none") : "finding"} className="flex min-w-0 flex-1 flex-wrap"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              {!job || job.status !== "done" ? (
                <Finding d={d!} brand={brand} failed={job?.status === "failed" ? job.error || "It stopped." : !job ? "Not started yet." : null} retry={() => again.mutate()} retrying={again.isPending} />
              ) : res && res.shortlist.length ? (
                <Shortlist d={d!} res={res} brand={brand} onPicked={() => { qc.invalidateQueries(); nav("/campaigns"); }} />
              ) : res ? <Nobody res={res} brand={brand} retry={() => again.mutate()} retrying={again.isPending} /> : null}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function Crumb({ brand }: { brand: string }) {
  return (
    <div className="body-s flex items-center gap-1 text-ink-muted">
      <Link to="/campaigns" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />Campaigns</Link> / New · {brand}
    </div>
  );
}

function Finding({ d, brand, failed, retry, retrying }: { d: Data; brand: string; failed: string | null; retry: () => void; retrying: boolean }) {
  const steps = d.job?.steps ?? [];
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <Crumb brand={brand} />
        <h1 className="display-l m-0">Finding creators</h1>
        <span className="body-l text-ink-muted">Checking your roster against {brand}'s brief and each creator's own rules.</span>
        <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-live="polite">
          {(steps.length ? steps : [{ text: "Reading the brief", state: "now" as const }]).map((s, i) => (
            <motion.li key={i + s.text} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="body flex items-center gap-3">
              <span className="flex flex-none">{s.state === "done" ? (
                <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-ink text-ink-inverse"><Check size={13} weight="bold" /></span>
              ) : s.state === "now" ? (
                <motion.span className="flex h-[22px] w-[22px] items-center justify-center rounded-full" style={{ boxShadow: "inset 0 0 0 2px var(--ink)" }}
                  animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 1.4 }}><span className="h-2 w-2 rounded-full bg-ink" /></motion.span>
              ) : <span className="h-[22px] w-[22px] rounded-full" style={{ boxShadow: "inset 0 0 0 1.5px var(--line-control)" }} />}</span>
              <span className={s.state === "now" ? "font-semibold" : s.state === "todo" ? "text-ink-muted" : ""}>{s.text}</span>
            </motion.li>
          ))}
        </ol>
        {failed && (
          <div className="nd-alert" role="alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>Finding creators stopped.</strong> {failed}</span>
            <span className="nd-alert__actions"><button className="nd-btn nd-btn--outline" onClick={retry} disabled={retrying}>{retrying ? <Spinner /> : <ArrowsClockwise />}Try again</button></span></div>
        )}
      </section>
      <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8">
        {d.brief && (
          <div className="nd-card flex flex-col gap-4 p-6">
            <span className="label">The brief</span>
            <dl className="body-s m-0 grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
              {([["Product", d.brief.product], ["Goal", d.brief.goal], ["Audience", d.brief.audience], ["Placement", d.brief.placement], ["Brand rules", d.brief.rules.join(" ")], ["Deadline", d.brief.due ? longDate(d.brief.due) : ""]] as const)
                .filter(([, v]) => v).map(([k, v]) => <Fragment key={k}><dt className="text-ink-muted">{k}</dt><dd className="m-0">{v}</dd></Fragment>)}
            </dl>
          </div>
        )}
      </section>
    </>
  );
}

function Shortlist({ d, res, brand, onPicked }: { d: Data; res: NonNullable<NonNullable<Data["job"]>["result"]>; brand: string; onPicked: () => void }) {
  const list = res.shortlist;
  const [sel, setSel] = useState(list[0].id);
  const c = list.find((x) => x.id === sel) ?? list[0];
  const pick = useMutation({ mutationFn: (talent_id: string) => api("POST", `/campaigns/${d.campaign.id}/pick`, { talent_id }), onSuccess: onPicked });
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
          <h1 className="display-l m-0">Shortlist</h1>
          <span className="body-s text-ink-muted">{plural(list.length, "eligible creator")}, ranked by audience fit, style fit and past results with {brand}</span>
        </div>
        {named && (
          <div className="flex items-start gap-3 rounded-m bg-surface-sunk p-4">
            <span className="nd-avatar flex-none">{initials(named.name)}</span>
            <div className="flex flex-col gap-0.5"><span className="label">{brand} asked for {named.name}. {first(named.name)} isn't eligible.</span>
              <span className="body-s">{named.why ? `${first(named.name)}'s own rules: ${named.why}.` : ""} Here are the closest creators who are eligible.</span></div>
          </div>
        )}
        <div className="flex flex-col gap-1" role="listbox" aria-label="Shortlist">
          {list.map((x, i) => (
            <button key={x.id} type="button" role="option" aria-selected={x.id === c.id} onClick={() => setSel(x.id)}
              className="grid items-center gap-3 p-4 text-left transition-colors hover:bg-surface"
              style={{ gridTemplateColumns: "48px minmax(0,1fr) auto", borderRadius: "var(--radius-m) var(--radius-m) var(--radius-m) var(--radius-tail)",
                background: x.id === c.id ? "var(--surface)" : "transparent", boxShadow: x.id === c.id ? "inset 0 0 0 2px var(--ink)" : "none" }}>
              <Face p={x} size={48} />
              <span className="flex min-w-0 flex-col gap-0.5"><span className="label">{x.name}{i === 0 ? " · Top match" : ""}{x.named ? ` · Named by ${brand}` : ""}</span><span className="body-s text-ink-muted">{x.line}</span></span>
              <span className="title">{x.score}</span>
            </button>
          ))}
        </div>
        {!!res.leftOut.length && (
          <div className="nd-alert nd-alert--info"><span className="nd-alert__icon"><Info /></span>
            <span className="nd-alert__text"><strong>{plural(res.leftOut.length, "creator")} left out:</strong> {res.leftOut.map((l) => `${l.name}: ${l.why}`).join(". ")}.</span></div>
        )}
        {!!res.notReady.length && <span className="body-s text-ink-muted">{res.notReady.map((t) => t.name).join(", ")} {res.notReady.length === 1 ? "isn't" : "aren't"} checked: setup isn't finished.</span>}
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
                  <div className="nd-match__score">{c.score}<small>match</small></div>
                </div>
                {!!c.why.length && <ul className="nd-match__why m-0">{c.why.map((w) => <li key={w}><Sparkle weight="fill" /><span>{w}</span></li>)}</ul>}
                {!!c.tags.length && <div className="nd-tags">{c.tags.map((t) => <span key={t.k} className="nd-tag"><b>{t.k}</b>{t.v}</span>)}</div>}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <span className="overline text-ink-muted">{first(c.name).toUpperCase()}'S RULES ALLOW THIS BRIEF</span>
              <ul className="body-s m-0 grid list-none gap-2.5 p-0" style={{ gridTemplateColumns: "repeat(2, minmax(0,1fr))" }}>
                {c.allow.map((a) => <li key={a} className="flex items-center gap-2"><CheckCircle weight="fill" className="flex-none text-approved" />{a}</li>)}
              </ul>
              {c.possible.map((p) => <div key={p} className="nd-alert"><span className="nd-alert__icon"><Warning /></span><span className="nd-alert__text"><strong>Have a look:</strong> {p}.</span></div>)}
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-line pt-5">
              <span className="body-s flex-[1_1_260px] text-ink-muted">Agree the pick with {brand} first. Creators can't sign in to Nodd yet, so for now this picks {first(c.name)} for the campaign straight away.</span>
              {pick.isError && <span className="body-s w-full text-changes" role="alert">{(pick.error as Error).message}</span>}
              <button type="button" className="nd-btn nd-btn--primary" disabled={pick.isPending} onClick={() => pick.mutate(c.id)}>{pick.isPending ? <Spinner /> : <PaperPlaneTilt />}Invite {first(c.name)}</button>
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

function Nobody({ res, brand, retry, retrying }: { res: NonNullable<NonNullable<Data["job"]>["result"]>; brand: string; retry: () => void; retrying: boolean }) {
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <Crumb brand={brand} />
        <h1 className="display-l m-0">No creator fits this brief yet</h1>
        <span className="body-l text-ink-muted">{res.checked ? `Nodd checked all ${plural(res.checked, "creator")} in your roster. Here's why each was left out.` : "Your roster has no creators yet."}</span>
        {!!res.reasons.length && (
          <div className="nd-card p-2">
            <table className="w-full border-collapse"><tbody>
              {res.reasons.map((r, i) => (
                <tr key={r.why} className={i ? "border-t border-line" : ""}>
                  <td className="label w-[140px] px-4 py-3 align-top">{plural(r.names.length, "creator")}</td>
                  <td className="body-s px-4 py-3">{r.why[0].toUpperCase() + r.why.slice(1)}<br /><span className="text-ink-muted">{r.names.join(", ")}</span></td>
                </tr>
              ))}
            </tbody></table>
          </div>
        )}
      </section>
      <section className="flex min-w-0 flex-[1_1_560px] flex-col gap-6 p-8">
        {!!res.help.length && (
          <div className="nd-card flex flex-col gap-4 p-6">
            <span className="label">What would help</span>
            <div className="body flex flex-col gap-3">{res.help.map((h) => (
              <div key={h.text} className="flex items-center justify-between gap-3"><span>{h.text}</span><span className="nd-status nd-status--new">{h.fits} would fit</span></div>
            ))}</div>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-3">
          <button type="button" className="nd-btn nd-btn--primary" onClick={retry} disabled={retrying}>{retrying ? <Spinner /> : <ArrowsClockwise />}Find creators again</button>
        </div>
      </section>
    </>
  );
}
