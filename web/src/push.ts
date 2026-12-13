// Push notifications in the browser, for both apps (the creator app at /c/, the agency app at /app/): the service worker
// (web/public-c/sw.js, web/public/sw.js), turning push on and off for this device, the person's mute settings and inbox
// on the server (server/push.js). The browser's permission prompt shows only when the person presses the button.
import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isIos, isStandalone } from "./creator/platform";

type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>;
export type Base = "/c/" | "/app/";
/** This device: on, off (can be turned on), blocked in the browser's settings, needs the app on the Home Screen (iPhone), or no push at all. */
export type DeviceState = "on" | "off" | "denied" | "ios-install" | "unsupported";
export type PushView = { publicKey: string | null; prefs: { paused: boolean; groups: Record<string, boolean> }; groups: string[]; devices: number; unread: number };
export type InboxItem = { id: string; kind: string; title: string; body: string; url: string; at: string; read: boolean; muted: boolean };

const swOk = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;
export const pushSupported = () => swOk() && "PushManager" in window && "Notification" in window;

/** Registers the app's service worker (no prompt): taps on notifications and replaced subscriptions need it. */
export function registerSW(base: Base) {
  if (swOk()) navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).catch(() => {});
}
async function registration(base: Base) {
  const r = (await navigator.serviceWorker.getRegistration(base)) || (await navigator.serviceWorker.register(`${base}sw.js`, { scope: base }));
  if (!r.active) await navigator.serviceWorker.ready;
  return r;
}
const keyBytes = (b64: string) => {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

export async function deviceState(base: Base): Promise<DeviceState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? "ios-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission !== "granted") return "off";
  const r = await navigator.serviceWorker.getRegistration(base);
  return (await r?.pushManager.getSubscription()) ? "on" : "off";
}
/** Asks the browser (the prompt), subscribes this device and gives it to the server. */
export async function turnOn(base: Base, api: Api, publicKey: string | null): Promise<DeviceState> {
  if (!pushSupported()) return isIos() && !isStandalone() ? "ios-install" : "unsupported";
  if (!publicKey) throw new Error("push isn't set up on the server");
  const p = await Notification.requestPermission();
  if (p !== "granted") return p === "denied" ? "denied" : "off";
  const r = await registration(base), key = keyBytes(publicKey);
  let s = await r.pushManager.getSubscription();
  if (s && !sameKey(s.options.applicationServerKey, key)) { await s.unsubscribe(); s = null; } // the server's key changed
  s ||= await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api("POST", "/push/subscribe", s.toJSON());
  return "on";
}
export async function turnOff(base: Base, api: Api): Promise<DeviceState> {
  const r = swOk() ? await navigator.serviceWorker.getRegistration(base) : undefined;
  const s = await r?.pushManager.getSubscription();
  if (s) { await api("POST", "/push/unsubscribe", { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe().catch(() => {}); }
  return deviceState(base);
}
/** On start: a device that has push on tells the server again (it may have been removed, or another person signed in here). */
export async function resync(base: Base, api: Api) {
  if (!pushSupported() || Notification.permission !== "granted") return;
  const s = await (await navigator.serviceWorker.getRegistration(base))?.pushManager.getSubscription();
  if (s) api("POST", "/push/subscribe", s.toJSON()).catch(() => {});
}

/** The service worker's messages: a push arrived (refresh), or a tapped notification should open a screen in this window. */
export function useSwMessages(base: Base, open: (path: string) => void) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!swOk()) return;
    const on = (e: MessageEvent) => {
      if (e.data?.type === "nodd-push") qc.invalidateQueries();
      if (e.data?.type === "nodd-open" && typeof e.data.url === "string") { qc.invalidateQueries(); open(e.data.url.startsWith(base) ? `/${e.data.url.slice(base.length)}` : e.data.url); }
    };
    navigator.serviceWorker.addEventListener("message", on);
    return () => navigator.serviceWorker.removeEventListener("message", on);
  }, [base]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Everything a settings screen needs: this device's state, the server's view (mute settings), and the actions. */
export function usePush(base: Base, api: Api) {
  const qc = useQueryClient();
  const view = useQuery({ queryKey: ["push", base], queryFn: () => api<PushView>("GET", "/push") });
  const [device, setDevice] = useState<DeviceState | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  useEffect(() => { deviceState(base).then(setDevice).catch(() => setDevice("unsupported")); }, [base]);
  const act = async (f: () => Promise<DeviceState>) => {
    setBusy(true); setError(null);
    try { setDevice(await f()); } catch (e) { setError((e as Error).message || "error"); } finally { setBusy(false); qc.invalidateQueries({ queryKey: ["push", base] }); }
  };
  return {
    view, device, busy, error,
    on: () => act(() => turnOn(base, api, view.data?.publicKey ?? null)),
    off: () => act(() => turnOff(base, api)),
    setPrefs: async (p: { paused?: boolean; groups?: Record<string, boolean> }) => {
      qc.setQueryData<PushView>(["push", base], (d) => (d ? { ...d, prefs: { paused: p.paused ?? d.prefs.paused, groups: { ...d.prefs.groups, ...(p.groups || {}) } } } : d));
      await api("PUT", "/push/prefs", p).catch(() => {});
      qc.invalidateQueries({ queryKey: ["push", base] });
    },
  };
}
export function useInbox(base: Base, api: Api, enabled = true) {
  return useQuery({ queryKey: ["push", base, "inbox"], queryFn: () => api<{ items: InboxItem[]; unread: number }>("GET", "/push/inbox"), enabled, refetchInterval: 60_000 });
}
