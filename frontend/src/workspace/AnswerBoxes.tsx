// "Check your answers": a box for each part of a practice problem with a definite answer (true or
// false, a formula, a number, a choice). StudyBuddy says right or not quite the moment you enter
// yours; the right answer never comes to the browser. Formulas count as right when they mean the
// same, so any correct way of writing a negation passes.

import { useQueryClient } from "@tanstack/react-query";
import type { MathfieldElement } from "mathlive";
import { useEffect, useRef, useState } from "react";

import { api, type AnswerBox, type BoxResult, type ProblemHelp } from "../api";

const RESULT_TEXT: Record<BoxResult, string> = {
  right: "Right.",
  wrong: "Not quite.",
  inward: "It means the same, but a ¬ still stands in front of a quantifier or a bracket: move it all the way in.",
  unreadable: "",
};
const RESULT_CLASS: Record<BoxResult, string> = {
  right: "text-emerald-300",
  wrong: "text-rose-300",
  inward: "text-amber-300",
  unreadable: "text-zinc-400",
};

export function AnswerBoxes({ exerciseId, help }: { exerciseId: number; help: ProblemHelp }) {
  if (help.boxes.length === 0) return null;
  const right = help.boxes.filter((b) => b.result === "right").length;
  return (
    <section aria-label="Check your answers" className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[15px] font-semibold">Check your answers</h3>
        <span className="text-xs text-zinc-400">
          {right} of {help.boxes.length} right · your reasons go in your written answer
        </span>
      </div>
      {help.boxes.map((box, i) => (
        <Box key={`${exerciseId}-${i}`} exerciseId={exerciseId} index={i} box={box} />
      ))}
    </section>
  );
}

function Box({ exerciseId, index, box }: { exerciseId: number; index: number; box: AnswerBox }) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  // The server's words for the last check; after a reload, the stored result in short.
  const [said, setSaid] = useState<{
    result: BoxResult;
    message: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const check = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.checkAnswerBox(exerciseId, index, value);
      setSaid({ result: out.result, message: out.message });
      queryClient.setQueryData(["help", exerciseId], out.help);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const shown = said ?? (box.result ? { result: box.result, message: RESULT_TEXT[box.result] } : null);
  const choice = (options: string[], labels = options) =>
    options.map((o, i) => {
      const picked = box.value !== null && box.value.toLowerCase() === o.toLowerCase();
      const tone =
        picked && box.result === "right"
          ? "border-emerald-700 bg-emerald-950/40 text-emerald-200"
          : picked
            ? "border-rose-800 bg-rose-950/40 text-rose-200"
            : "border-zinc-700 text-zinc-200 hover:border-zinc-500";
      return (
        <button
          key={o}
          disabled={busy}
          onClick={() => void check(o)}
          className={`rounded-md border px-3 py-1 text-[13px] disabled:opacity-40 ${tone}`}
        >
          {labels[i]}
        </button>
      );
    });

  return (
    <div className="space-y-1.5 border-t border-zinc-800 pt-3 first-of-type:border-0">
      <p className="text-[13px]">
        <span className="mr-2 font-mono font-semibold text-zinc-200">{box.label}</span>
        <span className="text-zinc-400">{box.prompt}</span>
        {box.negation_inward && <span className="text-zinc-500"> · no ¬ in front of a quantifier or bracket</span>}
      </p>
      {box.kind === "truth" && <div className="flex gap-2">{choice(["true", "false"], ["True", "False"])}</div>}
      {box.kind === "choice" && <div className="flex flex-wrap gap-2">{choice(box.options)}</div>}
      {box.kind === "number" && <NumberInput initial={box.value ?? ""} busy={busy} onCheck={check} />}
      {box.kind === "formula" && <FormulaInput initial={box.value ?? ""} busy={busy} onCheck={check} />}
      {shown && (
        <p className={`text-[13px] ${RESULT_CLASS[shown.result]}`}>
          {shown.result === "right" ? "✓ " : shown.result === "unreadable" ? "" : "✗ "}
          {shown.message}
          {box.tries > 1 && shown.result !== "unreadable" && <span className="text-zinc-500"> · {box.tries} tries</span>}
        </p>
      )}
      {error && <p className="text-[13px] text-rose-300">{error}</p>}
    </div>
  );
}

const checkButton = "rounded-md bg-zinc-100 px-3 py-1 text-[13px] font-medium text-zinc-950 hover:bg-white disabled:opacity-40";

function NumberInput({ initial, busy, onCheck }: { initial: string; busy: boolean; onCheck: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onCheck(value);
      }}
    >
      <input
        aria-label="Your number"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="e.g. 7/2"
        className="w-32 rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-[13px] focus:border-zinc-500 focus:outline-none"
      />
      <button type="submit" disabled={busy || !value.trim()} className={checkButton}>
        Check
      </button>
    </form>
  );
}

// [label, LaTeX] for the symbols a logic formula needs; the rest can be typed.
const SYMBOLS: [string, string][] = [
  ["¬", "\\neg"],
  ["∧", "\\land"],
  ["∨", "\\lor"],
  ["⇒", "\\Rightarrow"],
  ["⇔", "\\Leftrightarrow"],
  ["∀", "\\forall"],
  ["∃", "\\exists"],
  ["∃!", "\\exists!"],
  ["∈", "\\in"],
  [":", ":"],
  ["≠", "\\ne"],
  ["≤", "\\le"],
  ["≥", "\\ge"],
  ["ℤ", "\\mathbb{Z}"],
  ["ℤ⁺", "\\mathbb{Z}^+"],
  ["ℝ", "\\mathbb{R}"],
  ["( )", "\\left(#0\\right)"],
];

/** One line of maths, built visually like the notes' equations (MathLive, loaded when needed). */
function FormulaInput({ initial, busy, onCheck }: { initial: string; busy: boolean; onCheck: (v: string) => void }) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const [value, setValue] = useState(initial);
  const check = useRef(onCheck);
  check.current = onCheck;

  useEffect(() => {
    let mf: MathfieldElement | null = null;
    let cancelled = false;
    void (async () => {
      const [{ MathfieldElement }] = await Promise.all([import("mathlive"), import("mathlive/fonts.css")]);
      if (cancelled) return;
      MathfieldElement.fontsDirectory = null;
      MathfieldElement.soundsDirectory = null;
      mf = new MathfieldElement();
      host.current!.appendChild(mf);
      mf.mathVirtualKeyboardPolicy = "manual";
      mf.menuItems = [];
      mf.mathModeSpace = "\\:";
      mf.value = initial;
      mf.className = "block w-full rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1 text-base";
      mf.addEventListener("input", () => setValue(mf!.value));
      mf.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Enter" || mf!.mode === "latex") return;
          e.preventDefault();
          e.stopPropagation();
          check.current(mf!.value);
        },
        { capture: true },
      );
      field.current = mf;
    })();
    return () => {
      cancelled = true;
      mf?.remove();
    };
    // The box is made once; what you type lives in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-1.5">
      <div ref={host} aria-label="Your formula" />
      <div className="flex flex-wrap items-center gap-1">
        {SYMBOLS.map(([label, latex]) => (
          <button
            key={label}
            type="button"
            onMouseDown={(e) => e.preventDefault()} // keep the cursor in the formula
            onClick={() => {
              const mf = field.current;
              if (!mf) return;
              // The browser's own focus, at once: MathLive's comes 60 ms later, so what you typed
              // straight after clicking a symbol went nowhere.
              HTMLElement.prototype.focus.call(mf);
              mf.insert(latex, { selectionMode: "placeholder" });
              setValue(mf.value);
            }}
            className="min-w-7 rounded border border-zinc-800 px-1.5 py-0.5 text-[13px] text-zinc-300 hover:border-zinc-600 hover:text-white"
          >
            {label}
          </button>
        ))}
        <button type="button" disabled={busy || !value.trim()} onClick={() => onCheck(value)} className={`ml-auto ${checkButton}`}>
          Check
        </button>
      </div>
    </div>
  );
}
