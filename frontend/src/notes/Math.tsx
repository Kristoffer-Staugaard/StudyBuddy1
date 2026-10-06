// Maths in the cheat sheet, typeset with KaTeX: a rule (LaTeX, one or more lines) and short text
// with $…$ maths in it ("what it lets you do").

import katex from "katex";
import "katex/dist/katex.min.css";

function render(latex: string, display = false): string {
  return katex.renderToString(latex, { throwOnError: false, displayMode: display, output: "html" });
}

/** A rule like "\neg(p \land q) \equiv \neg p \lor \neg q"; lines split at \\ or a newline. */
export function MathRule({ latex }: { latex: string }) {
  const lines = latex
    .replace(/^\s*\$\$?|\$\$?\s*$/g, "")
    .replace(/\\begin\{[a-z*]+\}|\\end\{[a-z*]+\}/g, "")
    .split(/\\\\|\n/)
    .map((l) => l.replace(/&/g, "").trim())
    .filter(Boolean);
  return (
    <span className="flex flex-col gap-0.5">
      {lines.map((line, i) => (
        // KaTeX escapes everything it renders (and runs no commands that could load anything).
        <span key={i} dangerouslySetInnerHTML={{ __html: render(line) }} />
      ))}
    </span>
  );
}

const PIECES = /(\$\$[^$]+\$\$|\$[^$\n]+\$|\*\*[^*\n]+\*\*)/;

/** Short text with $…$ maths and **bold** in it. */
export function InlineMath({ text }: { text: string }) {
  return (
    <>
      {text.split(PIECES).map((piece, i) => {
        if (piece.startsWith("$")) {
          return <span key={i} dangerouslySetInnerHTML={{ __html: render(piece.replace(/^\$\$?|\$\$?$/g, "")) }} />;
        }
        if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) return <strong key={i}>{piece.slice(2, -2)}</strong>;
        return <span key={i}>{piece}</span>;
      })}
    </>
  );
}
