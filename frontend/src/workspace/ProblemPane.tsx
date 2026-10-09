// The problem itself, for practice sets and tests (no PDF): written or pasted in, like notes, with
// equations, code and screenshots. Shown where a sheet's PDF would be, and autosaved.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { api, type Exercise, type Sheet } from "../api";
import { NotesEditor } from "./NotesEditor";
import { NotesView } from "./NotesView";
import { PracticeHelp, RungLine } from "./PracticeHelp";

const SAVE_AFTER_MS = 600;

export function ProblemPane(props: { exercise: Exercise; sheetId: number; slug: string; noun?: "Problem" | "Question" }) {
  const { exercise, sheetId, slug, noun = "Problem" } = props;
  const queryClient = useQueryClient();
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [state, setState] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState<string | null>(null);

  const save = useRef(async (keepalive = false) => {
    window.clearTimeout(timer.current);
    const text = pending.current;
    if (text === null) return;
    pending.current = null;
    // Keep the open sheet in step, so coming back to this problem shows what you wrote.
    queryClient.setQueryData<Sheet>(["sheet", sheetId], (s) =>
      s && { ...s, exercises: s.exercises.map((e) => (e.id === exercise.id ? { ...e, prompt_md: text } : e)) },
    );
    try {
      await api.saveProblemText(exercise.id, text, keepalive);
      if (pending.current === null) setState("saved");
      setError(null);
    } catch (e) {
      pending.current ??= text; // try again with the next change
      setState("error");
      setError((e as Error).message);
    }
  });

  // Save what's left when switching problem or leaving the page.
  useEffect(() => {
    const flush = save.current;
    const onHide = () => void flush(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      void flush();
    };
  }, []);

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          {noun} {exercise.label}
        </h2>
        <span className={`text-xs ${state === "error" ? "text-rose-600" : "text-zinc-500"}`}>
          {state === "error" ? `Not saved: ${error}` : state === "saving" ? "Saving…" : !exercise.rung && (exercise.prompt_md || pending.current) ? "Saved" : ""}
        </span>
      </div>
      {exercise.rung ? (
        // The tutor's problem: read it, don't edit it (your work goes in the answer on the right).
        <>
          <RungLine rung={exercise.rung} />
          <NotesView markdown={exercise.prompt_md} />
        </>
      ) : (
        <NotesEditor
          markdown={exercise.prompt_md}
          placeholder={`Write or paste the ${noun.toLowerCase()} here: text, equations, code, or a screenshot (⌘V)…`}
          label={`${noun} ${exercise.label}`}
          onImage={async (file) => (await api.uploadProblemImage(exercise.id, file)).url}
          onChange={(text) => {
            pending.current = text;
            setState("saving");
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => void save.current(), SAVE_AFTER_MS);
          }}
        />
      )}
      {exercise.rung && <PracticeHelp exerciseId={exercise.id} slug={slug} />}
    </div>
  );
}
