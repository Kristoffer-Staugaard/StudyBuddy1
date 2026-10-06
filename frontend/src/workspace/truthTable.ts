// Truth tables as plain Markdown tables in the notes, so they render in the preview and the
// tutor can read them. The editor builds them; any table whose cells are all T, F or empty can be
// opened in the editor again (including tables written by hand or imported).

export type Cell = "T" | "F" | "";

export interface TruthTable {
  headers: string[];
  rows: Cell[][];
}

export const MAX_ROWS = 64;
export const MAX_COLUMNS = 16;

export function emptyTable(rows = 4, columns = 3): TruthTable {
  return { headers: Array(columns).fill(""), rows: Array.from({ length: rows }, () => Array(columns).fill("")) };
}

export function toMarkdown(table: TruthTable): string {
  const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
  return [
    line(table.headers.map((h) => h.trim().replace(/\|/g, "\\|") || " ")),
    line(table.headers.map(() => "---")),
    ...table.rows.map((row) => line(row.map((c) => c || " "))),
  ].join("\n");
}

/** The cells of one table row: "| a | b \| c |" -> ["a", "b | c"]. */
function splitRow(line: string): string[] {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

const SEPARATOR = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
const VALUE: Record<string, Cell> = { t: "T", f: "F", "1": "T", "0": "F", "": "" };

/** A Markdown table whose body is all T/F (or 1/0, or empty), else null. */
export function parseTruthTable(markdown: string): TruthTable | null {
  const lines = markdown.trim().split("\n");
  if (lines.length < 3 || !SEPARATOR.test(lines[1].trim())) return null;
  return fromCells(splitRow(lines[0]), lines.slice(2).map(splitRow));
}

/** A table given as cell texts (headings, then the rows), if every cell below the headings is
 * T, F (or 1/0) or empty; else null: it isn't a truth table, leave it alone. */
export function fromCells(headers: string[], body: string[][]): TruthTable | null {
  const rows: Cell[][] = [];
  for (const cells of body) {
    const row: Cell[] = [];
    for (let i = 0; i < headers.length; i++) {
      const value = VALUE[(cells[i] ?? "").trim().toLowerCase()];
      if (value === undefined) return null;
      row.push(value);
    }
    rows.push(row);
  }
  return { headers: headers.map((h) => h.trim()), rows };
}

/** Fill the first `variables` columns with every T/F combination, in Rosen's order (T first):
 * TT, TF, FT, FF. Rows past 2^variables start the pattern over. */
export function fillPattern(table: TruthTable, variables: number): TruthTable {
  const n = Math.min(variables, table.headers.length);
  return {
    ...table,
    rows: table.rows.map((row, i) =>
      row.map((cell, col) => (col < n ? (((i % 2 ** n) >> (n - 1 - col)) & 1 ? "F" : "T") : cell)),
    ),
  };
}

export const nextValue = (cell: Cell): Cell => (cell === "" ? "T" : cell === "T" ? "F" : "");
