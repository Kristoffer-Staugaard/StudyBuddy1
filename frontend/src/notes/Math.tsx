// Maths in the cheat sheet, typeset with KaTeX: a rule (LaTeX, one or more lines) and short text
// with $…$ maths in it ("what it lets you do").

import katex from "katex";
import "katex/dist/katex.min.css";

function render(latex: string, display = false): string {
  return katex.renderToString(latex, { throwOnError: false, displayMode: display, output: "html" });
}

type Piece = { text: string } | { math: string };

const TEXT_COMMAND = /\\(?:text|textrm|textit|textbf)\s*\{/g;
const LATEX_ESCAPES: [RegExp, string][] = [
  [/\\([%&_#${}])/g, "$1"],
  [/~/g, "\u00a0"],
  [/---/g, "—"],
  [/--/g, "–"],
  [/\\[,;:! ]/g, " "],
];

/** Brace depth before each character (escaped braces don't count). */
function depths(line: string): number[] {
  const out: number[] = [];
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    out.push(depth);
    if (line[i] === "\\") {
      out.push(depth);
      i++;
    } else if (line[i] === "{") depth++;
    else if (line[i] === "}") depth--;
  }
  return out;
}

/** "\text{numerical} \iff \text{sums make sense}" → text, maths, text: words inside a top-level
 * \text{…} become ordinary text, which wraps like a sentence (KaTeX keeps a \text{…} on one
 * line). A \text{…} inside a formula (\frac{\text{a}}{b}) stays part of it. */
export function rulePieces(line: string): Piece[] {
  const level = depths(line);
  const pieces: Piece[] = [];
  const pushMath = (math: string) => {
    // Spacing commands (\quad, "\ ", \,) only space the pieces apart: a plain space does that.
    const m = math.replace(/\\(?:q?quad\b|[ ,;:!])/g, " ").replace(/\\$/, "").trim();
    if (/^[;:,.]+$/.test(m)) pieces.push({ text: `${m} ` }); // punctuation between two texts: "levels; ordinal"
    else if (m) pieces.push({ math: m });
  };
  let at = 0;
  for (const match of line.matchAll(TEXT_COMMAND)) {
    if (match.index < at || level[match.index] > 0) continue;
    let depth = 1;
    let end = match.index + match[0].length;
    while (end < line.length && depth > 0) {
      if (line[end] === "\\") end++; // an escaped brace doesn't count
      else if (line[end] === "{") depth++;
      else if (line[end] === "}") depth--;
      end++;
    }
    pushMath(line.slice(at, match.index));
    let text = line.slice(match.index + match[0].length, end - 1);
    for (const [pattern, replacement] of LATEX_ESCAPES) text = text.replace(pattern, replacement);
    pieces.push({ text });
    at = end;
  }
  pushMath(line.slice(at));
  return pieces;
}

/** A rule like "\neg(p \land q) \equiv \neg p \lor \neg q"; lines split at \\ or a newline. A
 * formula too wide for its column scrolls inside it rather than running into the next one. */
export function MathRule({ latex }: { latex: string }) {
  const lines = latex
    .replace(/^\s*\$\$?|\$\$?\s*$/g, "")
    .replace(/\\begin\{[a-z*]+\}|\\end\{[a-z*]+\}/g, "")
    .split(/\\\\|\n/)
    .map((l) => l.replace(/(?<!\\)&/g, "").trim())
    .filter(Boolean);
  return (
    <span className="flex max-w-full flex-col gap-1 overflow-x-auto overflow-y-hidden overscroll-x-contain py-1.5">
      {lines.map((line, i) => (
        <span key={i}>
          {rulePieces(line).map((piece, j) =>
            "text" in piece ? (
              <InlineMath key={j} text={piece.text} />
            ) : (
              // KaTeX escapes everything it renders (and runs no commands that could load anything).
              // Full-size fractions and sums (\displaystyle), as in a formula sheet.
              <span key={j} dangerouslySetInnerHTML={{ __html: ` ${render(`\\displaystyle ${piece.math}`)} ` }} />
            ),
          )}
        </span>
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
