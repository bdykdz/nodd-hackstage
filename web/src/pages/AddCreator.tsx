// 2.04–2.05 Add a creator: their TikTok handle and a few details, then Nodd reads them from the TikTok package
// (steps shown as they happen). 2.06, checking the proposed style rows, is on the creator's page ("Looks right").
// 2.07, the invite, comes with the creator app. A handle the package doesn't have gets a quote: reading it from TikTok
// costs money (the colleague's pipeline), so it starts only with "Read from TikTok · at most $3", and the steps show here.
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleNotch, Circle, CurrencyDollar, Info, SealCheck } from "@phosphor-icons/react";
import { api, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { useT } from "../i18n";

type Pkg = { creators: { handle: string; name: string | null; verified: boolean; fans: number | null; talent: string | null }[]; ready: boolean };
type Step = { k: string; v?: Record<string, unknown>; state: "done" | "now" | "todo" | "info" };
type Quote = { handle: string; clips: number; low: number; high: number; max: number; minutes: [number, number]; ready: boolean };
type Reading = { name: string; handle: string; job: { status: string; steps: Step[]; error: string | null; result: { lines?: number } | null } | null;
  pipeline: { status: string; max: number; usd: number | null; minutes: [number, number] } | null };
const usd = (n: number) => n.toFixed(2);
export const compact = (n: number | null | undefined, lang: string) => (n == null ? null : new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(n));

export function AddCreator() {
  const { t, tc, te, lang } = useT(), nav = useNavigate(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const pkg = useQuery({ queryKey: ["package"], queryFn: () => api<Pkg>("GET", "/roster/package") });
  const [f, setF] = useState({ handle: "", name: "", email: "", rate: "", brands: "" });
  const [params] = useSearchParams();
  const [id, setId] = useState<string | null>(params.get("reading"));
  const [quote, setQuote] = useState<Quote | null>(null);
  const free = (pkg.data?.creators || []).filter((c) => !c.talent);
  const pick = (h: string) => { setQuote(null); const c = free.find((x) => x.handle.toLowerCase() === h.replace(/^@/, "").toLowerCase()); setF((o) => ({ ...o, handle: h, name: o.name || (c?.name ?? "") })); };
  // without: no TikTok; buy: the agency's click on the quote, with the maximum it showed
  const add = useMutation({ mutationFn: (o: { without?: boolean; max?: number }) => api<{ id: string | null; job: unknown; quote?: Quote }>("POST", "/roster/add", { ...f, without: !!o.without, ...(o.max != null ? { buy: true, max: o.max } : {}) }),
    onSuccess: (r) => { if (r.quote) { setQuote(r.quote); return; } qc.invalidateQueries({ queryKey: ["roster"] }); if (r.job && r.id) setId(r.id); else if (r.id) nav(`/roster/${r.id}`); } });
  const reading = useQuery({ queryKey: ["reading", id], enabled: !!id, queryFn: () => api<Reading>("GET", `/roster/${id}/reading`),
    refetchInterval: (q) => (q.state.data?.job && ["done", "failed"].includes(q.state.data.job.status) ? false : 1500) });
  const j = reading.data?.job, pl = reading.data?.pipeline;
  const shown = (j?.steps || []).filter((s) => s.state !== "info"), info = (j?.steps || []).filter((s) => s.state === "info");
  const steps: Step[] = j?.status === "done" ? [...(pl?.usd != null ? [{ k: "add.pRead", state: "done", v: { usd: usd(pl.usd) } }] : []), { k: "add.found", state: "done", v: {} }, { k: "add.rows", state: "done" }, { k: "add.phrases", state: "done" }].map((s) => ({ ...s, v: s.v || {} })) as Step[]
    : shown.length ? shown : [pl ? { k: "add.pScrape", v: { clips: 50 }, state: "now" } : { k: "add.find", v: { handle: (reading.data?.handle || f.handle).replace(/^@/, "") }, state: "now" }];
  const name = reading.data?.name || f.name;
  const field = (k: keyof typeof f, label: string, ph = "", type = "text") => (
    <label className="nd-field"><span className="label">{label}</span>
      <input className="nd-input" type={type} placeholder={ph} value={f[k]} list={k === "handle" ? "pkg" : undefined}
        onChange={(e) => (k === "handle" ? pick(e.target.value) : setF({ ...f, [k]: e.target.value }))} /></label>);
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <main className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-8 py-8">
        <div className="flex flex-col gap-1">
          <h1 className="display-l m-0">{t("add.title")}</h1>
          <span className="body-s text-ink-muted">{t("add.sub")}</span>
        </div>
        {!id ? (
          <form className="nd-card flex flex-col gap-4 p-6" onSubmit={(e) => { e.preventDefault(); if (f.handle && f.name && !add.isPending && !quote) add.mutate({}); }}>
            {field("handle", t("add.handle"), "@")}
            <datalist id="pkg">{free.map((c) => <option key={c.handle} value={c.handle}>{c.name}{c.fans != null ? ` · ${compact(c.fans, lang)}` : ""}</option>)}</datalist>
            {pkg.data && !pkg.data.ready && <span className="caption text-ink-muted">{t("add.noPackage")}</span>}
            {!!free.length && <div className="flex flex-wrap gap-2">{free.map((c) => (
              <button key={c.handle} type="button" className="nd-chip" aria-pressed={f.handle.replace(/^@/, "").toLowerCase() === c.handle.toLowerCase()} onClick={() => pick(c.handle)}>
                @{c.handle}{c.verified && <SealCheck weight="fill" />}{c.fans != null ? ` · ${compact(c.fans, lang)}` : ""}</button>))}</div>}
            {field("name", t("add.name"))}
            {field("email", t("add.email"), "", "email")}
            <div className="grid grid-cols-2 gap-4">{field("rate", t("add.rate"), t("add.ratePh"))}{field("brands", t("add.brands"), t("add.brandsPh"))}</div>
            {add.isError && <div className="nd-alert nd-alert--error"><span className="nd-alert__text">{te(add.error)}</span></div>}
            {quote && (
              <div className="nd-alert nd-alert--info" role="status"><span className="nd-alert__icon"><Info /></span>
                <span className="nd-alert__text flex flex-col gap-1">
                  <strong>{t("add.quoteTitle", { handle: quote.handle })}</strong>
                  {quote.ready ? <>
                    <span>{t("add.quoteBody", { clips: quote.clips, low: usd(quote.low), high: usd(quote.high), from: quote.minutes[0], to: quote.minutes[1], max: usd(quote.max) })}</span>
                    <span className="caption text-ink-muted">{t("add.quoteWho")}</span>
                  </> : <span>{t("add.noPipeline")}</span>}
                </span>
              </div>)}
            <div className="flex items-center justify-between gap-3">
              <span className="caption text-ink-muted">{t("add.private")}</span>
              <span className="flex flex-wrap justify-end gap-2">
                <button type="button" className="nd-btn nd-btn--ghost h-10" disabled={!f.name || add.isPending} onClick={() => add.mutate({ without: true })} title={t("add.withoutHint")}>{t("add.without")}</button>
                {quote ? (quote.ready && <button type="button" className="nd-btn nd-btn--primary h-10" disabled={!f.name || add.isPending} onClick={() => add.mutate({ max: quote.max })}>{add.isPending ? <Spinner /> : <CurrencyDollar />}{t("add.buy", { max: usd(quote.max) })}</button>)
                  : <button className="nd-btn nd-btn--primary h-10" disabled={!f.handle || !f.name || add.isPending}>{add.isPending ? <Spinner /> : <ArrowRight />}{t("add.read")}</button>}
              </span>
            </div>
          </form>
        ) : (
          <div className="nd-card flex flex-col gap-4 p-6">
            <span className="label">{t("add.reading", { name })}</span>
            <ol className="m-0 flex list-none flex-col gap-3 p-0">{steps.map((s, i) => (
              <li key={i} className={`body-s flex items-center gap-3 ${s.state === "todo" ? "text-ink-muted" : ""}`}>
                {s.state === "done" ? <Check weight="bold" className="text-accent" /> : s.state === "now" && j?.status !== "failed" ? <CircleNotch className="animate-spin" /> : <Circle />}
                {s.k === "add.found" && j?.status === "done" ? t("add.foundShort") : tc({ k: s.k, v: s.v || {} })}</li>))}</ol>
            {j && !["done", "failed"].includes(j.status) && info.map((s, i) => <span key={i} className="caption text-ink-muted">{tc({ k: s.k, v: s.v || {} })}</span>)}
            {pl && j && !["done", "failed"].includes(j.status) && <span className="body-s text-ink-muted">{t("add.leave", { from: pl.minutes[0], to: pl.minutes[1], name })}</span>}
            {j?.status === "failed" && <>
              <div className="nd-alert nd-alert--error"><span className="nd-alert__text">{j.error}</span></div>
              {pl?.usd != null && <span className="body-s">{t(pl.status === "done" || pl.usd < pl.max ? "add.paid" : "add.paidMax", { usd: usd(pl.usd) })}</span>}
              <div className="flex items-center justify-between gap-3">
                <span className="body-s text-ink-muted">{t("add.failedStays", { name })}</span>
                <button className="nd-btn nd-btn--ghost h-10" onClick={() => nav(`/roster/${id}`)}><ArrowRight />{t("add.openPage")}</button>
              </div></>}
            {j?.status === "done" && pl?.usd != null && <span className="body-s text-ink-muted">{t("add.paid", { usd: usd(pl.usd) })}</span>}
            {j?.status === "done" && (
              <div className="flex items-center justify-between gap-3">
                <span className="body-s text-ink-muted">{t("add.done", { n: j.result?.lines ?? 0 })}</span>
                <button className="nd-btn nd-btn--primary h-10" onClick={() => nav(`/roster/${id}`)}><ArrowRight />{t("add.check")}</button>
              </div>)}
            <span className="caption text-ink-muted">{t("add.inviteLater")}</span>
          </div>
        )}
      </main>
    </div>
  );
}
