import { readFile } from "node:fs/promises";
import { join, normalize } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** R for the browser (public/webr) keeps files gzipped and unpacks them itself. Vite's dev server
 * sends .gz files with "Content-Encoding: gzip", so the browser unpacks them first and webR then
 * fails (on the font files, i.e. as soon as you plot). Serve them exactly as stored. (The FastAPI
 * server behind `make start` doesn't add that header, so only dev needs this.) */
function webrFilesAsStored(): Plugin {
  return {
    name: "studybuddy-webr-files-as-stored",
    configureServer(server) {
      const root = join(server.config.publicDir, "webr");
      server.middlewares.use(async (req, res, next) => {
        const path = decodeURIComponent((req.url ?? "").split("?")[0]);
        if (!path.startsWith("/webr/") || !path.endsWith(".gz")) return next();
        const file = normalize(join(server.config.publicDir, path));
        if (!file.startsWith(root)) return next();
        try {
          const data = await readFile(file);
          res.setHeader("Content-Type", "application/octet-stream");
          res.end(data);
        } catch {
          next();
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), webrFilesAsStored()],
  // The workspace (notes editor, KaTeX, CodeMirror, PDF.js) is ~1.5 MB but only loads when you
  // open it, from this Mac. MathLive (the equation editor, ~0.8 MB) and R (public/webr) load on
  // first use.
  build: { chunkSizeWarningLimit: 1600 },
  server: {
    port: 5173,
    strictPort: true,
    // The browser talks to Vite only; Vite forwards /api calls to FastAPI.
    proxy: { "/api": "http://127.0.0.1:8000" },
  },
});
