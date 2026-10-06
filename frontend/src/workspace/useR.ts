// Runs R for the R tab (DS803): webR = R compiled to WebAssembly, served from this Mac (public/webr,
// see scripts/copy-webr.mjs). webR runs R in its own worker, so a slow program doesn't freeze the
// page. Same shape as usePython, so both share the code panel.

import type { WebR } from "webr";
import { useCallback, useEffect, useRef, useState } from "react";

import type { OutputChunk, RunResult } from "./usePython";

const BASE_URL = "/webr/";
const PLOT_SIZE = { width: 720, height: 480 };

// Packages that come with R, so nothing to fetch.
const BUILT_IN = new Set([
  "base", "compiler", "datasets", "graphics", "grDevices", "grid", "methods", "parallel", "splines",
  "stats", "stats4", "tcltk", "tools", "utils", "webr",
]);

/** Packages a piece of R code uses: library(x), require(x), requireNamespace("x"), x::f. */
export function packagesIn(code: string): string[] {
  const found = new Set<string>();
  const uses = /\b(?:library|require|requireNamespace)\(\s*["']?([A-Za-z][\w.]*)|\b([A-Za-z][\w.]*):::?[A-Za-z.]/g;
  for (const line of code.split("\n")) {
    const text = line.replace(/#.*$/, ""); // not in comments
    for (const m of text.matchAll(uses)) {
      const name = m[1] ?? m[2];
      if (!BUILT_IN.has(name)) found.add(name);
    }
  }
  return [...found];
}

export function useR() {
  const webR = useRef<WebR | null>(null);
  const installed = useRef(new Set<string>());
  const runId = useRef(0);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [output, setOutput] = useState<OutputChunk[]>([]);
  const [figures, setFigures] = useState<string[]>([]);

  useEffect(() => () => webR.current?.close(), []);

  const start = async (): Promise<WebR> => {
    if (!webR.current) {
      setStatus("Starting R (a few seconds the first time)…");
      const { WebR } = await import("webr");
      const r = new WebR({ baseUrl: BASE_URL, interactive: false });
      await r.init();
      webR.current = r;
    }
    return webR.current;
  };

  const run = useCallback(async (code: string): Promise<RunResult> => {
    const id = ++runId.current;
    const chunks: OutputChunk[] = [];
    const push = (stream: OutputChunk["stream"], text: string) => {
      chunks.push({ stream, text });
      if (id === runId.current) setOutput([...chunks]);
    };
    let images: string[] = [];
    let ok = true;
    setRunning(true);
    setOutput([]);
    setFigures([]);
    setStatus(null);
    try {
      const r = await start();
      const wanted = packagesIn(code).filter((p) => !installed.current.has(p));
      if (wanted.length) {
        setStatus(`Getting ${wanted.join(", ")} (once per session; can take a moment)…`);
        try {
          await r.installPackages(wanted, { quiet: true });
        } catch {
          // Not available for webR: library() will say so in R's own words.
        }
        wanted.forEach((p) => installed.current.add(p));
      }
      setStatus("Running…");
      const shelter = await new r.Shelter();
      try {
        const result = await shelter.captureR(code, {
          withAutoprint: true, // show values like the R console does ("mean(x)" prints)
          captureStreams: true,
          captureConditions: true,
          captureGraphics: PLOT_SIZE,
          throwJsException: false,
        });
        for (const item of result.output) {
          if (item.type === "stdout") push("stdout", `${item.data}\n`);
          else if (item.type === "stderr") push("stderr", `${item.data}\n`);
          else {
            // Conditions: message(), warning(), stop() and R's own errors.
            const message = String((await (await item.data.get("message")).toJs()).values[0] ?? "").trimEnd();
            if (item.type === "error") {
              ok = false;
              push("stderr", `Error: ${message}\n`);
            } else if (item.type === "warning") push("stderr", `Warning: ${message}\n`);
            else push("stderr", `${message}\n`);
          }
        }
        images = result.images.map(toPng);
        if (id === runId.current) setFigures(images);
      } finally {
        shelter.purge();
      }
    } catch (e) {
      ok = false;
      console.error("R run failed", e);
      const message = e instanceof Error && e.message ? e.message : String(e);
      push("stderr", webR.current ? `${message}\n` : "Couldn't start R. Try reloading the page.\n");
    } finally {
      if (id === runId.current) {
        setRunning(false);
        setStatus(null);
      }
    }
    return { ok, output: chunks, figures: images };
  }, []);

  // webR can't interrupt a running program without special browser settings, so Stop shuts R
  // down; the next run starts it again (a few seconds, R itself stays cached).
  const stop = useCallback(() => {
    webR.current?.close();
    webR.current = null;
    installed.current.clear();
    runId.current++;
    setRunning(false);
    setStatus(null);
    setOutput((o) => [...o, { stream: "stderr", text: "Stopped.\n" }]);
  }, []);

  return { run, stop, running, status, output, figures, setOutput };
}

/** A plot from webR (an ImageBitmap) as a base64 PNG, like Python's figures. */
function toPng(image: ImageBitmap): string {
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  image.close();
  return canvas.toDataURL("image/png").split(",")[1];
}
