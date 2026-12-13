// 4.08 all three answered: the three scripts (approved version, first words) and "Send 3 scripts to …" (one request).
// 4.09 once sent: each one waiting on her (sent, opened) or answered; each moves on by itself.
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CheckCircle, Clock, PaperPlaneTilt, PencilSimple } from "@phosphor-icons/react";
import { api, type CampaignPage, type Review } from "../api";
import { TopNav } from "../components/TopNav";
import { Spinner } from "../components/Spinner";
import { useCreatorStatus } from "../components/CreatorScript";
import { useT } from "../i18n";

export function ScriptsSend() {
  const { id = "" } = useParams(), qc = useQueryClient(), { t, te, dayMonth, time } = useT();
  const review = useQuery({ queryKey: ["review"], queryFn: () => api<Review>("GET", "/review") });
  const camp = useQuery({ queryKey: ["campaign", id], queryFn: () => api<CampaignPage>("GET", `/campaigns/${id}`) });
  const st = useCreatorStatus(id);
  const send = useMutation({ mutationFn: () => api("POST", `/campaigns/${id}/scripts/send`, {}), onSuccess: () => qc.invalidateQueries() });
  const scripts = camp.data?.scripts?.scripts.filter((s) => s.conversation) || [];
  const who = st.data?.name || "";
  const all = scripts.length > 0 && scripts.every((s) => s.approved);
  const unsent = scripts.filter((s) => s.approved && st.data?.scripts.find((x) => x.conversation === s.conversation)?.treatment_id !== s.approved.id);
  return (
    <div className="nd flex min-h-screen flex-col bg-bg">
      <TopNav review={review.data?.review} />
      <main className="mx-auto flex w-full max-w-[880px] flex-col gap-6 p-8">
        <div className="body-s flex items-center gap-1 text-ink-muted">
          <Link to={`/campaigns/${id}`} className="inline-flex items-center gap-1 font-semibold text-ink no-underline"><ArrowLeft />{camp.data?.campaign.name || t("nav.campaigns")}</Link> / {t("ss.crumb")}
        </div>
        <h1 className="display-l m-0">{unsent.length ? t("ss.title", { n: unsent.length, name: who }) : t("ss.sentTitle", { name: who })}</h1>
        <p className="body m-0 text-ink-muted">{st.data && !st.data.app ? t("ss.noApp", { name: camp.data?.creator?.name || "" }) : t("ss.sub", { name: who })}</p>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {scripts.map((s) => {
            const sent = st.data?.scripts.find((x) => x.conversation === s.conversation);
            return (
              <li key={s.key} className="nd-card flex flex-wrap items-center gap-4 p-5">
                <span className="display-m w-10">{s.key}</span>
                <span className="flex min-w-0 flex-[1_1_300px] flex-col gap-1">
                  <strong className="body truncate">{s.latest?.title || t("camp.script", { key: s.key })}</strong>
                  <span className="body-s truncate text-ink-muted">{s.latest?.line}</span>
                </span>
                <span className="flex flex-none items-center gap-3">
                  {!s.approved ? <span className="nd-status nd-status--waiting">{t("status.review")}</span>
                    : !sent ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("camp.approvedV", { n: s.approved.n })}</span>
                    : sent.answer?.answer === "approve" ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("cs.bothShort")}</span>
                    : sent.answer ? <span className="nd-status nd-status--changes">{t("st.herRequest", { name: who })}</span>
                    : <span className="caption flex items-center gap-1.5 text-ink-muted"><Clock />{t("ss.waiting", { date: dayMonth(sent.sent_at), time: time(sent.sent_at) })} · {sent.opened_at ? t("cs.opened") : t("cs.notOpened")}</span>}
                  <Link to={`/campaigns/${id}/scripts/${s.conversation}`} className="nd-btn nd-btn--ghost h-9 no-underline"><PencilSimple />{t("ss.open")}</Link>
                </span>
              </li>
            );
          })}
        </ul>
        {send.isError && <span className="body-s text-changes" role="alert">{te(send.error)}</span>}
        {st.data?.app && !!unsent.length && (
          <div className="flex flex-wrap items-center justify-end gap-3">
            {!all && <span className="body-s text-ink-muted">{t("cs.notYet", { name: who })}</span>}
            <button className="nd-btn nd-btn--primary" disabled={!all || send.isPending} onClick={() => send.mutate()}>{send.isPending ? <Spinner /> : <PaperPlaneTilt />}{t("ss.send", { n: unsent.length, name: who })}</button>
          </div>
        )}
      </main>
    </div>
  );
}
