/// <reference lib="webworker" />
// Runs Python (Pyodide = CPython compiled to WebAssembly) in a Web Worker, so a slow or endless
// program never freezes the page; "Stop" simply terminates this worker.
//
// Messages in:  { type: "run", id, code, stdin }
// Messages out: { type: "status", text } | { type: "out", stream, text } | { type: "figures", images }
//               | { type: "done", id, ok }

const PYODIDE_VERSION = "314.0.7";
const INDEX_URL = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pyodide = any;
let pyodide: Promise<Pyodide> | null = null;

const post = (msg: unknown) => (self as DedicatedWorkerGlobalScope).postMessage(msg);

function load(): Promise<Pyodide> {
  pyodide ??= (async () => {
    post({ type: "status", text: "Loading Python (first run takes a few seconds)…" });
    const { loadPyodide } = await import(/* @vite-ignore */ `${INDEX_URL}pyodide.mjs`);
    const py = await loadPyodide({ indexURL: INDEX_URL });
    // Plots: draw off-screen; figures are sent back as PNGs after each run.
    py.runPython("import os; os.environ['MPLBACKEND'] = 'agg'");
    return py;
  })();
  return pyodide;
}

const COLLECT_FIGURES = `
def _studybuddy_figures():
    import sys
    if "matplotlib.pyplot" not in sys.modules:
        return []
    import base64, io, warnings
    import matplotlib.pyplot as plt
    images = []
    for n in plt.get_fignums():
        buf = io.BytesIO()
        with warnings.catch_warnings():  # matplotlib's own deprecation noise, not the user's
            warnings.simplefilter("ignore")
            plt.figure(n).savefig(buf, format="png", dpi=110, bbox_inches="tight")
        images.append(base64.b64encode(buf.getvalue()).decode())
    plt.close("all")
    return images
_studybuddy_figures()
`;

/** Pyodide tracebacks start with its own internals; keep only the part about the user's code. */
function cleanTraceback(message: string): string {
  const lines = message.split("\n");
  const first = lines.findIndex((l) => l.includes('File "<exec>"'));
  return first > 0 ? ["Traceback (most recent call last):", ...lines.slice(first)].join("\n") : message;
}

self.onmessage = async (event: MessageEvent<{ type: "run"; id: number; code: string; stdin: string }>) => {
  const { id, code, stdin } = event.data;
  let py: Pyodide;
  try {
    py = await load();
  } catch {
    pyodide = null;
    post({ type: "out", stream: "stderr", text: "Couldn't load Python. It's downloaded from cdn.jsdelivr.net the first time; check your internet connection.\n" });
    post({ type: "done", id, ok: false });
    return;
  }

  // input() reads from the "Program input" box, one line per call.
  const lines = stdin ? stdin.split("\n") : [];
  let next = 0;
  py.setStdin({ stdin: () => (next < lines.length ? lines[next++] : undefined), error: false });
  py.setStdout({ batched: (text: string) => post({ type: "out", stream: "stdout", text: text + "\n" }) });
  py.setStderr({ batched: (text: string) => post({ type: "out", stream: "stderr", text: text + "\n" }) });

  try {
    await py.loadPackagesFromImports(code, {
      messageCallback: (m: string) => post({ type: "status", text: m }),
      errorCallback: (m: string) => post({ type: "out", stream: "stderr", text: m + "\n" }),
    });
    post({ type: "status", text: "Running…" });
    // Each run starts fresh, like running a file: nothing leaks over from the previous run.
    const globals = py.toPy({ __name__: "__main__" });
    await py.runPythonAsync(code, { globals });
    globals.destroy();
    const figures = py.runPython(COLLECT_FIGURES).toJs();
    if (figures.length) post({ type: "figures", images: figures });
    post({ type: "done", id, ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ type: "out", stream: "stderr", text: cleanTraceback(message) + "\n" });
    post({ type: "done", id, ok: false });
  }
};
