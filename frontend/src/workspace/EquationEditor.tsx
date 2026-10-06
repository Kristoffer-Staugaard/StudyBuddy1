// Build an equation visually (MathLive), like an equation editor in Word: typing x^2 raises the
// 2, "/" makes a fraction, arrow keys move between the boxes, and buttons insert symbols,
// fractions and matrices. Stored as LaTeX in the notes, but you never see or type it.
// A panel in the answer column like the truth table editor, so the exercise stays in view.

import type { MathfieldElement, Selector } from "mathlive";
import { useEffect, useRef, useState } from "react";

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

interface Props {
  initial: { latex: string; kind: EquationKind };
  isNew: boolean;
  onSave: (latex: string, kind: EquationKind) => void;
  onDelete?: () => void;
  onCancel: () => void;
}

export function EquationEditor({ initial, isNew, onSave, onDelete, onCancel }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const field = useRef<MathfieldElement | null>(null);
  const [ready, setReady] = useState(false);
  const [latex, setLatex] = useState(initial.latex);
  const [kind, setKind] = useState<EquationKind>(initial.kind);
  const [group, setGroup] = useState(0);

  // MathLive is big, so it's loaded the first time an equation is opened.
  useEffect(() => {
    let mf: MathfieldElement | null = null;
    let cancelled = false;
    void (async () => {
      const [{ MathfieldElement }] = await Promise.all([import("mathlive"), import("mathlive/fonts.css")]);
      if (cancelled || !host.current) return;
      MathfieldElement.fontsDirectory = null; // fonts come from the CSS imported above, not the internet
      MathfieldElement.soundsDirectory = null; // no clicks
      mf = new MathfieldElement();
      host.current.appendChild(mf); // most settings only work once it's on the page
      mf.mathVirtualKeyboardPolicy = "manual"; // the buttons below instead of the on-screen keyboard
      mf.menuItems = [];
      mf.value = initial.latex;
      mf.addEventListener("input", () => setLatex(mf!.value));
      field.current = mf;
      setReady(true);
      mf.focus();
    })();
    host.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return () => {
      cancelled = true;
      mf?.remove();
    };
    // The panel is opened afresh for each equation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const insert = (template: string) => {
    field.current?.insert(template, { focus: true, selectionMode: "placeholder", format: "latex" });
    setLatex(field.current?.value ?? "");
  };
  const command = (name: Selector) => {
    field.current?.executeCommand(name);
    field.current?.focus();
    setLatex(field.current?.value ?? "");
  };

  const changed = latex !== initial.latex || kind !== initial.kind;
  const cancel = () => (!changed || window.confirm("Discard the changes to this equation?")) && onCancel();
  const empty = latex.trim() === "" || /^(\\placeholder\{\})*$/.test(latex.trim());

  return (
    <section
      aria-label="Equation"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
      className="rounded-xl border-2 border-violet-300 bg-white dark:border-violet-900 dark:bg-zinc-900"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <h2 className="font-semibold">Equation</h2>
        <div role="radiogroup" aria-label="Where the equation goes" className="flex rounded-lg bg-zinc-100 p-0.5 text-sm dark:bg-zinc-800">
          {(["inline", "block"] as EquationKind[]).map((k) => (
            <button
              key={k}
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={`rounded-md px-2.5 py-0.5 ${kind === k ? "bg-white shadow-sm dark:bg-zinc-950" : "text-zinc-500"}`}
            >
              {k === "inline" ? "In the text" : "On its own line"}
            </button>
          ))}
        </div>
      </header>

      <div className="space-y-3 px-5 py-4">
        <div ref={host} className="equation-field rounded-lg border border-zinc-300 px-2 py-1 dark:border-zinc-700">
          {!ready && <p className="py-3 text-sm text-zinc-500">Loading the equation editor…</p>}
        </div>
        <p className="text-xs text-zinc-500">
          Type as you'd write it: <b>^</b> raises (x^2), <b>_</b> lowers (a_n), <b>/</b> makes a fraction, and the arrow keys
          move between boxes. Or use the buttons.
        </p>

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
          <div className="flex flex-wrap gap-1 pt-2">
            {GROUPS[group].buttons.map(([label, template, title]) => (
              <button
                key={title}
                type="button"
                title={title}
                aria-label={title}
                disabled={!ready}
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
                    disabled={!ready}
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

      <footer className="flex items-center justify-between gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <div>
          {!isNew && onDelete && (
            <button onClick={onDelete} className="rounded-md px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950">
              Delete equation
            </button>
          )}
        </div>
        <div className="flex gap-2">
          <button onClick={cancel} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            onClick={() => onSave(latex.trim(), kind)}
            disabled={empty}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
          >
            {isNew ? "Insert equation" : "Update equation"}
          </button>
        </div>
      </footer>
    </section>
  );
}
