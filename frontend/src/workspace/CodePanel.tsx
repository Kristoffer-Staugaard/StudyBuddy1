// Write and run code for an exercise: Python (Pyodide) or R (webR). Both run in the browser.

import { useState } from "react";

import { CodeEditor } from "./CodeEditor";
import { outputAsText, type usePython } from "./usePython";

/** What runs the code: usePython() or useR(), one per workspace, shared by its exercises. */
export type CodeRunner = Pick<ReturnType<typeof usePython>, "run" | "stop" | "running" | "status" | "output" | "figures">;

interface Props {
  language: "python" | "r";
  runner: CodeRunner;
  editorKey: number;
  code: string;
  savedOutput: string;
  onCodeChange: (code: string) => void;
  onRan: (outputText: string) => void;
}

export function CodePanel({ language, runner: py, editorKey, code, savedOutput, onCodeChange, onRan }: Props) {
  const [stdin, setStdin] = useState("");
  const [showInput, setShowInput] = useState(false);
  const [hasRun, setHasRun] = useState(false);

  const run = async () => {
    if (py.running) return;
    setHasRun(true);
    const result = await py.run(code, stdin);
    onRan(outputAsText(result));
  };

  return (
    // Fills the answer side: the editor takes the height the run bar and output leave.
    <div className="flex flex-1 flex-col gap-3">
      <CodeEditor
        key={`${editorKey}-${language}`}
        language={language}
        value={code}
        onChange={onCodeChange}
        onRun={run}
        placeholder={`# Write ${language === "r" ? "R" : "Python"} here, then Run (⌘↵)`}
        minHeight="16rem"
        fill
      />

      <div className="flex flex-wrap items-center gap-2">
        {py.running ? (
          <button onClick={py.stop} className="rounded-md bg-rose-600 px-3 py-1.5 text-sm font-medium text-white">
            ■ Stop
          </button>
        ) : (
          <button
            onClick={run}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
          >
            ▶ Run <span className="ml-1 text-xs opacity-60">⌘↵</span>
          </button>
        )}
        {language === "python" && (
          <button
            onClick={() => setShowInput(!showInput)}
            className="rounded-md px-2 py-1.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
          >
            {showInput ? "Hide" : "Program"} input{stdin && !showInput ? " ●" : ""}
          </button>
        )}
        {py.status && <span className="text-xs text-zinc-500">{py.status}</span>}
      </div>

      {showInput && language === "python" && (
        <label className="block text-xs text-zinc-500">
          Lines your program reads with <code>input()</code>, one per call
          <textarea
            value={stdin}
            onChange={(e) => setStdin(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-md border border-zinc-300 bg-white p-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-900"
          />
        </label>
      )}

      <Output py={py} hasRun={hasRun} savedOutput={savedOutput} />
    </div>
  );
}

function Output({ py, hasRun, savedOutput }: { py: CodeRunner; hasRun: boolean; savedOutput: string }) {
  // Before the first run in this session, show what the last run printed.
  if (!hasRun) {
    if (!savedOutput.trim()) return null;
    return (
      <div>
        <p className="mb-1 text-xs text-zinc-500">Output from the last run</p>
        <pre className="max-h-72 overflow-auto rounded-lg bg-zinc-100 p-3 text-sm text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
          {savedOutput}
        </pre>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <pre className="max-h-96 min-h-12 overflow-auto rounded-lg bg-zinc-950 p-3 text-sm text-zinc-100" aria-live="polite">
        {py.output.length === 0 && !py.running ? (
          <span className="text-zinc-500">(no output)</span>
        ) : (
          py.output.map((c, i) => (
            <span key={i} className={c.stream === "stderr" ? "text-rose-400" : undefined}>
              {c.text}
            </span>
          ))
        )}
      </pre>
      {py.figures.map((png, i) => (
        <img key={i} src={`data:image/png;base64,${png}`} alt={`Figure ${i + 1}`} className="max-w-full rounded-lg bg-white" />
      ))}
    </div>
  );
}
