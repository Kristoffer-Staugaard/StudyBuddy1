// The notes editor's building blocks (TipTap), shared by the editor and its tests. Notes are
// edited like a document but stored as Markdown, so the preview, the tutor (Claude reads the
// notes) and older notes keep working. Only formatting Markdown can hold is offered: no
// underline, colours or fonts.

import { InputRule, type Editor } from "@tiptap/core";
import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { OrderedList, TaskItem, TaskList } from "@tiptap/extension-list";
import { BlockMath, InlineMath } from "@tiptap/extension-mathematics";
import { Markdown } from "@tiptap/markdown";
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
              for (let depth = $from.depth; depth > 0; depth--) if ($from.node(depth).type.name === "listItem") return null;
              chain().deleteRange(range).toggleOrderedList().command(setListStyle(type, delimiter)).run();
            },
          }),
      ),
    ];
  },
});

/** A command that gives the numbered list around the cursor this style (the innermost one). */
export function setListStyle(type: ListType, delimiter: ListDelimiter) {
  return ({ tr }: { tr: import("@tiptap/pm/state").Transaction }) => {
    const $from = tr.selection.$from;
    for (let depth = $from.depth; depth > 0; depth--) {
      const node = $from.node(depth);
      if (node.type.name === "orderedList") {
        tr.setNodeMarkup($from.before(depth), undefined, { ...node.attrs, type: type === "1" ? null : type, delimiter });
        return true;
      }
    }
    return false;
  };
}

/** The style of the numbered list around the cursor, or null outside one. */
export function listStyleAt(editor: Editor): { type: ListType; delimiter: ListDelimiter } | null {
  const $from = editor.state.selection.$from;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (node.type.name === "orderedList") return { type: (node.attrs.type as ListType | null) ?? "1", delimiter: node.attrs.delimiter === ")" ? ")" : "." };
  }
  return null;
}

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
