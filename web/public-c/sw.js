// Nodd's service worker: push notifications only (no offline cache). The same file serves both apps: /c/sw.js (the
// creator app, scope /c/) and /app/sw.js (the agency app, scope /app/); keep web/public-c/sw.js and web/public/sw.js the same.
const BASE = new URL(self.registration.scope).pathname; // "/c/" or "/app/"
const API = BASE.startsWith("/c/") ? "/api/creator" : "/api/agency";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// A push from Nodd's server (server/push.js): { id, title, body, url, tag, lang, badge }
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : "" }; }
  const shown = self.registration.showNotification(d.title || "Nodd", {
    body: d.body || "", tag: d.tag || undefined, lang: d.lang || undefined, data: { url: d.url || BASE, id: d.id || null },
    icon: `${BASE}assets/icon-192.png`, badge: `${BASE}assets/badge-96.png`, timestamp: Date.now(),
  });
  const badge = typeof d.badge === "number" && self.navigator.setAppBadge ? self.navigator.setAppBadge(d.badge).catch(() => {}) : null;
  const tell = self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => cs.forEach((c) => c.postMessage({ type: "nodd-push", id: d.id || null })));
  e.waitUntil(Promise.all([shown, badge, tell]));
});

// Tapping it opens the app on that item: an open window of this app goes there, else a new one.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const { url, id } = e.notification.data || {};
  const target = new URL(url || BASE, self.location.origin);
  e.waitUntil((async () => {
    if (id) fetch(`${API}/push/read`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [id] }) }).catch(() => {});
    const cs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const mine = cs.find((c) => new URL(c.url).pathname.startsWith(BASE));
    if (mine) { await mine.focus(); mine.postMessage({ type: "nodd-open", url: target.pathname + target.search }); return; }
    await self.clients.openWindow(target.href);
  })());
});

// The browser replaced the subscription: give the new one to the server (the old one answers 410 and is removed there).
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => {
    const key = e.oldSubscription?.options?.applicationServerKey;
    const sub = e.newSubscription || (key ? await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) : null);
    if (sub) await fetch(`${API}/push/subscribe`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
  })().catch(() => {}));
});
