// Add a sheet that has no PDF: a hand-in announced on itslearning, "book exercises 2.1–2.5", or
// (from the Tests page) an itslearning test. (Sheets with a PDF are created by uploading it.)

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";

import { api, type AiPolicy, type SheetKind, type SemesterDetail } from "../api";
import { CourseSelect, inputClass, WeekSelect } from "../components/Fields";
import { useToast } from "../components/Toast";
import { AI_POLICY_LABEL } from "./SheetCard";

interface Props {
  sem: SemesterDetail;
  courseId?: number; // fixed when opened from a course page
  kind: SheetKind;
  onClose: () => void;
}

export function NewSheetDialog({ sem, courseId: fixedCourse, kind: initialKind, onClose }: Props) {
  const [courseId, setCourseId] = useState<number | null>(fixedCourse ?? null);
  const [kind, setKind] = useState<SheetKind>(initialKind);
  const [title, setTitle] = useState("");
  const [week, setWeek] = useState<string | null>(sem.current_week?.start ?? null);
  const [due, setDue] = useState("");
  const [weight, setWeight] = useState("");
  const [policy, setPolicy] = useState<AiPolicy>("hints_only");
  const queryClient = useQueryClient();
  const toast = useToast();

  const create = useMutation({
    mutationFn: () =>
      api.createSheet({
        course_id: courseId!,
        title: title.trim(),
        kind,
        ...(dated
          ? { due_at: due, weight_pct: weight ? Number(weight) : null, ai_policy: policy }
          : { week_start: week! }),
      }),
    onSuccess: async (sheet) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sheets", sheet.course_id] }),
        queryClient.invalidateQueries({ queryKey: ["progress", sem.slug] }),
      ]);
      toast(`Added ${sheet.kind === "test" ? "the test " : ""}“${sheet.title}”`);
      onClose();
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const dated = kind === "graded" || kind === "test";
  const valid = courseId !== null && title.trim() && (dated ? due : week);

  return (
    <div
      className="animate-fade-in fixed inset-0 z-40 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-sheet-title"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) create.mutate();
        }}
        className="w-full max-w-lg space-y-4 rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl dark:bg-zinc-900"
      >
        <h2 id="new-sheet-title" className="font-semibold">
          {kind === "test" ? "Add an itslearning test" : kind === "graded" ? "Add a deadline" : "Add a sheet without a PDF"}
        </h2>
        {kind === "test" && (
          <p className="text-sm text-zinc-500">
            It counts as behind if it isn't done by the deadline. Type or paste its questions in afterwards to work on them here.
          </p>
        )}

        <div className={`flex rounded-lg bg-zinc-100 p-1 text-sm dark:bg-zinc-800 ${kind === "test" ? "hidden" : ""}`}>
          {(["exercise", "graded"] as SheetKind[]).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`flex-1 rounded-md py-1 ${kind === k ? "bg-white shadow-sm dark:bg-zinc-950" : "text-zinc-500"}`}
            >
              {k === "graded" ? "Graded hand-in" : "Exercises"}
            </button>
          ))}
        </div>

        {fixedCourse === undefined && (
          <Labelled label="Course">
            <CourseSelect courses={sem.courses} value={courseId} onChange={setCourseId} />
          </Labelled>
        )}
        <Labelled label="Title">
          <input
            autoFocus
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={kind === "test" ? "e.g. Mandatory Test 2" : kind === "graded" ? "e.g. Home assignment 1" : "e.g. Book exercises 2.1–2.5"}
            className={inputClass}
          />
        </Labelled>

        {dated ? (
          <div className="grid gap-3 sm:grid-cols-[1.5fr_0.7fr_1fr]">
            <Labelled label={kind === "test" ? "Deadline" : "Due"}>
              <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className={inputClass} />
            </Labelled>
            <Labelled label="Weight %">
              <input type="number" min={0} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} className={inputClass} />
            </Labelled>
            <Labelled label="AI tutor">
              <select value={policy} onChange={(e) => setPolicy(e.target.value as AiPolicy)} className={inputClass}>
                {Object.entries(AI_POLICY_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Labelled>
          </div>
        ) : (
          <Labelled label="Week">
            <WeekSelect weeks={sem.weeks} currentStart={sem.current_week?.start} value={week} onChange={setWeek} />
          </Labelled>
        )}

        {create.error && <p className="text-sm text-rose-600 dark:text-rose-400">{create.error.message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid || create.isPending}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
          >
            Add
          </button>
        </div>
      </form>
    </div>
  );
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-xs font-medium text-zinc-500">
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
  );
}
