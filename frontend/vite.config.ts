import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The workspace (CodeMirror, KaTeX, PDF.js) is ~1.1 MB but only loads when you open it.
  build: { chunkSizeWarningLimit: 1200 },
  server: {
    port: 5173,
    strictPort: true,
    // The browser talks to Vite only; Vite forwards /api calls to FastAPI.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
