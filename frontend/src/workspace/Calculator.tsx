// A calculator that floats over the corner of the workspace: type a line, press Enter. Buttons
// write the functions that are awkward to type into the line, where the cursor is. It stays
// open, with its history, while you switch tab or exercise. Nothing is saved; a reload clears it.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { CalcError, evaluate, show, type Value } from "./calculate";

interface Line {
  input: string;
  value: Value;
}
interface State {
  open: boolean;
  lines: Line[];
  draft: string;
}

// [label, what it writes, description]. A name ending in "(" is a function: it wraps what's
// selected, or leaves the cursor between its brackets.
const BUTTONS: [string, string, string][] = [
  ["√", "sqrt(", "square root"], ["xʸ", "^", "power"], ["n!", "!", "factorial"], ["mod", " mod ", "remainder"],
  ["C(n,k)", "C(", "choose k of n"], ["P(n,k)", "P(", "arrange k of n"],
  ["gcd", "gcd(", "greatest common divisor"], ["lcm", "lcm(", "least common multiple"], ["log₂", "log2(", "log base 2"],
  ["ln", "ln(", "natural log"], ["π", "pi", "pi"], ["ans", "ans", "the last result"],
  ["(", "(", "open bracket"], [")", ")", "close bracket"],
];
const PAD_BUTTON =
  "rounded-md border border-zinc-200 px-1 py-1 font-mono text-xs hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800";

// Kept outside React: the answer area is rebuilt for every exercise, the calculator shouldn't be.
let state: State = { open: false, lines: [], draft: "" };
const listeners = new Set<() => void>();
const set = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
const useCalculator = () => useSyncExternalStore(subscribe, () => state);

export function CalculatorButton() {
  const { open } = useCalculator();
  return (
    <button
      onClick={() => set({ open: !open })}
      aria-pressed={open}
      className={`rounded-md px-2 py-1 text-sm ${
        open ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-800 dark:text-white" : "text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
      }`}
    >
      Calculator
    </button>
  );
}

export function Calculator() {
  const { open, lines, draft } = useCalculator();
  const [error, setError] = useState<string | null>(null);
  const [recall, setRecall] = useState(0); // how many lines back ↑ has gone
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const caret = useRef<number | null>(null); // where the cursor goes once a button's text is in the line

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [lines.length, open]);

  useLayoutEffect(() => {
    if (caret.current === null) return;
    input.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [draft]);

  if (!open) return null;

  const type = (text: string) => {
    set({ draft: text });
    setError(null);
    setRecall(0);
  };
  const run = () => {
    if (!draft.trim()) return;
    try {
      const value = evaluate(draft, lines.at(-1)?.value ?? null);
      show(value); // a result that can't be shown is an error too
      set({ lines: [...lines, { input: draft.trim(), value }], draft: "" });
      setError(null);
      setRecall(0);
    } catch (e) {
      if (!(e instanceof CalcError)) throw e;
      setError(e.message);
    }
  };
  const selection = (): [number, number] => [input.current?.selectionStart ?? draft.length, input.current?.selectionEnd ?? draft.length];
  const replace = (from: number, to: number, text: string, cursor = from + text.length) => {
    caret.current = cursor;
    type(draft.slice(0, from) + text + draft.slice(to));
    input.current?.focus();
  };
  // Put an earlier result, or a button's text, into the line where the cursor is.
  const insert = (text: string) => replace(...selection(), text);
  const press = (text: string) => {
    if (!text.endsWith("(") || text === "(") return insert(text);
    const [from, to] = selection();
    const inside = draft.slice(from, to);
    replace(from, to, `${text}${inside})`, from + text.length + inside.length + (inside ? 1 : 0));
  };
  const erase = () => {
    const [from, to] = selection();
    if (from !== to) replace(from, to, "");
    else if (from > 0) replace(from - 1, from, "");
  };
  const back = (steps: number) => {
    const n = Math.max(0, Math.min(lines.length, steps));
    setRecall(n);
    set({ draft: n ? lines[lines.length - n].input : "" });
    setError(null);
  };

  return (
    <section
      aria-label="Calculator"
      className="fixed z-40 flex flex-col rounded-lg border border-zinc-200 bg-white shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
      style={{ right: "1.5rem", bottom: "3.5rem", width: "20rem", maxHeight: "60vh" }}
    >
      <header className="flex items-center justify-between gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <h2 className="text-sm font-medium">Calculator</h2>
        <span className="flex gap-1 text-xs">
          {lines.length > 0 && (
            <button onClick={() => set({ lines: [] })} className="rounded-md px-2 py-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
              Clear
            </button>
          )}
          <button onClick={() => set({ open: false })} aria-label="Close calculator" className="rounded-md px-2 py-1 text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
            ✕
          </button>
        </span>
      </header>

      <div ref={list} className="flex-1 space-y-2 overflow-y-auto px-3 py-2 text-sm" aria-live="polite">
        {lines.length === 0 && (
          <p className="text-xs text-zinc-500">
            Try <code className="font-mono">17 mod 5</code>, <code className="font-mono">C(10,3)</code>, <code className="font-mono">30!</code>,{" "}
            <code className="font-mono">sqrt(2)/3</code>, <code className="font-mono">gcd(12,18)</code>, <code className="font-mono">log2(64)</code>.{" "}
            <code className="font-mono">ans</code> is the last result.
          </p>
        )}
        {lines.map((line, i) => {
          const { text, approx } = show(line.value);
          return (
            <div key={i}>
              <p className="font-mono text-xs text-zinc-500" style={{ overflowWrap: "anywhere" }}>
                {line.input}
              </p>
              <p className="text-right font-mono" style={{ overflowWrap: "anywhere" }}>
                <button
                  onClick={() => insert(text.includes("/") || text.startsWith("-") ? `(${text})` : text)}
                  title="Use in the line"
                  className="text-right hover:underline"
                  style={{ overflowWrap: "anywhere" }}
                >
                  = {text}
                </button>
                {approx && <span className="block text-xs text-zinc-500">≈ {approx}</span>}
              </p>
            </div>
          );
        })}
      </div>

      <div className="border-t border-zinc-200 p-2 dark:border-zinc-800">
        {/* onMouseDown: a click on a button leaves the cursor and the selection in the line. */}
        <div className="mb-2 grid grid-cols-6 gap-1" onMouseDown={(e) => e.preventDefault()}>
          {BUTTONS.map(([label, text, title]) => (
            <button key={label} type="button" title={title} aria-label={title} onClick={() => press(text)} className={PAD_BUTTON}>
              {label}
            </button>
          ))}
          <button type="button" title="Delete" aria-label="Delete" onClick={erase} className={PAD_BUTTON}>
            ⌫
          </button>
          <button
            type="button"
            title="Work it out (Enter)"
            aria-label="Work it out"
            onClick={run}
            className="col-span-3 rounded-md bg-zinc-900 px-1 py-1 font-mono text-xs font-medium text-white dark:bg-white dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            =
          </button>
        </div>
        <input
          ref={input}
          aria-label="Calculation"
          value={draft}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") run();
            else if (e.key === "Escape") set({ open: false });
            else if (e.key === "ArrowUp") (e.preventDefault(), back(recall + 1));
            else if (e.key === "ArrowDown") (e.preventDefault(), back(recall - 1));
          }}
          placeholder="Type a calculation, press Enter"
          spellCheck={false}
          autoComplete="off"
          className="w-full rounded-md border border-zinc-300 bg-white p-2 font-mono text-sm dark:border-zinc-700 dark:bg-zinc-900"
        />
        {error && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      </div>
    </section>
  );
}
