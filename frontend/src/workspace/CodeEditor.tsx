// Thin React wrapper around CodeMirror 6, used for both Markdown notes and code.
// Give it a `key` per exercise: switching exercises then starts a fresh editor (and undo history).

import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { EditorState, Prec } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef, type RefObject } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  language: "markdown" | "python";
  onRun?: () => void; // Cmd/Ctrl+Enter
  placeholder?: string;
  viewRef?: RefObject<EditorView | null>; // lets a toolbar insert text at the cursor
  minHeight?: string;
}

const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

export function CodeEditor({ value, onChange, language, onRun, placeholder, viewRef, minHeight = "12rem" }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // Callbacks change on every render; the editor reads the latest through refs.
  const onChangeRef = useRef(onChange);
  const onRunRef = useRef(onRun);
  onChangeRef.current = onChange;
  onRunRef.current = onRun;

  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          basicSetup,
          language === "python" ? python() : [markdown(), EditorView.lineWrapping],
          Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (onRunRef.current?.(), !!onRunRef.current) }])),
          EditorView.updateListener.of((u) => u.docChanged && onChangeRef.current(u.state.doc.toString())),
          placeholder ? placeholderExt(placeholder) : [],
          prefersDark() ? oneDark : [],
          EditorView.theme({
            "&": { fontSize: "14px", minHeight, borderRadius: "0.5rem" },
            ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", minHeight },
            "&.cm-focused": { outline: "2px solid rgb(161 161 170 / 0.5)" },
          }),
        ],
      }),
    });
    view.current = editor;
    if (viewRef) viewRef.current = editor;
    return () => {
      editor.destroy();
      if (viewRef) viewRef.current = null;
    };
    // The editor is created once per mount; `value` changes are synced below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language]);

  // Outside changes (e.g. restoring an earlier version) replace the text.
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
    }
  }, [value]);

  return <div ref={host} className="overflow-hidden rounded-lg border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900" />;
}

/** Insert text at the cursor (replacing any selection); `$|$` puts the cursor where | is. */
export function insertAtCursor(editor: EditorView | null, snippet: string) {
  if (!editor) return;
  const cursorAt = snippet.indexOf("|");
  const text = snippet.replace("|", "");
  const { from, to } = editor.state.selection.main;
  editor.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + (cursorAt >= 0 ? cursorAt : text.length) },
  });
  editor.focus();
}
