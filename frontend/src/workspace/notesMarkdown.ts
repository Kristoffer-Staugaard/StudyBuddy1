// The notes editor's building blocks (TipTap), shared by the editor and its tests. Notes are
// edited like a document but stored as Markdown, so the preview, the tutor (Claude reads the
// notes) and older notes keep working. Only formatting Markdown can hold is offered: no
// underline, colours or fonts.

import { Extension, InputRule, type Editor } from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import { Markdown } from "@tiptap/markdown";
import { GapCursor } from "@tiptap/pm/gapcursor";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { Selection, TextSelection, type NodeSelection, type Transaction } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import { createLowlight } from "lowlight";

// Code blocks are coloured like in an editor. Only the courses' languages are loaded (each one
// adds to the download); a block without a language (the </> button) is coloured as whichever of
// them it looks like. Stored as ```python … ``` fences.
const lowlight = createLowlight({ python, r });

// Equations are stored as $…$ (in a line) and $$…$$ (on their own line), which the tutor reads
// as LaTeX. They're built in the equation editor, never typed as LaTeX, so typing "$" in text
// stays a dollar sign (no input rules), and reading notes back follows pandoc's rule: no space
// just inside the dollars and no digit right after ("it costs $5 and $6" is text).
const NotesInlineMath = InlineMath.extend({
  addInputRules() {
    return [];
  },
  markdownTokenizer: {
    name: "inlineMath",
    level: "inline",
    start: (src: string) => src.indexOf("$"),
    tokenize: (src: string) => {
      const match = src.match(/^\$((?:\\.|[^$\\\n])+?)\$/);
      if (!match) return undefined;
      const latex = match[1];
      const after = src[match[0].length] ?? "";
      if (/^\s|\s$/.test(latex) || /[\d$]/.test(after)) return undefined;
      return { type: "inlineMath", raw: match[0], latex };
    },
  },
});

const NotesBlockMath = BlockMath.extend({
  addInputRules() {
    return [];
  },
});

// Numbered lists in any of the usual styles: 1. 1) a. a) A. A) i. Stored as those markers in the
// Markdown ("a) first", "b) second"), which reads naturally for the tutor too. TipTap reads letters
// and roman numerals but forgets whether the marker ended in "." or ")"; `delimiter` keeps that.
export type ListType = "1" | "a" | "A" | "i";
export type ListDelimiter = "." | ")";

const NotesOrderedList = OrderedList.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      delimiter: {
        default: ".",
        parseHTML: (element: HTMLElement) => (element.getAttribute("data-delimiter") === ")" ? ")" : "."),
        // Also the style as data-style ("a)", "A.", …) for the list's look: CSS can't tell
        // type="a" from type="A" in Chrome (no case-sensitive attribute selectors there).
        renderHTML: (attrs: { delimiter?: string; type?: string | null }) => ({
          ...(attrs.delimiter === ")" ? { "data-delimiter": ")" } : {}),
          "data-style": `${attrs.type ?? "1"}${attrs.delimiter === ")" ? ")" : "."}`,
        }),
      },
    };
  },
  parseMarkdown(token, helpers) {
    const node = OrderedList.config.parseMarkdown!.call(this, token, helpers) as { attrs?: Record<string, unknown> };
    // The list's own text starts with its first marker (nested lists too): "a) …"
    if (token.raw?.match(/^\s*[0-9a-zA-Z]+([.)])/)?.[1] === ")") node.attrs = { ...node.attrs, delimiter: ")" };
    return node as never;
  },
  renderMarkdown(node, h, ctx) {
    const out = OrderedList.config.renderMarkdown!.call(this, node, h, ctx) as string;
    if (node.attrs?.delimiter !== ")") return out;
    // The items are rendered as "a. …" (the list item doesn't know the delimiter): at the start of
    // a line only the items' own markers sit there; their content is indented below them.
    return out.replace(/^([0-9a-zA-Z]+)\. /gm, "$1) ");
  },
  addInputRules() {
    // "1. " is TipTap's own; also "1) ", "a. ", "a) ", "A. ", "A) " at the start of a line.
    const rules = this.parent?.() ?? [];
    const styles: { find: RegExp; type: ListType; delimiter: ListDelimiter }[] = [
      { find: /^1\)\s$/, type: "1", delimiter: ")" },
      { find: /^a\.\s$/, type: "a", delimiter: "." },
      { find: /^a\)\s$/, type: "a", delimiter: ")" },
      { find: /^A\.\s$/, type: "A", delimiter: "." },
      { find: /^A\)\s$/, type: "A", delimiter: ")" },
    ];
    return [
      ...rules,
      ...styles.map(
        ({ find, type, delimiter }) =>
          new InputRule({
            find,
            handler: ({ state, range, chain }) => {
              // Only in a plain paragraph (find starts with ^: the marker is all that's typed in it).
              const $from = state.doc.resolve(range.from);
              if (innermostList($from)) return null; // in a list, the marker nests one instead (NestedLists)
              chain().deleteRange(range).toggleOrderedList().command(setListStyle(type, delimiter)).run();
            },
          }),
      ),
    ];
  },
});

// Lists inside lists, of any kind in any other: a lettered list under a numbered item, bullets
// under a checklist item, … Stored as indented Markdown. Everything here goes by the innermost
// list around the cursor, so the toolbar shows and changes the list you're in, not the one it
// sits in.
export type ListKind = "bulletList" | "orderedList" | "taskList";
const LIST_KINDS: string[] = ["bulletList", "orderedList", "taskList"];
const itemOf = (kind: ListKind) => (kind === "taskList" ? "taskItem" : "listItem");

function innermostList($from: ResolvedPos): { node: PMNode; depth: number; pos: number } | null {
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (LIST_KINDS.includes(node.type.name)) return { node, depth, pos: $from.before(depth) };
  }
  return null;
}

/** The kind of list the cursor is in (the innermost one), or null outside lists. */
export function listKindAt(editor: Editor): ListKind | null {
  return (innermostList(editor.state.selection.$from)?.node.type.name as ListKind | undefined) ?? null;
}

/** An item as an item of another kind of list (a checklist item starts unticked). */
function itemAs(item: PMNode, kind: ListKind): PMNode {
  const type = item.type.schema.nodes[itemOf(kind)];
  return item.type === type ? item : type.create(null, item.content);
}

/** A command for the list buttons: in a list of another kind, make that list (only it, not the
 * lists around or inside it) this kind; otherwise start a list, or end the one you're in. */
export function toggleListKind(kind: ListKind) {
  return ({ tr, dispatch, commands }: { tr: Transaction; dispatch?: unknown; commands: Editor["commands"] }) => {
    const list = innermostList(tr.selection.$from);
    if (!list || list.node.type.name === kind) {
      return kind === "bulletList" ? commands.toggleBulletList() : kind === "orderedList" ? commands.toggleOrderedList() : commands.toggleTaskList();
    }
    if (dispatch) {
      const items: PMNode[] = [];
      list.node.forEach((item) => items.push(itemAs(item, kind)));
      const { anchor, head } = tr.selection;
      tr.replaceWith(list.pos, list.pos + list.node.nodeSize, list.node.type.schema.nodes[kind].create(null, items));
      tr.setSelection(TextSelection.create(tr.doc, anchor, head)); // same size, so the same place
    }
    return true;
  };
}

/** A command that gives the numbered list the cursor is in this style. */
export function setListStyle(type: ListType, delimiter: ListDelimiter) {
  return ({ tr }: { tr: Transaction }) => {
    const list = innermostList(tr.selection.$from);
    if (list?.node.type.name !== "orderedList") return false;
    tr.setNodeMarkup(list.pos, undefined, { ...list.node.attrs, type: type === "1" ? null : type, delimiter });
    return true;
  };
}

/** The style of the numbered list the cursor is in, or null when it isn't in one. */
export function listStyleAt(editor: Editor): { type: ListType; delimiter: ListDelimiter } | null {
  const list = innermostList(editor.state.selection.$from);
  if (list?.node.type.name !== "orderedList") return null;
  return { type: (list.node.attrs.type as ListType | null) ?? "1", delimiter: list.node.attrs.delimiter === ")" ? ")" : "." };
}

/** Move the item at the cursor (with what's below it) into a list of `kind` under the item above
 * it, after deleting `range` (the marker just typed). False when there's no item above. */
function nestItem(tr: Transaction, range: { from: number; to: number }, kind: ListKind, attrs: Record<string, unknown> | null): boolean {
  const $from = tr.doc.resolve(range.from);
  const list = innermostList($from);
  // Only at the very start of an item, which has an item above it to go under.
  if (!list || $from.depth !== list.depth + 2 || $from.index(list.depth + 1) !== 0 || $from.index(list.depth) === 0) return false;
  tr.delete(range.from, range.to);
  const $at = tr.doc.resolve(range.from);
  const item = $at.node(list.depth + 1);
  const itemPos = $at.before(list.depth + 1);
  const above = $at.node(list.depth).child($at.index(list.depth) - 1);
  const schema = tr.doc.type.schema;
  const nested = schema.nodes[kind].create(attrs, itemAs(item, kind));
  // Joins a list of the same kind and style already ending the item above.
  const joins = above.lastChild?.hasMarkup(nested.type, nested.attrs) ?? false;
  tr.delete(itemPos, itemPos + item.nodeSize);
  const at = itemPos - (joins ? 2 : 1); // the end of that list, or of the item above
  tr.insert(at, joins ? nested.firstChild! : nested);
  tr.setSelection(Selection.near(tr.doc.resolve(at + 1), 1));
  return true;
}

/** Moving an item out of a list that sits in another kind of item (a checkbox under a bullet, a
 * bullet under a checkbox): it becomes the next item of the list around, taking the items below
 * it along. (The editor's own way out leaves it as loose text inside the item above.) False when
 * the cursor isn't in such an item. */
function outdentAcrossKinds(editor: Editor): boolean {
  const { $from, anchor, head } = editor.state.selection;
  const list = innermostList($from);
  if (!list || list.depth < 2) return false;
  const item = $from.node(list.depth + 1);
  const around = $from.node(list.depth - 1); // the item this list sits in
  const isItem = (node: PMNode) => node.type.name === "listItem" || node.type.name === "taskItem";
  if (!isItem(item) || !isItem(around) || around.type === item.type) return false;

  const index = $from.index(list.depth);
  const below: PMNode[] = [];
  list.node.forEach((sibling, _offset, i) => {
    if (i > index) below.push(sibling);
  });
  const moved = around.type.create(null, below.length ? item.content.addToEnd(list.node.type.create(list.node.attrs, below)) : item.content);
  const itemPos = $from.before(list.depth + 1);
  const tr = editor.state.tr;
  // Take the item and those below it out (the whole list, if it was the first), and put it
  // after the item it was in.
  if (index === 0) tr.delete(list.pos, list.pos + list.node.nodeSize);
  else tr.delete(itemPos, list.pos + list.node.nodeSize - 1);
  const at = tr.mapping.map($from.after(list.depth - 1));
  tr.insert(at, moved);
  tr.setSelection(TextSelection.create(tr.doc, at + anchor - itemPos, at + head - itemPos));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

const NestedLists = Extension.create({
  name: "nestedLists",
  priority: 200, // its keys before the list items' own
  addInputRules() {
    // A list marker typed at the start of an item: "- ", "1. ", "a) ", "[ ] ", …
    const markers: { find: RegExp; kind: ListKind; attrs?: (match: string[]) => Record<string, unknown> }[] = [
      { find: /^[-+*]\s$/, kind: "bulletList" },
      { find: /^\[[ x]?\]\s$/, kind: "taskList" },
      {
        find: /^(1|a|A|i)([.)])\s$/,
        kind: "orderedList",
        attrs: (match) => ({ type: match[1] === "1" ? null : match[1], delimiter: match[2] }),
      },
    ];
    return markers.map(
      ({ find, kind, attrs }) =>
        new InputRule({
          find,
          handler: ({ state, range, match }) => (nestItem(state.tr, range, kind, attrs?.(match) ?? null) ? undefined : null),
        }),
    );
  },
  addKeyboardShortcuts() {
    return {
      // Tab indents an item. Where it can't (the first item), it still stays in the text instead
      // of jumping to the next button on the page.
      Tab: () => {
        if (!innermostList(this.editor.state.selection.$from)) return false;
        indentItem(this.editor);
        return true;
      },
      "Shift-Tab": () => outdentAcrossKinds(this.editor),
      ArrowDown: () => leaveTableAtItemEnd(this.editor, "down"),
      ArrowRight: () => leaveTableAtItemEnd(this.editor, "right"),
      // Enter in an empty item ends the list it's in.
      Enter: () => {
        if (nextItemAfterBlock(this.editor)) return true;
        const { $from, empty } = this.editor.state.selection;
        const list = innermostList($from);
        const emptyItem = !!list && empty && $from.depth === list.depth + 2 && $from.node(list.depth + 1).content.size === 2;
        return emptyItem && outdentAcrossKinds(this.editor);
      },
    };
  },
});

const ITEM_KINDS = ["listItem", "taskItem"];
/** Blocks that aren't text, so there's no line after them for Enter to split. */
const isSolidBlock = (node: PMNode | null | undefined) => !!node && ["blockMath", "table"].includes(node.type.name);

/** Enter on (or right after) an equation or table that ends an item starts the next item. There's
 * no text after it for Enter to split, so it would otherwise do nothing. */
function nextItemAfterBlock(editor: Editor): boolean {
  const { state } = editor;
  const { selection } = state;
  // Not `instanceof NodeSelection`: the dev server can load two copies of that class.
  const selected = isSolidBlock((selection as NodeSelection).node);
  const $after = state.doc.resolve(selected ? selection.to : selection.from);
  const item = $after.parent;
  if (!(selected || selection.empty) || !isSolidBlock($after.nodeBefore)) return false;
  if (!ITEM_KINDS.includes(item.type.name) || $after.index() !== item.childCount) return false;
  const next = item.type.createAndFill();
  if (!next) return false;
  const pos = $after.after();
  const tr = state.tr.insert(pos, next);
  editor.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView());
  return true;
}

/** ↓ in the last row (or → at the end of the last cell) of a table that ends an item puts the
 * cursor just below the table, where Enter starts the next item. */
function leaveTableAtItemEnd(editor: Editor, dir: "down" | "right"): boolean {
  const { $head, empty } = editor.state.selection;
  if (!empty) return false;
  let depth = $head.depth;
  while (depth > 0 && $head.node(depth).type.name !== "table") depth--;
  if (depth < 2 || !ITEM_KINDS.includes($head.node(depth - 1).type.name)) return false;
  const item = $head.node(depth - 1);
  if ($head.index(depth - 1) !== item.childCount - 1) return false; // something follows the table
  const lastRow = $head.index(depth) === $head.node(depth).childCount - 1;
  const lastCell = $head.index(depth + 1) === $head.node(depth + 1).childCount - 1;
  const lastLine = $head.index(depth + 2) === $head.node(depth + 2).childCount - 1;
  if (!lastRow || !lastLine) return false;
  if (dir === "right" ? !lastCell || $head.parentOffset !== $head.parent.content.size : !editor.view.endOfTextblock("down")) return false;
  const tr = editor.state.tr.setSelection(new GapCursor(editor.state.doc.resolve($head.after(depth))));
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

/** Move the item at the cursor a level in (under the item above it) or out. */
export const indentItem = (editor: Editor) => editor.commands.sinkListItem("listItem") || editor.commands.sinkListItem("taskItem");
export const outdentItem = (editor: Editor) =>
  outdentAcrossKinds(editor) || editor.commands.liftListItem("listItem") || editor.commands.liftListItem("taskItem");
export const canIndentItem = (editor: Editor) => editor.can().sinkListItem("listItem") || editor.can().sinkListItem("taskItem");
export const canOutdentItem = (editor: Editor) => editor.can().liftListItem("listItem") || editor.can().liftListItem("taskItem");

export type EquationKind = "inline" | "block";

export interface NotesOptions {
  /** Clicking an equation (to edit it): its kind, LaTeX and position in the document. */
  onEquationClick?: (kind: EquationKind, latex: string, pos: number) => void;
  /** Allow pictures (screenshots in a problem's text), stored as ![](url). Notes keep photos
   * in their own tab instead. */
  images?: boolean;
}

export function notesExtensions(options: NotesOptions = {}) {
  const click = options.onEquationClick;
  return [
    StarterKit.configure({
      underline: false, // Markdown can't store it
      codeBlock: false, // the coloured one below
      link: { openOnClick: false, autolink: true },
      heading: { levels: [1, 2, 3, 4] },
      orderedList: false, // the one below, with list styles
    }),
    NotesOrderedList,
    NestedLists,
    CodeBlockLowlight.configure({ lowlight }),
    ...(options.images ? [Image] : []),
    TableKit.configure({ table: { resizable: false } }),
    TaskList,
    TaskItem.configure({ nested: true }),
    NotesInlineMath.configure({ onClick: click && ((node, pos) => click("inline", node.attrs.latex, pos)) }),
    NotesBlockMath.configure({ onClick: click && ((node, pos) => click("block", node.attrs.latex, pos)) }),
    Markdown,
  ];
}

/** The editor's content as Markdown, as saved. */
export function notesMarkdown(editor: Editor): string {
  return tidyMarkdown(editor.getMarkdown());
}

/** The Markdown writer turns every < > & in text into &lt; &gt; &amp;. That would fill the notes
 * (which the tutor reads as they are) with codes, so put the characters back wherever that can't
 * change the meaning: not "<" that would start an HTML tag, not ">" first on a line (a quote), not
 * "&" that would form an entity, and never inside code. Also drop runs of blank lines. */
export function tidyMarkdown(markdown: string): string {
  const pieces = splitCode(markdown).map(([text, isCode]) => (isCode ? text : tidyText(text)));
  return pieces.join("").trim() + "\n";
}

// What Markdown would read as HTML or a link if "<" were written as is (">" is still &gt; here):
// a tag like <b>, </b>, <a href="x">; a <https://…> link; or <!--, <?, <!DOCTYPE.
const TAG_AHEAD =
  /^(?:\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=&]+|'[^']*'|"[^"]*"))?)*\s*\/?&gt;|[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s&]*&gt;|[!?])/;

function tidyText(text: string): string {
  return text
    .replace(/&lt;/g, (match, offset: number, whole: string) => (TAG_AHEAD.test(whole.slice(offset + 4)) ? match : "<"))
    .replace(/&amp;(?!#?\w+;)/g, "&")
    .split("\n")
    .map((line) => {
      // Quote and list markers first, then the line's content: a ">" opening it stays escaped.
      const [, prefix, content] = line.match(/^((?:\s*(?:>|[-*+]|\d+[.)])\s+)*\s*)(.*)$/)!;
      const first = content.startsWith("&gt;") ? "&gt;" : "";
      return prefix + first + content.slice(first.length).replace(/&gt;/g, ">");
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

/** Markdown split into [text, isCode] pieces: ``` fenced blocks, `inline code` and equations
 * ($$…$$, $…$) are left exactly as written. */
function splitCode(markdown: string): [string, boolean][] {
  const pieces: [string, boolean][] = [];
  const code = /(^```[^\n]*\n[\s\S]*?^```[ \t]*$)|(`+)[^`\n]*?\2|^\$\$\n[\s\S]*?\n\$\$$|\$(?:\\.|[^$\\\n])+?\$/gm;
  let last = 0;
  for (const m of markdown.matchAll(code)) {
    pieces.push([markdown.slice(last, m.index), false], [m[0], true]);
    last = m.index + m[0].length;
  }
  pieces.push([markdown.slice(last), false]);
  return pieces;
}
