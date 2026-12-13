import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type Me } from "./api";
import { getLang, setLang } from "./i18n";
import { SignIn } from "./pages/SignIn";
import { Campaigns } from "./pages/Campaigns";
import { Review } from "./pages/Review";
import { AddCreator } from "./pages/AddCreator";
import { Roster } from "./pages/Roster";
import { Creator } from "./pages/Creator";
import { NewBrief } from "./pages/NewBrief";
import { Match } from "./pages/Match";
import { Campaign } from "./pages/Campaign";
import { ScriptEditor } from "./pages/ScriptEditor";
import { Export } from "./pages/Export";
import { ScriptsSend } from "./pages/ScriptsSend";
import { Brands, BrandPage } from "./pages/Brands";
import { resync, useSwMessages } from "./push";

export function useMe() {
  const q = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("GET", "/me"), staleTime: 60_000 });
  useEffect(() => { // the language saved on the server wins; a first sign-in keeps the one picked on this device
    if (!q.data) return;
    if (q.data.lang) setLang(q.data.lang);
    else api("PUT", "/me", { lang: getLang() }).catch(() => {});
  }, [q.data?.lang, q.data?.email]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (q.data?.email) resync("/app/", api); }, [q.data?.email]); // this device's push subscription, given to this account again
  return q;
}

/** Signed-in screens only; anyone else goes to /sign-in and comes back after. */
function Signed({ children }: { children: React.ReactNode }) {
  const me = useMe(), loc = useLocation();
  if (me.isPending) return <div className="nd min-h-screen bg-bg" aria-busy="true" />;
  if (me.isError) return <Navigate to="/sign-in" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

export function App() {
  const nav = useNavigate();
  useSwMessages("/app/", (path) => nav(path)); // a tapped notification opens its screen here
  return (
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/campaigns" element={<Signed><Campaigns /></Signed>} />
      <Route path="/campaigns/new" element={<Signed><NewBrief /></Signed>} />
      <Route path="/campaigns/:id/match" element={<Signed><Match /></Signed>} />
      <Route path="/campaigns/:id" element={<Signed><Campaign /></Signed>} />
      <Route path="/campaigns/:id/export" element={<Signed><Export /></Signed>} />
      <Route path="/campaigns/:id/scripts" element={<Signed><ScriptsSend /></Signed>} />
      <Route path="/campaigns/:id/scripts/:conv" element={<Signed><ScriptEditor /></Signed>} />
      <Route path="/review" element={<Signed><Review /></Signed>} />
      <Route path="/roster" element={<Signed><Roster /></Signed>} />
      <Route path="/roster/new" element={<Signed><AddCreator /></Signed>} />
      <Route path="/roster/:id" element={<Signed><Creator /></Signed>} />
      <Route path="/brands" element={<Signed><Brands /></Signed>} />
      <Route path="/brands/:id" element={<Signed><BrandPage /></Signed>} />
      <Route path="*" element={<Navigate to="/campaigns" replace />} />
    </Routes>
  );
}
