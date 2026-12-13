// Live updates (server/live.js): one EventSource per app, opened while signed in. The server sends small events
// ({t:"campaign", id}, {t:"talent", id}, {t:"brand", id}, {t:"job", id, activation, talent}, {t:"run", id, activation}),
// never content; each app maps them to TanStack Query invalidations, so the open page refetches what it shows.
// Reconnects with backoff; after any gap everything on screen is refetched (events may have been missed).
// A tab hidden for a minute lets go of its stream and takes it back (and refetches) when shown again.
import { useEffect, useRef } from "react";
import { useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";

export type LiveEvent =
  | { t: "campaign"; id: string }
  | { t: "talent"; id: string }
  | { t: "brand"; id: string }
  | { t: "job"; id: string; activation: string | null; talent: string | null }
  | { t: "run"; id: string; activation: string | null };

const HIDDEN_CLOSE_MS = 60_000;

export function useLiveUpdates(url: string | null, onEvents: (evs: LiveEvent[], qc: QueryClient) => void, onBye?: (qc: QueryClient) => void) {
  const qc = useQueryClient();
  const cb = useRef(onEvents), bye = useRef(onBye);
  cb.current = onEvents; bye.current = onBye;
  useEffect(() => {
    if (!url || typeof EventSource === "undefined") return;
    let es: EventSource | null = null, retry: number | undefined, hide: number | undefined, tries = 0, opened = false, stopped = false;
    const shut = () => { if (es) { es.close(); es = null; } };
    const later = () => { // our own backoff: a refused stream (401, Access, a restart) closes the EventSource for good
      shut(); clearTimeout(retry);
      if (stopped) return;
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(tries++, 5)) * (0.75 + Math.random() / 2);
      retry = window.setTimeout(connect, wait);
    };
    function connect() {
      clearTimeout(retry);
      if (stopped || es) return;
      const s = new EventSource(url!, { withCredentials: true });
      es = s;
      s.addEventListener("hello", () => { if (opened) qc.invalidateQueries(); opened = true; tries = 0; });
      s.onmessage = (m) => { try { const evs = JSON.parse(m.data); if (Array.isArray(evs) && evs.length) cb.current(evs, qc); } catch { /* not ours */ } };
      s.addEventListener("bye", () => { bye.current?.(qc); later(); }); // the session ended on the server
      s.onerror = () => { if (s.readyState === EventSource.CLOSED) later(); }; // CONNECTING: the browser retries by itself
    }
    const vis = () => {
      clearTimeout(hide);
      if (document.visibilityState === "hidden") hide = window.setTimeout(() => { clearTimeout(retry); shut(); }, HIDDEN_CLOSE_MS);
      else if (!es) { tries = 0; connect(); }
    };
    const online = () => { if (!es) { tries = 0; connect(); } };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("online", online);
    connect();
    return () => { stopped = true; clearTimeout(retry); clearTimeout(hide); shut(); document.removeEventListener("visibilitychange", vis); window.removeEventListener("online", online); };
  }, [url, qc]);
}

/** Invalidate by key prefix; only queries on screen refetch. */
export const inv = (qc: QueryClient, queryKey: QueryKey) => { void qc.invalidateQueries({ queryKey }); };

/** At most once per `ms` (the last call wins at the end of the window): for lists every page shows, like the Review badge. */
export function throttled(fn: () => void, ms: number) {
  let t: number | undefined, last = 0;
  return () => {
    if (t) return;
    const wait = Math.max(0, last + ms - Date.now());
    t = window.setTimeout(() => { t = undefined; last = Date.now(); fn(); }, wait);
  };
}
