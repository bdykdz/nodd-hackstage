// Pieces several screens share: the progress steps list (done, now, to do) and the brief card.
import { motion } from "motion/react";
import { Check } from "@phosphor-icons/react";
import type { Brief, Step } from "../api";

const longDate = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }).replace(",", "");

export function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-live="polite">
      {steps.map((s, i) => (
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
  );
}

export function BriefCard({ brief }: { brief: Brief }) {
  const rows = [["Product", brief.product], ["Goal", brief.goal], ["Audience", brief.audience], ["Placement", brief.placement], ["Brand rules", brief.rules.join(" ")], ["Deadline", brief.due ? longDate(brief.due) : ""]].filter(([, v]) => v);
  return (
    <div className="nd-card flex flex-col gap-4 p-6">
      <span className="label">The brief</span>
      {rows.length ? (
        <dl className="body-s m-0 grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
          {rows.map(([k, v]) => [<dt key={k + "t"} className="text-ink-muted">{k}</dt>, <dd key={k} className="m-0">{v}</dd>])}
        </dl>
      ) : <p className="body-s m-0 whitespace-pre-wrap">{brief.text}</p>}
    </div>
  );
}
