// C1.08 Consent: the three promises, then "Hold to give consent" (1.2 s). Completion records it in her vault with the date.
// The record keeps the providers the 4th promise names (Claude, Codex, Higgsfield, ElevenLabs); then her photos and voice (C1.09).
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Check } from "@phosphor-icons/react";
import { capi } from "../capi";
import { useT } from "../../i18n";
import { Bottom, Hold, Screen } from "../bits";

export const PROMISES = [["c.con.p1", "c.con.p1d"], ["c.con.p2", "c.con.p2d"], ["c.con.p3", "c.con.p3d"], ["c.con.p4", "c.con.p4d"]];

export function Consent() {
  const { t, te, dayMonthYear } = useT(), nav = useNavigate(), qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const done = async () => {
    try { await capi("POST", "/consent", {}); await qc.invalidateQueries({ queryKey: ["cme"] }); setTimeout(() => nav("/setup/photos", { replace: true }), 500); }
    catch (e) { setErr(te(e)); }
  };
  return (
    <Screen bottom={<Bottom>
      <Hold label={t("c.con.hold")} done={t("c.con.given")} onDone={done} icon={<Check weight="bold" />} />
      <p className="caption m-0 text-center text-ink-muted">{err || t("c.con.keep", { date: dayMonthYear(new Date().toISOString()) })}</p>
    </Bottom>}>
      <div className="c-pad flex flex-col gap-6 pt-8 pb-4">
        <span className="overline text-ink-muted">{t("c.con.over")}</span>
        {PROMISES.map(([h, d]) => (
          <section key={h} className="flex flex-col gap-1.5">
            <h2 className="display-m m-0">{t(h)}</h2>
            <p className="body-s m-0 text-ink-muted">{t(d)}</p>
          </section>
        ))}
      </div>
    </Screen>
  );
}
