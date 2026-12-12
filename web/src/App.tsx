import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, type Me } from "./api";
import { SignIn } from "./pages/SignIn";
import { Campaigns } from "./pages/Campaigns";
import { Review } from "./pages/Review";
import { NewBrief } from "./pages/NewBrief";
import { Match } from "./pages/Match";
import { Campaign } from "./pages/Campaign";
import { ScriptEditor } from "./pages/ScriptEditor";

export function useMe() {
  return useQuery({ queryKey: ["me"], queryFn: () => api<Me>("GET", "/me"), staleTime: 60_000 });
}

/** Signed-in screens only; anyone else goes to /sign-in and comes back after. */
function Signed({ children }: { children: React.ReactNode }) {
  const me = useMe(), loc = useLocation();
  if (me.isPending) return <div className="nd min-h-screen bg-bg" aria-busy="true" />;
  if (me.isError) return <Navigate to="/sign-in" replace state={{ from: loc.pathname + loc.search }} />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/sign-in" element={<SignIn />} />
      <Route path="/campaigns" element={<Signed><Campaigns /></Signed>} />
      <Route path="/campaigns/new" element={<Signed><NewBrief /></Signed>} />
      <Route path="/campaigns/:id/match" element={<Signed><Match /></Signed>} />
      <Route path="/campaigns/:id" element={<Signed><Campaign /></Signed>} />
      <Route path="/campaigns/:id/scripts/:conv" element={<Signed><ScriptEditor /></Signed>} />
      <Route path="/review" element={<Signed><Review /></Signed>} />
      <Route path="*" element={<Navigate to="/campaigns" replace />} />
    </Routes>
  );
}
