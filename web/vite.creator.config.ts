import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// The creator app (phone, installable): its own entry (c/index.html), served by the Nodd server at /c, which is open past
// Cloudflare Access, so its files can't live under /app. Built together with the agency app (see vite.config.ts).
const here = import.meta.dirname;
export default defineConfig({
  root: path.join(here, "c"),
  base: "/c/",
  publicDir: path.join(here, "public-c"),
  plugins: [react(), tailwindcss()],
  build: { outDir: path.join(here, "dist-c"), emptyOutDir: true },
  server: { port: 5318, fs: { allow: [here] }, proxy: { "/api": "http://127.0.0.1:4317" } },
});
