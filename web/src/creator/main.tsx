import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { CreatorApp } from "./App";
import "./creator.css";
import { registerSW } from "../push";

registerSW("/c/"); // push notifications (no prompt here: only the Turn on button asks)

// Android/Chrome: keep the install prompt so "Install Nodd" (C1.03) can fire it (docs/13-pwa-platform.md).
declare global { interface Window { __nodd_bip?: Event & { prompt: () => Promise<void> } } }
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); window.__nodd_bip = e as Window["__nodd_bip"]; });

const queries = new QueryClient({ defaultOptions: { queries: { retry: (n, e: any) => e?.status !== 401 && e?.status !== 404 && n < 2, refetchOnWindowFocus: true, refetchOnReconnect: true } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter basename="/c">
        <CreatorApp />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
