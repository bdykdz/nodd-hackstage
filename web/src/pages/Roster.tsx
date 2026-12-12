// 2.01 the roster: every creator the agency keeps, with niches, audience, past brands and whether they're Ready.
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { Check, Clock, Plus } from "@phosphor-icons/react";
import { api, type Review, type RosterRow } from "../api";
import { TopNav } from "../components/TopNav";
import { useT } from "../i18n";

export const initials = (n: string) => n.split(" ").filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("");
export function Face({ c, size }: { c: { name: string; photo: string | null }; size: number }) {
  return c.photo ? <img src={c.photo} alt="" className="flex-none rounded-full object-cover" style={{ width: size, height: size, objectPosition: "center 22%" }} />
    : <span className="nd-avatar flex-none" style={{ width: size, height: size, background: "var(--surface-sunk)", fontSize: size * 0.36 }}>{initials(c.name)}</span>;
}
export function ReadyBadge({ ready }: { ready: boolean }) {
  const { t } = useT();
  return ready ? <span className="nd-status nd-status--approved"><Check weight="bold" />{t("roster.ready")}</span>
    : <span className="nd-status nd-status--waiting"><Clock weight="bold" />{t("roster.setup")}</span>;
}

export function Roster() {
  const { t } = useT(), nav = useNavigate();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const q = useQuery({ queryKey: ["roster"], queryFn: () => api<{ creators: RosterRow[]; ready: number }>("GET", "/roster") });
  const d = q.data;
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <main className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 px-8 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4"><div className="flex flex-col gap-1">
          <h1 className="display-l m-0">{t("nav.roster")}</h1>
          {d && <span className="body-s text-ink-muted">{t("roster.count", { n: d.creators.length })} · {t("roster.readyN", { n: d.ready })}{d.creators.length - d.ready ? ` · ${t("roster.setupN", { n: d.creators.length - d.ready })}` : ""}</span>}
        </div><Link to="/roster/new" className="nd-btn nd-btn--primary h-10 no-underline"><Plus />{t("roster.add")}</Link></div>
        {d && (!d.creators.length ? <div className="nd-card p-8"><p className="body m-0 text-ink-muted">{t("roster.none")}</p></div> : (
          <div className="nd-card overflow-x-auto px-4 py-2">
            <table className="w-full border-collapse">
              <thead><tr className="caption text-left text-ink-muted">
                <th className="p-3 font-semibold">{t("camps.col.creator")}</th><th className="p-3 font-semibold">{t("roster.niches")}</th>
                <th className="p-3 font-semibold">{t("roster.audience")}</th><th className="p-3 font-semibold">{t("roster.brands")}</th><th className="p-3"><span className="sr">{t("camps.col.status")}</span></th>
              </tr></thead>
              <tbody>
                {d.creators.map((c) => (
                  <motion.tr key={c.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="row-link cursor-pointer border-t border-line" onClick={() => nav(`/roster/${c.id}`)}>
                    <td className="px-3 py-3.5"><span className="flex items-center gap-3"><Face c={c} size={40} /><Link to={`/roster/${c.id}`} className="label no-underline" onClick={(e) => e.stopPropagation()}>{c.name}</Link></span></td>
                    <td className="body-s px-3 py-3.5">{c.niches || "—"}</td>
                    <td className="body-s px-3 py-3.5 text-ink-muted">{c.audience || t("roster.notKnown")}</td>
                    <td className="body-s px-3 py-3.5">{c.brands.length ? c.brands.join(", ") : t("roster.noBrands")}</td>
                    <td className="px-3 py-3.5 text-right"><ReadyBadge ready={c.ready} /></td>
                  </motion.tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <p className="body-s m-0 text-ink-muted">{t("roster.note")}</p>
      </main>
    </div>
  );
}
