// Pieces several screens share: the progress steps list (done, now, to do) and the brief card.
import { motion } from "motion/react";
import { Check } from "@phosphor-icons/react";
import type { Audience, Brief, Step } from "../api";
import { useT } from "../i18n";

/** "Romania · 18–24 · all genders" in the user's language. */
export function useAudience() {
  const { t } = useT();
  return (a: Audience | null) => (a ? [t(`aud.${a.country}`), t(`aud.${a.age}`), t(`aud.list.${a.gender}`)].join(" · ") : "");
}

export function Steps({ steps }: { steps: Step[] }) {
  const { tc } = useT();
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0" aria-live="polite">
      {steps.map((s, i) => (
        <motion.li key={i + s.k} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="body flex items-center gap-3">
          <span className="flex flex-none">{s.state === "done" ? (
            <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-ink text-ink-inverse"><Check size={13} weight="bold" /></span>
          ) : s.state === "now" ? (
            <motion.span className="flex h-[22px] w-[22px] items-center justify-center rounded-full" style={{ boxShadow: "inset 0 0 0 2px var(--ink)" }}
              animate={{ scale: [1, 1.08, 1] }} transition={{ repeat: Infinity, duration: 1.4 }}><span className="h-2 w-2 rounded-full bg-ink" /></motion.span>
          ) : <span className="h-[22px] w-[22px] rounded-full" style={{ boxShadow: "inset 0 0 0 1.5px var(--line-control)" }} />}</span>
          <span className={s.state === "now" ? "font-semibold" : s.state === "todo" ? "text-ink-muted" : ""}>{tc(s)}</span>
        </motion.li>
      ))}
    </ol>
  );
}

export function BriefCard({ brief }: { brief: Brief }) {
  const { t, dayLong } = useT(), aud = useAudience();
  const rows = [["product", brief.product], ["goal", brief.goal], ["audience", aud(brief.audience)], ["placement", brief.placement], ["rules", brief.rules.join(" ")], ["deadline", brief.due ? dayLong(brief.due) : ""]]
    .filter(([, v]) => v).map(([k, v]) => [t(`card.${k}`), v]);
  return (
    <div className="nd-card flex flex-col gap-4 p-6">
      <span className="label">{t("card.title")}</span>
      {rows.length ? (
        <dl className="body-s m-0 grid gap-x-4 gap-y-2" style={{ gridTemplateColumns: "96px minmax(0,1fr)" }}>
          {rows.map(([k, v]) => [<dt key={k + "t"} className="text-ink-muted">{k}</dt>, <dd key={k} className="m-0">{v}</dd>])}
        </dl>
      ) : <p className="body-s m-0 whitespace-pre-wrap">{brief.text}</p>}
    </div>
  );
}
