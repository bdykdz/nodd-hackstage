import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "./index.css";
import { registerSW } from "./push";

registerSW("/app/"); // push notifications (the prompt only from "Turn on notifications")

const queries = new QueryClient({ defaultOptions: { queries: { retry: (n, e: any) => e?.status !== 401 && n < 2, refetchOnWindowFocus: true, refetchOnReconnect: true } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queries}>
      <BrowserRouter basename="/app">
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
