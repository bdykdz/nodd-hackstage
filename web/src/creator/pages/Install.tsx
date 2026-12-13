// C1.02 iPhone: Share → Add to Home Screen, then open from the Home Screen and sign in there; "Continue in the browser" skips.
// C1.03 Android: "Install Nodd" fires the browser's own install prompt; "Not now" skips.
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { DownloadSimple, Export, PlusSquare, SignIn as SignInIcon } from "@phosphor-icons/react";
import { useT } from "../../i18n";
import { Bottom, Logo, Screen } from "../bits";

export function Install() {
  const [sp] = useSearchParams(), { t } = useT(), nav = useNavigate(), loc = useLocation();
  const ios = sp.get("p") !== "android";
  const go = () => nav("/sign-in", { state: loc.state, replace: true });
  const install = async () => { const e = window.__nodd_bip; if (e) { await e.prompt().catch(() => {}); window.__nodd_bip = undefined; } go(); };
  const steps = ios ? [[Export, "c.ins.ios1"], [PlusSquare, "c.ins.ios2"], [SignInIcon, "c.ins.ios3"]] as const : [[DownloadSimple, "c.ins.and1"], [SignInIcon, "c.ins.and2"]] as const;
  return (
    <Screen bottom={<Bottom>
      {ios ? <button className="nd-btn nd-btn--outline nd-btn--block c-btn" onClick={go}>{t("c.ins.browser")}</button>
        : <><button className="nd-btn nd-btn--primary nd-btn--block c-btn" onClick={install}><DownloadSimple />{t("c.ins.install")}</button>
          <button className="nd-btn nd-btn--ghost nd-btn--block" onClick={go}>{t("c.ins.notNow")}</button></>}
    </Bottom>}>
      <div className="c-pad flex flex-col gap-5 pt-6">
        <Logo />
        <span className="overline text-ink-muted">{t("c.ins.over")}</span>
        <h1 className="display-m m-0 -mt-2">{t(ios ? "c.ins.iosTitle" : "c.ins.andTitle")}</h1>
        <p className="body m-0 text-ink-muted">{t("c.ins.lead")}</p>
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {steps.map(([Icon, k], i) => (
            <li key={k} className="nd-card flex items-center gap-4 p-4">
              <span className="caption flex h-7 w-7 flex-none items-center justify-center rounded-full bg-surface-sunk font-bold">{i + 1}</span>
              <span className="body-s flex-1">{t(k)}</span><Icon size={24} />
            </li>
          ))}
        </ol>
      </div>
    </Screen>
  );
}
