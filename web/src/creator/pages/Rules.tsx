// C3.08 Rules (live: each change applies at once; the agency sees them read-only) · C3.09 a category just refused (toast).
// C1.20 in onboarding: the same controls, and "Finish setup" completes setup (it doesn't "save").
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "motion/react";
import { CaretRight, Shield, ShieldCheck } from "@phosphor-icons/react";
import { capi, type Rules as R } from "../capi";
import { useT } from "../../i18n";
import { Spinner } from "../../components/Spinner";
import { Bottom, Screen, Sheet, TabBar } from "../bits";

const LIMITS = [3, 5, 10, 15, 20, 30];
export function Rules({ onboarding = false }: { onboarding?: boolean }) {
  const { t, te, isToday } = useT(), qc = useQueryClient(), nav = useNavigate();
  const q = useQuery({ queryKey: ["rules"], queryFn: () => capi<R>("GET", "/rules") });
  const [toast, setToast] = useState<string | null>(null), [limitOpen, setLimitOpen] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const put = async (path: string, body: unknown, say?: string) => {
    setErr(null);
    try { qc.setQueryData(["rules"], await capi<R>("PUT", path, body)); if (say) { setToast(say); setTimeout(() => setToast(null), 3000); } } catch (e) { setErr(te(e)); }
  };
  const finish = async () => { setBusy(true); try { await capi("POST", "/rules/finish", {}); await qc.invalidateQueries({ queryKey: ["cme"] }); nav("/twin", { replace: true }); } catch (e) { setErr(te(e)); setBusy(false); } };
  const r = q.data;
  const ex = r?.exclusive.filter((e) => !e.until || e.until >= new Date().toISOString().slice(0, 10)).map((e) => [e.brand, e.category].filter(Boolean).join(", ")).filter(Boolean).join("; ");
  return (
    <Screen bottom={onboarding ? <Bottom><button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={finish} disabled={busy || !r}>{busy && <Spinner />}{t("c.ru.finish")}</button></Bottom> : <TabBar />}>
      <div className="c-pad flex flex-col gap-4 pt-8 pb-4">
        <h1 className="display-l m-0">{t(onboarding ? "c.ru.setTitle" : "c.ru.title")}</h1>
        <p className="body-s -mt-2 m-0 text-ink-muted">{t("c.ru.sub")}</p>
        {r && <>
          <span className="overline text-ink-muted">{t("c.ru.never")}</span>
          <div className="nd-rules">
            {r.categories.map((c) => {
              const just = c.refused && c.at && isToday(c.at) && Date.now() - Date.parse(c.at) < 10 * 60e3;
              return (
                <div key={c.key} className={`nd-rule ${c.refused ? "nd-rule--refused" : ""}`}>
                  <span className="nd-rule__icon">{c.refused ? <ShieldCheck weight="bold" /> : <Shield />}</span>
                  <span className="nd-rule__text py-2"><span className="nd-rule__name block">{t(`c.cat.${c.key}`)}</span>
                    <span className="nd-rule__hint block">{c.refused ? (just ? t("c.ru.justNow") : t("c.ru.refused")) : t("c.ru.allowed")}</span></span>
                  <button type="button" role="switch" className="nd-switch" aria-checked={c.refused} aria-label={t(`c.cat.${c.key}`)}
                    onClick={() => put("/rules/category", { key: c.key, refused: !c.refused }, !c.refused ? t("c.ru.toast", { what: t(`c.cat.${c.key}`) }) : undefined)} />
                </div>
              );
            })}
            {r.other.map((o) => (
              <div key={o.kind + o.text} className="nd-rule nd-rule--refused">
                <span className="nd-rule__icon"><ShieldCheck weight="bold" /></span>
                <span className="nd-rule__text py-2"><span className="nd-rule__name block">{o.text}</span><span className="nd-rule__hint block">{t(o.kind === "brand" ? "c.ru.brandRefused" : "c.ru.refused")}</span></span>
              </div>
            ))}
          </div>
          <span className="overline text-ink-muted">{t("c.ru.limits")}</span>
          <button type="button" onClick={() => setLimitOpen(true)} className="nd-card flex cursor-pointer items-center gap-3 border-0 p-4 text-left">
            <span className="flex-1"><strong className="body block">{t("c.ru.usage")}</strong><span className="caption text-ink-muted">{t("c.ru.usageSub")}</span></span>
            <strong className="body">{r.limit ? t("c.ru.perMonth", { n: r.limit }) : t("c.ru.noLimit")}</strong><CaretRight size={16} />
          </button>
          <div className="nd-card flex items-center gap-3 p-4">
            <span className="flex-1"><strong className="body block">{t("c.ru.excl")}</strong><span className="caption text-ink-muted">{t("c.ru.exclSub")}</span></span>
            <strong className="body text-right">{ex || t("c.ru.none")}</strong>
          </div>
          {err && <p role="alert" className="body-s m-0 font-semibold text-expired">{err}</p>}
        </>}
      </div>
      <AnimatePresence>{toast && (
        <motion.div role="status" className="body-s fixed inset-x-4 z-30 rounded-[16px] bg-surface-dark px-4 py-3 font-semibold text-ink-inverse" style={{ bottom: "calc(env(safe-area-inset-bottom) + 108px)" }}
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>{toast}</motion.div>
      )}</AnimatePresence>
      <Sheet open={limitOpen} onClose={() => setLimitOpen(false)} title={t("c.ru.usage")}>
        <div className="nd-chips">
          {LIMITS.map((n) => <button key={n} type="button" className="nd-chip" aria-pressed={r?.limit === n} onClick={() => { put("/rules/limit", { limit: n }); setLimitOpen(false); }}>{t("c.ru.perMonth", { n })}</button>)}
          <button type="button" className="nd-chip" aria-pressed={r?.limit == null} onClick={() => { put("/rules/limit", { limit: null }); setLimitOpen(false); }}>{t("c.ru.noLimit")}</button>
        </div>
      </Sheet>
    </Screen>
  );
}
