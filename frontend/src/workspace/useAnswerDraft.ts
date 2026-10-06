// Autosave for one exercise's answer: edits are kept locally and sent 0.8 s after you stop
// typing, and immediately when you switch exercise or leave the page.

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, type Answer, type AnswerUpdate } from "../api";

export type SaveState = "idle" | "saving" | "saved" | "error";

interface Draft {
  notes_md: string;
  code: string;
  code_language: "python" | "r";
  code_output: string;
}

export function useAnswerDraft(exerciseId: number, onSaved: (answer: Answer) => void) {
  const query = useQuery({ queryKey: ["answer", exerciseId], queryFn: () => api.answer(exerciseId) });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const pending = useRef<AnswerUpdate>({});
  const timer = useRef<number | undefined>(undefined);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // Start from the saved answer once; after that the local draft is the truth while editing.
  useEffect(() => {
    if (query.data && draft === null) {
      const { notes_md, code, code_output } = query.data;
      setDraft({ notes_md, code, code_output, code_language: query.data.code_language === "r" ? "r" : "python" });
    }
  }, [query.data, draft]);

  const flush = useCallback(
    async (keepalive = false) => {
      window.clearTimeout(timer.current);
      const patch = pending.current;
      if (Object.keys(patch).length === 0) return;
      pending.current = {};
      setSaveState("saving");
      try {
        const saved = await api.saveAnswer(exerciseId, patch, keepalive);
        setSaveState("saved");
        onSavedRef.current(saved);
      } catch {
        pending.current = { ...patch, ...pending.current }; // retry with the next edit
        setSaveState("error");
      }
    },
    [exerciseId],
  );

  const update = useCallback(
    (patch: Partial<Draft>, immediately = false) => {
      setDraft((d) => (d ? { ...d, ...patch } : d));
      pending.current = { ...pending.current, ...patch };
      window.clearTimeout(timer.current);
      if (immediately) void flush();
      else timer.current = window.setTimeout(() => void flush(), 800);
    },
    [flush],
  );

  // Save whatever is pending when switching exercise (unmount) or closing the tab.
  useEffect(() => {
    const onHide = () => void flush(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void flush(true);
    };
  }, [flush]);

  return { answer: query.data, error: query.error, draft, update, saveState };
}
