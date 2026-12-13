// C3.10 My usage: this month's count against her limit (a bar of N), the reset date, every video made with her twin.
// C3.11 none yet · C3.12 near the limit. Counts only, no money. A video counts once approved by both (decision 6).
import { useQuery } from "@tanstack/react-query";
import { capi, type Usage as U } from "../capi";
import { useT } from "../../i18n";
import { Screen, TabBar } from "../bits";

export function Usage() {
  const { t, dayMonth, dayShort } = useT();
  const q = useQuery({ queryKey: ["usage"], queryFn: () => capi<U>("GET", "/usage") });
  const u = q.data, cells = u?.limit || 10;
  const near = !!u?.limit && u.month >= u.limit - 1;
  return (
    <Screen bottom={<TabBar />}>
      <div className="c-pad flex flex-col gap-4 pt-8 pb-4">
        <h1 className="display-l m-0">{t("c.us.title")}</h1>
        {u && <>
          <div className="nd-card flex flex-col gap-3 p-5">
            <span className="overline text-ink-muted">{t("c.us.month")}</span>
            <p className="display-m m-0">{u.limit ? t("c.us.of", { n: u.month, limit: u.limit }) : t("c.us.count", { n: u.month })}</p>
            <div className="flex gap-1" aria-hidden="true">{Array.from({ length: cells }, (_, i) => <span key={i} className="h-2 flex-1 rounded-full" style={{ background: i < u.month ? "var(--ink)" : "var(--surface-sunk)" }} />)}</div>
            <p className="caption m-0 text-ink-muted">{t("c.us.reset", { day: dayMonth(u.reset) })}</p>
          </div>
          {near && <p className="body-s m-0 rounded-[12px] px-4 py-3" style={{ background: "#FFF1C2" }}>{t("c.us.near", { day: dayMonth(u.reset) })}</p>}
          <span className="overline text-ink-muted">{t("c.us.every")}</span>
          {u.videos.length ? <ul className="nd-card m-0 flex list-none flex-col p-0">
            {u.videos.map((v, i) => (
              <li key={i} className={`flex items-center justify-between gap-3 px-4 py-3 ${i ? "border-t border-line" : ""}`}>
                <span className="min-w-0"><strong className="body-s block truncate">{v.campaign}{v.key ? ` · ${t("c.it.videoKey", { key: v.key })}` : ""}</strong><span className="caption text-ink-muted">{v.placement}</span></span>
                <span className="caption flex-none text-ink-muted">{dayShort(v.at)}</span>
              </li>
            ))}
          </ul> : <p className="body m-0 text-ink-muted">{t("c.us.none")}</p>}
        </>}
      </div>
    </Screen>
  );
}
