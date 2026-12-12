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
