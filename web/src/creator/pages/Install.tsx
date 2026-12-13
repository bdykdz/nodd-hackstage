// C1.02 iPhone (Safari): Share → Add to Home Screen → open from the Home Screen and sign in there; "Continue in the browser" skips.
// iPhone in another browser or an in-app browser (Instagram, Gmail…): they can't add to the Home Screen, so first open the
// link in Safari (copy it); "Continue in the browser" skips. C1.03 Android: "Install Nodd" fires the browser's own prompt
// when it has one, else the menu steps; "Not now" skips. Shown on any phone browser while Nodd isn't installed.
import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDown, Bell, Compass, Copy, DotsThreeVertical, Export, FileText, House, PlusSquare } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { Bottom, Screen } from "../bits";
import { installKind, skipInstall, type InstallKind } from "../platform";

export function Install() {
  const [sp] = useSearchParams(), { t } = useT(), nav = useNavigate(), loc = useLocation();
  const kind = (["ios", "ios-other", "android"].includes(sp.get("p") || "") ? sp.get("p") : installKind() || "ios") as InstallKind;
  const [copied, setCopied] = useState(false);
  const st = (loc.state as { back?: string } | null) || {};
  const go = () => { skipInstall(); nav(st.back || "/sign-in", { state: loc.state, replace: true }); };
  const bip = typeof window !== "undefined" ? window.__nodd_bip : undefined;
  const install = async () => { const e = window.__nodd_bip; if (e) { await e.prompt().catch(() => {}); window.__nodd_bip = undefined; } go(); };
  const copy = async () => { try { await navigator.clipboard.writeText(window.location.origin + "/c/"); setCopied(true); } catch { /* no clipboard */ } };
  const rows = kind === "ios" ? [[Export, "c.ins.ios1", "c.ins.ios1d"], [PlusSquare, "c.ins.ios2", "c.ins.ios2d"], [House, "c.ins.ios3", "c.ins.ios3d"]]
    : kind === "ios-other" ? [[Compass, "c.ins.oth1", "c.ins.oth1d"], [Export, "c.ins.oth2", "c.ins.oth2d"], [House, "c.ins.ios3", "c.ins.ios3d"]]
    : bip ? [[FileText, "c.ins.and1", "c.ins.and1d"], [Bell, "c.ins.and2", "c.ins.and2d"], [House, "c.ins.and3", "c.ins.and3d"]]
    : [[DotsThreeVertical, "c.ins.andM1", "c.ins.andM1d"], [PlusSquare, "c.ins.andM2", "c.ins.andM2d"], [House, "c.ins.ios3", "c.ins.ios3d"]];
  return (
    <Screen bottom={<Bottom>
      {kind === "ios" && <p className="body-s m-0 flex items-center justify-center gap-2 font-semibold"><ArrowDown size={18} />{t("c.ins.shareBelow")}</p>}
      {kind === "ios-other" && <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={copy}><Copy />{copied ? t("c.ins.copied") : t("c.ins.copy")}</button>}
      {kind === "android" && <>
        <p className="caption m-0 text-center text-ink-muted">{t(bip ? "c.ins.confirm" : "c.ins.menuNote")}</p>
        {bip && <button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={install}>{t("c.ins.install")}</button>}
      </>}
      <button className="nd-btn nd-btn--ghost nd-btn--block c-btn" onClick={go}>{t(kind === "android" ? "c.ins.notNow" : "c.ins.browser")}</button>
    </Bottom>}>
      <div className="c-pad flex flex-col gap-4 pt-10 pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-[72px] w-[72px] items-center justify-center rounded-[20px] bg-surface" style={{ boxShadow: "inset 0 0 0 1px var(--line)" }}><img src="/c/assets/nodd-symbol.svg" alt="" className="h-10 w-10" /></span>
          <span><strong className="body block">Nodd</strong><span className="caption text-ink-muted">{t("c.ins.tagline")}</span></span>
        </div>
        <h1 className="display-l m-0">{t(kind === "android" ? "c.ins.andTitle" : kind === "ios-other" ? "c.ins.othTitle" : "c.ins.iosTitle")}</h1>
        <p className="body-s m-0 text-ink-muted">{t(kind === "android" ? "c.ins.andLead" : kind === "ios-other" ? "c.ins.othLead" : "c.ins.iosLead")}</p>
        <ol className="nd-card m-0 flex list-none flex-col gap-5 p-4">
          {rows.map(([Icon, k, d]) => {
            const I = Icon as typeof Export;
            return (
              <li key={k as string} className="flex items-start gap-4">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-surface-sunk"><I size={20} /></span>
                <span className="body-s"><strong className="block">{t(k as string)}</strong><span className="text-ink-muted">{t(d as string)}</span></span>
              </li>
            );
          })}
        </ol>
      </div>
    </Screen>
  );
}
