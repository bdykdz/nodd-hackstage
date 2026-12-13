// The creator app (C1–C3), at /c. Signed-out screens: the invite, install, sign-in. Signed in: consent first (C1.08),
// then her rules (C1.20, "Finish setup"), then the four tabs: My twin, Approvals, Rules, Usage.
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { capi, type CMe } from "./capi";
import { getLang, setLang } from "../i18n";
import { Invite } from "./pages/Invite";
import { Install } from "./pages/Install";
import { SignIn } from "./pages/SignIn";
import { Consent } from "./pages/Consent";
import { Approvals } from "./pages/Approvals";
import { Item } from "./pages/Item";
import { Twin } from "./pages/Twin";
import { MyConsent } from "./pages/MyConsent";
import { Rules } from "./pages/Rules";
import { Usage } from "./pages/Usage";

export function useCMe() {
  const q = useQuery({ queryKey: ["cme"], queryFn: () => capi<CMe>("GET", "/me"), staleTime: 30_000 });
  useEffect(() => { // her saved language wins; a first sign-in keeps the one picked on this phone
    if (!q.data) return;
    if (q.data.lang) setLang(q.data.lang);
    else capi("PUT", "/me", { lang: getLang() }).catch(() => {});
  }, [q.data?.lang, q.data?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  return q;
}

/** Signed-in screens; consent and setup come first, in that order. */
function Signed({ children, setup }: { children: React.ReactNode; setup?: "consent" | "rules" }) {
  const me = useCMe(), loc = useLocation();
  if (me.isPending) return <div className="nd c-app min-h-dvh bg-bg" aria-busy="true" />;
  if (me.isError) return <Navigate to="/sign-in" replace state={{ from: loc.pathname + loc.search }} />;
  if (!me.data.consent && setup !== "consent") return <Navigate to="/setup/consent" replace />;
  if (me.data.consent && setup === "consent") return <Navigate to={me.data.setupDone ? "/twin" : "/setup/rules"} replace />;
  if (me.data.consent && !me.data.setupDone && setup !== "rules") return <Navigate to="/setup/rules" replace />;
  return <>{children}</>;
}

export function CreatorApp() {
  return (
    <Routes>
      <Route path="/i/:code" element={<Invite />} />
      <Route path="/install" element={<Install />} />
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/setup/consent" element={<Signed setup="consent"><Consent /></Signed>} />
      <Route path="/setup/rules" element={<Signed setup="rules"><Rules onboarding /></Signed>} />
      <Route path="/approvals" element={<Signed><Approvals /></Signed>} />
      <Route path="/approvals/:itemId" element={<Signed><Item /></Signed>} />
      <Route path="/twin" element={<Signed><Twin /></Signed>} />
      <Route path="/twin/consent" element={<Signed><MyConsent /></Signed>} />
      <Route path="/rules" element={<Signed><Rules /></Signed>} />
      <Route path="/usage" element={<Signed><Usage /></Signed>} />
      <Route path="*" element={<Navigate to="/twin" replace />} />
    </Routes>
  );
}
