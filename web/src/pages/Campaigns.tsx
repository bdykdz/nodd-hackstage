// 1.04 list view · 1.05 empty · 1.06 board view (?view=board). Same data; the List / Board switch changes the view.
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import * as ToggleGroup from "@radix-ui/react-toggle-group";
import { motion } from "motion/react";
import { Check, Clock, Kanban, ListBullets, Plus } from "@phosphor-icons/react";
import { api, type Campaign, type Campaigns as Data } from "../api";
import { TopNav } from "../components/TopNav";

const STATUS: Record<Campaign["status"], string> = { draft: "Draft", pick: "Pick a creator", review: "Your review", making: "In progress", done: "Done" };
const rise = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.2 } };

export function Campaigns() {
  const [params, setParams] = useSearchParams();
  const board = params.get("view") === "board";
  const filter = params.get("show") === "done" ? "done" : "active";
  const q = useQuery({ queryKey: ["campaigns"], queryFn: () => api<Data>("GET", "/campaigns"), refetchInterval: 15_000 });
  const all = q.data?.campaigns ?? [];
  const done = all.filter((c) => c.stage === "Done"), active = all.filter((c) => c.stage !== "Done");
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={q.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? (
        <main className="mx-auto w-full max-w-content p-8"><p className="body text-changes" role="alert">{(q.error as Error).message}</p></main>
      ) : !all.length ? <Empty view={<ViewSwitch board={board} onChange={(b) => set("view", b ? "board" : null)} />} /> : (
        <main className={`flex flex-1 flex-col gap-6 p-8 ${board ? "min-w-0" : "mx-auto w-full max-w-content"}`}>
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-col gap-2">
              <h1 className="display-l m-0">Campaigns</h1>
              <span className="body-s text-ink-muted">
                {board ? `${plural(all.length, "campaign")} by stage` : <>{plural(all.length, "campaign")}{q.data!.review ? <> · {q.data!.review} need you, see <Link to="/review" className="font-bold">Review</Link></> : null}</>}
              </span>
            </div>
            <div className="flex flex-wrap gap-3">
              {!board && (
                <Segmented label="Filter" value={filter} onChange={(v) => set("show", v === "done" ? "done" : null)}
                  items={[{ value: "active", label: `Active · ${active.length}` }, { value: "done", label: `Done · ${done.length}` }]} />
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
  if (!campaigns.length) return <div className="nd-card p-8"><p className="body m-0 text-ink-muted">Nothing here yet.</p></div>;
  return (
    <div className="nd-card overflow-x-auto px-4 py-2">
      <table className="w-full border-collapse">
        <thead>
          <tr className="caption text-left text-ink-muted">
            <th className="p-3 font-semibold">Campaign</th><th className="p-3 font-semibold">Creator</th><th className="p-3 font-semibold">Stage</th>
            <th className="p-3 font-semibold">Due</th><th className="p-3"><span className="sr">Status</span></th>
          </tr>
        </thead>
        <tbody>
          {campaigns.map((c) => (
            <motion.tr key={c.id} {...rise} className="row-link border-t border-line">
              <td className="px-3 py-3.5"><span className="flex items-center gap-3"><Logo name={c.brand} size={36} /><span className="label">{c.name}</span></span></td>
              <td className="px-3 py-3.5"><Creator c={c} size={28} /></td>
              <td className="body-s px-3 py-3.5">{c.stage}<br /><span className="text-ink-muted">{c.detail}</span></td>
              <td className="body-s px-3 py-3.5">{due(c)}</td>
              <td className="px-3 py-3.5 text-right"><Status c={c} /></td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Board({ campaigns, stages }: { campaigns: Campaign[]; stages: string[] }) {
  return (
    <div className="grid items-start gap-3 overflow-x-auto" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(190px, 1fr))` }}>
      {stages.map((s) => {
        const cs = campaigns.filter((c) => c.stage === s);
        return (
          <section key={s} aria-label={s} className="corner-l flex min-w-[190px] flex-col gap-3 bg-surface-sunk p-3">
            <div className="flex justify-between px-1 pt-1"><span className="overline">{s.toUpperCase()}</span><span className="caption text-ink-muted">{cs.length}</span></div>
            {cs.map((c) => (
              <motion.div key={c.id} layout layoutId={c.id} {...rise} transition={{ duration: 0.32 }}
                className="corner-m card-link flex flex-col gap-2.5 bg-surface p-4 shadow-hairline">
                <span className="flex items-center gap-2.5"><Logo name={c.brand} size={32} /><span className="label">{c.name}</span></span>
                <Creator c={c} size={22} />
                <span className="body-s text-ink-muted">{c.detail}</span>
                <span className="caption text-ink-muted">{c.due ? `Due ${due(c)}` : "No deadline"}</span>
              </motion.div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Empty({ view }: { view: React.ReactNode }) {
  const steps = [["Paste the brief", "The brand's email, as they wrote it"], ["Pick a creator", "Only creators whose own rules allow it"], ["Approve, then export", "You and the creator approve every script and video"]];
  return (
    <main className="mx-auto flex w-full max-w-[1000px] flex-1 flex-col gap-8 p-8">
      <div className="flex items-end justify-between"><h1 className="display-l m-0">Campaigns</h1>{view}</div>
      <div className="corner-l flex flex-col items-start gap-6 bg-surface px-10 py-12 shadow-hairline">
        <h2 className="display-m m-0">No campaigns yet</h2>
        <p className="body-l m-0 max-w-[560px] text-ink-muted">Start with a brief from a brand. Nodd finds a creator whose rules allow it and writes the scripts in their style.</p>
        <div className="flex w-full flex-wrap gap-4">
          {steps.map(([t, s], i) => (
            <div key={t} className="nd-card flex flex-[1_1_220px] flex-col gap-1.5 p-5">
              <span className="display-s text-ink-muted">{i + 1}</span><span className="title">{t}</span><span className="body-s text-ink-muted">{s}</span>
            </div>
          ))}
        </div>
        <div className="flex gap-3">
          <Link className="nd-btn nd-btn--primary" to="/campaigns/new"><Plus />New brief</Link>
          <Link className="nd-btn nd-btn--ghost" to="/roster/new">Add a creator to your roster first</Link>
        </div>
      </div>
    </main>
  );
}

function ViewSwitch({ board, onChange }: { board: boolean; onChange: (board: boolean) => void }) {
  return <Segmented label="View" value={board ? "board" : "list"} onChange={(v) => onChange(v === "board")}
    items={[{ value: "list", label: "List", icon: <ListBullets /> }, { value: "board", label: "Board", icon: <Kanban /> }]} />;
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
  if (c.status === "done") return <span className="nd-status nd-status--approved"><Check weight="bold" />Done</span>;
  return <span className="nd-status nd-status--waiting"><Clock weight="bold" />{STATUS[c.status]}</span>;
}

function Creator({ c, size }: { c: Campaign; size: number }) {
  if (!c.creator) return <span className="body-s flex items-center gap-2"><span className="nd-avatar bg-surface-sunk text-[11px]" style={{ width: size, height: size }}>–</span>Not picked yet</span>;
  return (
    <span className="body-s flex items-center gap-2">
      {c.creator.photo
        ? <img src={c.creator.photo} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size, objectPosition: "center 22%" }} />
        : <span className="nd-avatar bg-surface-sunk text-[11px]" style={{ width: size, height: size }}>{initials(c.creator.name)}</span>}
      {c.creator.name}
    </span>
  );
}

/** Brand logos will come from the campaign's data; until then, the brand's name on surface-sunk. */
function Logo({ name, size }: { name: string; size: number }) {
  return (
    <span className="inline-flex flex-none items-center justify-center bg-surface-sunk font-display font-extrabold text-ink"
      style={{ width: size, height: size, borderRadius: size > 32 ? 11 : 10, fontSize: size > 32 ? 10 : 9 }} aria-hidden="true">
      {name.toLowerCase().replace(/[^a-zăâîșț]/g, "").slice(0, 4)}
    </span>
  );
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const initials = (n: string) => n.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("");
function due(c: Campaign) {
  if (c.stage === "Done") return "Done";
  if (!c.due) return "—";
  return new Date(c.due).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}
