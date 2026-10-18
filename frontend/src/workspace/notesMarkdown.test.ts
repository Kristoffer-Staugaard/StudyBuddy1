// @vitest-environment jsdom
import { Editor } from "@tiptap/core";
import { describe, expect, test } from "vitest";

import { indentItem, listKindAt, notesExtensions, notesMarkdown, outdentItem, setListStyle, tidyMarkdown, toggleListKind } from "./notesMarkdown";

/** Open Markdown in the editor and save it again, as happens when you edit a note. */
function roundTrip(markdown: string, options: Parameters<typeof notesExtensions>[0] = {}): string {
  const editor = new Editor({ extensions: notesExtensions(options), content: markdown, contentType: "markdown" });
  const out = notesMarkdown(editor);
  editor.destroy();
  return out;
}

/** What the editor shows for some Markdown (to compare meaning, not spelling). */
function shown(markdown: string) {
  const editor = new Editor({ extensions: notesExtensions(), content: markdown, contentType: "markdown" });
  const json = editor.getJSON();
  editor.destroy();
  return json;
}

describe("tidyMarkdown", () => {
  test("puts < > & back in ordinary text", () => {
    expect(tidyMarkdown("∀x (x &gt; 0 ∧ y &lt; 0) &amp; more\n")).toBe("∀x (x > 0 ∧ y < 0) & more\n");
    expect(tidyMarkdown("n&lt;m, m&gt;n\n")).toBe("n<m, m>n\n");
    // "<m and m>" has the shape of an HTML tag, which Markdown would swallow: keep that "<" escaped.
    expect(tidyMarkdown("n&lt;m and m&gt;n\n")).toBe("n&lt;m and m>n\n");
  });

  test("keeps escapes that matter", () => {
    expect(tidyMarkdown("&gt; not a quote\n")).toBe("&gt; not a quote\n");
    expect(tidyMarkdown("> quoted &gt; text\n")).toBe("> quoted > text\n");
    expect(tidyMarkdown("> &gt; still not a nested quote\n")).toBe("> &gt; still not a nested quote\n");
    expect(tidyMarkdown("- &gt; in a list\n")).toBe("- &gt; in a list\n");
    expect(tidyMarkdown("&lt;b&gt;not bold&lt;/b&gt;\n")).toBe("&lt;b>not bold&lt;/b>\n"); // "<" escaped is enough
    expect(tidyMarkdown("AT&amp;T &amp;amp;\n")).toBe("AT&T &amp;amp;\n");
  });

  test("leaves code alone", () => {
    const md = "```python\nif a &lt; b:\n    pass\n```\n\nuse `x &gt; 1` here\n";
    expect(tidyMarkdown(md)).toBe(md);
  });

  test("collapses runs of blank lines", () => {
    expect(tidyMarkdown("a\n\n\n\nb\n")).toBe("a\n\nb\n");
  });
});

describe("notes survive the editor", () => {
  // The formats in the notes so far: imported answers (bold labels, hard line breaks, quotes,
  // headings, truth tables, R code) and the truth table editor's tables.
  const samples = [
    "**(a)** ∃x (x² = 2) — true or false?  \n**Verdict:** T  \n**Example:** √2\n\n> **Note:** (a) Use the exact witness √2.  \n> (b) Add the reason: x² ≥ 0.\n",
    "#### Extra parts (not on the sheet)\n\n**(e)** Express with quantifiers: There is somebody whom Lydia does not love.  \n∃x ¬L(Lydia, x)\n",
    "| p | q | p ∨ q |\n| --- | --- | --- |\n| T | T | T |\n| F | F | F |\n",
    "_From `Selection_1.R`_\n\n```r\nquadrant <- function(x, y) {\n  if (x > 0 && y > 0) print(\"Quadrant 1\")\n}\n```\n",
    "∀x ∀y ((x < 0 ∧ y < 0) ⇒ x + y < 0)  \n¬∀x ∃y (x - y > 0)\n",
    "1. first\n2. second\n\n- [ ] to do\n- [x] done\n",
    "So $\\forall n \\exists m (n^2 < m)$ holds, with $m = n^2 + 1$.\n",
    "The matrix\n\n$$\n\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}\n$$\n\nhas determinant $-2$.\n",
  ];

  test.each(samples)("same meaning after saving: %#", (md) => {
    const saved = roundTrip(md);
    expect(shown(saved)).toEqual(shown(md));
    expect(saved).not.toMatch(/&(lt|gt|amp);/); // no codes in what the tutor reads
  });

  test("saving twice changes nothing more", () => {
    for (const md of samples) expect(roundTrip(roundTrip(md))).toBe(roundTrip(md));
  });
});

describe("equations", () => {
  const first = (md: string) => shown(md).content?.[0]?.content?.map((n) => n.type);

  test("$…$ is an equation, kept exactly as written", () => {
    expect(first("Then $x^2 < y$ follows.\n")).toEqual(["text", "inlineMath", "text"]);
    expect(roundTrip("Then $x^2 < y$ follows.\n")).toBe("Then $x^2 < y$ follows.\n");
  });

  test("dollar amounts stay text", () => {
    expect(first("It costs $5 and $6.\n")).toEqual(["text"]);
    expect(first("Between $ 1 and 2 $ there's space.\n")).toEqual(["text"]);
    expect(roundTrip("It costs $5 and $6.\n")).toBe("It costs $5 and $6.\n");
  });

  test("$$…$$ on its own lines is a display equation", () => {
    const md = "$$\n\\sum_{i=0}^{n} 3^i = \\frac{3^{n+1}-1}{2}\n$$\n";
    expect(shown(md).content?.[0]?.type).toBe("blockMath");
    expect(roundTrip(md)).toBe(md);
  });

  test("typing dollars in the editor doesn't make an equation", () => {
    const editor = new Editor({ extensions: notesExtensions(), content: "" });
    // Key by key, the way typing reaches the editor (this is where input rules fire).
    for (const ch of "costs $5, and $$x$$ ") { // "$$x$$" is what the original input rule converts
      const { from, to } = editor.state.selection;
      const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, ch, () => editor.state.tr));
      if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
    }
    expect(editor.getJSON().content?.[0]?.content?.map((n) => n.type)).toEqual(["text"]);
    editor.destroy();
  });
});

describe("code and pictures in a problem", () => {
  test("code blocks keep their language and indentation", () => {
    const md = "Finish it:\n\n```python\ndef f(n):\n    if n < 2:\n        return n\n    return f(n - 1) + f(n - 2)\n```\n\n```r\nx <- c(1, 2, 3)\nmean(x)\n```\n";
    expect(roundTrip(md)).toBe(md);
  });

  test("code is coloured", () => {
    const editor = new Editor({ extensions: notesExtensions(), content: "```python\ndef f(n):\n    return n\n```\n", contentType: "markdown" });
    expect(editor.view.dom.querySelector("pre .hljs-keyword")?.textContent).toBe("def");
    editor.destroy();
  });

  test("a pasted screenshot is kept as a picture", () => {
    const md = "Question 3 from the test:\n\n![](/api/problem-images/12)\n\nWhat is $x$?\n";
    expect(roundTrip(md, { images: true })).toBe(md);
  });
});

describe("problems written by the tutor", () => {
  // What backend/studybuddy/practice.editor_markdown makes of "Show \\(n^2+n\\) is even, then $$\\sum k$$ for $n=5$."
  const fromTutor = "Show $n^2+n$ is even, then\n\n$$\n\\sum k\n$$\n\nfor $n=5$.\n";

  test("their equations open as equations", () => {
    const types: string[] = [];
    const walk = (node: { type?: string; content?: unknown[] }) => {
      if (node.type) types.push(node.type);
      (node.content as { type?: string }[] | undefined)?.forEach(walk);
    };
    walk(shown(fromTutor));
    expect(types.filter((t) => t.endsWith("Math"))).toEqual(["inlineMath", "blockMath", "inlineMath"]);
  });

  test("and save back unchanged", () => {
    expect(roundTrip(fromTutor)).toBe(fromTutor);
  });
});

describe("numbered list styles", () => {
  test.each([
    "1. first\n2. second\n",
    "1) first\n2) second\n",
    "a. first\nb. second\n",
    "a) first\nb) second\n",
    "A) first\nB) second\n",
    "i. first\nii. second\n",
  ])("keeps %j", (markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  test("a lettered list inside a numbered one", () => {
    const markdown = "1. Prove it\n   a) base case\n   b) induction step\n2. Next\n";
    expect(roundTrip(markdown)).toBe(markdown);
  });
});

describe("typing a list marker", () => {
  /** Type `text` and then a space at the start of an empty note, as keystrokes would. */
  function typed(text: string) {
    const editor = new Editor({ extensions: notesExtensions(), content: "<p></p>" });
    for (const ch of `${text} `) {
      const at = editor.state.selection.from;
      const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, at, at, ch, () => editor.state.tr.insertText(ch, at)));
      if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, at));
    }
    const first = editor.getJSON().content?.[0];
    editor.destroy();
    return first;
  }

  test.each([
    ["1.", { start: 1 }],
    ["1)", { type: null, delimiter: ")" }],
    ["a.", { type: "a", delimiter: "." }],
    ["a)", { type: "a", delimiter: ")" }],
    ["A)", { type: "A", delimiter: ")" }],
  ])("%s starts that kind of list", (marker, attrs) => {
    const first = typed(marker);
    expect(first?.type).toBe("orderedList");
    expect(first?.attrs).toMatchObject(attrs);
  });

  test("other text stays text", () => {
    expect(typed("ab)")?.type).toBe("paragraph");
  });
});

describe("lists inside lists", () => {
  /** A note with the cursor at its end. */
  function open(markdown: string) {
    const editor = new Editor({ extensions: notesExtensions(), content: markdown, contentType: "markdown" });
    editor.commands.focus("end");
    return editor;
  }
  function press(editor: Editor, key: string, shiftKey = false) {
    const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
    return editor.view.someProp("handleKeyDown", (f) => f(editor.view, event)) ?? false;
  }
  function type(editor: Editor, text: string) {
    for (const ch of text) {
      const { from, to } = editor.state.selection;
      const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)));
      if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
    }
  }
  /** Start a new item below `markdown` and type `text` in it. */
  function typedInNewItem(markdown: string, text: string) {
    const editor = open(markdown);
    press(editor, "Enter");
    type(editor, text);
    const out = notesMarkdown(editor);
    editor.destroy();
    return out;
  }

  test.each([
    "- a\n  1. b\n     - [ ] c\n- d\n",
    "1. a\n   - b\n   - c\n2. d\n",
    "- [ ] a\n  - b\n    a) c\n- [x] d\n",
  ])("keeps %j", (markdown) => {
    expect(roundTrip(markdown)).toBe(markdown);
  });

  test.each([
    ["1. first\n", "- x", "1. first\n   - x\n"],
    ["1. first\n", "a) x", "1. first\n   a) x\n"],
    ["- first\n", "1. x", "- first\n  1. x\n"],
    ["- first\n", "[ ] x", "- first\n  - [ ] x\n"],
    ["- [ ] first\n", "- x", "- [ ] first\n  - x\n"],
    ["- [ ] first\n", "A. x", "- [ ] first\n  A. x\n"],
  ])("under %j, typing %j starts a list inside it", (markdown, text, expected) => {
    expect(typedInNewItem(markdown, text)).toBe(expected);
  });

  test("more items of the same kind join the list already there", () => {
    const editor = open("1. first\n   - x\n2. second\n   - y\n");
    press(editor, "Enter");
    press(editor, "Tab", true); // out to a third numbered item
    type(editor, "- z");
    expect(notesMarkdown(editor)).toBe("1. first\n   - x\n2. second\n   - y\n   - z\n");
    type(editor, "!"); // and the cursor is still in it
    expect(notesMarkdown(editor)).toBe("1. first\n   - x\n2. second\n   - y\n   - z!\n");
    editor.destroy();
  });

  test("a marker in the first item, or later in an item, is just text", () => {
    const editor = open("");
    type(editor, "1. - x");
    expect(notesMarkdown(editor)).toBe("1. - x\n");
    editor.destroy();
    expect(typedInNewItem("1. first\n", "so - x")).toBe("1. first\n2. so - x\n");
  });

  test("Tab moves an item in, Shift+Tab out; Tab never leaves a list", () => {
    const editor = open("1. first\n2. second\n");
    expect(press(editor, "Tab")).toBe(true);
    expect(notesMarkdown(editor)).toBe("1. first\n   1. second\n");
    expect(press(editor, "Tab")).toBe(true); // nothing above to go under: stays put
    expect(notesMarkdown(editor)).toBe("1. first\n   1. second\n");
    expect(press(editor, "Tab", true)).toBe(true);
    expect(notesMarkdown(editor)).toBe("1. first\n2. second\n");
    expect(indentItem(editor)).toBe(true);
    expect(outdentItem(editor)).toBe(true);
    expect(notesMarkdown(editor)).toBe("1. first\n2. second\n");
    editor.destroy();
  });

  test("moving out of a list inside another kind of item gives the next item of the list around", () => {
    const editor = open("- first\n  - [ ] a\n  - [ ] b\n  - [ ] c\n- last\n");
    editor.state.doc.descendants((node, pos) => {
      if (node.text === "b") editor.commands.setTextSelection(pos + 1);
    });
    expect(press(editor, "Tab", true)).toBe(true);
    expect(notesMarkdown(editor)).toBe("- first\n  - [ ] a\n- b\n  - [ ] c\n- last\n");
    type(editor, "!");
    expect(notesMarkdown(editor)).toBe("- first\n  - [ ] a\n- b!\n  - [ ] c\n- last\n");
    editor.destroy();
  });

  test.each([
    ["1. first\n", "1. first\n   $$\n   x^2\n   $$\n2. next\n"],
    ["- first\n", "- first\n  $$\n  x^2\n  $$\n- next\n"],
    ["- [ ] first\n", "- [ ] first\n  $$\n  x^2\n  $$\n- [ ] next\n"],
  ])("Enter after an equation that ends an item of %j starts the next item", (markdown, expected) => {
    for (const selectEquation of [false, true]) {
      const editor = open(markdown);
      editor.chain().focus().insertBlockMath({ latex: "x^2" }).run();
      if (selectEquation) {
        let at = -1;
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === "blockMath") at = pos;
        });
        editor.commands.setNodeSelection(at);
      }
      expect(press(editor, "Enter")).toBe(true);
      type(editor, "next");
      expect(notesMarkdown(editor)).toBe(expected);
      editor.destroy();
    }
  });

  test.each(["1. first\n", "- first\n", "- [ ] first\n"])("→ out of a table that ends an item of %j, then Enter, starts the next item", (markdown) => {
    const editor = open(markdown);
    editor.commands.setTextSelection(8); // after "first": list, item and line each open one position
    editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: true }).run();
    let end = -1;
    editor.state.doc.descendants((node, pos, parent) => {
      if (parent?.type.name === "tableCell") end = pos + node.nodeSize - 1;
    });
    editor.commands.setTextSelection(end); // the end of the last cell
    type(editor, "c");
    expect(press(editor, "ArrowRight")).toBe(true);
    expect(press(editor, "Enter")).toBe(true);
    type(editor, "next");
    const out = notesMarkdown(editor);
    editor.destroy();
    const reopened = roundTrip(out); // the table and both items survive reopening
    for (const note of [out, reopened]) {
      expect(note.split("\n").at(-2)).toMatch(/^(2\.|-|- \[ \]) next$/);
      expect(note).toMatch(/^ +\| +\| c +\|$/m);
    }
  });

  test("Enter in an empty item ends the inner list, whatever kind it's in", () => {
    for (const [markdown, expected] of [
      ["- [ ] first\n  - a\n", "- [ ] first\n  - a\n- [ ] x\n"],
      ["1. first\n   - [ ] a\n", "1. first\n   - [ ] a\n2. x\n"],
      ["1. first\n   - a\n", "1. first\n   - a\n2. x\n"],
    ]) {
      const editor = open(markdown);
      press(editor, "Enter");
      press(editor, "Enter");
      type(editor, "x");
      expect(notesMarkdown(editor)).toBe(expected);
      editor.destroy();
    }
  });

  test("the list buttons change only the list the cursor is in", () => {
    const editor = open("1. first\n   1. second\n   2. third\n2. fourth\n");
    editor.state.doc.descendants((node, pos) => {
      if (node.text === "third") editor.commands.setTextSelection(pos + 1);
    });
    expect(editor.state.selection.$from.parent.textContent).toBe("third");
    editor.chain().command(toggleListKind("bulletList")).run();
    expect(notesMarkdown(editor)).toBe("1. first\n   - second\n   - third\n2. fourth\n");
    expect(listKindAt(editor)).toBe("bulletList");
    editor.chain().command(toggleListKind("taskList")).run();
    expect(notesMarkdown(editor)).toBe("1. first\n   - [ ] second\n   - [ ] third\n2. fourth\n");
    expect(editor.state.selection.$from.parent.textContent).toBe("third");
    editor.chain().command(toggleListKind("orderedList")).command(setListStyle("a", ")")).run();
    expect(notesMarkdown(editor)).toBe("1. first\n   a) second\n   b) third\n2. fourth\n");
    // A style can't reach out to the numbered list around a bulleted one.
    editor.chain().command(toggleListKind("bulletList")).run();
    expect(editor.chain().command(setListStyle("A", ".")).run()).toBe(false);
    editor.destroy();
  });
});
