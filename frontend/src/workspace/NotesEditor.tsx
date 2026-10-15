// Notes, written like in Google Docs: a toolbar and what you see is what you get. Saved as
// Markdown behind the scenes (see notesMarkdown.ts), which the tutor reads.

import type { Editor, JSONContent } from "@tiptap/core";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import "katex/dist/katex.min.css";

import { EquationEditor } from "./EquationEditor";
import { isImage } from "./PhotosPanel";
import {
  canIndentItem,
  canOutdentItem,
  indentItem,
  listKindAt,
  listStyleAt,
  notesExtensions,
  notesMarkdown,
  outdentItem,
  setListStyle,
  toggleListKind,
  type EquationKind,
  type ListDelimiter,
  type ListType,
} from "./notesMarkdown";
import { emptyTable, fromCells, type TruthTable } from "./truthTable";
import { TruthTableEditor } from "./TruthTableEditor";

// Typed straight into the text (no LaTeX): the symbols these courses use most.
const SYMBOLS = ["¬", "∧", "∨", "⊕", "⇒", "⇔", "∀", "∃", "∈", "∉", "⊆", "⊂", "∪", "∩", "∅", "ℕ", "ℤ", "ℚ", "ℝ", "≤", "≥", "≠", "≡", "±", "√", "²", "∑"];

interface Props {
  markdown: string; // initial content; the editor owns it from then on
  onChange: (markdown: string) => void;
  placeholder?: string;
  label?: string; // what screen readers call the text box
  /** Allow pictures in the text (a problem's screenshots): pasted, dropped or picked, uploaded
   * by this, which returns the picture's URL. */
  onImage?: (file: File) => Promise<string>;
  /** Stretch to fill the space its parent (a flex column) leaves: the answer's notes. */
  fill?: boolean;
}

export function NotesEditor({ markdown, onChange, placeholder = "Write your answer…", label = "Notes", onImage, fill = false }: Props) {
  // Only real edits save. Opening a note can change the document without changing the note
  // (e.g. an empty line added after a table at the end, so you can type below it); saving then
  // would mark an untouched exercise "in progress".
  const saved = useRef<string | null>(null);
  // An equation being built (at the cursor) or edited (the one at pos). Clicking an equation in
  // the text opens it; the editor is created once, so it calls through a ref.
  const [equation, setEquation] = useState<{ latex: string; kind: EquationKind; pos: number | null } | null>(null);
  const openEquation = useRef(setEquation);
  openEquation.current = setEquation;
  // Until you've clicked into the text there's no real cursor: new things go at the end.
  const hadFocus = useRef(false);
  // Pictures pasted or dropped into the text (the editor is created once, so through a ref).
  const addImages = useRef<(files: File[], at?: number) => void>(() => {});
  const takeImages = (files: FileList | undefined) => (onImage ? Array.from(files ?? []).filter(isImage) : []);
  const editor = useEditor({
    extensions: [
      ...notesExtensions({ onEquationClick: (kind, latex, pos) => openEquation.current({ latex, kind, pos }), images: !!onImage }),
      Placeholder.configure({ placeholder }),
    ],
    content: markdown,
    contentType: "markdown",
    onFocus: () => {
      hadFocus.current = true;
    },
    onCreate: ({ editor }) => {
      saved.current = notesMarkdown(editor);
    },
    onUpdate: ({ editor }) => {
      const now = notesMarkdown(editor);
      if (saved.current === null) saved.current = now; // a change made while opening, not an edit
      else if (now !== saved.current) {
        saved.current = now;
        onChange(now);
      }
    },
    editorProps: {
      handlePaste: (_view, event) => {
        const files = takeImages(event.clipboardData?.files);
        if (!files.length) return false;
        addImages.current(files); // at the cursor (and the answer's photo paste leaves it alone)
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = moved ? [] : takeImages(event.dataTransfer?.files);
        if (!files.length) return false;
        event.preventDefault();
        addImages.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
      attributes: {
        class:
          "prose prose-sm prose-zinc dark:prose-invert max-w-none min-h-48 px-4 py-3 focus:outline-none [&_table]:my-2 [&_td]:border [&_th]:border [&_td]:px-2 [&_th]:px-2 [&_td]:border-zinc-300 [&_th]:border-zinc-300 dark:[&_td]:border-zinc-700 dark:[&_th]:border-zinc-700",
        "aria-label": label,
      },
    },
  });

  // A truth table being built (at the cursor) or edited (the table at from..to).
  const [truthTable, setTruthTable] = useState<{ table: TruthTable; from: number | null; to: number | null } | null>(null);
  const [uploading, setUploading] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  // The equation and truth table panels stay under the toolbar however far down a long note
  // you are, with the place they're for (the cursor, or what's being edited) in view below them.
  const pinned = useRef<HTMLDivElement>(null);
  const panelOpen = equation !== null || truthTable !== null;
  const panelFor = equation ? equation.pos : truthTable ? truthTable.from : null;
  // While a panel is open: how tall the pinned bar is, and the browser's own scroll adjusting
  // (which is switched off meanwhile, so the two don't both move the text).
  const pinnedHeight = useRef<number | null>(null);
  const anchoring = useRef<{ scroller: HTMLElement; was: string } | null>(null);
  const restoreAnchoring = () => {
    if (anchoring.current) anchoring.current.scroller.style.overflowAnchor = anchoring.current.was;
    anchoring.current = null;
  };
  useLayoutEffect(() => {
    const bar = pinned.current;
    if (!bar || !editor) return;
    const scroller = scrollParent(bar);
    if (!panelOpen) {
      // Closed: the text moved up by the panel's height, so scroll up with it.
      if (pinnedHeight.current !== null) scroller.scrollTop -= pinnedHeight.current - bar.offsetHeight;
      pinnedHeight.current = null;
      restoreAnchoring();
      return;
    }
    anchoring.current ??= { scroller, was: scroller.style.overflowAnchor };
    scroller.style.overflowAnchor = "none";
    const keepInView = () => {
      const page = scroller === document.scrollingElement;
      const top = page ? 0 : scroller.getBoundingClientRect().top;
      const bottom = page ? window.innerHeight : scroller.getBoundingClientRect().bottom;
      // Never so tall that the text is gone: the panel's middle scrolls instead.
      bar.style.maxHeight = `${Math.max(bottom - top - TEXT_LEFT_IN_VIEW, 200)}px`;
      pinnedHeight.current = bar.offsetHeight;
      const end = editor.state.doc.content.size;
      const at = editor.view.coordsAtPos(Math.min(panelFor ?? (hadFocus.current ? editor.state.selection.from : end), end));
      const under = bar.getBoundingClientRect().bottom + 8;
      if (at.top < under) scroller.scrollTop -= under - at.top;
      else if (at.bottom > bottom - 8) scroller.scrollTop += at.bottom - (bottom - 8);
    };
    // Again when the panel grows: the equation editor loading, a line or a row added.
    const resized = new ResizeObserver(keepInView);
    resized.observe(bar);
    return () => {
      resized.disconnect();
      bar.style.maxHeight = "";
    };
  }, [panelOpen, panelFor, editor]);
  useEffect(() => restoreAnchoring, []);

  if (!editor) return null;
  const atCursor = () => {
    // Moved first, on its own: the equation commands go by the cursor from before their chain.
    if (!hadFocus.current) editor.commands.focus("end");
    return editor.chain().focus();
  };

  addImages.current = async (files, at) => {
    if (!onImage) return;
    setImageError(null);
    setUploading((n) => n + files.length);
    for (const file of files) {
      try {
        const src = await onImage(file);
        if (at === undefined) atCursor().setImage({ src }).run();
        else editor.chain().focus().insertContentAt(at, { type: "image", attrs: { src } }).run();
      } catch (e) {
        setImageError((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };

  const saveEquation = (latex: string, kind: EquationKind) => {
    if (!equation) return;
    const chain = equation.pos === null ? atCursor() : editor.chain().focus();
    if (equation.pos === null) {
      (kind === "inline" ? chain.insertInlineMath({ latex }) : chain.insertBlockMath({ latex })).run();
    } else if (kind === equation.kind) {
      (kind === "inline" ? chain.updateInlineMath({ latex, pos: equation.pos }) : chain.updateBlockMath({ latex, pos: equation.pos })).run();
    } else {
      // In the text <-> on its own line: replace the equation with the other kind.
      const pos = equation.pos;
      const node = editor.state.doc.nodeAt(pos);
      chain
        .insertContentAt({ from: pos, to: pos + (node?.nodeSize ?? 1) }, { type: kind === "inline" ? "inlineMath" : "blockMath", attrs: { latex } })
        .run();
    }
    setEquation(null);
  };
  const deleteEquation = () => {
    if (!equation || equation.pos === null) return;
    const pos = equation.pos;
    (equation.kind === "inline" ? editor.chain().focus().deleteInlineMath({ pos }) : editor.chain().focus().deleteBlockMath({ pos })).run();
    setEquation(null);
  };

  const saveTruthTable = (table: TruthTable) => {
    if (!truthTable) return;
    const content = tableContent(table);
    if (truthTable.from !== null && truthTable.to !== null) {
      editor.chain().focus().insertContentAt({ from: truthTable.from, to: truthTable.to }, content).run();
    } else {
      atCursor().insertContent(content).run();
    }
    setTruthTable(null);
  };

  return (
    <div className={fill ? "flex flex-1 flex-col gap-3" : "space-y-3"}>
      {/* Sticks to the top while the answer scrolls, so it's always in reach. */}
      <div ref={pinned} className="sticky top-0 z-10 -mx-1 flex flex-col gap-3 bg-zinc-950/95 px-1 py-1 backdrop-blur">
        <Toolbar
          editor={editor}
          onTruthTable={() => setTruthTable({ table: emptyTable(), from: null, to: null })}
          truthTableOpen={truthTable !== null}
          onEquation={() => setEquation({ latex: "", kind: "inline", pos: null })}
          equationOpen={equation !== null}
          onPicture={onImage && (() => picker.current?.click())}
        />
        {equation && (
          <EquationEditor
            key={equation.pos ?? "new"}
            initial={equation}
            isNew={equation.pos === null}
            onSave={saveEquation}
            onDelete={deleteEquation}
            onCancel={() => setEquation(null)}
          />
        )}
        {truthTable && (
          <TruthTableEditor
            initial={truthTable.table}
            isNew={truthTable.from === null}
            onCancel={() => setTruthTable(null)}
            onSave={saveTruthTable}
          />
        )}
      </div>
      {onImage && (
        <input
          ref={picker}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          hidden
          onChange={(e) => {
            void addImages.current(takeImages(e.target.files ?? undefined));
            e.target.value = "";
          }}
        />
      )}
      {(uploading > 0 || imageError) && (
        <p className={`text-xs ${imageError ? "text-rose-600" : "text-zinc-500"}`}>
          {imageError ?? `Adding ${uploading === 1 ? "the picture" : `${uploading} pictures`}…`}
        </p>
      )}
      <TableBar
        editor={editor}
        onEditTruthTable={(found) => setTruthTable(found)}
        truthTableOpen={truthTable !== null}
      />
      <div
        className={`rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 ${
          fill ? "flex flex-1 flex-col [&_.ProseMirror]:flex-1" : ""
        }`}
      >
        <EditorContent editor={editor} className={fill ? "flex flex-1 flex-col" : undefined} />
      </div>
    </div>
  );
}

// How much of the pane an open panel always leaves for the text.
const TEXT_LEFT_IN_VIEW = 112;

/** What scrolls the notes: the pane they're in, or else the page. */
function scrollParent(el: HTMLElement): HTMLElement {
  for (let parent = el.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

function Toolbar(props: {
  editor: Editor;
  onTruthTable: () => void;
  truthTableOpen: boolean;
  onEquation: () => void;
  equationOpen: boolean;
  onPicture?: () => void; // only where pictures are allowed
}) {
  const { editor, onTruthTable, truthTableOpen } = props;
  // Re-render when the selection or content changes, so buttons show what's active.
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      block: e.isActive("heading", { level: 1 }) ? "h1" : e.isActive("heading", { level: 2 }) ? "h2" : e.isActive("heading", { level: 3 }) ? "h3" : "p",
      bold: e.isActive("bold"),
      italic: e.isActive("italic"),
      strike: e.isActive("strike"),
      list: listKindAt(e), // the innermost one: bullets inside a numbered list are bullets
      canIndent: canIndentItem(e),
      canOutdent: canOutdentItem(e),
      blockquote: e.isActive("blockquote"),
      codeBlock: e.isActive("codeBlock"),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const run = (f: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => f(editor.chain().focus()).run();

  return (
    <div className="shrink-0">
      <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-1">
        <Tool label="Undo (⌘Z)" onClick={() => run((c) => c.undo())} disabled={!state.canUndo}>↶</Tool>
        <Tool label="Redo (⌘⇧Z)" onClick={() => run((c) => c.redo())} disabled={!state.canRedo}>↷</Tool>
        <Divider />
        <select
          aria-label="Text style"
          value={state.block}
          onChange={(e) => {
            const v = e.target.value;
            run((c) => (v === "p" ? c.setParagraph() : c.setHeading({ level: Number(v[1]) as 1 | 2 | 3 })));
          }}
          className="rounded-md border border-zinc-300 bg-white px-1.5 py-1 text-sm hover:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900"
        >
          <option value="p">Normal text</option>
          <option value="h1">Heading 1</option>
          <option value="h2">Heading 2</option>
          <option value="h3">Heading 3</option>
        </select>
        <Divider />
        <Tool label="Bold (⌘B)" active={state.bold} onClick={() => run((c) => c.toggleBold())}><b>B</b></Tool>
        <Tool label="Italic (⌘I)" active={state.italic} onClick={() => run((c) => c.toggleItalic())}><i>I</i></Tool>
        <Tool label="Strikethrough (⌘⇧S)" active={state.strike} onClick={() => run((c) => c.toggleStrike())}><s>S</s></Tool>
        <Divider />
        <Tool label="Bulleted list" active={state.list === "bulletList"} onClick={() => run((c) => c.command(toggleListKind("bulletList")))}>• List</Tool>
        <NumberingMenu editor={editor} />
        <Tool label="Checklist" active={state.list === "taskList"} onClick={() => run((c) => c.command(toggleListKind("taskList")))}>☑ Checklist</Tool>
        <Tool label="Move the item out a level (⇧Tab)" onClick={() => editor.commands.focus() && outdentItem(editor)} disabled={!state.canOutdent}>⇤</Tool>
        <Tool label="Move the item in a level, under the one above (Tab)" onClick={() => editor.commands.focus() && indentItem(editor)} disabled={!state.canIndent}>⇥</Tool>
        <Divider />
        <Tool label="Quote" active={state.blockquote} onClick={() => run((c) => c.toggleBlockquote())}>❝ Quote</Tool>
        <Tool label="Code" active={state.codeBlock} onClick={() => run((c) => c.toggleCodeBlock())}>{"</>"}</Tool>
        <Divider />
        <Tool label="Insert a table" onClick={() => run((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))}>⊞ Table</Tool>
        <Tool label="Build a truth table" onClick={onTruthTable} disabled={truthTableOpen}>⊞ Truth table</Tool>
        <Tool label="Insert an equation" onClick={props.onEquation} disabled={props.equationOpen}>∑ Equation</Tool>
        {props.onPicture && (
          <Tool label="Insert a screenshot or photo (or paste one with ⌘V)" onClick={props.onPicture}>
            🖼 Picture
          </Tool>
        )}
        <SymbolsMenu editor={editor} />
      </div>
    </div>
  );
}

const NUMBERING: { type: ListType; delimiter: ListDelimiter; preview: string }[] = [
  { type: "1", delimiter: ".", preview: "1. 2. 3." },
  { type: "1", delimiter: ")", preview: "1) 2) 3)" },
  { type: "a", delimiter: ".", preview: "a. b. c." },
  { type: "a", delimiter: ")", preview: "a) b) c)" },
  { type: "A", delimiter: ".", preview: "A. B. C." },
  { type: "A", delimiter: ")", preview: "A) B) C)" },
  { type: "i", delimiter: ".", preview: "i. ii. iii." },
];

/** Numbered lists in a chosen style: 1. 1) a. a) A. A) i. The button shows the current one. */
function NumberingMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const current = useEditorState({ editor, selector: ({ editor: e }) => listStyleAt(e) });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const choose = (type: ListType, delimiter: ListDelimiter) => {
    const chain = editor.chain().focus();
    (current ? chain : chain.command(toggleListKind("orderedList"))).command(setListStyle(type, delimiter)).run();
    setOpen(false);
  };
  const marker = current ? `${current.type}${current.delimiter}` : "1.";

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        title="Numbered list"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={!!current}
        onMouseDown={(e) => e.preventDefault()} // keep the selection in the text
        onClick={() => setOpen(!open)}
        className={`rounded-md px-2 py-1 text-sm ${current ? "bg-white text-zinc-900" : "text-zinc-300 hover:bg-zinc-800"}`}
      >
        {marker} List <span className="text-xs opacity-60">▾</span>
      </button>
      {open && (
        <div role="menu" aria-label="Numbering" className="absolute top-full left-0 z-20 mt-1 w-40 rounded-lg border border-zinc-700 bg-zinc-900 p-1 shadow-xl">
          {NUMBERING.map((n) => {
            const active = current?.type === n.type && current.delimiter === n.delimiter;
            return (
              <button
                key={n.preview}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(n.type, n.delimiter)}
                className={`block w-full rounded-md px-2.5 py-1 text-left text-sm tracking-wide ${active ? "bg-zinc-100 text-zinc-950" : "text-zinc-200 hover:bg-zinc-800"}`}
              >
                {n.preview}
              </button>
            );
          })}
          {current && (
            <button
              type="button"
              role="menuitem"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                editor.chain().focus().toggleOrderedList().run();
                setOpen(false);
              }}
              className="mt-1 block w-full rounded-md border-t border-zinc-800 px-2.5 pt-1.5 pb-1 text-left text-xs text-zinc-400 hover:text-white"
            >
              Remove numbering
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const SYMBOLS_MENU_WIDTH = 256; // w-64

/** ¬ ∧ ∨ ⇒ … typed straight into the text, from a small menu (stays open for several). */
function SymbolsMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  // Opens leftwards from the button, unless the button has wrapped to the start of a toolbar
  // row: then the menu would stick out of the pane, so it opens rightwards.
  const [side, setSide] = useState<"left-0" | "right-0">("right-0");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const toggle = () => {
    const toolbar = box.current?.closest("[role=toolbar]");
    if (!open && box.current && toolbar) {
      const room = box.current.getBoundingClientRect().right - toolbar.getBoundingClientRect().left;
      setSide(room < SYMBOLS_MENU_WIDTH ? "left-0" : "right-0");
    }
    setOpen(!open);
  };
  return (
    <div ref={box} className="relative">
      <Tool label="Insert a symbol: ¬ ∧ ∨ ⇒ ∀ ∃ ∈ …" active={open} onClick={toggle}>
        ¬∧ Symbols ▾
      </Tool>
      {open && (
        <div className={`absolute top-full ${side} z-20 mt-1 grid w-64 grid-cols-7 gap-0.5 rounded-lg border border-zinc-700 bg-zinc-900 p-1.5 shadow-xl`} aria-label="Symbols">
          {SYMBOLS.map((s) => (
            <button
              key={s}
              type="button"
              title={`Insert ${s}`}
              onMouseDown={(e) => e.preventDefault()} // keep the cursor where it is
              onClick={() => editor.chain().focus().insertContent(s).run()}
              className="h-8 rounded text-sm text-zinc-200 hover:bg-zinc-800"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Shown while the cursor is in a table: rows and columns, and "Edit as truth table". */
function TableBar(props: {
  editor: Editor;
  onEditTruthTable: (found: { table: TruthTable; from: number; to: number }) => void;
  truthTableOpen: boolean;
}) {
  const { editor } = props;
  const found = useEditorState({ editor, selector: ({ editor: e }) => (e.isActive("table") ? currentTable(e) : null) });
  if (!found) return null;
  const run = (f: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => f(editor.chain().focus()).run();
  const truth = fromCells(found.cells[0] ?? [], found.cells.slice(1));
  return (
    <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-100 px-2 py-1 text-sm dark:bg-zinc-900">
      <span className="mr-1 text-xs text-zinc-500">Table:</span>
      <Tool label="Add a row above" onClick={() => run((c) => c.addRowBefore())}>+ row above</Tool>
      <Tool label="Add a row below" onClick={() => run((c) => c.addRowAfter())}>+ row below</Tool>
      <Tool label="Add a column to the left" onClick={() => run((c) => c.addColumnBefore())}>+ column left</Tool>
      <Tool label="Add a column to the right" onClick={() => run((c) => c.addColumnAfter())}>+ column right</Tool>
      <Tool label="Delete this row" onClick={() => run((c) => c.deleteRow())}>− row</Tool>
      <Tool label="Delete this column" onClick={() => run((c) => c.deleteColumn())}>− column</Tool>
      <Tool label="Delete the table" onClick={() => run((c) => c.deleteTable())}>Delete table</Tool>
      {truth && (
        <Tool
          label="Edit this table in the truth table editor"
          disabled={props.truthTableOpen}
          onClick={() => props.onEditTruthTable({ table: truth, from: found.from, to: found.to })}
        >
          Edit as truth table
        </Tool>
      )}
    </div>
  );
}

/** The table around the cursor: where it is, and its cells' text (first row = headings). */
function currentTable(editor: Editor): { from: number; to: number; cells: string[][] } | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "table") {
      const cells: string[][] = [];
      node.forEach((row) => {
        const texts: string[] = [];
        row.forEach((cell) => texts.push(cell.textContent));
        cells.push(texts);
      });
      const from = $from.before(depth);
      return { from, to: from + node.nodeSize, cells };
    }
  }
  return null;
}

/** A truth table as editor content: a heading row, then the rows. */
function tableContent(table: TruthTable): JSONContent {
  const paragraph = (text: string): JSONContent => (text ? { type: "paragraph", content: [{ type: "text", text }] } : { type: "paragraph" });
  return {
    type: "table",
    content: [
      { type: "tableRow", content: table.headers.map((h) => ({ type: "tableHeader", content: [paragraph(h)] })) },
      ...table.rows.map((row) => ({ type: "tableRow", content: row.map((c) => ({ type: "tableCell", content: [paragraph(c)] })) })),
    ],
  };
}

function Tool(props: { label: string; onClick: () => void; active?: boolean; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={props.label}
      aria-label={props.label}
      aria-pressed={props.active}
      disabled={props.disabled}
      onMouseDown={(e) => e.preventDefault()} // keep the selection in the text
      onClick={props.onClick}
      className={`rounded-md px-2 py-1 text-sm disabled:opacity-35 ${
        props.active
          ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
          : "text-zinc-700 hover:bg-zinc-200 dark:text-zinc-300 dark:hover:bg-zinc-800"
      }`}
    >
      {props.children}
    </button>
  );
}

const Divider = () => <span aria-hidden className="mx-0.5 h-5 w-px bg-zinc-300 dark:bg-zinc-700" />;
