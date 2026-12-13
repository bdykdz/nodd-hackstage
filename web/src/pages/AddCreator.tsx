// 2.04–2.05 Add a creator: their TikTok handle and a few details, then Nodd reads them from the TikTok package
// (steps shown as they happen). 2.06, checking the proposed style rows, is on the creator's page ("Looks right").
// 2.07, the invite, comes with the creator app.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, CircleNotch, Circle, SealCheck } from "@phosphor-icons/react";
import { api, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { useT } from "../i18n";

type Pkg = { creators: { handle: string; name: string | null; verified: boolean; fans: number | null; talent: string | null }[]; ready: boolean };
type Step = { k: string; v?: Record<string, unknown>; state: "done" | "now" | "todo" };
type Reading = { name: string; handle: string; job: { status: string; steps: Step[]; error: string | null; result: { lines?: number } | null } | null };
export const compact = (n: number | null | undefined, lang: string) => (n == null ? null : new Intl.NumberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(n));

export function AddCreator() {
  const { t, tc, te, lang } = useT(), nav = useNavigate(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const pkg = useQuery({ queryKey: ["package"], queryFn: () => api<Pkg>("GET", "/roster/package") });
  const [f, setF] = useState({ handle: "", name: "", email: "", rate: "", brands: "" });
  const [id, setId] = useState<string | null>(null);
  const free = (pkg.data?.creators || []).filter((c) => !c.talent);
  const pick = (h: string) => { const c = free.find((x) => x.handle.toLowerCase() === h.replace(/^@/, "").toLowerCase()); setF((o) => ({ ...o, handle: h, name: o.name || (c?.name ?? "") })); };
  const add = useMutation({ mutationFn: (without: boolean) => api<{ id: string; job: unknown }>("POST", "/roster/add", { ...f, without }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["roster"] }); if (r.job) setId(r.id); else nav(`/roster/${r.id}`); } });
  const reading = useQuery({ queryKey: ["reading", id], enabled: !!id, queryFn: () => api<Reading>("GET", `/roster/${id}/reading`),
    refetchInterval: (q) => (q.state.data?.job && ["done", "failed"].includes(q.state.data.job.status) ? false : 1500) });
  const j = reading.data?.job;
  const steps: Step[] = j?.status === "done" ? [{ k: "add.found", state: "done", v: {} }, { k: "add.rows", state: "done" }, { k: "add.phrases", state: "done" }].map((s) => ({ ...s, v: s.v || {} })) as Step[]
    : j?.steps?.length ? j.steps : [{ k: "add.find", v: { handle: f.handle.replace(/^@/, "") }, state: "now" }];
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
          <form className="nd-card flex flex-col gap-4 p-6" onSubmit={(e) => { e.preventDefault(); if (f.handle && f.name && !add.isPending) add.mutate(false); }}>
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
            <div className="flex items-center justify-between gap-3">
              <span className="caption text-ink-muted">{t("add.private")}</span>
              <span className="flex flex-wrap justify-end gap-2">
                <button type="button" className="nd-btn nd-btn--ghost h-10" disabled={!f.name || add.isPending} onClick={() => add.mutate(true)} title={t("add.withoutHint")}>{t("add.without")}</button>
                <button className="nd-btn nd-btn--primary h-10" disabled={!f.handle || !f.name || add.isPending}>{add.isPending ? <Spinner /> : <ArrowRight />}{t("add.read")}</button>
              </span>
            </div>
          </form>
        ) : (
          <div className="nd-card flex flex-col gap-4 p-6">
            <span className="label">{t("add.reading", { name: reading.data?.name || f.name })}</span>
            <ol className="m-0 flex list-none flex-col gap-3 p-0">{steps.map((s, i) => (
              <li key={i} className={`body-s flex items-center gap-3 ${s.state === "todo" ? "text-ink-muted" : ""}`}>
                {s.state === "done" ? <Check weight="bold" className="text-accent" /> : s.state === "now" && j?.status !== "failed" ? <CircleNotch className="animate-spin" /> : <Circle />}
                {s.k === "add.found" && j?.status === "done" ? t("add.foundShort") : tc({ k: s.k, v: s.v || {} })}</li>))}</ol>
            {j?.status === "failed" && <div className="nd-alert nd-alert--error"><span className="nd-alert__text">{j.error}</span></div>}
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
