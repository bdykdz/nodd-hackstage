import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type Me } from "./api";
import { inv, throttled, useLiveUpdates, type LiveEvent } from "./live";
import type { QueryClient } from "@tanstack/react-query";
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
import { VideoEditor } from "./pages/VideoEditor";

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

/** What each live event refreshes (server/live.js). Lists every page shows (the Review badge, the campaigns) at most every 1.5 s. */
let lists: (() => void) | null = null;
function onLive(evs: LiveEvent[], qc: QueryClient) {
  lists ??= throttled(() => { inv(qc, ["campaigns"]); inv(qc, ["review"]); }, 1500);
  const campaign = (id: string) => {
    for (const k of ["campaign", "creatorStatus", "video", "script", "match", "export"]) inv(qc, [k, id]);
  };
  const talent = (id: string) => {
    for (const k of ["creator", "reading", "invite"]) inv(qc, [k, id]);
    inv(qc, ["roster"]); inv(qc, ["creators"]); inv(qc, ["match"]);
  };
  for (const e of evs) {
    if (e.t === "campaign") { campaign(e.id); lists(); }
    else if (e.t === "talent") talent(e.id);
    else if (e.t === "brand") { inv(qc, ["brand", e.id]); inv(qc, ["brands"]); inv(qc, ["campaign"]); }
    else if (e.t === "job") { if (e.activation) campaign(e.activation); if (e.talent) talent(e.talent); } // a progress line: the lists don't change
    else if (e.t === "run" && e.activation) { inv(qc, ["video", e.activation, e.id]); campaign(e.activation); }
  }
}
/** The live stream, open while signed in (one per tab). */
function Live() {
  const me = useMe();
  useLiveUpdates(me.data ? "/api/events" : null, onLive, (qc) => inv(qc, ["me"]));
  return null;
}

export function App() {
  const nav = useNavigate();
  useSwMessages("/app/", (path) => nav(path)); // a tapped notification opens its screen here
  return (
    <>
    <Live />
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/campaigns" element={<Signed><Campaigns /></Signed>} />
      <Route path="/campaigns/new" element={<Signed><NewBrief /></Signed>} />
      <Route path="/campaigns/:id/match" element={<Signed><Match /></Signed>} />
      <Route path="/campaigns/:id" element={<Signed><Campaign /></Signed>} />
      <Route path="/campaigns/:id/export" element={<Signed><Export /></Signed>} />
      <Route path="/campaigns/:id/videos/:videoId/edit" element={<Signed><VideoEditor /></Signed>} />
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
    </>
  );
}
