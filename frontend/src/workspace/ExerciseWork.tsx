// The answer area for one exercise: Notes, Photos, code (Python, or R for R courses), and scratch
// paper to draw on; a calculator floats over it. Mount it with key={exercise.id} so switching exercise saves the old one and
// starts fresh.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type DragEvent } from "react";

import { api, type Answer, type Course, type Exercise } from "../api";
import { Calculator, CalculatorButton } from "./Calculator";
import { isImage, PhotosPanel } from "./PhotosPanel";
import { CodePanel, type CodeRunner } from "./CodePanel";
import { NotesEditor } from "./NotesEditor";
import { ScratchPad } from "./ScratchPad";
import { useAnswerDraft, type SaveState } from "./useAnswerDraft";

type Tab = "notes" | "photos" | "code" | "draw";

// A practice set without a course remembers its own tab, and its code is Python.
const tabKey = (course: Course | null) => `studybuddy:tab:${course?.code ?? "practice"}`;
const NO_COURSE_EDITORS = ["python"];

function rememberedTab(course: Course | null): Tab | null {
  try {
    const saved = localStorage.getItem(tabKey(course));
    return saved === "python" ? "code" : ((saved as Tab | null) ?? null); // "python" before R existed
  } catch {
    return null;
  }
}

interface Props {
  exercise: Exercise;
  course: Course | null; // null: a practice set without a course
  sheetId: number;
  slug: string;
  py: CodeRunner; // one Python and one R per workspace, shared by its exercises
  r: CodeRunner;
}

export function ExerciseWork({ exercise, course, sheetId, slug, py, r }: Props) {
  const queryClient = useQueryClient();
  const editors = course?.editors ?? NO_COURSE_EDITORS;
  const hasR = editors.includes("r");
  const hasCode = hasR || editors.includes("python");

  const onSaved = (answer: Answer) => {
    queryClient.setQueryData(["answer", exercise.id], answer);
    void queryClient.invalidateQueries({ queryKey: ["answer-summary", sheetId] });
    if (answer.exercise_status !== exercise.status) refreshProgress();
  };
  const refreshProgress = () => {
    void queryClient.invalidateQueries({ queryKey: ["sheet", sheetId] });
    void queryClient.invalidateQueries({ queryKey: ["sheets", course?.id ?? null] });
    void queryClient.invalidateQueries({ queryKey: ["practice-sets"] });
    void queryClient.invalidateQueries({ queryKey: ["progress", slug] });
  };
  const { answer, error, draft, update, saveState } = useAnswerDraft(exercise.id, onSaved);

  // Which tab to open: where your work already is (code first), else the last tab you used here,
  // else photos for math courses and code for programming.
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => {
    if (tab !== null || !answer) return;
    const initial: Tab =
      answer.code.trim() ? "code" // code first: notes may only say where the code is
      : answer.notes_md.trim() ? "notes"
      : answer.photos.length ? "photos"
      : rememberedTab(course) ?? (hasCode ? "code" : "photos");
    setTab(initial === "code" && !hasCode && !answer.code.trim() ? "photos" : initial);
  }, [answer, tab, course, hasCode]);

  const choose = (t: Tab) => {
    setTab(t);
    if (t === "draw") return; // scratch paper is never where your work is: don't open on it next time
    try {
      localStorage.setItem(tabKey(course), t);
    } catch {
      // private mode: just don't remember
    }
  };

  // Photos: paste anywhere (⌘V with an image on the clipboard) or drop onto the answer area.
  const [uploading, setUploading] = useState(0);
  const upload = async (files: File[]) => {
    const images = files.filter(isImage);
    if (!images.length) return;
    choose("photos");
    setUploading((n) => n + images.length);
    for (const file of images) {
      try {
        await api.uploadPhoto(exercise.id, file);
      } finally {
        setUploading((n) => n - 1);
      }
    }
    await queryClient.invalidateQueries({ queryKey: ["answer", exercise.id] });
    void queryClient.invalidateQueries({ queryKey: ["answer-summary", sheetId] });
    refreshProgress();
  };
  const uploadRef = useRef(upload);
  uploadRef.current = upload;
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented) return; // taken already, e.g. a screenshot pasted into the problem's text
      const files = Array.from(e.clipboardData?.files ?? []).filter(isImage);
      if (files.length) {
        e.preventDefault();
        void uploadRef.current(files);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, []);
  const onDrop = (e: DragEvent) => {
    const files = Array.from(e.dataTransfer.files);
    if (files.some(isImage)) {
      e.preventDefault();
      e.stopPropagation(); // don't let the PDF upload dialog take it
      void upload(files);
    }
  };

  if (error) return <p className="text-sm text-rose-600">{error.message}</p>;
  if (!answer || !draft || !tab) return <p className="text-sm text-zinc-500">Loading…</p>;

  // Saved code keeps its language; new code is R in R courses, else Python.
  const language: "python" | "r" = draft.code.trim() ? draft.code_language : hasR ? "r" : "python";
  const tabs: { id: Tab; label: string }[] = [
    { id: "notes", label: "Notes" },
    { id: "photos", label: `Photos${answer.photos.length ? ` (${answer.photos.length})` : ""}` },
    ...(hasCode || draft.code.trim() ? [{ id: "code" as Tab, label: language === "r" ? "R" : "Python" }] : []),
    { id: "draw", label: "Draw" },
  ];

  return (
    <div onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()} onDrop={onDrop} className="flex flex-1 flex-col gap-3">
      <div className="flex items-center justify-between gap-3 border-b border-zinc-200 dark:border-zinc-800">
        <div role="tablist" className="flex gap-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => choose(t.id)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${
                tab === t.id
                  ? "border-zinc-900 font-medium text-zinc-900 dark:border-white dark:text-white"
                  : "border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <SaveIndicator state={saveState} />
          <CalculatorButton />
        </div>
      </div>

      {tab === "notes" && <NotesEditor fill markdown={draft.notes_md} onChange={(notes_md) => update({ notes_md })} />}

      {tab === "photos" && (
        <PhotosPanel
          exerciseId={exercise.id}
          photos={answer.photos}
          uploading={uploading}
          onUpload={(files) => void upload(files)}
          onChanged={() => {
            void queryClient.invalidateQueries({ queryKey: ["answer", exercise.id] });
            void queryClient.invalidateQueries({ queryKey: ["answer-summary", sheetId] });
          }}
        />
      )}

      {tab === "code" && (
        <CodePanel
          language={language}
          runner={language === "r" ? r : py}
          editorKey={exercise.id}
          code={draft.code}
          savedOutput={draft.code_output}
          onCodeChange={(code) => update({ code, code_language: language })}
          onRan={(output) => update({ code_output: output }, true)}
        />
      )}

      {tab === "draw" && <ScratchPad exerciseId={exercise.id} onSave={(picture) => upload([picture])} />}
      <Calculator />
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  const text = { idle: "", saving: "Saving…", saved: "Saved", error: "Not saved, will retry" }[state];
  return (
    <span className={`text-xs ${state === "error" ? "text-rose-600 dark:text-rose-400" : "text-zinc-400"}`} aria-live="polite">
      {text}
    </span>
  );
}
