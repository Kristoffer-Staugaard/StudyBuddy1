// Talks to the Pyodide worker. One worker per open workspace; "Stop" terminates it and the next
// run starts a new one (Python itself stays cached by the browser, so that's quick).

import { useCallback, useEffect, useRef, useState } from "react";

export interface OutputChunk {
  stream: "stdout" | "stderr";
  text: string;
}

export interface RunResult {
  ok: boolean;
  output: OutputChunk[];
  figures: string[]; // base64 PNGs
}

export function usePython() {
  const worker = useRef<Worker | null>(null);
  const runId = useRef(0);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [output, setOutput] = useState<OutputChunk[]>([]);
  const [figures, setFigures] = useState<string[]>([]);

  const getWorker = () => {
    worker.current ??= new Worker(new URL("./pyodideWorker.ts", import.meta.url), { type: "module" });
    return worker.current;
  };

  useEffect(() => () => worker.current?.terminate(), []);

  const run = useCallback((code: string, stdin: string): Promise<RunResult> => {
    const id = ++runId.current;
    const chunks: OutputChunk[] = [];
    let images: string[] = [];
    setRunning(true);
    setOutput([]);
    setFigures([]);
    setStatus(null);
    return new Promise((resolve) => {
      const w = getWorker();
      w.onmessage = (e: MessageEvent) => {
        const msg = e.data;
        if (msg.type === "status") setStatus(msg.text);
        else if (msg.type === "out") {
          chunks.push({ stream: msg.stream, text: msg.text });
          setOutput([...chunks]);
        } else if (msg.type === "figures") {
          images = msg.images;
          setFigures(images);
        } else if (msg.type === "done" && msg.id === id) {
          setRunning(false);
          setStatus(null);
          resolve({ ok: msg.ok, output: chunks, figures: images });
        }
      };
      w.postMessage({ type: "run", id, code, stdin });
    });
  }, []);

  const stop = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    setRunning(false);
    setStatus(null);
    setOutput((o) => [...o, { stream: "stderr", text: "Stopped.\n" }]);
  }, []);

  return { run, stop, running, status, output, figures, setOutput };
}

/** Plain-text version of a run, saved with the answer so the tutor can see it later. */
export function outputAsText(result: RunResult): string {
  const text = result.output.map((c) => (c.stream === "stderr" ? c.text : c.text)).join("");
  return result.figures.length ? `${text}\n[${result.figures.length} figure(s)]` : text;
}
