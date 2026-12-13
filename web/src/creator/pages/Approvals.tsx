// C2.01 Approvals: everything waiting on her, soonest campaign deadline first; "Start with …" opens the first.
// C2.10 nothing waiting: "All caught up" and this month's approved count.
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CaretRight, Checks } from "@phosphor-icons/react";
import { capi, type QItem, type Queue } from "../capi";
import { useT } from "../../i18n";
import { Screen, TabBar } from "../bits";

export function useQueue() { return useQuery({ queryKey: ["queue"], queryFn: () => capi<Queue>("GET", "/approvals"), refetchInterval: 60_000 }); } // live updates carry what the agency sends; a backstop

export function Approvals() {
  const { t } = useT(), q = useQueue(), nav = useNavigate();
  const items = q.data?.items || [];
  return (
    <Screen bottom={<>
      {!!items.length && <div className="c-pad pb-2"><button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={() => nav(`/approvals/${items[0].id}`)}><CaretRight weight="bold" />{t("c.ap.start", { brand: items[0].brand })}</button></div>}
      <TabBar />
    </>}>
      <div className="c-pad flex flex-col gap-4 pt-8 pb-4">
        <h1 className="display-l m-0">{t("c.ap.title")}</h1>
        {q.isPending ? <div className="h-40" aria-busy="true" /> : items.length ? <>
          <p className="body-s -mt-3 m-0 text-ink-muted">{t("c.ap.sub", { n: items.length })}</p>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">{items.map((it) => <Row key={it.id} it={it} />)}</ul>
          <p className="caption m-0 text-center text-ink-muted">{t("c.ap.swipeHint")}</p>
        </> : (
          <div className="flex flex-col items-center gap-3 pt-20 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent-soft"><Checks size={30} weight="bold" /></span>
            <h2 className="display-m m-0">{t("c.ap.caught")}</h2>
            <p className="body m-0 text-ink-muted">{t("c.ap.caughtSub", { n: q.data?.approvedThisMonth || 0 })}</p>
          </div>
        )}
      </div>
    </Screen>
  );
}

function Row({ it }: { it: QItem }) {
  const { t, dayShort } = useT();
  const sub = it.kind === "invite" ? t("c.ap.inviteSub", { placement: it.placement || "" }) : it.kind === "scripts" ? t("c.ap.scriptsSub", { n: it.n || 0 }) : t("c.ap.videoSub", { key: it.key || "", n: it.n || 1 });
  return (
    <li>
      <Link to={`/approvals/${it.id}`} className="nd-card card-link flex items-center gap-4 p-3 no-underline">
        {it.kind === "invite" ? <BrandTile name={it.brand} /> : it.still || it.photo
          ? <img src={it.still || it.photo || ""} alt="" className="h-[72px] w-14 flex-none rounded-[12px] object-cover" />
          : <BrandTile name={it.brand} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="overline text-ink-muted">{t(`c.ap.kind.${it.kind}`)}</span>
          <span className="body line-clamp-2 font-bold">{it.campaign}</span>
          <span className="body-s text-ink-muted">{sub}</span>
        </span>
        <span className="flex flex-none flex-col items-end gap-2 self-start pt-5">
          {it.due && <span className="caption text-ink-muted">{t("c.ap.due", { day: dayShort(it.due) })}</span>}
          {it.revised ? <span className="nd-status" style={{ background: "#FFE08A", color: "var(--ink)" }}>{t("c.ap.revised")}</span> : it.isNew ? <span className="nd-status nd-status--new">{t("c.ap.new")}</span> : null}
        </span>
      </Link>
    </li>
  );
}
export function BrandTile({ name, big = false }: { name: string; big?: boolean }) {
  return <span className={`flex flex-none items-center justify-center bg-surface-dark font-display font-extrabold text-ink-inverse ${big ? "h-full w-full text-[44px]" : "h-[72px] w-14 rounded-[12px] text-[18px]"}`}>{(name || "?").slice(0, big ? 12 : 1).toLowerCase()}</span>;
}
