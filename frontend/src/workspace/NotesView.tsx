// Notes shown read-only, rendered exactly as the notes editor shows them: equations, code blocks,
// tables, lists in every numbering style.

import { EditorContent, useEditor } from "@tiptap/react";
import "katex/dist/katex.min.css";

import { notesExtensions } from "./notesMarkdown";

const PROSE =
  "prose prose-sm prose-zinc dark:prose-invert max-w-none focus:outline-none [&_table]:my-2 [&_td]:border [&_th]:border [&_td]:px-2 [&_th]:px-2 [&_td]:border-zinc-700 [&_th]:border-zinc-700";

export function NotesView({ markdown }: { markdown: string }) {
  const editor = useEditor(
    {
      extensions: notesExtensions({ images: true }),
      content: markdown,
      contentType: "markdown",
      editable: false,
      editorProps: { attributes: { class: PROSE } },
    },
    [markdown],
  );
  return <EditorContent editor={editor} />;
}
