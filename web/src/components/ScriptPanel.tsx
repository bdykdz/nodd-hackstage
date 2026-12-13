// 4.04 Script review, the right side of the campaign page: one script, cleaned up to the design. By default: the DNA
// tags, the creator's consent as pills (from the records, never from the script's prose), the one-line idea, the twin
// with what it will say, the claims on screen and the product moment. The rest of the author's script (the world, why it
// works, frame by frame, how it's said, production notes) sits in sections that open on a click. A rights/consent
// section the author put in the script is left out of the body: the pills say it from the records.
import { Link } from "react-router-dom";
import { motion } from "motion/react";
import { CaretRight, Check, CheckCircle, PencilSimple, ShieldCheck, Warning, Microphone, ImageSquare, CalendarBlank, Sparkle, X } from "@phosphor-icons/react";
import type { Consent, Script } from "../api";
import { ScriptCard } from "./Bits";
import { Spinner } from "./Spinner";
import { Inline, Markdown, firstSentence, isConsentHeading, isIdeaHeading, plain, scriptParts, spokenLines, type Decorate } from "./Markdown";
import { useT } from "../i18n";

export function ScriptPanel({ cid, s, creator, approving, onApprove, rejecting, onReject, error, decorate }: {
  cid: string; s: Script; creator: { name: string; photo: string | null; consent?: Consent } | null;
  approving: boolean; onApprove: () => void; rejecting?: boolean; onReject?: () => void; error?: string; decorate?: Decorate;
}) {
  const { t } = useT();
  const v = s.latest!, who = (creator?.name || "").split(" ")[0];
  const parts = scriptParts(v.text);
  const body = parts.sections.filter((x) => !isConsentHeading(x.heading));
  const ideaSec = body.find((x) => isIdeaHeading(x.heading));
  const idea = ideaSec ? firstSentence(ideaSec.body) : plain(s.idea || "");
  const says = spokenLines(v.text, creator?.name);
  const card = v.card && v.card.status === "done" ? v.card : null;
  const lk = v.look || null; // the look Nodd chose for this version (server/looks.js); its sheet is what the video uses
  const lookPic = (lk?.status === "done" || lk?.status === "only") && lk.sheet ? lk.sheet : null;
  const facts = ([["claims", card?.claims?.join(" · ")], ["product", card?.product], ["placement", card?.placement], ["length", card?.length]] as const).filter(([, x]) => x);
  return (
    <motion.div className="flex flex-1 flex-col gap-5" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.16 }}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="display-m m-0">{t("camp.script", { key: s.key })}</h2>
        <span className="caption text-ink-muted">v{v.n} · {v.source === "you" ? t("camp.editedByYou") : t("camp.writtenBy", { name: who })}</span>
      </div>
      <ScriptCard card={v.card} part="top" noLook={!!creator?.photo} />
      <ConsentPills c={creator?.consent} name={who} />
      {(parts.title || idea) && (
        <div className="flex flex-col gap-1">
          {parts.title && <span className="label">{parts.title}</span>}
          {idea && <p className="body m-0 text-ink-muted"><Sparkle weight="fill" className="mr-1.5 inline align-[-2px] text-accent" />{idea}</p>}
          {parts.meta && <span className="caption text-ink-muted">{parts.meta}</span>}
        </div>
      )}
      <div className="flex flex-wrap gap-6">
        {(creator?.photo || lookPic) && (
          <div className="flex flex-[0_0_196px] flex-col gap-2" data-look={lk?.status || "none"}>
            {lookPic ? <a href={lookPic} target="_blank" rel="noreferrer" className="block"><img src={lookPic} alt="" className="block h-[261px] w-[196px] object-cover corner-m bg-surface-sunk" style={{ objectPosition: "22% 18%" }} /></a>
              : <img src={creator!.photo!} alt="" className="block h-[261px] w-[196px] object-cover corner-m" style={{ objectPosition: "center 30%" }} />}
            {lk?.status === "done" ? <>
              <span className="caption font-semibold">{t("sc.lookPicked", { look: lk.name || t("sc.mainTwin") })}</span>
              {lk.why && <span className="caption text-ink-muted">{lk.why}</span>}
              {lk.removed && <span className="caption text-changes">{t(lk.used ? "sc.lookRemoved" : "sc.lookGone", { first: who })}</span>}
            </> : lk?.status === "only" ? <span className="caption text-ink-muted">{t("sc.lookOnly", { look: lk.name || t("sc.mainTwin") })}</span>
              : lk?.status === "running" ? <span className="caption flex items-center gap-2 text-ink-muted"><Spinner />{t("sc.lookPicking")}</span>
              : lk?.status === "failed" ? <span className="caption text-changes">{t("sc.lookFailed", { why: lk.error || "—" })}</span>
              : <span className="caption text-ink-muted">{card?.look ? t("sc.lookLine", { look: card.look }) : t("camp.twin", { name: creator!.name })}</span>}
          </div>
        )}
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          {!!says.length && (
            <div className="flex flex-col gap-2">
              <span className="overline text-ink-muted">{t("sc.willSay", { name: who }).toUpperCase()}</span>
              <p className="script m-0">“{says.map((x) => x.line).join(" ")}”</p>
            </div>
          )}
          {!!facts.length && (
            <dl className="body-s m-0 grid gap-x-5 gap-y-2" style={{ gridTemplateColumns: "max-content minmax(0,1fr)" }}>
              {facts.map(([k, x]) => [<dt key={k + "t"} className="text-ink-muted">{t(`sc.${k}`)}</dt>, <dd key={k} className="m-0"><Inline text={x!} decorate={decorate} /></dd>])}
            </dl>
          )}
        </div>
      </div>
      {!!body.length && (
        <div className="flex flex-col border-t border-line">
          {body.map((x, i) => (
            <details key={i + x.heading} className="group border-b border-line">
              <summary className="label flex cursor-pointer list-none items-center gap-2 py-3 [&::-webkit-details-marker]:hidden">
                <CaretRight weight="bold" className="flex-none text-ink-muted transition-transform group-open:rotate-90" />
                <span className="min-w-0 flex-1"><Inline text={x.heading || t("sc.more")} /></span>
              </summary>
              <div className="pb-4 pl-6"><Markdown text={x.body} decorate={decorate} /></div>
            </details>
          ))}
        </div>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-line pt-5">
        <span className="body-s flex-[1_1_220px] text-ink-muted">{t("camp.inEditor")}</span>
        <Link className="nd-btn nd-btn--outline" to={`/campaigns/${cid}/scripts/${s.conversation}`}><PencilSimple />{t("camp.openEditor")}</Link>
        {s.rejected ? <span className="nd-status nd-status--changes"><X weight="bold" />{t("camp.rejected")}</span>
          : onReject && <button className="nd-btn nd-btn--ghost" disabled={rejecting || approving || s.status === "running"} onClick={onReject}>{rejecting ? <Spinner /> : <X />}{t("camp.reject")}</button>}
        {s.approved?.id === v.id ? <span className="nd-status nd-status--approved"><CheckCircle weight="fill" />{t("camp.approvedV", { n: s.approved.n })}</span> : (
          <button className="nd-btn nd-btn--primary" disabled={approving || s.status === "running"} onClick={onApprove}>{approving ? <Spinner /> : <Check />}{s.approved ? t("camp.approveV", { n: v.n }) : t("camp.approve")}</button>
        )}
      </div>
      {error && <span className="body-s text-changes" role="alert">{error}</span>}
    </motion.div>
  );
}

/** [Picture ✓] [Voice ✓] [Valid until 31 Dec 2026] [⚠ Airing after that needs written confirmation]: from the records. */
export function ConsentPills({ c, name }: { c?: Consent; name: string }) {
  const { t, dayMonthYear } = useT();
  if (!c) return null;
  if (c.synthetic) return <ul className="nd-tags m-0 list-none p-0" aria-label={t("cons.label")}><li className="nd-status nd-status--approved"><ShieldCheck weight="bold" />{t("cons.synthetic")}</li></ul>;
  const ok = (on: boolean, Icon: typeof Check, label: string) => (
    <li className={`nd-status ${on ? "nd-status--approved" : "nd-status--changes"}`}><Icon weight="bold" />{label}{on ? <Check weight="bold" /> : <Warning weight="bold" />}</li>
  );
  return (
    <ul className="nd-tags m-0 list-none p-0" aria-label={t("cons.label")}>
      {!c.any ? <li className="nd-status nd-status--changes"><Warning weight="bold" />{t("cons.none", { name })}</li> : (<>
        {ok(c.image, ImageSquare, t("cons.image"))}
        {ok(c.voice, Microphone, t("cons.voice"))}
        <li className="nd-status nd-status--approved"><CalendarBlank weight="bold" />{c.until ? t("cons.until", { date: dayMonthYear(c.until) }) : t("cons.noEnd")}</li>
        {c.until && <li className="nd-status nd-status--changes"><Warning weight="bold" />{t("cons.after")}</li>}
      </>)}
    </ul>
  );
}
