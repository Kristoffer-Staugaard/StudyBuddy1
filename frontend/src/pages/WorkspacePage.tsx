import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams, useSearchParams } from "react-router";

import { api, materialFileUrl, type Confidence, type Exercise, type ExerciseUpdate, type Material, type Status } from "../api";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { inputClass } from "../components/Fields";
import { PdfViewer } from "../components/PdfViewer";
import { ErrorState, Loading } from "../components/States";
import { KIND_LABEL, weekLabel } from "../labels";
import { SplitInput } from "../progress/SheetCard";
import { BookPanel } from "../workspace/BookExercise";
import { ExerciseWork } from "../workspace/ExerciseWork";
import { AddProblem, DeleteProblem, PracticeSetHeader } from "../workspace/PracticeSet";
import { ProblemPane } from "../workspace/ProblemPane";
import { TestHeader } from "../workspace/TestHeader";
import { usePython } from "../workspace/usePython";
import { useR } from "../workspace/useR";

export function WorkspacePage() {
  const { slug, sheetId } = useParams();
  const id = Number(sheetId);
  const [params, setParams] = useSearchParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const sheet = useQuery({ queryKey: ["sheet", id], queryFn: () => api.sheet(id) });
  const materials = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });
  const summary = useQuery({ queryKey: ["answer-summary", id], queryFn: () => api.answerSummary(id) });
  const py = usePython();
  const r = useR(); // R only starts on the first Run
  const [pdfChoice, setPdfChoice] = useState<number | null>(null);
  const [mobilePane, setMobilePane] = useState<"pdf" | "answer">("answer");

  if (sem.isPending || sheet.isPending || materials.isPending) return <Loading />;
  const error = sem.error ?? sheet.error ?? materials.error;
  if (error) return <ErrorState error={error} />;

  const s = sheet.data!;
  // Your own practice set (maybe without a course) or an itslearning test: the problem's or
  // question's text instead of a PDF.
  const practice = s.kind === "practice";
  const own = practice || s.kind === "test";
  const noun = practice ? "Problem" : "Question";
  const course = sem.data!.courses.find((c) => c.id === s.course_id) ?? null;
  const week = sem.data!.weeks.find((w) => w.start === s.week_start);
  const exercises = s.exercises;
  const current = exercises.find((e) => e.id === Number(params.get("e"))) ?? exercises[0];
  const index = current ? exercises.indexOf(current) : -1;
  const select = (e: Exercise) => setParams({ e: String(e.id) }, { replace: true });
  const worked = new Map((summary.data ?? []).map((x) => [x.exercise_id, x.notes || x.code || x.photos > 0]));

  // PDFs you can show on the left: this sheet first, then the same week's material, then the rest.
  const courseMaterials = (materials.data ?? []).filter((m) => m.course_id === s.course_id);
  const ordered = [
    ...courseMaterials.filter((m) => m.id === s.material_id),
    ...courseMaterials.filter((m) => m.id !== s.material_id && m.week_start === s.week_start),
    ...courseMaterials.filter((m) => m.id !== s.material_id && m.week_start !== s.week_start),
  ];
  const shownPdf = pdfChoice ?? s.material_id ?? ordered[0]?.id ?? null;

  return (
    <div className="space-y-3">
      {/* Phones: one pane at a time */}
      <div className="flex rounded-lg bg-zinc-100 p-1 text-sm lg:hidden dark:bg-zinc-900">
        {(["pdf", "answer"] as const).map((p) => (
          <button
            key={p}
            onClick={() => setMobilePane(p)}
            className={`flex-1 rounded-md py-1 ${mobilePane === p ? "bg-white shadow-sm dark:bg-zinc-800" : "text-zinc-500"}`}
          >
            {p === "pdf" ? (own ? noun : "Sheet") : "Answer"}
          </button>
        ))}
      </div>

      <div className="grid gap-4 lg:h-[calc(100dvh-6rem)] lg:grid-cols-2">
        <section className={`min-w-0 space-y-2 lg:flex lg:flex-col ${mobilePane === "pdf" ? "" : "hidden lg:flex"}`}>
          {own ? (
            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-zinc-100 p-3 dark:bg-zinc-900/60">
              {current ? (
                <ProblemPane key={current.id} exercise={current} sheetId={s.id} noun={noun} />
              ) : (
                <p className="p-3 text-sm text-zinc-500">No {noun.toLowerCase()}s yet. Add one on the right.</p>
              )}
            </div>
          ) : (
            <>
              <PdfPicker materials={ordered} value={shownPdf} sheetMaterialId={s.material_id} onChange={setPdfChoice} />
              <div className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-zinc-100 p-2 dark:bg-zinc-900/60">
                {shownPdf ? (
                  <PdfViewer key={shownPdf} url={materialFileUrl(shownPdf)} />
                ) : (
                  <p className="p-6 text-sm text-zinc-500">This sheet has no PDF. Upload course material to show it here.</p>
                )}
              </div>
            </>
          )}
        </section>

        <section className={`min-w-0 space-y-4 lg:overflow-y-auto lg:pr-1 ${mobilePane === "answer" ? "" : "hidden lg:block"}`}>
          {practice ? (
            <PracticeSetHeader set={s} course={course} courses={sem.data!.courses} slug={slug!} />
          ) : s.kind === "test" ? (
            <TestHeader test={s} course={course} slug={slug!} today={sem.data!.today} />
          ) : (
            <header className="space-y-1">
              <Breadcrumbs
                items={[
                  { label: "Overview", to: `/s/${slug}` },
                  { label: <CourseCrumb {...course!} />, to: `/s/${slug}/c/${course!.code}` },
                  { label: s.title },
                ]}
              />
              <h1 className="text-xl font-semibold tracking-tight">{s.title}</h1>
              {week && <p className="text-xs text-zinc-500">{weekLabel(week)}</p>}
            </header>
          )}

          {exercises.length === 0 ? (
            own ? (
              <AddProblem sheetId={s.id} onAdded={select} noun={noun} />
            ) : (
              <div className="space-y-2 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
                <p className="text-sm text-zinc-600 dark:text-zinc-300">
                  Split this sheet into exercises to write answers for each one.
                </p>
                <SplitInput sheet={s} slug={slug!} onClose={() => void sheet.refetch()} />
              </div>
            )
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <ExercisePicker exercises={exercises} current={current} worked={worked} onSelect={select} />
                {own && <AddProblem sheetId={s.id} onAdded={select} compact noun={noun} />}
              </div>
              <StatusBar exercise={current} slug={slug!} courseId={s.course_id} sheetId={s.id} noun={own ? noun : "Exercise"} />
              {s.book_id && <BookPanel exerciseId={current.id} slug={slug!} />}
              <ExerciseWork key={current.id} exercise={current} course={course} sheetId={s.id} slug={slug!} py={py} r={r} />
              <div className="flex justify-between border-t border-zinc-200 pt-3 text-sm dark:border-zinc-800">
                <button
                  disabled={index <= 0}
                  onClick={() => select(exercises[index - 1])}
                  className="text-zinc-500 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-white"
                >
                  ← {index > 0 ? exercises[index - 1].label : ""}
                </button>
                {own && (
                  <DeleteProblem
                    noun={noun}
                    exercise={current}
                    sheetId={s.id}
                    hasWork={!!worked.get(current.id)}
                    onDeleted={() => {
                      const next = exercises[index - 1] ?? exercises[index + 1];
                      if (next) select(next);
                    }}
                  />
                )}
                <button
                  disabled={index >= exercises.length - 1}
                  onClick={() => select(exercises[index + 1])}
                  className="text-zinc-500 hover:text-zinc-900 disabled:opacity-30 dark:hover:text-white"
                >
                  {index < exercises.length - 1 ? exercises[index + 1].label : ""} →
                </button>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function PdfPicker(props: { materials: Material[]; value: number | null; sheetMaterialId: number | null; onChange: (id: number) => void }) {
  if (props.materials.length === 0) return null;
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="PDF shown"
        value={props.value ?? ""}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className={inputClass}
      >
        {props.materials.map((m) => (
          <option key={m.id} value={m.id}>
            {m.id === props.sheetMaterialId ? "This sheet: " : `${KIND_LABEL[m.kind]}: `}
            {m.title}
          </option>
        ))}
      </select>
      {props.value && (
        <a href={materialFileUrl(props.value)} target="_blank" rel="noreferrer" className="shrink-0 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
          Open ↗
        </a>
      )}
    </div>
  );
}

const PICK_STYLE: Record<string, string> = {
  not_started: "border-zinc-300 text-zinc-700 dark:border-zinc-600 dark:text-zinc-200",
  in_progress: "border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  done: "border-emerald-600 bg-emerald-600 text-white",
  skipped: "border-zinc-200 text-zinc-400 line-through dark:border-zinc-700",
};

function ExercisePicker(props: { exercises: Exercise[]; current: Exercise; worked: Map<number, boolean>; onSelect: (e: Exercise) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Exercises">
      {props.exercises.map((e) => (
        <button
          key={e.id}
          role="tab"
          aria-selected={e.id === props.current.id}
          onClick={() => props.onSelect(e)}
          className={`relative min-w-9 rounded-md border px-2 py-1 text-sm font-medium tabular-nums ${PICK_STYLE[e.status]} ${
            e.optional ? "border-dotted" : ""
          } ${e.id === props.current.id ? "ring-2 ring-zinc-900 ring-offset-2 ring-offset-zinc-50 dark:ring-white dark:ring-offset-zinc-950" : ""}`}
        >
          {e.label}
          {props.worked.get(e.id) && e.status !== "done" && (
            <span className="absolute -top-1 -right-1 size-2 rounded-full bg-sky-500" title="Has work saved" />
          )}
        </button>
      ))}
    </div>
  );
}

const STATUS_BUTTONS: { label: string; status: Status; confidence?: Confidence; title: string }[] = [
  { label: "✓ On my own", status: "done", confidence: "solo", title: "Done without help (1)" },
  { label: "✓ With hints", status: "done", confidence: "hints", title: "Done with hints (2)" },
  { label: "✓ Saw solution", status: "done", confidence: "solution", title: "Done after seeing the solution (3)" },
  { label: "Skip", status: "skipped", title: "Skip: won't count as behind" },
];

function StatusBar(props: { exercise: Exercise; slug: string; courseId: number | null; sheetId: number; noun: "Exercise" | "Problem" | "Question" }) {
  const { exercise, slug, courseId, sheetId } = props;
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const set = async (patch: ExerciseUpdate) => {
    setError(null);
    try {
      await api.updateExercise(exercise.id, patch);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sheet", sheetId] }),
        queryClient.invalidateQueries({ queryKey: ["sheets", courseId] }),
        queryClient.invalidateQueries({ queryKey: ["progress", slug] }),
        queryClient.invalidateQueries({ queryKey: ["practice-sets"] }),
      ]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const active = (b: (typeof STATUS_BUTTONS)[number]) =>
    exercise.status === b.status && (b.status !== "done" || (exercise.confidence ?? "solo") === b.confidence);

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-sm text-zinc-500">
        {props.noun} {exercise.label}:
      </span>
      {/* Skipping only matters for "behind", which practice problems and test questions don't count in. */}
      {STATUS_BUTTONS.filter((b) => !(props.noun !== "Exercise" && b.status === "skipped")).map((b) => (
        <button
          key={b.label}
          title={b.title}
          onClick={() => void set(active(b) ? { status: "in_progress" } : { status: b.status, confidence: b.confidence })}
          className={`rounded-md border px-2.5 py-1 text-xs ${
            active(b)
              ? b.status === "done"
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-zinc-500 bg-zinc-200 dark:bg-zinc-700"
              : "border-zinc-300 text-zinc-600 hover:border-zinc-500 dark:border-zinc-700 dark:text-zinc-300"
          }`}
        >
          {b.label}
        </button>
      ))}
      {error && <span className="text-xs text-rose-600">{error}</span>}
    </div>
  );
}
