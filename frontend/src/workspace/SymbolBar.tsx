// One-click LaTeX for the symbols these courses use most. "|" marks where the cursor lands.

import type { EditorView } from "@codemirror/view";
import type { RefObject } from "react";

import { insertAtCursor } from "./CodeEditor";

const GROUPS: { label: string; snippet: string; title: string }[][] = [
  [
    { label: "$x$", snippet: "$|$", title: "Inline math" },
    { label: "$$", snippet: "\n$$\n|\n$$\n", title: "Display math" },
  ],
  [
    { label: "¬", snippet: "\\neg ", title: "not" },
    { label: "∧", snippet: "\\land ", title: "and" },
    { label: "∨", snippet: "\\lor ", title: "or" },
    { label: "⇒", snippet: "\\Rightarrow ", title: "implies" },
    { label: "⇔", snippet: "\\Leftrightarrow ", title: "if and only if" },
    { label: "∀", snippet: "\\forall ", title: "for all" },
    { label: "∃", snippet: "\\exists ", title: "there exists" },
  ],
  [
    { label: "∈", snippet: "\\in ", title: "element of" },
    { label: "⊆", snippet: "\\subseteq ", title: "subset" },
    { label: "∪", snippet: "\\cup ", title: "union" },
    { label: "∩", snippet: "\\cap ", title: "intersection" },
    { label: "∅", snippet: "\\emptyset ", title: "empty set" },
    { label: "ℕ", snippet: "\\mathbb{N}", title: "natural numbers" },
    { label: "ℤ", snippet: "\\mathbb{Z}", title: "integers" },
    { label: "ℝ", snippet: "\\mathbb{R}", title: "real numbers" },
  ],
  [
    { label: "≤", snippet: "\\le ", title: "less or equal" },
    { label: "≠", snippet: "\\neq ", title: "not equal" },
    { label: "a/b", snippet: "\\frac{|}{}", title: "fraction" },
    { label: "xⁿ", snippet: "^{|}", title: "superscript" },
    { label: "Σ", snippet: "\\sum_{i=1}^{n} ", title: "sum" },
    { label: "[ ]", snippet: "\\begin{pmatrix} | & \\\\  &  \\end{pmatrix}", title: "matrix" },
  ],
];

export function SymbolBar({ editor }: { editor: RefObject<EditorView | null> }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      {GROUPS.map((group, i) => (
        <div key={i} className="flex gap-0.5">
          {group.map((s) => (
            <button
              key={s.title}
              type="button"
              title={s.title}
              onMouseDown={(e) => e.preventDefault()} // keep the editor's cursor
              onClick={() => insertAtCursor(editor.current, s.snippet)}
              className="min-w-7 rounded px-1.5 py-0.5 text-sm text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {s.label}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
