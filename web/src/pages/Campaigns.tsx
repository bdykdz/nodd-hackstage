// 1.04 list view · 1.05 empty · 1.06 board view (?view=board). Same data; the List / Board switch changes the view.
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { motion } from "motion/react";
import { Check, Clock, Kanban, ListBullets, Plus } from "@phosphor-icons/react";
import { api, campaignHref, type Campaign, type Campaigns as Data } from "../api";
import { TopNav } from "../components/TopNav";
import { Logo } from "../components/Logo";
import { useT } from "../i18n";

const rise = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.2 } };

export function Campaigns() {
  const [params, setParams] = useSearchParams();
  const board = params.get("view") === "board";
  const filter = params.get("show") === "done" ? "done" : "active";
  const q = useQuery({ queryKey: ["campaigns"], queryFn: () => api<Data>("GET", "/campaigns"), refetchInterval: 60_000 }); // live updates carry changes; a backstop
  const all = q.data?.campaigns ?? [];
  const done = all.filter((c) => c.stage === "Done"), active = all.filter((c) => c.stage !== "Done");
  const { t, te } = useT();
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={q.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? (
        <main className="mx-auto w-full max-w-content p-8"><p className="body text-changes" role="alert">{te(q.error)}</p></main>
      ) : !all.length ? <Empty view={<ViewSwitch board={board} onChange={(b) => set("view", b ? "board" : null)} />} /> : (
        <main className={`flex flex-1 flex-col gap-6 p-8 ${board ? "min-w-0" : "mx-auto w-full max-w-content"}`}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <h1 className="display-l m-0">{t("nav.campaigns")}</h1>
              <span className="body-s text-ink-muted">
                {board ? t("camps.byStage", { n: all.length }) : <>{t("camps.count", { n: all.length })}{q.data!.review ? <> · {t("camps.needYou", { n: q.data!.review })} <Link to="/review" className="font-bold">{t("nav.review")}</Link></> : null}</>}
              </span>
            </div>
            <div className="flex flex-wrap gap-3">
              {!board && (
                <Segmented label={t("camps.filter")} value={filter} onChange={(v) => set("show", v === "done" ? "done" : null)}
                  items={[{ value: "active", label: t("camps.active", { n: active.length }) }, { value: "done", label: t("camps.done", { n: done.length }) }]} />
              )}
              <ViewSwitch board={board} onChange={(b) => set("view", b ? "board" : null)} />
            </div>
          </div>
          {board ? <Board campaigns={all} stages={q.data!.stages} /> : <List campaigns={filter === "done" ? done : active} />}
        </main>
      )}
    </div>
  );
}

function List({ campaigns }: { campaigns: Campaign[] }) {
  const nav = useNavigate(), { t, tc } = useT();
  if (!campaigns.length) return <div className="nd-card p-8"><p className="body m-0 text-ink-muted">{t("camps.nothing")}</p></div>;
  return (
    <div className="nd-card overflow-x-auto px-4 py-2">
      <table className="w-full border-collapse">
        <thead>
          <tr className="caption text-left text-ink-muted">
            <th className="p-3 font-semibold">{t("camps.col.campaign")}</th><th className="p-3 font-semibold">{t("camps.col.creator")}</th><th className="p-3 font-semibold">{t("camps.col.stage")}</th>
            <th className="p-3 font-semibold">{t("camps.col.due")}</th><th className="p-3"><span className="sr">{t("camps.col.status")}</span></th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => (
            <motion.tr key={c.id} {...rise} className="row-link cursor-pointer border-t border-line" onClick={() => nav(campaignHref(c))}>
              <td className="px-3 py-3.5"><span className="flex items-center gap-3"><Logo name={c.brand} size={36} /><Link to={campaignHref(c)} className="label no-underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link></span></td>
              <td className="px-3 py-3.5"><Creator c={c} size={28} /></td>
              <td className="body-s px-3 py-3.5">{t(`stage.${c.stage}`)}<br /><span className="text-ink-muted">{tc(c.detail)}</span></td>
              <td className="body-s px-3 py-3.5"><Due c={c} /></td>
              <td className="px-3 py-3.5 text-right"><Status c={c} /></td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Board({ campaigns, stages }: { campaigns: Campaign[]; stages: string[] }) {
  const nav = useNavigate(), { t, tc, dayShort } = useT();
  return (
    <div className="grid items-start gap-3 overflow-x-auto" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(190px, 1fr))` }}>
      {stages.map((s) => {
        const cs = campaigns.filter((c) => c.stage === s);
        return (
          <section key={s} aria-label={t(`stage.${s}`)} className="corner-l flex min-w-[190px] flex-col gap-3 bg-surface-sunk p-3">
            <div className="flex justify-between px-1 pt-1"><span className="overline">{t(`stage.${s}`).toUpperCase()}</span><span className="caption text-ink-muted">{cs.length}</span></div>
            {cs.map((c) => (
              <motion.div key={c.id} layout layoutId={c.id} {...rise} transition={{ duration: 0.32 }} onClick={() => nav(campaignHref(c))}
                className="corner-m card-link flex cursor-pointer flex-col gap-2.5 bg-surface p-4 shadow-hairline">
                <span className="flex items-center gap-2.5"><Logo name={c.brand} size={32} /><Link to={campaignHref(c)} className="label no-underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link></span>
                <Creator c={c} size={22} />
                <span className="body-s text-ink-muted">{tc(c.detail)}</span>
                <span className="caption text-ink-muted">{c.due ? t("due.on", { date: dayShort(c.due) }) : t("due.none")}</span>
              </motion.div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Empty({ view }: { view: React.ReactNode }) {
  const { t } = useT();
  const steps = [1, 2, 3].map((i) => [t(`empty.s${i}`), t(`empty.s${i}sub`)]);
  return (
    <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-8 p-8">
      <div className="flex items-end justify-between"><h1 className="display-l m-0">{t("nav.campaigns")}</h1>{view}</div>
      <div className="corner-l flex flex-col items-start gap-6 bg-surface px-10 py-12 shadow-hairline">
        <h2 className="display-m m-0">{t("empty.title")}</h2>
        <p className="body-l m-0 max-w-[560px] text-ink-muted">{t("empty.sub")}</p>
        <div className="flex w-full flex-wrap gap-4">
          {steps.map(([h, s], i) => (
            <div key={h} className="nd-card flex flex-[1_1_220px] flex-col gap-1.5 p-5">
              <span className="display-s text-ink-muted">{i + 1}</span><span className="title">{h}</span><span className="body-s text-ink-muted">{s}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-3">
          <Link className="nd-btn nd-btn--primary" to="/campaigns/new"><Plus />{t("nav.newBrief")}</Link>
          <Link className="nd-btn nd-btn--ghost" to="/roster/new">{t("empty.addCreator")}</Link>
        </div>
      </div>
    </main>
  );
}

function ViewSwitch({ board, onChange }: { board: boolean; onChange: (board: boolean) => void }) {
  const { t } = useT();
  return <Segmented label={t("camps.view")} value={board ? "board" : "list"} onChange={(v) => onChange(v === "board")}
    items={[{ value: "list", label: t("camps.list"), icon: <ListBullets /> }, { value: "board", label: t("camps.board"), icon: <Kanban /> }]} />;
}

function Segmented({ label, value, onChange, items }: { label: string; value: string; onChange: (v: string) => void; items: { value: string; label: string; icon?: React.ReactNode }[] }) {
  return (
    <ToggleGroup.Root type="single" aria-label={label} value={value} onValueChange={(v) => v && onChange(v)} className="inline-flex gap-1 rounded-pill bg-surface-sunk p-1">
      {items.map((it) => (
        <ToggleGroup.Item key={it.value} value={it.value} className={`nd-btn h-9 text-[14px] ${it.value === value ? "bg-surface shadow-hairline" : "nd-btn--ghost"}`}>
          {it.icon}{it.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

function Status({ c }: { c: Campaign }) {
  const { t } = useT();
  if (c.status === "done") return <span className="nd-status nd-status--approved"><Check weight="bold" />{t("status.done")}</span>;
  return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t(`status.${c.status}`)}</span>;
}

function Creator({ c, size }: { c: Campaign; size: number }) {
  const { t } = useT();
  if (!c.creator) return <span className="body-s flex items-center gap-2"><span className="nd-avatar bg-surface-sunk text-[11px]" style={{ width: size, height: size }}>–</span>{t("camps.notPicked")}</span>;
  return (
    <span className="body-s flex items-center gap-2">
      {c.creator.photo
        ? <img src={c.creator.photo} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size, objectPosition: "center 22%" }} />
        : <span className="nd-avatar bg-surface-sunk text-[11px]" style={{ width: size, height: size }}>{initials(c.creator.name)}</span>}
      {c.creator.name}
    </span>
  );
}

const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
function Due({ c }: { c: Campaign }) {
  const { t, dayShort } = useT();
  return <>{c.stage === "Done" ? t("status.done") : c.due ? dayShort(c.due) : "—"}</>;
}
