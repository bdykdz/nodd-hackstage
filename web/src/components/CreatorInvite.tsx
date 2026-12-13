// 2.07 the invite to join (the message, her personal link, what she'll do on her phone, "Send invite to …") and, once sent,
// 2.03's "Remind" (once per 24 h) and "Copy invite link", with her own setup steps as she does them in the creator app.
// Only for a creator who can sign in (a real person with an email on the roster); hidden otherwise.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, EnvelopeSimple, PaperPlaneTilt } from "@phosphor-icons/react";
import { api } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

type Inv = { invite: { code: string; link: string; sent_at: string | null; opened_at: string | null; reminders: string[]; remind_after: string | null; by: string; agency: string | null };
  email: string; preview: { subject: string; text: string }; setup: { k: string; done: boolean }[] };

export function CreatorInvite({ id, name }: { id: string; name: string }) {
  const { t, te, dayMonth, time } = useT(), qc = useQueryClient(), first = name.split(" ")[0];
  const q = useQuery({ queryKey: ["invite", id], queryFn: () => api<Inv>("GET", `/roster/${id}/invite`), retry: false });
  const [copied, setCopied] = useState(false);
  const act = useMutation({ mutationFn: (what: "send" | "remind") => api<Inv>("POST", `/roster/${id}/invite/${what}`, {}), onSuccess: (x) => { qc.setQueryData(["invite", id], x); qc.invalidateQueries({ queryKey: ["creator", id] }); } });
  if (q.isError || !q.data) return null;
  const { invite: inv, preview } = q.data;
  const canRemind = !!inv.remind_after && Date.now() >= Date.parse(inv.remind_after);
  const copy = async () => { await navigator.clipboard?.writeText(inv.link).catch(() => {}); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  return (
    <div className="nd-card flex flex-col gap-4 p-6">
      <span className="label">{t("ci.title")}</span>
      {!inv.sent_at ? <>
        <p className="body-s m-0 text-ink-muted">{t("ci.lead", { first, email: q.data.email })}</p>
        <div className="flex flex-col gap-2 rounded-[16px] bg-bg p-4">
          <span className="caption flex items-center gap-2 text-ink-muted"><EnvelopeSimple />{q.data.email}</span>
          <strong className="body">{preview.subject}</strong>
          <p className="body-s m-0 whitespace-pre-wrap">{preview.text.split("\n\n").slice(1).join("\n\n").replace(/\n\n— Nodd$/, "")}</p>
        </div>
        <span className="label">{t("ci.onPhone", { first })}</span>
        <ol className="body-s m-0 flex list-decimal flex-col gap-1 pl-5">{["ci.s1", "ci.s2", "ci.s3", "ci.s4"].map((k) => <li key={k}>{t(k)}</li>)}</ol>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button className="nd-btn nd-btn--ghost h-10" onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? t("ci.copied") : t("ci.copy")}</button>
          <button className="nd-btn nd-btn--primary h-10" disabled={act.isPending} onClick={() => act.mutate("send")}>{act.isPending ? <Spinner /> : <PaperPlaneTilt />}{t("ci.send", { first })}</button>
        </div>
      </> : <>
        <p className="body-s m-0">{t("ci.sent", { date: dayMonth(inv.sent_at), time: time(inv.sent_at) })} · {inv.opened_at ? t("ci.opened", { date: dayMonth(inv.opened_at) }) : t("ci.notOpened")}
          {inv.reminders.length ? ` · ${t("ci.reminded", { n: inv.reminders.length })}` : ""}</p>
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {q.data.setup.map((s) => (
            <li key={s.k} className={`body-s flex items-center gap-3 ${s.done ? "" : "text-ink-muted"}`}>
              {s.done ? <span className="flex h-5 w-5 items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Check weight="bold" size={12} /></span> : <span className="h-5 w-5 rounded-full" style={{ boxShadow: "inset 0 0 0 2px var(--line-control)" }} />}
              {t(s.k)}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center justify-end gap-3">
          <button className="nd-btn nd-btn--ghost h-10" onClick={copy}>{copied ? <Check /> : <Copy />}{copied ? t("ci.copied") : t("ci.copy")}</button>
          <button className="nd-btn nd-btn--outline h-10" disabled={!canRemind || act.isPending} title={!canRemind && inv.remind_after ? t("ci.remindAt", { time: `${dayMonth(inv.remind_after)} ${time(inv.remind_after)}` }) : undefined} onClick={() => act.mutate("remind")}>{t("ci.remind", { first })}</button>
        </div>
      </>}
      {act.isError && <span className="body-s text-changes" role="alert">{te(act.error)}</span>}
    </div>
  );
}
