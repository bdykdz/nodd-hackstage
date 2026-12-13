// The creator app (C1–C3), at /c. Signed-out screens: the invite, install, sign-in. Signed in, in the design's order:
// consent (C1.08), her photos and voice (C1.09–C1.12), notifications (C1.13–C1.15), her twin being made (C1.16), the
// reveal (C1.17–C1.19), her rules (C1.20, "Finish setup"), then the four tabs: My twin, Approvals, Rules, Usage. "Edit my
// twin" reuses the photos and preparing screens (/twin/edit…).
// The server says which step comes next (/me.step); a phone browser gets the install screen first (C1.02/C1.03).
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { capi, type CMe } from "./capi";
import { inv, useLiveUpdates, type LiveEvent } from "../live";
import type { QueryClient } from "@tanstack/react-query";
import { installKind, needsInstall } from "./platform";
import { Photos } from "./pages/Photos";
import { Notify } from "./pages/Notify";
import { Preparing } from "./pages/Preparing";
import { Meet } from "./pages/Meet";
import { getLang, setLang } from "../i18n";
import { Invite } from "./pages/Invite";
import { Install } from "./pages/Install";
import { SignIn } from "./pages/SignIn";
import { Consent } from "./pages/Consent";
import { Approvals } from "./pages/Approvals";
import { Item } from "./pages/Item";
import { Twin } from "./pages/Twin";
import { AddLook } from "./pages/AddLook";
import { LookPreparing } from "./pages/LookPreparing";
import { MyConsent } from "./pages/MyConsent";
import { Rules } from "./pages/Rules";
import { Usage } from "./pages/Usage";
import { NotifySettings } from "./pages/NotifySettings";
import { resync, useSwMessages } from "../push";

export function useCMe() {
  const q = useQuery({ queryKey: ["cme"], queryFn: () => capi<CMe>("GET", "/me"), staleTime: 30_000 });
  useEffect(() => { // her saved language wins; a first sign-in keeps the one picked on this phone
    if (!q.data) return;
    if (q.data.lang) setLang(q.data.lang);
    else capi("PUT", "/me", { lang: getLang() }).catch(() => {});
  }, [q.data?.lang, q.data?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q.data?.id) resync("/c/", capi); }, [q.data?.id]); // this phone's push subscription, given to her account again
  return q;
}

type SetupStep = "consent" | "photos" | "notifications" | "preparing" | "meet" | "rules";
const STEP_ROUTE: Record<SetupStep, string> = { consent: "/setup/consent", photos: "/setup/photos", notifications: "/setup/notifications", preparing: "/setup/preparing", meet: "/setup/meet", rules: "/setup/rules" };
/** Signed-in screens; the setup steps come first, in order. Her rules can be set while her twin is being made. */
function Signed({ children, setup }: { children: React.ReactNode; setup?: SetupStep }) {
  const me = useCMe(), loc = useLocation();
  if (needsInstall()) return <Navigate to={`/install?p=${installKind()}`} replace state={{ back: loc.pathname }} />;
  if (me.isPending) return <div className="nd c-app min-h-dvh bg-bg" aria-busy="true" />;
  if (me.isError) return <Navigate to="/sign-in" replace state={{ from: loc.pathname + loc.search }} />;
  const step = me.data.step as SetupStep | null;
  const ok = setup === step || (step === "preparing" && setup === "rules") || (setup === "preparing" && (step === "rules" || !step));
  if (step && !ok) return <Navigate to={STEP_ROUTE[step]} replace />;
  if (!step && setup && !ok) return <Navigate to="/twin" replace />;
  return <>{children}</>;
}

/** What each live event refreshes. The server sends her only her own talent and her campaigns (server/live.js). */
function onLive(evs: LiveEvent[], qc: QueryClient) {
  const keys = new Set<string>();
  for (const e of evs) {
    if (e.t === "campaign" || e.t === "run") ["queue", "item", "cme", "usage"].forEach((k) => keys.add(k));
    else if (e.t === "talent" || e.t === "job") ["twin", "setup", "look", "cme", "consent", "rules", "usage", "queue"].forEach((k) => keys.add(k));
    if (e.t === "job" && e.activation) ["queue", "item"].forEach((k) => keys.add(k));
  }
  for (const k of keys) inv(qc, [k]);
}
/** Her live stream, open while she is signed in. */
function Live() {
  const me = useCMe();
  useLiveUpdates(me.data ? "/api/creator/events" : null, onLive, (qc) => inv(qc, ["cme"]));
  return null;
}

export function CreatorApp() {
  const nav = useNavigate();
  useSwMessages("/c/", (path) => nav(path)); // a tapped notification opens its screen here
  return (
    <>
    <Live />
    <Routes>
      <Route path="/i/:code" element={<Invite />} />
      <Route path="/install" element={<Install />} />
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/setup/consent" element={<Signed setup="consent"><Consent /></Signed>} />
      <Route path="/setup/photos" element={<Signed setup="photos"><Photos /></Signed>} />
      <Route path="/setup/notifications" element={<Signed setup="notifications"><Notify /></Signed>} />
      <Route path="/setup/preparing" element={<Signed setup="preparing"><Preparing /></Signed>} />
      <Route path="/setup/meet" element={<Signed setup="meet"><Meet /></Signed>} />
      <Route path="/setup/rules" element={<Signed setup="rules"><Rules onboarding /></Signed>} />
      <Route path="/approvals" element={<Signed><Approvals /></Signed>} />
      <Route path="/approvals/:itemId" element={<Signed><Item /></Signed>} />
      <Route path="/twin" element={<Signed><Twin /></Signed>} />
      <Route path="/twin/consent" element={<Signed><MyConsent /></Signed>} />
      <Route path="/twin/edit" element={<Signed><Photos edit /></Signed>} />
      <Route path="/twin/edit/preparing" element={<Signed><Preparing edit /></Signed>} />
      <Route path="/twin/looks/new" element={<Signed><AddLook /></Signed>} />
      <Route path="/twin/looks/:lookId" element={<Signed><LookPreparing /></Signed>} />
      <Route path="/rules" element={<Signed><Rules /></Signed>} />
      <Route path="/usage" element={<Signed><Usage /></Signed>} />
      <Route path="/settings/notifications" element={<Signed><NotifySettings /></Signed>} />
      <Route path="*" element={<Navigate to="/twin" replace />} />
    </Routes>
    </>
  );
}
