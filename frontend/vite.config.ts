import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The workspace (notes editor, KaTeX, CodeMirror, PDF.js) is ~1.5 MB but only loads when you
  // open it, from this Mac. MathLive (the equation editor, ~0.8 MB) loads on first use.
  build: { chunkSizeWarningLimit: 1600 },
  server: {
    port: 5173,
    strictPort: true,
    // The browser talks to Vite only; Vite forwards /api calls to FastAPI.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
