// Multi-line equations: the equation editor keeps one box per line; together they're saved as one
// LaTeX "aligned" block, lined up at the first = (or ⇔, ≤ …) of each line, like a derivation on
// paper:
//     a + b &= (2k + 1) + (2m + 1) \\
//           &= 2(k + m + 1)
// A line with no relation (a first line that's just an expression) ends at the alignment point,
// so a following "= …" line continues under it.

// Relations to line up at: plain characters and LaTeX commands.
const RELATION_CHARS = new Set(["=", "<", ">"]);
const RELATION_COMMANDS = new Set([
  "le", "leq", "ge", "geq", "ne", "neq", "lt", "gt", "equiv", "approx", "sim", "cong",
  "Rightarrow", "Leftarrow", "Leftrightarrow", "iff", "implies", "impliedby",
]);

/** Positions in `latex` that are at the top level: outside {…}, [ … ] arguments and
 * \begin…\end environments (a matrix's & and \\ belong to the matrix, not to our lines). */
function topLevel(latex: string, visit: (index: number, token: string) => boolean | void): void {
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    const ch = latex[i];
    if (ch === "\\") {
      const name = /^\\([A-Za-z]+|.)/.exec(latex.slice(i))![1];
      if (name === "begin") depth++;
      else if (name === "end") depth--;
      else if (depth === 0 && visit(i, `\\${name}`)) return;
      i += name.length;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") depth--;
    else if (depth === 0 && visit(i, ch)) return;
  }
}

/** Mark where a line lines up: "&" before its first top-level relation (none if it has none). */
export function alignLine(line: string): string {
  let at = -1;
  topLevel(line, (i, token) => {
    const isRelation = token.startsWith("\\") ? RELATION_COMMANDS.has(token.slice(1)) : RELATION_CHARS.has(token);
    if (isRelation) at = i;
    return isRelation;
  });
  return at < 0 ? line : `${line.slice(0, at)}&${line.slice(at)}`;
}

/** The lines as one equation: a single line as is, several as an aligned block. */
export function toLatex(lines: string[]): string {
  const kept = lines.map((l) => l.trim()).filter((l) => l !== ""); // empty lines don't count
  if (kept.length <= 1) return kept[0] ?? "";
  return `\\begin{aligned}\n${kept.map(alignLine).join(" \\\\\n")}\n\\end{aligned}`;
}

/** An equation back into lines, for editing (the alignment marks removed again). */
export function fromLatex(latex: string): string[] {
  const m = /^\s*\\begin\{aligned\}([\s\S]*)\\end\{aligned\}\s*$/.exec(latex);
  if (!m) return [latex];
  const body = m[1];
  const lines: string[] = [];
  let start = 0;
  topLevel(body, (i, token) => {
    if (token === "\\\\") {
      lines.push(body.slice(start, i));
      start = i + 2;
    }
  });
  lines.push(body.slice(start));
  return lines.map((line) => {
    let amp = -1;
    topLevel(line, (i, token) => {
      if (token === "&") amp = i;
      return token === "&";
    });
    return (amp < 0 ? line : line.slice(0, amp) + line.slice(amp + 1)).trim();
  });
}

// Matrices: MathLive's "add column" leaves the new cells empty, with no box to type into (adding
// a row does give boxes). An empty cell becomes \placeholder{}, which MathLive shows as a box.

/** Where `\begin{…}` at `from` ends: the index of its matching `\end{…}`, nested ones skipped. */
function matchingEnd(latex: string, from: number): number {
  const env = /\\(begin|end)\{[^}]*\}/g;
  env.lastIndex = from;
  let depth = 0;
  for (let m = env.exec(latex); m; m = env.exec(latex)) {
    depth += m[1] === "begin" ? 1 : -1;
    if (depth === 0) return m.index;
  }
  return -1;
}

/** A matrix body cut into cells and the separators (& and \\) between them. */
function cells(body: string): { cell: string; sep: string }[] {
  const out: { cell: string; sep: string }[] = [];
  let start = 0;
  let braces = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "\\") {
      if (body[i + 1] === "\\" && braces === 0) {
        out.push({ cell: body.slice(start, i), sep: "\\\\" });
        start = i + 2;
        i++;
        continue;
      }
      if (body.startsWith("\\begin{", i) && braces === 0) {
        const end = matchingEnd(body, i);
        if (end >= 0) i = end; // a matrix inside a cell is part of that cell
        continue;
      }
      i++; // \& \{ and the first letter of a command
    } else if (ch === "{") braces++;
    else if (ch === "}") braces--;
    else if (ch === "&" && braces === 0) {
      out.push({ cell: body.slice(start, i), sep: "&" });
      start = i + 1;
    }
  }
  out.push({ cell: body.slice(start), sep: "" });
  return out;
}

/** Every empty cell of every matrix gets a box (\placeholder{}) to type into. */
export function fillEmptyCells(latex: string): string {
  const begin = /\\begin\{([a-zA-Z]*matrix\*?)\}/g;
  let out = "";
  let at = 0;
  for (let m = begin.exec(latex); m; m = begin.exec(latex)) {
    const end = matchingEnd(latex, m.index);
    if (end < 0) break;
    const bodyStart = m.index + m[0].length;
    const filled = cells(latex.slice(bodyStart, end))
      .map(({ cell, sep }) => (cell.trim() ? fillEmptyCells(cell) : " \\placeholder{} ") + sep)
      .join("");
    out += latex.slice(at, bodyStart) + filled;
    at = end;
    begin.lastIndex = end;
  }
  return out + latex.slice(at);
}
