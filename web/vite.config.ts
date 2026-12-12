import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Served by the Nodd server at /app; in dev, /api and /media go to it.
export default defineConfig({
  base: "/app/",
  plugins: [react(), tailwindcss()],
  server: { port: 5317, proxy: { "/api": "http://127.0.0.1:4317", "/media": "http://127.0.0.1:4317" } },
});
