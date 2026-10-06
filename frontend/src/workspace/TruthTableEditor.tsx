// Build a truth table without writing Markdown or LaTeX: you choose the rows and columns, type
// the column headings (symbols from the buttons), and click cells through T → F → empty.
// A panel in the answer column, not a dialog, so the exercise stays in view next to it.

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { useConfirm } from "../components/Confirm";
import { fillPattern, MAX_COLUMNS, MAX_ROWS, nextValue, type Cell, type TruthTable } from "./truthTable";

const SYMBOLS = ["¬", "∧", "∨", "⊕", "⇒", "⇔", "→", "↔", "≡", "(", ")"];

interface Props {
  initial: TruthTable;
  isNew: boolean; // inserting a new table, or editing one already in the notes
  onSave: (table: TruthTable) => void;
  onCancel: () => void;
}

export function TruthTableEditor({ initial, isNew, onSave, onCancel }: Props) {
  const [table, setTable] = useState(initial);
  const [variables, setVariables] = useState(Math.min(2, initial.headers.length));
  const headerInputs = useRef<(HTMLInputElement | null)[]>([]);
  const lastHeader = useRef(0); // where a symbol button inserts

  // Cancel (or Escape inside the panel) closes it, but not silently over a table you've worked on.
  const changed = JSON.stringify(table) !== JSON.stringify(initial);
  const confirm = useConfirm();
  const cancel = async () => (!changed || (await confirm("Discard the changes to this table?", { action: "Discard" }))) && onCancel();

  // Opened from "Edit table" further down the notes: bring the panel into view.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); // returns a Promise in Chrome: not a cleanup
  }, []);

  const columns = table.headers.length;
  const rows = table.rows.length;

  const setCell = (r: number, c: number, value: Cell) =>
    setTable((t) => ({ ...t, rows: t.rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row)) }));
  const setHeader = (c: number, value: string) =>
    setTable((t) => ({ ...t, headers: t.headers.map((h, j) => (j === c ? value : h)) }));

  const addRow = () => rows < MAX_ROWS && setTable((t) => ({ ...t, rows: [...t.rows, Array(columns).fill("")] }));
  const removeRow = (r: number) => rows > 1 && setTable((t) => ({ ...t, rows: t.rows.filter((_, i) => i !== r) }));
  const addColumn = () =>
    columns < MAX_COLUMNS && setTable((t) => ({ headers: [...t.headers, ""], rows: t.rows.map((row) => [...row, ""]) }));
  const removeColumn = (c: number) => {
    if (columns <= 1) return;
    setTable((t) => ({ headers: t.headers.filter((_, j) => j !== c), rows: t.rows.map((row) => row.filter((_, j) => j !== c)) }));
    setVariables((v) => Math.min(v, columns - 1));
  };

  const insertSymbol = (symbol: string) => {
    const c = Math.min(lastHeader.current, columns - 1);
    const input = headerInputs.current[c];
    const text = table.headers[c];
    const from = input?.selectionStart ?? text.length;
    const to = input?.selectionEnd ?? text.length;
    setHeader(c, text.slice(0, from) + symbol + text.slice(to));
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(from + symbol.length, from + symbol.length);
    });
  };

  const focusCell = (r: number, c: number) => document.getElementById(`tt-${r}-${c}`)?.focus();
  const onCellKey = (e: KeyboardEvent, r: number, c: number) => {
    const key = e.key.toLowerCase();
    const moves: Record<string, [number, number]> = {
      arrowup: [r - 1, c], arrowdown: [r + 1, c], arrowleft: [r, c - 1], arrowright: [r, c + 1], enter: [r + 1, c],
    };
    if (key in moves) {
      e.preventDefault();
      const [nr, nc] = moves[key];
      if (nr >= 0 && nr < rows && nc >= 0 && nc < columns) focusCell(nr, nc);
    } else if (key === "t" || key === "1" || key === "f" || key === "0") {
      e.preventDefault();
      setCell(r, c, key === "t" || key === "1" ? "T" : "F");
      if (r + 1 < rows) focusCell(r + 1, c); // fill a column top to bottom
    } else if (key === "backspace" || key === "delete") {
      e.preventDefault();
      setCell(r, c, "");
    }
  };

  const combinations = 2 ** variables;

  return (
    <section
      ref={panel}
      aria-label="Truth table"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          cancel();
        }
      }}
      className="scroll-mt-4 rounded-xl border-2 border-sky-300 bg-white dark:border-sky-900 dark:bg-zinc-900"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <h2 className="font-semibold">Truth table</h2>
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <SizeButton onClick={addColumn} disabled={columns >= MAX_COLUMNS}>+ column</SizeButton>
          <SizeButton onClick={() => removeColumn(columns - 1)} disabled={columns <= 1}>− column</SizeButton>
          <SizeButton onClick={addRow} disabled={rows >= MAX_ROWS}>+ row</SizeButton>
          <SizeButton onClick={() => removeRow(rows - 1)} disabled={rows <= 1}>− row</SizeButton>
        </div>
      </header>

      <div className="space-y-4 px-5 py-4">
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-zinc-500">Symbols for the headings:</span>
          {SYMBOLS.map((s) => (
            <button
              key={s}
              type="button"
              onMouseDown={(e) => e.preventDefault()} // keep the heading's cursor
              onClick={() => insertSymbol(s)}
              className="min-w-7 rounded px-1.5 py-0.5 text-sm text-zinc-600 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              {s}
            </button>
          ))}
        </div>

        <div className="overflow-x-auto">
          <table className="border-collapse text-sm">
            <thead>
              <tr>
                {table.headers.map((h, c) => (
                  <th key={c} className="border-b-2 border-zinc-300 p-1 align-bottom dark:border-zinc-600">
                    <div className="flex items-center gap-0.5">
                      <input
                        ref={(el) => {
                          headerInputs.current[c] = el;
                        }}
                        value={h}
                        size={Math.max(5, h.length + 1)}
                        placeholder={`col ${c + 1}`}
                        aria-label={`Heading of column ${c + 1}`}
                        onFocus={() => (lastHeader.current = c)}
                        onChange={(e) => setHeader(c, e.target.value)}
                        className="rounded border border-zinc-300 bg-white px-1.5 py-1 text-center font-medium dark:border-zinc-700 dark:bg-zinc-950"
                      />
                      {columns > 1 && (
                        <button
                          onClick={() => removeColumn(c)}
                          title="Remove this column"
                          className="px-1 text-xs text-zinc-400 hover:text-rose-600"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, r) => (
                <tr key={r} className="border-b border-zinc-100 dark:border-zinc-800">
                  {row.map((cell, c) => (
                    <td key={c} className="p-0.5 text-center">
                      <button
                        id={`tt-${r}-${c}`}
                        onClick={() => setCell(r, c, nextValue(cell))}
                        onKeyDown={(e) => onCellKey(e, r, c)}
                        aria-label={`Row ${r + 1}, ${table.headers[c] || `column ${c + 1}`}: ${cell || "empty"}`}
                        className={`h-8 w-full min-w-12 rounded font-mono font-semibold focus:outline-2 focus:outline-sky-500 ${
                          cell === "T"
                            ? "text-emerald-700 dark:text-emerald-400"
                            : cell === "F"
                              ? "text-rose-700 dark:text-rose-400"
                              : "text-zinc-300 dark:text-zinc-600"
                        } hover:bg-zinc-100 dark:hover:bg-zinc-800`}
                      >
                        {cell || "·"}
                      </button>
                    </td>
                  ))}
                  <td className="pl-1">
                    {rows > 1 && (
                      <button onClick={() => removeRow(r)} title="Remove this row" className="px-1 text-xs text-zinc-400 hover:text-rose-600">
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <p className="text-xs text-zinc-500">
          Click a cell to cycle T → F → empty, or use the arrow keys and type T or F (1 or 0); Backspace empties it.
        </p>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-zinc-500">Fill the T/F pattern in the first</span>
          <select
            value={variables}
            onChange={(e) => setVariables(Number(e.target.value))}
            aria-label="Number of variable columns"
            className="rounded-md border border-zinc-300 bg-white px-1.5 py-0.5 dark:border-zinc-700 dark:bg-zinc-900"
          >
            {Array.from({ length: Math.min(columns, 6) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <span className="text-zinc-500">column{variables === 1 ? "" : "s"}</span>
          <SizeButton onClick={() => setTable((t) => fillPattern(t, variables))}>Fill</SizeButton>
          {rows !== combinations && (
            <span className="text-xs text-amber-700 dark:text-amber-400">
              {variables} variable{variables === 1 ? "" : "s"} give{variables === 1 ? "s" : ""} {combinations} rows; the table has {rows}.
            </span>
          )}
        </div>
      </div>

      <footer className="flex justify-end gap-2 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
        <button onClick={cancel} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
          Cancel
        </button>
        <button
          onClick={() => onSave(table)}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
        >
          {isNew ? "Insert into notes" : "Update table"}
        </button>
      </footer>
    </section>
  );
}

function SizeButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: string }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-md border border-zinc-300 px-2 py-0.5 hover:bg-zinc-100 disabled:opacity-40 dark:border-zinc-700 dark:hover:bg-zinc-800"
    >
      {children}
    </button>
  );
}
