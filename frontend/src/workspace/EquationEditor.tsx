// Build an equation visually (MathLive), like an equation editor in Word: typing x^2 raises the
// 2, "/" makes a fraction, arrow keys move between the boxes, and buttons insert symbols,
// fractions and matrices. Stored as LaTeX in the notes, but you never see or type it.
// Enter starts a new line, for working something out step by step: one box per line, saved
// together as one equation lined up at the = signs (equationLines.ts).
// A panel in the answer column like the truth table editor, so the exercise stays in view; the
// notes editor keeps it under the toolbar, and its middle scrolls when there's little room.

import type { MathfieldElement, Selector } from "mathlive";
import { useEffect, useRef, useState } from "react";

import { useConfirm } from "../components/Confirm";
import { fillEmptyCells, fromLatex, toLatex } from "./equationLines";
import type { EquationKind } from "./notesMarkdown";

// [label, LaTeX to insert, description]. In the LaTeX, #0 is the selection (or an empty box)
// and #? another empty box; #@ is what's just before the cursor (for powers).
type Button = [string, string, string];
const GROUPS: { name: string; buttons: Button[] }[] = [
  {
    name: "Logic & sets",
    buttons: [
      ["¬", "\\neg", "not"], ["∧", "\\land", "and"], ["∨", "\\lor", "or"], ["⊕", "\\oplus", "xor"],
      ["⇒", "\\Rightarrow", "implies"], ["⇔", "\\Leftrightarrow", "if and only if"], ["≡", "\\equiv", "equivalent"],
      ["∀", "\\forall", "for all"], ["∃", "\\exists", "there exists"], ["∃!", "\\exists!", "there exists exactly one"],
      ["∈", "\\in", "element of"], ["∉", "\\notin", "not an element of"], ["⊆", "\\subseteq", "subset"],
      ["⊂", "\\subset", "proper subset"], ["∪", "\\cup", "union"], ["∩", "\\cap", "intersection"],
      ["∖", "\\setminus", "set difference"], ["∅", "\\emptyset", "empty set"], ["{ }", "\\{#0\\}", "set braces"],
      ["|A|", "\\left|#0\\right|", "cardinality"], ["𝒫(A)", "\\mathcal{P}(#0)", "power set"], ["A̅", "\\overline{#0}", "complement"],
      ["ℕ", "\\mathbb{N}", "natural numbers"], ["ℤ", "\\mathbb{Z}", "integers"], ["ℚ", "\\mathbb{Q}", "rationals"], ["ℝ", "\\mathbb{R}", "reals"],
    ],
  },
  {
    name: "Algebra",
    buttons: [
      ["a/b", "\\frac{#0}{#?}", "fraction"], ["xⁿ", "#@^{#?}", "power"], ["xₙ", "#@_{#?}", "subscript"],
      ["√", "\\sqrt{#0}", "square root"], ["ⁿ√", "\\sqrt[#?]{#0}", "n-th root"], ["( )", "\\left(#0\\right)", "brackets"],
      ["|x|", "\\left|#0\\right|", "absolute value"], ["±", "\\pm", "plus or minus"], ["·", "\\cdot", "times (dot)"],
      ["×", "\\times", "times"], ["≤", "\\le", "less or equal"], ["≥", "\\ge", "greater or equal"], ["≠", "\\ne", "not equal"],
      ["≈", "\\approx", "approximately"], ["∞", "\\infty", "infinity"], ["Σ", "\\sum_{#?}^{#?}", "sum"],
      ["Π", "\\prod_{#?}^{#?}", "product"], ["n!", "!", "factorial"], ["(n k)", "\\binom{#0}{#?}", "binomial coefficient"],
      ["log", "\\log", "log"], ["ln", "\\ln", "natural log"], ["→", "\\to", "to (limits, functions)"],
    ],
  },
  {
    name: "Matrices",
    buttons: [
      ["2×2", "\\begin{bmatrix}#0 & #? \\\\ #? & #?\\end{bmatrix}", "2×2 matrix"],
      ["3×3", "\\begin{bmatrix}#0 & #? & #? \\\\ #? & #? & #? \\\\ #? & #? & #?\\end{bmatrix}", "3×3 matrix"],
      ["2×1", "\\begin{bmatrix}#0 \\\\ #?\\end{bmatrix}", "column vector, 2 entries"],
      ["3×1", "\\begin{bmatrix}#0 \\\\ #? \\\\ #?\\end{bmatrix}", "column vector, 3 entries"],
      ["det", "\\begin{vmatrix}#0 & #? \\\\ #? & #?\\end{vmatrix}", "determinant (2×2)"],
      ["Aᵀ", "#@^{T}", "transpose"], ["A⁻¹", "#@^{-1}", "inverse"], ["⋯", "\\cdots", "dots"], ["⋮", "\\vdots", "vertical dots"],
    ],
  },
  {
    name: "Greek",
    buttons: "α alpha β beta γ gamma δ delta ε epsilon θ theta λ lambda μ mu π pi ρ rho σ sigma τ tau φ phi χ chi ω omega Γ Gamma Δ Delta Σ Sigma Φ Phi Ω Omega"
      .match(/\S+ \S+/g)!
      .map((pair) => {
        const [symbol, name] = pair.split(" ");
        return [symbol, `\\${name}`, name] as Button;
      }),
  },
];

// Matrix rows and columns, for when the cursor is inside a matrix.
const MATRIX_COMMANDS: [string, Selector][] = [
  ["+ row", "addRowAfter"], ["+ column", "addColumnAfter"], ["− row", "removeRow"], ["− column", "removeColumn"],
];

const HOW_TO_TYPE =
  "Type as you'd write it: ^ raises (x^2), _ lowers (a_n), / makes a fraction, and the arrow keys move between boxes. " +
  "Enter starts a new line, for working it out step by step; the lines are lined up at their = signs. Or use the buttons.";

/** Put an equation on the clipboard: pasted into notes it's an equation again (the HTML the notes
 * editor reads equations from), pasted anywhere else it's its LaTeX between $ signs. */
async function copyEquation(latex: string, kind: EquationKind) {
  const plain = kind === "inline" ? `$${latex}$` : `$$\n${latex}\n$$`;
  const attr = latex.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const html = kind === "inline" ? `<span data-type="inline-math" data-latex="${attr}"></span>` : `<div data-type="block-math" data-latex="${attr}"></div>`;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ "text/plain": new Blob([plain], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) }),
    ]);
  } catch {
    await navigator.clipboard.writeText(plain); // no rich clipboard here: the LaTeX at least
  }
}

/** A small ? that shows how to use a panel, on hover or when clicked (click again to hide it). */
export function Hint({ text }: { text: string }) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  return (
    <span className="relative flex" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <button
        type="button"
        aria-label="How to use this"
        aria-expanded={hovered || pinned}
        onMouseDown={(e) => e.preventDefault()} // keep the cursor where it is
        onClick={() => setPinned((p) => !p)}
        className={`flex size-5 items-center justify-center rounded-full border text-xs ${
          pinned ? "border-zinc-500 text-zinc-900 dark:text-white" : "border-zinc-300 text-zinc-500 dark:border-zinc-700"
        }`}
      >
        ?
      </button>
      {(hovered || pinned) && (
        <span role="tooltip" className="absolute top-full left-0 z-20 mt-1 w-72 rounded-lg border border-zinc-700 bg-zinc-900 p-2.5 text-xs leading-relaxed text-zinc-200 shadow-xl">
          {text}
        </span>
      )}
    </span>
  );
}

interface Props {
  initial: { latex: string; kind: EquationKind };
  isNew: boolean;
  onSave: (latex: string, kind: EquationKind) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

// Marks the cursor while the matrix is rewritten; a character no one types.
const CURSOR = "\\text{⁂}";

/** Give a matrix's empty cells a box to type into, keeping the cursor where it was (in a new
 * column's cell after "+ column", which then has its box selected, ready to type over). */
function giveEmptyCellsBoxes(mf: MathfieldElement) {
  const boxCount = (latex: string) => latex.split("\\placeholder{}").length - 1;
  mf.insert(CURSOR, { format: "latex" });
  const marked = fillEmptyCells(mf.value);
  // The cursor's cell has nothing else in it if, without the mark, it would get a box too.
  const alone = boxCount(fillEmptyCells(mf.value.replace(CURSOR, ""))) > boxCount(marked);
  const at = marked.indexOf(CURSOR);
  const before = marked.slice(0, at);
  mf.value = before + "\\placeholder{}" + marked.slice(at + CURSOR.length);
  mf.position = 0;
  const boxes = before.split("\\placeholder{}").length; // the boxes up to and including the cursor's
  for (let i = 0; i < boxes; i++) mf.executeCommand("moveToNextPlaceholder");
  if (!alone) mf.executeCommand("deleteBackward"); // a box in a cell that has more in it: only the cursor
}

type Mathfield = typeof MathfieldElement;
type Line = { id: number; latex: string };

const isEmpty = (latex: string) => /^(\s|\\placeholder\{\})*$/.test(latex);
const lineId = (mf: MathfieldElement) => Number(mf.dataset.line);

function focusAt(mf: MathfieldElement, where: "start" | "end") {
  // The browser's own focus, which moves the keyboard there at once. MathLive's mf.focus() does
  // that 60 ms later, so whatever was typed straight after Enter still went into the old line.
  HTMLElement.prototype.focus.call(mf);
  mf.position = where === "start" ? 0 : mf.lastOffset;
}

/** One line's box. Made once when the line appears; `setup` wires it to the panel. */
function LineField({ Mathfield, id, initial, setup }: { Mathfield: Mathfield; id: number; initial: string; setup: (mf: MathfieldElement) => void }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const mf = new Mathfield();
    host.current!.appendChild(mf); // most settings only work once it's on the page
    mf.mathVirtualKeyboardPolicy = "manual"; // the buttons below instead of the on-screen keyboard
    mf.menuItems = [];
    mf.mathModeSpace = "\\:"; // the space bar makes a space (MathLive ignores it otherwise)
    mf.value = initial;
    mf.dataset.line = String(id);
    setup(mf);
    return () => mf.remove();
    // A line's box lives as long as the line.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={host} className="min-w-0 flex-1" />;
}

export function EquationEditor({ initial, isNew, onSave, onDelete, onCancel }: Props) {
  const confirm = useConfirm();
  const panel = useRef<HTMLElement>(null);
  const [Mathfield, setMathfield] = useState<Mathfield | null>(null);
  const nextId = useRef(0);
  const [lines, setLines] = useState<Line[]>(() => fromLatex(initial.latex).map((latex) => ({ id: nextId.current++, latex })));
  const [kind, setKind] = useState<EquationKind>(initial.kind);
  const [group, setGroup] = useState(0);
  const active = useRef<MathfieldElement | null>(null); // the line the buttons write into
  const focusWhenMade = useRef({ id: lines[lines.length - 1].id, where: "end" as "start" | "end" });

  // MathLive is big, so it's loaded the first time an equation is opened.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [{ MathfieldElement }] = await Promise.all([import("mathlive"), import("mathlive/fonts.css")]);
      if (cancelled) return;
      MathfieldElement.fontsDirectory = null; // fonts come from the CSS imported above, not the internet
      MathfieldElement.soundsDirectory = null; // no clicks
      setMathfield(() => MathfieldElement); // (a class is a function, which useState would call)
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The lines' boxes in order, as they are on the page.
  const boxes = () => [...(panel.current?.querySelectorAll<MathfieldElement>("math-field") ?? [])];
  const neighbour = (mf: MathfieldElement, step: 1 | -1) => {
    const all = boxes();
    return all[all.indexOf(mf) + step] as MathfieldElement | undefined;
  };

  const setLine = (id: number, latex: string) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, latex } : l)));
  const addLine = (after: number, latex = "") => {
    const line = { id: nextId.current++, latex };
    focusWhenMade.current = { id: line.id, where: latex ? "start" : "end" };
    setLines((ls) => {
      const at = ls.findIndex((l) => l.id === after) + 1;
      return [...ls.slice(0, at), line, ...ls.slice(at)];
    });
  };
  const removeLine = (mf: MathfieldElement) => {
    const next = neighbour(mf, -1) ?? neighbour(mf, 1);
    if (next) focusAt(next, "end");
    setLines((ls) => ls.filter((l) => l.id !== lineId(mf)));
  };

  // The panel's handling of a line's box, as if the lines were lines of text.
  const setup = (mf: MathfieldElement) => {
    const id = lineId(mf);
    mf.addEventListener("focusin", () => (active.current = mf));
    mf.addEventListener("input", () => setLine(id, mf.value));
    mf.addEventListener(
      "keydown",
      (e) => {
        const plain = !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey;
        if (!plain || mf.mode === "latex") return; // Enter also finishes a typed \command
        if (e.key === "Enter") {
          // Like in text: what's after the cursor moves down to the new line. Not when the cursor
          // is inside a fraction or brackets (the halves wouldn't add up to the line).
          const before = mf.getValue(0, mf.position, "latex");
          const after = mf.getValue(mf.position, mf.lastOffset, "latex");
          if (after && before + after === mf.value) {
            mf.value = before;
            setLine(id, before);
            addLine(id, after);
          } else addLine(id);
        } else if (e.key === "Backspace" && mf.position === 0 && mf.selectionIsCollapsed) {
          // Backspace at the start of a line joins it onto the line above.
          const above = neighbour(mf, -1);
          if (!above) return;
          const at = above.lastOffset;
          if (!isEmpty(mf.value)) {
            above.value += mf.value;
            setLine(lineId(above), above.value);
          }
          removeLine(mf);
          above.position = at;
        } else return;
        e.preventDefault();
        e.stopPropagation(); // before MathLive sees it
      },
      { capture: true },
    );
    // The arrow keys carry on into the next or previous line.
    mf.addEventListener("move-out", (e) => {
      const { direction } = e.detail;
      const forward = direction === "forward" || direction === "downward";
      const next = neighbour(mf, forward ? 1 : -1);
      if (!next) return;
      e.preventDefault();
      focusAt(next, forward ? "start" : "end");
    });
    if (focusWhenMade.current.id === id) focusAt(mf, focusWhenMade.current.where); // (kept: React's dev mode makes each box twice)
  };

  // The buttons write into the line last clicked or typed in.
  const target = () => (active.current?.isConnected ? active.current : boxes().pop());
  const insert = (template: string) => {
    const mf = target();
    mf?.insert(template, { focus: true, selectionMode: "placeholder", format: "latex" });
    if (mf) setLine(lineId(mf), mf.value);
  };
  const command = (name: Selector) => {
    const mf = target();
    if (!mf) return;
    mf.executeCommand(name);
    if (fillEmptyCells(mf.value) !== mf.value) giveEmptyCellsBoxes(mf);
    mf.focus();
    setLine(lineId(mf), mf.value);
  };

  const latex = toLatex(lines.map((l) => l.latex));
  const severalLines = latex.startsWith("\\begin{aligned}");
  const where: EquationKind = severalLines ? "block" : kind; // several lines can't sit in a sentence
  const changed = latex !== toLatex(fromLatex(initial.latex)) || where !== initial.kind;
  const cancel = async () => (!changed || (await confirm("Discard the changes to this equation?", { action: "Discard" }))) && onCancel();
  const empty = lines.every((l) => isEmpty(l.latex));
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = () =>
    copyEquation(latex, where).then(
      () => setCopied("yes"),
      () => setCopied("failed"),
    );
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <section
      ref={panel}
      aria-label="Equation"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
      className="flex min-h-0 flex-col rounded-xl border-2 border-violet-300 bg-white dark:border-violet-900 dark:bg-zinc-900"
    >
      {/* One bar: where it goes, how to type it, and the buttons that finish it. */}
      <header className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <div role="radiogroup" aria-label="Where the equation goes" className="flex rounded-lg bg-zinc-100 p-0.5 text-sm dark:bg-zinc-800">
          {(["inline", "block"] as EquationKind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={where === k}
              disabled={severalLines && k === "inline"}
              title={severalLines && k === "inline" ? "An equation with several lines goes on its own line" : undefined}
              onClick={() => setKind(k)}
              className={`rounded-md px-2.5 py-0.5 disabled:opacity-40 ${where === k ? "bg-white shadow-sm dark:bg-zinc-950" : "text-zinc-500"}`}
            >
              {k === "inline" ? "In the text" : "On its own line"}
            </button>
          ))}
        </div>
        <Hint text={HOW_TO_TYPE} />
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => void copy()}
            disabled={empty}
            title="Copy the equation: paste it into notes as an equation, or anywhere else as LaTeX"
            className="rounded-md px-2.5 py-1 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
          >
            {copied === "yes" ? "Copied ✓" : copied === "failed" ? "Couldn’t copy" : "Copy"}
          </button>
          {!isNew && onDelete && (
            <button type="button" onClick={onDelete} className="rounded-md px-2.5 py-1 text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950">
              Delete
            </button>
          )}
          <button type="button" onClick={cancel} className="rounded-md px-2.5 py-1 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSave(latex, where)}
            disabled={empty}
            className="rounded-md bg-zinc-900 px-2.5 py-1 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
          >
            {isNew ? "Insert" : "Update"}
          </button>
        </div>
      </header>

      <div className="min-h-0 space-y-2 overflow-y-auto px-3 py-2">
        <div className="space-y-1">
          {!Mathfield ? (
            <p className="rounded-lg border border-zinc-300 px-3 py-2 text-sm text-zinc-500 dark:border-zinc-700">Loading the equation editor…</p>
          ) : (
            lines.map((line) => (
              <div
                key={line.id}
                className="equation-field flex items-center gap-1 rounded-lg border border-zinc-300 px-2 py-0.5 focus-within:border-violet-400 dark:border-zinc-700 dark:focus-within:border-violet-700"
              >
                <LineField Mathfield={Mathfield} id={line.id} initial={line.latex} setup={setup} />
                <button
                  type="button"
                  title="New line below (Enter)"
                  aria-label="New line below"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => addLine(line.id)}
                  className="rounded-md px-2 py-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                >
                  +
                </button>
                {lines.length > 1 && (
                  <button
                    type="button"
                    title="Remove this line"
                    aria-label="Remove this line"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => removeLine(e.currentTarget.parentElement!.querySelector("math-field")!)}
                    className="rounded-md px-2 py-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                  >
                    ×
                  </button>
                )}
              </div>
            ))
          )}
        </div>

        <div>
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-zinc-200 dark:border-zinc-800">
            {GROUPS.map((g, i) => (
              <button
                key={g.name}
                role="tab"
                aria-selected={group === i}
                onMouseDown={(e) => e.preventDefault()} // keep the equation's cursor
                onClick={() => setGroup(i)}
                className={`-mb-px border-b-2 px-2.5 py-1 text-sm ${
                  group === i ? "border-violet-500 font-medium" : "border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                }`}
              >
                {g.name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1 pt-1.5">
            {GROUPS[group].buttons.map(([label, template, title]) => (
              <button
                key={title}
                type="button"
                title={title}
                aria-label={title}
                disabled={!Mathfield}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(template)}
                className="min-w-9 rounded-md border border-zinc-200 px-2 py-1 text-sm hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                {label}
              </button>
            ))}
            {GROUPS[group].name === "Matrices" && (
              <span className="ml-2 flex flex-wrap items-center gap-1 text-xs text-zinc-500">
                Inside a matrix:
                {MATRIX_COMMANDS.map(([label, name]) => (
                  <button
                    key={name}
                    type="button"
                    disabled={!Mathfield}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => command(name)}
                    className="rounded-md border border-zinc-200 px-2 py-1 text-sm text-zinc-700 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  >
                    {label}
                  </button>
                ))}
              </span>
            )}
          </div>
        </div>
      </div>

    </section>
  );
}
