import path from "node:path";
import { build, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// After the agency app is built, the creator app is built too (vite.creator.config.ts → dist-c, served at /c),
// so `npx vite build` makes both.
const alsoCreator = (): Plugin => ({
  name: "nodd-creator-app", apply: "build",
  async closeBundle() { await build({ configFile: path.join(import.meta.dirname, "vite.creator.config.ts"), logLevel: "warn" }); },
});

// Served by the Nodd server at /app; in dev, /api and /media go to it.
export default defineConfig({
  base: "/app/",
  plugins: [react(), tailwindcss(), alsoCreator()],
  // render.html: the page the export opens in headless Chromium to draw the video editor's layers (server/overlay-render.js)
  build: { rollupOptions: { input: { main: path.join(import.meta.dirname, "index.html"), render: path.join(import.meta.dirname, "render.html") } } },
  server: { port: 5317, proxy: { "/api": "http://127.0.0.1:4317", "/media": "http://127.0.0.1:4317" } },
});
