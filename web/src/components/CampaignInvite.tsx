// 4.01 invite sent, waiting: exactly what the creator sees on her phone, when it was sent, opened or not, "Remind" (again
// after 24 h) and "Pick another creator" (withdraws it, back to the shortlist). 4.02 declined: her reasons and note, then
// back to the shortlist with her left out.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowCounterClockwise, Bell, ShieldCheck, X } from "@phosphor-icons/react";
import { api, type Brief } from "../api";
import { Spinner } from "./Spinner";
import { BriefCard } from "./Bits";
import { useT } from "../i18n";

export type CampaignInviteT = { id: string; status: "waiting" | "declined"; at: string; opened_at: string | null; answered_at: string | null; reasons: string[]; note: string;
  reminders: string[]; remind_after: string; creator: { id: string; name: string; photo: string | null } | null };

export function InviteWaiting({ campaignId, inv, brand, title, brief }: { campaignId: string; inv: CampaignInviteT; brand: string; title: string | null; brief: Brief | null }) {
  const { t, te, dayMonth, dayLong, time } = useT(), qc = useQueryClient();
  const first = (inv.creator?.name || "").split(" ")[0];
  const act = useMutation({ mutationFn: (what: "remind" | "withdraw") => api("POST", `/campaigns/${campaignId}/invite/${what}`, {}), onSuccess: () => qc.invalidateQueries() });
  const canRemind = Date.now() >= Date.parse(inv.remind_after);
  return (
    <>
      <section className="flex min-w-0 flex-[1_1_460px] flex-col gap-6 p-8">
        <span className="overline text-ink-muted">{t("kv.over")}</span>
        <h1 className="display-l m-0">{t("kv.title", { first })}</h1>
        <div className="nd-card flex flex-col gap-3 p-6">
          <div className="flex items-center gap-3">
            {inv.creator?.photo ? <img src={inv.creator.photo} alt="" className="h-12 w-12 rounded-full object-cover" /> : <span className="nd-avatar h-12 w-12">{first.slice(0, 1)}</span>}
            <span className="body"><strong className="block">{inv.creator?.name}</strong><span className="body-s text-ink-muted">{t("kv.sent", { date: dayMonth(inv.at), time: time(inv.at) })}</span></span>
          </div>
          <p className="body-s m-0">{inv.opened_at ? t("kv.opened", { date: dayMonth(inv.opened_at), time: time(inv.opened_at) }) : t("kv.notOpened")}{inv.reminders.length ? ` · ${t("kv.reminded", { n: inv.reminders.length })}` : ""}</p>
          <p className="caption m-0 text-ink-muted">{t("kv.note", { first })}</p>
        </div>
        {act.isError && <span className="body-s text-changes" role="alert">{te(act.error)}</span>}
        <div className="flex flex-wrap gap-3">
          <button className="nd-btn nd-btn--outline" disabled={!canRemind || act.isPending} title={canRemind ? undefined : t("ci.remindAt", { time: `${dayMonth(inv.remind_after)} ${time(inv.remind_after)}` })} onClick={() => act.mutate("remind")}><Bell />{t("kv.remind", { first })}</button>
          <button className="nd-btn nd-btn--ghost" disabled={act.isPending} onClick={() => act.mutate("withdraw")}>{act.isPending ? <Spinner /> : <ArrowCounterClockwise />}{t("kv.another")}</button>
        </div>
      </section>
      <section className="flex min-w-0 flex-[1_1_480px] flex-col gap-6 p-8">
        <span className="label">{t("kv.sees", { first })}</span>
        <div className="mx-auto flex w-[300px] flex-col overflow-hidden rounded-[32px] bg-bg shadow-[var(--shadow-hairline),var(--shadow-float)]">
          <div className="flex h-[150px] items-center justify-center bg-surface-dark font-display text-[34px] font-extrabold text-ink-inverse" style={{ borderRadius: "0 0 32px 0" }}>{brand.toLowerCase()}</div>
          <div className="flex flex-col gap-2 p-5">
            <span className="overline text-ink-muted">{t("c.it.inviteOver")}</span>
            <strong className="font-display text-[20px] leading-tight">{t("c.it.inviteTitle", { brand, n: 3 })}</strong>
            <dl className="caption m-0 grid gap-x-3 gap-y-1" style={{ gridTemplateColumns: "70px 1fr" }}>
              <dt className="text-ink-muted">{t("c.it.brand")}</dt><dd className="m-0">{[brand, brief?.product].filter(Boolean).join(", ")}</dd>
              <dt className="text-ink-muted">{t("c.it.scope")}</dt><dd className="m-0">{t("c.it.upTo", { n: 3 })}</dd>
              {brief?.placement && <><dt className="text-ink-muted">{t("c.it.placement")}</dt><dd className="m-0">{brief.placement}</dd></>}
              {brief?.due && <><dt className="text-ink-muted">{t("c.it.due")}</dt><dd className="m-0">{dayLong(brief.due)}</dd></>}
            </dl>
            <span className="caption flex items-center gap-1.5"><ShieldCheck />{t("c.it.allowed")}</span>
            <div className="mt-2 grid grid-cols-2 gap-2"><span className="nd-btn nd-btn--outline h-10 text-[14px]">{t("c.it.decline")}</span><span className="nd-btn nd-btn--primary h-10 text-[14px]">{t("c.it.accept")}</span></div>
          </div>
        </div>
        {title && <span className="caption text-center text-ink-muted">{brand} · {title}</span>}
        {brief && <BriefCard brief={brief} />}
      </section>
    </>
  );
}

export function Declined({ inv, onBack }: { inv: CampaignInviteT; onBack: () => void }) {
  const { t, dayMonth } = useT();
  const first = (inv.creator?.name || "").split(" ")[0];
  return (
    <div className="nd-alert nd-alert--info w-full items-start" role="status">
      <span className="nd-alert__icon"><X /></span>
      <span className="nd-alert__text flex flex-col gap-2">
        <strong>{t("kv.declined", { first, date: inv.answered_at ? dayMonth(inv.answered_at) : "" })}</strong>
        <span className="flex flex-wrap gap-2">{inv.reasons.map((r) => <span key={r} className="nd-status nd-status--changes">{t(`c.reason.decline.${r}`)}</span>)}</span>
        {inv.note && <span className="body-s">“{inv.note}”</span>}
        <span className="caption text-ink-muted">{t("kv.leftOut", { first })}</span>
      </span>
      <span className="nd-alert__actions"><button className="nd-btn nd-btn--outline h-9" onClick={onBack}>{t("kv.back")}</button></span>
    </div>
  );
}
