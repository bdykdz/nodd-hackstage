// Loads .env into process.env without printing anything. Keys never leave the server.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const DATA = process.env.NODD_DATA ? path.resolve(ROOT, process.env.NODD_DATA) : path.join(ROOT, "data");
export const MEDIA = path.join(DATA, "media");
export const CACHE = path.join(ROOT, ".cache");
for (const d of [DATA, MEDIA, CACHE]) fs.mkdirSync(d, { recursive: true });

const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
export const PORT = Number(process.env.PORT || 4317);
export const HOST = process.env.HOST || "127.0.0.1";
export const LOCAL_URL = `http://${HOST}:${PORT}`;
/** The one place the public address lives (.env PUBLIC_URL); anything that needs an absolute URL uses this. */
export const PUBLIC_URL = (process.env.PUBLIC_URL || LOCAL_URL).replace(/\/+$/, "");
/** Origins a browser may send changes from: the public address and the local one. */
export const ALLOWED_ORIGINS = new Set([new URL(PUBLIC_URL).origin, LOCAL_URL, `http://localhost:${PORT}`]);
