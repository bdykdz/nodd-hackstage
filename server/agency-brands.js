// Brands and their assets (asked for by the owner on 2026-12-13, beyond the screens): a brand keeps labelled files
// (logo, product pictures, context/mood, other), uploaded in the new brief, on the Brands page or on a campaign page.
// A campaign gets its brand's assets as its own files (the `files` table with activation_id, which the script author,
// the picture preparer and the director already read), each with its label, so a model sees "logo.png (the logo)".
// The bytes are stored once; the campaign's file row points at the same stored file (hash checked on every read).
// A campaign that is done (exported) isn't changed any more.
import { all, db, insert, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { readVerifiedFile, writeBlob } from "./media.js";
import { latestBrief } from "./activations.js";

db.exec(`CREATE TABLE IF NOT EXISTS brand_assets(  -- a brand's kept files, each labelled
  id TEXT PRIMARY KEY, brand_id TEXT NOT NULL, role TEXT NOT NULL, name TEXT NOT NULL, mime TEXT NOT NULL,
  file TEXT NOT NULL, sha256 TEXT NOT NULL, bytes INTEGER, created_at TEXT NOT NULL, deleted_at TEXT);`);
for (const c of ["role", "brand_asset_id"]) { try { db.exec(`ALTER TABLE files ADD COLUMN ${c} TEXT`); } catch {} } // a campaign file's label, and the brand asset it came from

export const ROLES = ["logo", "product", "context", "other"];
const MIMES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".pdf": "application/pdf", ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv" };
const key = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const done = (aid) => !!one("SELECT 1 FROM campaign_exports WHERE activation_id=?", aid);
const roleOf = (r) => (ROLES.includes(r) ? r : null);

/** A brand found by name (accents, case and punctuation ignored), or null. */
export function brandByName(name) { return all("SELECT * FROM brands WHERE deleted_at IS NULL").find((x) => key(x.name) === key(name)) || null; }

export const assetView = (x) => ({ id: x.id, role: x.role, name: x.name, mime: x.mime, url: `/files/${x.id}`, image: /^image\//.test(x.mime), at: x.created_at });
const fileView = (f) => ({ id: f.id, role: f.role || null, name: f.name, mime: f.mime, url: `/files/${f.id}`, image: /^image\//.test(f.mime), asset: f.brand_asset_id || null });

/** Stores an upload ({name, dataUrl, role}) as one of the brand's assets. */
export function addAsset(brandId, body) {
  const name = String(body?.name || "").trim().slice(0, 200) || "file";
  const ext = (name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
  const mime = MIMES[ext];
  if (!mime) throw E(400, "err.fileType", { ext: ext || name }, `Nodd can keep .png, .jpg, .webp, .pdf, .txt, .md and .csv files; ${ext || name} isn't one of them.`);
  const m = String(body?.dataUrl || "").match(/^data:[^;]*;base64,(.+)$/);
  if (!m) throw E(400, "err.fileData", {}, "Send the file as a data URL.");
  const buf = Buffer.from(m[1], "base64");
  if (!buf.length || buf.length > 25 * 1024 * 1024) throw E(400, "err.fileSize", {}, "A file can be up to 25 MB.");
  const id = newId("bas");
  return insert("brand_assets", { id, brand_id: brandId, role: roleOf(body?.role) || "other", name, mime, ...writeBlob(buf, name, id), created_at: now() });
}
/** Gives a campaign every asset of its brand it doesn't have yet (a file row per asset, the same stored bytes, the label). */
export function attachBrandAssets(a) {
  if (done(a.id)) return 0;
  let n = 0;
  for (const x of all("SELECT * FROM brand_assets WHERE brand_id=? AND deleted_at IS NULL ORDER BY created_at", a.brand_id)) {
    if (one("SELECT 1 FROM files WHERE activation_id=? AND brand_asset_id=?", a.id, x.id)) continue; // kept, or removed from this campaign on purpose
    insert("files", { id: newId("file"), activation_id: a.id, name: x.name, mime: x.mime, file: x.file, sha256: x.sha256, bytes: x.bytes, role: x.role, brand_asset_id: x.id, created_at: now() });
    n++;
  }
  return n;
}
const openCampaigns = (brandId) => all("SELECT * FROM activations WHERE brand_id=?", brandId).filter((a) => !done(a.id));
const syncBrand = (brandId) => { for (const a of openCampaigns(brandId)) attachBrandAssets(a); };

function brandRow(id) {
  const b = one("SELECT * FROM brands WHERE id=? AND deleted_at IS NULL", id);
  if (!b) throw E(404, "err.noBrand2", {}, "No such brand.");
  return b;
}
function brandView(b, full = false) {
  const assets = all("SELECT * FROM brand_assets WHERE brand_id=? AND deleted_at IS NULL ORDER BY created_at", b.id).map(assetView);
  const acts = all("SELECT id, title, created_at FROM activations WHERE brand_id=? ORDER BY created_at DESC", b.id);
  const out = { id: b.id, name: b.name, category: b.category || null, products: b.products || null, logo: assets.find((x) => x.role === "logo" && x.image)?.url || null, assets, campaigns: acts.length };
  if (!full) return out;
  const rules = [...new Set(acts.flatMap((a) => JSON.parse(latestBrief(a.id)?.brand_rules || "[]")))];
  return { ...out, restrictions: b.restrictions || null, rules, past: acts.map((a) => ({ id: a.id, title: a.title || null, at: a.created_at, done: done(a.id) })) };
}

/** The brand block on a campaign page: the brand, its logo and the campaign's files with their labels. */
export function campaignBrand(a) {
  const b = one("SELECT * FROM brands WHERE id=?", a.brand_id);
  if (!b) return null;
  const files = all("SELECT * FROM files WHERE activation_id=? AND deleted_at IS NULL ORDER BY created_at", a.id).map(fileView);
  return { id: b.id, name: b.name, logo: files.find((f) => f.role === "logo" && f.image)?.url || brandView(b).logo, files, done: done(a.id) };
}

/** /brands… and /campaigns/:id/assets|files…: returns undefined when the path isn't these. */
export function brandsApi(M, p, body) {
  if (M === "GET" && p === "/brands") return { brands: all("SELECT * FROM brands WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE").map((b) => brandView(b)), roles: ROLES };
  if (M === "POST" && p === "/brands") {
    const name = String(body?.name || "").trim().slice(0, 200);
    if (!name) throw E(400, "err.brandName", {}, "Give the brand a name.");
    if (brandByName(name)) throw E(409, "err.brandExists", { name }, `${name} is already a brand.`);
    const b = insert("brands", { id: newId("brand"), name, category: String(body?.category || "").trim().slice(0, 200) || null, products: null, restrictions: null, created_at: now(), updated_at: now() });
    return brandView(b, true);
  }
  let m = p.match(/^\/brands\/([\w-]+)$/);
  if (m && M === "GET") return brandView(brandRow(m[1]), true);
  m = p.match(/^\/brands\/([\w-]+)\/assets(?:\/([\w-]+))?$/);
  if (m) {
    const b = brandRow(m[1]);
    if (M === "POST" && !m[2]) { const x = addAsset(b.id, body); syncBrand(b.id); return { asset: assetView(x), brand: brandView(b, true) }; }
    const x = m[2] && one("SELECT * FROM brand_assets WHERE id=? AND brand_id=? AND deleted_at IS NULL", m[2], b.id);
    if (!x) throw E(404, "err.noAsset", {}, "No such asset.");
    if (M === "PATCH") { const role = roleOf(body?.role); if (!role) throw E(400, "err.role", {}, "Pick what the file is."); setAssetRole(x, role); return brandView(b, true); }
    if (M === "DELETE") { removeAsset(x); return brandView(b, true); }
  }
  return undefined;
}
function setAssetRole(x, role) {
  update("brand_assets", x.id, { role });
  for (const a of openCampaigns(x.brand_id)) db.prepare("UPDATE files SET role=? WHERE activation_id=? AND brand_asset_id=?").run(role, a.id, x.id);
}
function removeAsset(x) {
  update("brand_assets", x.id, { deleted_at: now() });
  for (const a of openCampaigns(x.brand_id)) db.prepare("UPDATE files SET deleted_at=? WHERE activation_id=? AND brand_asset_id=? AND deleted_at IS NULL").run(now(), a.id, x.id);
}

/** On a campaign: upload an asset (kept with the brand, given to its open campaigns), label a file, or remove one. */
export function campaignAssetsApi(a, M, rest, body) {
  if (M === "POST" && rest === "/assets") {
    if (done(a.id)) throw E(409, "err.campaignDone", {}, "This campaign is done.");
    addAsset(a.brand_id, body); syncBrand(a.brand_id);
    return campaignBrand(a);
  }
  const m = rest.match(/^\/files\/([\w-]+)$/);
  if (!m) return undefined;
  const f = one("SELECT * FROM files WHERE id=? AND activation_id=? AND deleted_at IS NULL", m[1], a.id);
  if (!f) throw E(404, "err.noAsset", {}, "No such asset.");
  if (M === "PATCH") {
    const role = roleOf(body?.role);
    if (!role) throw E(400, "err.role", {}, "Pick what the file is.");
    if (f.brand_asset_id) { const x = one("SELECT * FROM brand_assets WHERE id=?", f.brand_asset_id); if (x && !x.deleted_at) setAssetRole(x, role); else update("files", f.id, { role }); }
    else { // a file attached by hand (the old app): labelling it keeps it with the brand too, the same stored bytes
      const x = insert("brand_assets", { id: newId("bas"), brand_id: a.brand_id, role, name: f.name, mime: f.mime, file: f.file, sha256: f.sha256, bytes: f.bytes, created_at: now() });
      update("files", f.id, { role, brand_asset_id: x.id });
      syncBrand(a.brand_id);
    }
    return campaignBrand(a);
  }
  if (M === "DELETE") { update("files", f.id, { deleted_at: now() }); return campaignBrand(a); } // from this campaign only; the brand keeps it
  return undefined;
}

/** /files/:id — a campaign file or a brand asset, hash checked (behind the agency's sign-in from outside, as /media is). */
export function fileForServe(id) {
  const f = id.startsWith("bas_") ? one("SELECT * FROM brand_assets WHERE id=?", id) : one("SELECT * FROM files WHERE id=?", id);
  if (!f) throw E(404, "err.noAsset", {}, "No such file.");
  return { f, buf: readVerifiedFile(f) };
}
