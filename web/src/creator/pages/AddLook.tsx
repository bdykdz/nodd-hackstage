// C3.04 Add a look: one outfit photo (camera or library) with an instant verdict (too small / too dark, as in C1.11),
// Retake / Choose another, a name for the look, "Add look". The photo goes up as a JPEG made on the phone; its look (the
// twin in that outfit, its own sheet) is then made by itself (server/looks.js), and the app opens its progress (C3.05).
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Camera, Check, Image, Plus, Warning } from "@phosphor-icons/react";
import { capi, capiUpload, type Look, type Twin } from "../capi";
import { useT } from "../../i18n";
import { Spinner } from "../../components/Spinner";
import { Bottom, Screen } from "../bits";
import { preparePhoto } from "./Photos";

type Picked = { blob: Blob | null; preview: string; problem: "small" | "dark" | "read" | null };

export function AddLook() {
  const { t, te } = useT(), nav = useNavigate(), qc = useQueryClient();
  const twin = useQuery({ queryKey: ["twin"], queryFn: () => capi<Twin>("GET", "/twin") });
  const [p, setP] = useState<Picked | null>(null), [name, setName] = useState(""), [up, setUp] = useState<number | null>(null), [err, setErr] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null), cam = useRef<HTMLInputElement>(null);
  const chosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    setErr(null);
    try { const r = await preparePhoto(f); setP({ blob: r.blob, preview: r.preview, problem: r.problem }); }
    catch { setP({ blob: null, preview: "", problem: "read" }); }
  };
  const full = !!twin.data && twin.data.looks.length >= twin.data.maxLooks;
  const add = async () => {
    if (!p?.blob || p.problem) return;
    setUp(0); setErr(null);
    try {
      const r = await capiUpload<{ look: Look }>(`/looks?name=${encodeURIComponent(name.trim() || t("c.lk.namePh"))}`, p.blob, setUp);
      await qc.invalidateQueries({ queryKey: ["twin"] });
      nav(`/twin/looks/${r.look.id}`, { replace: true });
    } catch (e) { setErr(te(e)); setUp(null); }
  };
  return (
    <Screen bottom={<Bottom>
      {err && <p className="body-s m-0 text-expired" role="alert">{err}</p>}
      <button className="nd-btn nd-btn--primary nd-btn--block c-btn" disabled={!p?.blob || !!p.problem || up != null || full} onClick={add}>
        {up != null ? <><Spinner />{Math.round(up * 100)}%</> : <><Plus weight="bold" />{t("c.lk.addGo")}</>}</button>
    </Bottom>}>
      <div className="c-pad flex flex-col gap-5 pt-6 pb-4">
        <Link to="/twin" className="body-s inline-flex items-center gap-2 font-semibold text-ink no-underline"><ArrowLeft size={18} />{t("c.tw.title")}</Link>
        <div className="flex flex-col gap-2">
          <h1 className="display-l m-0">{t("c.lk.title")}</h1>
          <p className="body-s m-0 text-ink-muted">{t("c.lk.sub")}</p>
        </div>
        {full && <p className="body-s m-0 text-expired">{t("c.lk.max", { n: twin.data!.maxLooks })}</p>}
        {p ? <div className="flex items-end gap-4">
          {p.preview ? <img src={p.preview} alt="" className="h-[208px] w-[156px] flex-none rounded-[16px] object-cover" style={p.problem ? { boxShadow: "inset 0 0 0 2px var(--expired)" } : undefined} />
            : <span className="flex h-[208px] w-[156px] flex-none items-center justify-center rounded-[16px] bg-surface-sunk text-expired"><Warning size={28} /></span>}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <span className={`caption ${p.problem ? "text-expired" : "text-ink-muted"}`}>{p.problem ? <><Warning weight="fill" className="mr-1 inline align-[-2px]" />{t(`c.ph.bad.${p.problem}`)}</> : <><Check weight="bold" className="mr-1 inline align-[-2px]" />{t("c.lk.good")}</>}</span>
            <button className="nd-btn nd-btn--outline nd-btn--block" onClick={() => cam.current?.click()}><Camera />{t("c.lk.retake")}</button>
            <button className="nd-btn nd-btn--ghost nd-btn--block" onClick={() => pick.current?.click()}><Image />{t("c.lk.another")}</button>
          </div>
        </div> : <div className="flex flex-col gap-3">
          <button type="button" onClick={() => cam.current?.click()} className="nd-card flex w-full cursor-pointer items-center gap-4 border-0 p-4 text-left">
            <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-surface-dark text-ink-inverse"><Camera size={20} weight="fill" /></span>
            <strong className="label">{t("c.lk.take")}</strong>
          </button>
          <button type="button" onClick={() => pick.current?.click()} className="nd-card flex w-full cursor-pointer items-center gap-4 border-0 p-4 text-left">
            <span className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-surface-sunk text-ink"><Image size={20} weight="bold" /></span>
            <strong className="label">{t("c.lk.library")}</strong>
          </button>
        </div>}
        <div className="nd-field">
          <label htmlFor="look-name">{t("c.lk.nameLabel")}</label>
          <input id="look-name" className="nd-input" value={name} maxLength={40} placeholder={t("c.lk.namePh")} onChange={(e) => setName(e.target.value)} />
          <span className="caption text-ink-muted">{t("c.lk.nameNote")}</span>
        </div>
      </div>
      <input ref={pick} type="file" accept="image/*" hidden onChange={chosen} />
      <input ref={cam} type="file" accept="image/*" capture="user" hidden onChange={chosen} />
    </Screen>
  );
}
