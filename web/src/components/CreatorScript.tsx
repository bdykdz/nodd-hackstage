// The creator's side of one script, in the editor: not sent yet (send all three from 4.08), sent and waiting (opened or not),
// approved by both (and its video started by her approval), or her request (4.10/4.11: her reasons and note, "Draft vN from
// her request" asks Nodd through the same endpoint as the agency's own request; 4.12 "Send vN to her" counts as approval).
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, Clock, PaperPlaneTilt, Sparkle } from "@phosphor-icons/react";
import { api } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

export type SentScript = { key: string; conversation: string; treatment_id: string; n: number; sent_at: string; opened_at: string | null; revised: boolean;
  answer: { answer: "approve" | "changes"; reasons: string[]; note: string; at: string; result?: { started: boolean; why?: string } | null } | null };
export type CreatorStatus = { app: boolean; name: string; scripts: SentScript[]; videos: { key: string; run: string; n: number; export_id: string; answer: SentScript["answer"] }[] };
export const useCreatorStatus = (id: string) => useQuery({ queryKey: ["creatorStatus", id], queryFn: () => api<CreatorStatus>("GET", `/campaigns/${id}/creator`), refetchInterval: 60_000 }); // live updates (web/src/live.ts) carry her answers; this is a backstop

export function CreatorScript({ id, conv, viewing, working, allApproved }: { id: string; conv: string; viewing: { id: string; n: number }; working: boolean; allApproved: boolean }) {
  const { t, te, dayMonth, time } = useT(), qc = useQueryClient();
  const st = useCreatorStatus(id);
  const done = () => qc.invalidateQueries();
  const draft = useMutation({ mutationFn: (text: string) => api("POST", `/campaigns/${id}/scripts/${conv}/change`, { text }), onSuccess: done });
  const send = useMutation({ mutationFn: () => api("POST", `/campaigns/${id}/scripts/${conv}/send`, { treatment_id: viewing.id }), onSuccess: done });
  if (!st.data?.app) return null;
  const who = st.data.name, s = st.data.scripts.find((x) => x.conversation === conv);
  const ask = s?.answer?.answer === "changes" ? s.answer : null;
  const askText = ask ? `${t("cs.herWords", { name: who })} ${ask.reasons.map((r) => t(`c.reason.script.${r}`)).join(", ")}${ask.note ? `. ${t("cs.herNote")} “${ask.note}”` : ""}` : "";
  return (
    <div className="nd-card flex flex-col gap-3 p-5" aria-live="polite">
      <span className="label">{t("cs.title", { name: who })}</span>
      {!s ? <div className="flex flex-wrap items-center gap-3">
        <span className="body-s flex-1 text-ink-muted">{allApproved ? t("cs.ready", { name: who }) : t("cs.notYet", { name: who })}</span>
        {allApproved && <Link to={`/campaigns/${id}/scripts`} className="nd-btn nd-btn--primary h-10 no-underline"><PaperPlaneTilt />{t("cs.goSend", { name: who })}</Link>}
      </div> : !s.answer ? (
        <p className="body-s m-0 flex items-center gap-2"><Clock />{t("cs.waiting", { name: who, n: s.n, date: dayMonth(s.sent_at), time: time(s.sent_at) })} · {s.opened_at ? t("cs.opened") : t("cs.notOpened")}</p>
      ) : s.answer.answer === "approve" ? (
        <p className="body-s m-0 flex items-center gap-2"><CheckCircle weight="fill" className="text-approved" />{t("cs.both", { n: s.n })}{s.answer.result?.started ? ` · ${t("cs.videoStarted", { name: who })}` : s.answer.result ? ` · ${t("cs.videoNot")}` : ""}</p>
      ) : <>
        <p className="body-s m-0">{t("cs.asked", { name: who, n: s.n, date: dayMonth(s.answer.at) })}</p>
        <div className="flex flex-wrap gap-2">{ask!.reasons.map((r) => <span key={r} className="nd-status nd-status--changes">{t(`c.reason.script.${r}`)}</span>)}</div>
        {ask!.note && <p className="body-s m-0">“{ask!.note}”</p>}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {(draft.isError || send.isError) && <span className="body-s w-full text-changes" role="alert">{te(draft.error || send.error)}</span>}
          <button className="nd-btn nd-btn--outline h-10" disabled={working || draft.isPending} onClick={() => draft.mutate(askText)}>{draft.isPending || working ? <Spinner /> : <Sparkle />}{t("cs.draft")}</button>
          {viewing.id !== s.treatment_id && <button className="nd-btn nd-btn--primary h-10" disabled={send.isPending || working} onClick={() => send.mutate()}>{send.isPending ? <Spinner /> : <PaperPlaneTilt />}{t("cs.sendV", { n: viewing.n, name: who })}</button>}
        </div>
        <span className="caption text-ink-muted">{t("cs.sendNote")}</span>
      </>}
    </div>
  );
}
