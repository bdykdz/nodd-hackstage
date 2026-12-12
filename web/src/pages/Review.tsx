// 1.07 items waiting · 1.08 nothing waiting. Everything waiting on the agency across campaigns, sorted by campaign
// deadline. J and K move between items, Enter opens the selected one (as the hint bar shows).
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { ArrowRight } from "@phosphor-icons/react";
import { api, type Campaign, type Review as Data } from "../api";
import { TopNav } from "../components/TopNav";
import { Logo } from "../components/Logo";

const today = () => new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", "").toUpperCase();
const rise = { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.2 } };
const sub = (c: Campaign) => [c.name, c.creator?.name].filter(Boolean).join(" · ");
function dueWords(c: Campaign) {
  if (!c.due) return "No deadline";
  const d = new Date(c.due), days = Math.round((d.getTime() - Date.now()) / 864e5);
  return `Due ${days >= 0 && days < 7 ? d.toLocaleDateString("en-GB", { weekday: "long" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}`;
}

export function Review() {
  const q = useQuery({ queryKey: ["review"], queryFn: () => api<Data>("GET", "/review"), refetchInterval: 15_000 });
  const items = q.data?.items ?? [];
  const [sel, setSel] = useState(0);
  const nav = useNavigate();
  const open = (c?: Campaign) => c && nav(`/campaigns/${c.id}`);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey || !items.length) return;
      if (e.key === "j") { setSel((i) => Math.min(items.length - 1, i + 1)); e.preventDefault(); }
      else if (e.key === "k") { setSel((i) => Math.max(0, i - 1)); e.preventDefault(); }
      else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement)) { open(items[sel]); e.preventDefault(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [items, sel]);
  useEffect(() => { if (sel >= items.length) setSel(Math.max(0, items.length - 1)); }, [items.length, sel]);

  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={q.data?.review} />
      {q.isPending ? <main className="flex-1" aria-busy="true" /> : q.isError ? (
        <main className="p-16"><p className="body text-changes" role="alert">{(q.error as Error).message}</p></main>
      ) : !items.length ? <Nothing coming={q.data!.campaigns.filter((c) => c.stage !== "Done")} /> : (
        <div className="flex min-w-0 flex-1 flex-wrap">
          <main className="flex min-w-0 max-w-[980px] flex-[999_1_720px] flex-col gap-8 px-16 pt-12 pb-8">
            <div className="flex flex-col gap-3">
              <span className="overline text-ink-muted">{today()} · SORTED BY DEADLINE</span>
              <h1 className="display-l m-0">{items.length === 1 ? "1 thing needs you" : `${items.length} things need you`}</h1>
              <span className="body-l text-ink-muted">Waiting items stay here until they're answered.</span>
            </div>
            <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Waiting on you">
              {items.map((c, i) => (
                <motion.li key={c.id} {...rise} aria-current={i === sel ? "true" : undefined}
                  onClick={() => setSel(i)} onDoubleClick={() => open(c)}
                  className="corner-l grid cursor-pointer items-center gap-4 p-5 transition-shadow"
                  style={{ gridTemplateColumns: "40px 48px minmax(0,1fr) auto", background: i === sel ? "var(--surface)" : undefined, boxShadow: i === sel ? "var(--shadow-hairline), var(--shadow-lift)" : undefined }}>
                  <span className="display-s text-ink-muted">{i + 1}</span>
                  <Logo name={c.brand} size={48} />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="font-sans text-[24px] font-semibold leading-[1.2]">{c.task}</span>
                    <span className="body-s text-ink-muted">{sub(c)}</span>
                  </span>
                  <span className="flex flex-col items-end gap-2"><span className="caption text-ink-muted">{dueWords(c)}</span></span>
                </motion.li>
              ))}
            </ol>
            <div className="mt-auto flex flex-wrap items-center gap-3 rounded-pill bg-surface p-4" style={{ boxShadow: "var(--shadow-hairline), var(--shadow-float)" }}>
              {items.length > 1 && <button className="nd-btn nd-btn--ghost" onClick={() => setSel((i) => (i + 1) % items.length)}><kbd>J</kbd>Next</button>}
              <button className="nd-btn nd-btn--primary nd-btn--touch ml-auto px-7" onClick={() => open(items[sel])}>
                <ArrowRight />Start with {items[sel]?.brand}<kbd className="ml-1" style={{ background: "var(--surface-dark)", color: "var(--ink-inverse)" }}>↵</kbd>
              </button>
            </div>
          </main>
          <aside className="max-w-[360px] flex-[1_1_300px] pt-12 pr-8 pb-8">
            <div className="overline pb-2 text-ink-muted">ALL CAMPAIGNS</div>
            {q.data!.campaigns.map((c) => (
              <Link key={c.id} to={`/campaigns/${c.id}`} className="flex items-center gap-2.5 border-t border-line py-2.5 no-underline">
                <Logo name={c.brand} size={28} />
                <span className="min-w-0 flex-1"><span className="label block">{c.name}</span><span className="caption text-ink-muted">{c.detail}</span></span>
              </Link>
            ))}
          </aside>
        </div>
      )}
    </div>
  );
}

function Nothing({ coming }: { coming: Campaign[] }) {
  return (
    <main className="flex max-w-[900px] flex-1 flex-col gap-6 px-16 py-12">
      <span className="overline text-ink-muted">{today()}</span>
      <h1 className="display-l m-0">Nothing needs you right now</h1>
      <p className="body-l m-0 text-ink-muted">Scripts and videos come here as soon as they need your answer.{coming.length ? " Coming up next:" : ""}</p>
      {!!coming.length && (
        <div>
          {coming.map((c) => (
            <Link key={c.id} to={`/campaigns/${c.id}`} className="flex items-center gap-3 border-t border-line py-3 no-underline">
              <Logo name={c.brand} size={32} />
              <span className="flex-1"><span className="label block">{c.name}</span><span className="caption text-ink-muted">{c.detail}</span></span>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
