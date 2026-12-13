// The shelf (docs/craft/critic.md): the owner marks a film ★ (or ✗) with one line on why. The critic compares new films
// with the starred ones and the latest rejected ones; that's how it learns the owner's taste.
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Star, X } from "@phosphor-icons/react";
import { api, type Critic } from "../api";
import { Spinner } from "./Spinner";
import { useT } from "../i18n";

export function FilmStar({ cid, run, mark }: { cid: string; run: string; mark: Critic["mark"] }) {
  const { t, te } = useT(), qc = useQueryClient();
  const [line, setLine] = useState(mark?.line || "");
  const save = useMutation({ mutationFn: (m: "star" | "reject" | null) => api("POST", `/campaigns/${cid}/videos/${run}/mark`, { mark: m, line }), onSuccess: () => qc.invalidateQueries() });
  const btn = (m: "star" | "reject") => {
    const on = mark?.mark === m;
    return (
      <button type="button" className={`nd-btn ${on ? "nd-btn--primary" : "nd-btn--outline"}`} aria-pressed={on} disabled={save.isPending}
        onClick={() => save.mutate(on && line === (mark?.line || "") ? null : m)}>
        {save.isPending && save.variables === m ? <Spinner /> : m === "star" ? <Star weight={on ? "fill" : "regular"} /> : <X />}{t(m === "star" ? "cr.star" : "cr.reject")}
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <span className="overline text-ink-muted">{t("cr.shelf")}</span>
      <input className="nd-input" value={line} maxLength={280} onChange={(e) => setLine(e.target.value)} placeholder={t("cr.why")} aria-label={t("cr.why")} />
      <div className="flex flex-wrap gap-2">{btn("star")}{btn("reject")}</div>
      <span className="caption text-ink-muted">{mark ? t(mark.mark === "star" ? "cr.starred" : "cr.rejected") : t("cr.shelfSub")}</span>
      {save.isError && <span className="body-s text-changes" role="alert">{te(save.error)}</span>}
    </div>
  );
}
