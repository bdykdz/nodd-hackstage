// Web Push for both installed apps (the creator app at /c, the agency app at /app): the devices each signed-in person
// turned notifications on for, the in-app inbox (every notification, pushed or not), their mute settings, and the sender.
//
// Who: a subscription belongs to the person whose session posted it: a creator's talent (app 'creator') or an agency
// user (app 'agency', Better Auth's user id). The id never comes from the request body. A device moves to whoever
// subscribes it last (one endpoint, one owner).
//
// Sending: the `web-push` package with the VAPID keys in .env (VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT).
// Each notification goes once to each device; nothing is retried. A 404/410 from the push service means the device is
// gone: its subscription is removed. NODD_FAKE_PUSH=1 (tests, throwaway servers) never sends anything: it records
// what would have been sent in push_sends (fake=1); an endpoint containing "/gone" answers 410 and "/fail" 500 there.
import { all, db, getSetting, newId, now, one, run, setSetting } from "./db.js";
import { E } from "./i18n.js";

db.exec(`
CREATE TABLE IF NOT EXISTS push_subs(        -- one per device that turned notifications on, per app and person
  id TEXT PRIMARY KEY, app TEXT NOT NULL, user_id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  ua TEXT, created_at TEXT NOT NULL, last_ok_at TEXT, last_fail_at TEXT, fails INTEGER NOT NULL DEFAULT 0, last_error TEXT);
CREATE TABLE IF NOT EXISTS notifications(    -- the inbox: one row per person per event (the key makes it once only)
  id TEXT PRIMARY KEY, app TEXT NOT NULL, user_id TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  url TEXT NOT NULL, lang TEXT, vars TEXT, muted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, read_at TEXT, UNIQUE(app, user_id, key));
CREATE TABLE IF NOT EXISTS push_sends(       -- every push sent (or, with NODD_FAKE_PUSH, that would have been), once per device
  id TEXT PRIMARY KEY, notification_id TEXT NOT NULL, sub_id TEXT, app TEXT NOT NULL, user_id TEXT NOT NULL, endpoint TEXT NOT NULL,
  status TEXT NOT NULL, http INTEGER, error TEXT, fake INTEGER NOT NULL DEFAULT 0, payload TEXT, at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(app, user_id, created_at);
`);

export const APPS = ["creator", "agency"];
const FAKE = () => !!process.env.NODD_FAKE_PUSH;
export const publicKey = () => process.env.VAPID_PUBLIC_KEY || null;

// ---------- mute settings: all, or per group of kinds ----------
/** The groups a person can mute, per app (the kinds in server/notify.js say which group they're in). */
export const GROUPS = { creator: ["invites", "scripts", "videos", "twin"], agency: ["answers", "videos", "scripts", "roster"] };
const prefsKey = (app, uid) => `push_prefs:${app}:${uid}`;
export function prefsOf(app, uid) {
  const p = getSetting(prefsKey(app, uid)) || {};
  return { paused: !!p.paused, groups: Object.fromEntries(GROUPS[app].map((g) => [g, p.groups?.[g] !== false])) };
}
export const mutedFor = (app, uid, group) => { const p = prefsOf(app, uid); return p.paused || p.groups[group] === false; };

// ---------- the inbox ----------
/** Records a notification for one person, once per key. Returns the row when it's new, null when it was already there. */
export function record(app, uid, { kind, key, title, body, url, lang, vars, group }) {
  const id = newId("ntf");
  const muted = mutedFor(app, uid, group) ? 1 : 0;
  const r = run("INSERT OR IGNORE INTO notifications(id,app,user_id,kind,key,title,body,url,lang,vars,muted,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
    id, app, uid, kind, key, title, body, url, lang || null, JSON.stringify(vars || {}), muted, now());
  return r.changes ? one("SELECT * FROM notifications WHERE id=?", id) : null;
}
const unread = (app, uid) => one("SELECT COUNT(*) n FROM notifications WHERE app=? AND user_id=? AND read_at IS NULL", app, uid).n;
const inboxView = (n) => ({ id: n.id, kind: n.kind, title: n.title, body: n.body, url: n.url, at: n.created_at, read: !!n.read_at, muted: !!n.muted });

// ---------- sending ----------
let webpush = null;
async function sender() {
  if (webpush) return webpush;
  const m = await import("web-push"); // loaded only to send for real (npm install adds it)
  webpush = m.default || m;
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || "mailto:push@nodd.invalid", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
  return webpush;
}
function fakeSend(endpoint) {
  if (/\/gone\b/.test(endpoint)) return { statusCode: 410, body: "gone (fake)" };
  if (/\/fail\b/.test(endpoint)) return { statusCode: 500, body: "failed (fake)" };
  return { statusCode: 201, body: "" };
}
/** Pushes one inbox row to every device of its person: once each, never retried. Never throws. */
export async function deliver(n) {
  if (n.muted) return [];
  const subs = all("SELECT * FROM push_subs WHERE app=? AND user_id=?", n.app, n.user_id);
  const payload = JSON.stringify({ id: n.id, title: n.title, body: n.body, url: n.url, tag: n.key, lang: n.lang, badge: unread(n.app, n.user_id) });
  const out = [];
  for (const s of subs) {
    let status = "sent", http = null, error = null;
    try {
      if (FAKE()) { const r = fakeSend(s.endpoint); http = r.statusCode; if (http >= 300) throw Object.assign(new Error(r.body), { statusCode: http }); }
      else if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) { status = "not_sent"; error = "VAPID keys aren't set in .env"; }
      else { const r = await (await sender()).sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3 * 24 * 3600, urgency: "normal", timeout: 15000 }); http = r.statusCode; }
    } catch (e) {
      http = e.statusCode || http; error = String(e.body || e.message || e).slice(0, 300);
      status = http === 404 || http === 410 ? "gone" : "failed";
    }
    run("INSERT INTO push_sends(id,notification_id,sub_id,app,user_id,endpoint,status,http,error,fake,payload,at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
      newId("psend"), n.id, s.id, n.app, n.user_id, s.endpoint, status, http, error, FAKE() ? 1 : 0, payload, now());
    if (status === "sent") run("UPDATE push_subs SET last_ok_at=?, fails=0, last_error=NULL WHERE id=?", now(), s.id);
    else if (status === "gone") run("DELETE FROM push_subs WHERE id=?", s.id); // the device unsubscribed or the app was removed
    else if (status === "failed") run("UPDATE push_subs SET last_fail_at=?, fails=fails+1, last_error=? WHERE id=?", now(), error, s.id);
    out.push({ sub: s.id, status, http });
  }
  return out;
}

// ---------- the routes both apps share: /api/creator/push… and /api/agency/push… ----------
const b64url = (s, min, max) => typeof s === "string" && s.length >= min && s.length <= max && /^[A-Za-z0-9_-]+=*$/.test(s);
function cleanSub(body) {
  const endpoint = String(body?.endpoint || "");
  let u = null; try { u = new URL(endpoint); } catch { /* not a URL */ }
  if (!u || u.protocol !== "https:" || endpoint.length > 1000) throw E(400, "push.err.endpoint", {}, "That isn't a push subscription.");
  const k = body?.keys || {};
  if (!b64url(k.p256dh, 40, 200) || !b64url(k.auth, 8, 64)) throw E(400, "push.err.keys", {}, "That isn't a push subscription.");
  return { endpoint, p256dh: k.p256dh, auth: k.auth };
}
/** Settings, inbox and devices for the signed-in person. `uid` comes from the session only. Undefined when not a push route. */
export function pushApi(app, uid, M, p, body, ua = null) {
  if (!p.startsWith("/push")) return undefined;
  const view = () => ({ publicKey: publicKey(), prefs: prefsOf(app, uid), groups: GROUPS[app], devices: one("SELECT COUNT(*) n FROM push_subs WHERE app=? AND user_id=?", app, uid).n, unread: unread(app, uid) });
  if (M === "GET" && p === "/push") return view();
  if (M === "POST" && p === "/push/subscribe") {
    const s = cleanSub(body);
    const had = one("SELECT * FROM push_subs WHERE endpoint=?", s.endpoint);
    if (had && (had.app !== app || had.user_id !== uid)) run("DELETE FROM push_subs WHERE id=?", had.id); // this device is now someone else's
    if (had && had.app === app && had.user_id === uid) run("UPDATE push_subs SET p256dh=?, auth=?, ua=? WHERE id=?", s.p256dh, s.auth, ua, had.id);
    else run("INSERT INTO push_subs(id,app,user_id,endpoint,p256dh,auth,ua,created_at) VALUES(?,?,?,?,?,?,?,?)", newId("psub"), app, uid, s.endpoint, s.p256dh, s.auth, ua ? String(ua).slice(0, 300) : null, now());
    return { ...view(), subscribed: true };
  }
  if (M === "POST" && p === "/push/unsubscribe") { // only her own device
    run("DELETE FROM push_subs WHERE app=? AND user_id=? AND endpoint=?", app, uid, String(body?.endpoint || ""));
    return { ...view(), subscribed: false };
  }
  if (M === "PUT" && p === "/push/prefs") {
    const cur = prefsOf(app, uid), groups = { ...cur.groups };
    for (const g of GROUPS[app]) if (typeof body?.groups?.[g] === "boolean") groups[g] = body.groups[g];
    setSetting(prefsKey(app, uid), { paused: typeof body?.paused === "boolean" ? body.paused : cur.paused, groups });
    return view();
  }
  if (M === "GET" && p === "/push/inbox") {
    return { items: all("SELECT * FROM notifications WHERE app=? AND user_id=? ORDER BY created_at DESC, rowid DESC LIMIT 40", app, uid).map(inboxView), unread: unread(app, uid) };
  }
  if (M === "POST" && p === "/push/read") { // all, or the ones named (a tapped notification)
    const ids = Array.isArray(body?.ids) ? body.ids.map(String).slice(0, 100) : null;
    if (ids) for (const id of ids) run("UPDATE notifications SET read_at=? WHERE id=? AND app=? AND user_id=? AND read_at IS NULL", now(), id, app, uid);
    else run("UPDATE notifications SET read_at=? WHERE app=? AND user_id=? AND read_at IS NULL", now(), app, uid);
    return { unread: unread(app, uid) };
  }
  throw E(404, "err.noRoute", {}, "No such route.");
}
