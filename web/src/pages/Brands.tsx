// Brands (asked for by the owner, 2026-12-13; no artboard, built from the roster's patterns): every brand with its logo
// and kept assets, and one brand's page with its labelled assets (add, relabel, remove), its rules from past briefs and
// its campaigns. A brand's assets go with every campaign of that brand that isn't done.
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowLeft, Check, Plus } from "@phosphor-icons/react";
import { api, type Asset, type BrandPage as Page, type BrandRow, type Review, type Role } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { AssetRow, Lightbox, ROLES, Thumb, Uploader } from "../components/Assets";
import { useT } from "../i18n";

export function BrandMark({ b, size = 48 }: { b: { name: string; logo: string | null }; size?: number }) {
  return b.logo ? <img src={b.logo} alt="" className="flex-none rounded-full bg-surface object-contain p-1.5" style={{ width: size, height: size, boxShadow: "var(--shadow-hairline)" }} />
    : <span className="nd-avatar flex-none" style={{ width: size, height: size, background: "var(--surface-sunk)", fontSize: size * 0.36 }}>{b.name.slice(0, 2).toUpperCase()}</span>;
}

export function Brands() {
  const { t, te } = useT(), nav = useNavigate(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({ queryKey: ["brands"], queryFn: () => api<{ brands: BrandRow[] }>("GET", "/brands") });
  const [name, setName] = useState<string | null>(null);
  const [open, setOpen] = useState<Asset | null>(null);
  const make = useMutation({ mutationFn: (n: string) => api<Page>("POST", "/brands", { name: n }), onSuccess: (b) => { qc.invalidateQueries({ queryKey: ["brands"] }); nav(`/brands/${b.id}`); } });
  const d = q.data;
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <Lightbox a={open} onClose={() => setOpen(null)} />
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-8 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="display-l m-0">{t("nav.brands")}</h1>
            {d && <span className="body-s text-ink-muted">{t("brands.count", { n: d.brands.length })}</span>}
          </div>
          {name === null ? <button type="button" className="nd-btn nd-btn--primary h-10" onClick={() => setName("")}><Plus />{t("brands.add")}</button> : (
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) make.mutate(name.trim()); }}>
              <input autoFocus className="nd-input h-10" style={{ width: 260 }} placeholder={t("brands.namePh")} aria-label={t("brands.name")} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setName(null)} />
              <button className="nd-btn nd-btn--primary h-10" disabled={!name.trim() || make.isPending}>{make.isPending ? <Spinner /> : <Check />}{t("brands.make")}</button>
            </form>
          )}
        </div>
        {make.isError && <p className="body-s m-0 text-changes" role="alert">{te(make.error)}</p>}
        {d && (!d.brands.length ? <div className="nd-card p-8"><p className="body m-0 text-ink-muted">{t("brands.none")}</p></div> : (
          <div className="grid gap-4" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))" }}>
            {d.brands.map((b) => (
              <motion.div key={b.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="nd-card card-link flex cursor-pointer flex-col gap-4 p-5" onClick={() => nav(`/brands/${b.id}`)}>
                <div className="flex items-center gap-3">
                  <BrandMark b={b} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Link to={`/brands/${b.id}`} className="label truncate no-underline" onClick={(e) => e.stopPropagation()}>{b.name}</Link>
                    <span className="caption truncate text-ink-muted">{[b.category, t("brands.campaigns", { n: b.campaigns })].filter(Boolean).join(" · ")}</span>
                  </span>
                </div>
                {b.assets.length ? (
                  <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>{b.assets.slice(0, 8).map((a) => <Thumb key={a.id} a={a} size={48} onOpen={setOpen} />)}
                    {b.assets.length > 8 && <span className="caption self-center text-ink-muted">+{b.assets.length - 8}</span>}</div>
                ) : <span className="body-s text-ink-muted">{t("brands.noAssets")}</span>}
              </motion.div>
            ))}
          </div>
        ))}
      </main>
    </div>
  );
}

export function BrandPage() {
  const { id = "" } = useParams(), { t, te, dayMonth } = useT(), qc = useQueryClient();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({ queryKey: ["brand", id], queryFn: () => api<Page>("GET", `/brands/${id}`) });
  const [open, setOpen] = useState<Asset | null>(null);
  const done = () => { qc.invalidateQueries({ queryKey: ["brand", id] }); qc.invalidateQueries({ queryKey: ["brands"] }); qc.invalidateQueries({ queryKey: ["campaign"] }); };
  const add = useMutation({ mutationFn: async (files: { name: string; dataUrl: string; role: Role }[]) => { for (const f of files) await api("POST", `/brands/${id}/assets`, f); }, onSettled: done });
  const relabel = useMutation({ mutationFn: ({ a, role }: { a: Asset; role: Role }) => api("PATCH", `/brands/${id}/assets/${a.id}`, { role }), onSettled: done });
  const remove = useMutation({ mutationFn: (a: Asset) => api("DELETE", `/brands/${id}/assets/${a.id}`), onSettled: done });
  const b = q.data, busy = add.isPending || relabel.isPending || remove.isPending, err = add.error || relabel.error || remove.error;
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <Lightbox a={open} onClose={() => setOpen(null)} />
      {q.isError ? <main className="p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main> : !b ? <main className="flex-1" aria-busy="true" /> : (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <section className="flex min-w-0 flex-[1_1_520px] flex-col gap-6 p-8">
            <div className="flex flex-col gap-2">
              <div className="body-s flex items-center gap-1 text-ink-muted"><Link to="/brands" className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{t("nav.brands")}</Link> / {b.name}</div>
              <div className="flex items-center gap-4"><BrandMark b={b} size={64} /><h1 className="display-l m-0">{b.name}</h1></div>
              <span className="body-s text-ink-muted">{[b.category, b.products, t("brands.campaigns", { n: b.campaigns })].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between"><span className="overline text-ink-muted">{t("brands.assets").toUpperCase()}</span><span className="caption text-ink-muted">{t("asset.n", { n: b.assets.length })}</span></div>
              <p className="body-s m-0 max-w-[560px] text-ink-muted">{t("brands.assetsSub")}</p>
              <div className="nd-card flex flex-col px-5 py-3">
                {!b.assets.length && <span className="body-s py-2 text-ink-muted">{t("brands.noAssets")}</span>}
                {ROLES.map((r) => { const xs = b.assets.filter((a) => a.role === r); return xs.length ? (
                  <div key={r} className="flex flex-col border-b border-line py-2 last:border-b-0">
                    <span className="caption pt-1 font-semibold text-ink-muted">{t(`role.${r}`)}</span>
                    {xs.map((a) => <AssetRow key={a.id} a={a} onOpen={setOpen} busy={busy} onRole={(role) => relabel.mutate({ a, role })} onRemove={() => remove.mutate(a)} />)}
                  </div>) : null; })}
                <div className="pt-3 pb-1"><Uploader busy={add.isPending} onAdd={(fs) => add.mutateAsync(fs)} /></div>
              </div>
              {err && <span className="body-s text-changes" role="alert">{te(err)}</span>}
            </div>
          </section>
          <section className="flex min-w-0 flex-[1_1_420px] flex-col gap-6 border-l border-line bg-surface p-8">
            <div className="flex flex-col gap-2">
              <span className="overline text-ink-muted">{t("brands.rules").toUpperCase()}</span>
              {b.rules.length ? <ol className="body-s m-0 flex flex-col gap-1.5 pl-5">{b.rules.map((r) => <li key={r}>{r}</li>)}</ol> : <span className="body-s text-ink-muted">{t("brands.noRules")}</span>}
              {b.restrictions && <p className="body-s m-0 whitespace-pre-wrap">{b.restrictions}</p>}
            </div>
            <div className="flex flex-col gap-1">
              <span className="overline pb-1 text-ink-muted">{t("brands.past").toUpperCase()}</span>
              {b.past.length ? b.past.map((c) => (
                <Link key={c.id} to={`/campaigns/${c.id}`} className="row-link flex items-center justify-between gap-3 rounded-m px-3 py-2.5 no-underline">
                  <span className="label min-w-0 truncate">{c.title || b.name}</span>
                  <span className="caption flex-none text-ink-muted">{c.done ? t("brands.done") : dayMonth(c.at)}</span>
                </Link>
              )) : <span className="body-s text-ink-muted">{t("brands.noPast")}</span>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
