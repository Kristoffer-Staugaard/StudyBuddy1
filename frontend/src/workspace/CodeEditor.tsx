// Thin React wrapper around CodeMirror 6, for code (Python and R).
// Give it a `key` per exercise: switching exercises then starts a fresh editor (and undo history).

import { StreamLanguage } from "@codemirror/language";
import { python } from "@codemirror/lang-python";
import { r } from "@codemirror/legacy-modes/mode/r";
import { EditorState, Prec } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import { EditorView, keymap, placeholder as placeholderExt } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef } from "react";

interface Props {
  value: string;
  onChange: (value: string) => void;
  language: "python" | "r";
  onRun?: () => void; // Cmd/Ctrl+Enter
  placeholder?: string;
  minHeight?: string;
  /** Grow to fill the space its parent (a flex column) leaves. */
  fill?: boolean;
}

const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

export function CodeEditor({ value, onChange, language, onRun, placeholder, minHeight = "12rem", fill = false }: Props) {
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
          language === "python" ? python() : StreamLanguage.define(r),
          Prec.highest(keymap.of([{ key: "Mod-Enter", run: () => (onRunRef.current?.(), !!onRunRef.current) }])),
          EditorView.updateListener.of((u) => u.docChanged && onChangeRef.current(u.state.doc.toString())),
          placeholder ? placeholderExt(placeholder) : [],
          prefersDark() ? oneDark : [],
          EditorView.theme({
            "&": { fontSize: "14px", minHeight, borderRadius: "0.5rem", flex: "1 1 auto" },
            ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", minHeight, flex: "1 1 auto" },
            "&.cm-focused": { outline: "2px solid rgb(161 161 170 / 0.5)" },
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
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

  return (
    <div
      ref={host}
      className={`overflow-hidden rounded-lg border border-zinc-300 bg-white dark:border-zinc-700 dark:bg-zinc-900 ${fill ? "flex flex-1 flex-col" : ""}`}
    />
  );
}
