import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useParams, useSearchParams } from "react-router";

import { api, materialFileUrl, type Confidence, type Course, type Exercise, type ExerciseUpdate, type Material, type Sheet, type Status } from "../api";
import { ScrollRow } from "../components/ScrollRow";
import { ExerciseNotes } from "../notes/ExerciseNotes";
import { useClaudeContext, type ScreenContext } from "../ask/ClaudeProvider";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { inputClass } from "../components/Fields";
import { PdfViewer } from "../components/PdfViewer";
import { ResizeHandle, useStoredNumber } from "../components/ResizeHandle";
import { ErrorState, Loading } from "../components/States";
import { KIND_LABEL, weekLabel } from "../labels";
import { SplitInput } from "../progress/SheetCard";
import { sheetCounts } from "../progress/sheetLogic";
import { BookView, bookQuery } from "../workspace/BookExercise";
import { ExerciseWork } from "../workspace/ExerciseWork";
import { AddProblem, DeleteProblem, PracticeSetHeader } from "../workspace/PracticeSet";
import { ProblemPane } from "../workspace/ProblemPane";
import { VideoPlayerProvider, WatchFirst } from "../workspace/VideoPlayer";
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
  const [mobilePane, setMobilePane] = useState<"pdf" | "answer">("answer");
  // Wide screens: the share of the width the left side (sheet, notes) gets; you drag the line between.
  // Dragged well past a side's minimum, that side folds away (-1 = the left side, 1 = your answer)
  // into a slim bar you click or drag out to get it back.
  const [leftShare, setLeftShare] = useStoredNumber("studybuddy:workspace-left-share", 0.5);
  const [folded, setFolded] = useStoredNumber("studybuddy:workspace-folded", 0);
  const [folding, setFolding] = useState(0); // while dragging: the side that folds if you let go now
  const shareAtStart = useRef(leftShare);
  const columns = useRef<HTMLDivElement>(null);
  const dragLeft = (clientX: number) => {
    const box = columns.current!.getBoundingClientRect();
    // Neither side narrower than about a phone; 80px further and it folds.
    const x = clientX - box.left - 8;
    const min = 300;
    const max = box.width - 16 - 340;
    const fold = x < min - 80 ? -1 : x > max + 80 ? 1 : 0;
    setFolding(fold === folded ? 0 : fold);
    if (fold !== 0) return;
    if (folded) setFolded(0); // dragged back out
    setLeftShare(Math.round((Math.min(Math.max(x, min), max) / box.width) * 1000) / 1000);
  };
  const dragging = (on: boolean) => {
    if (on) shareAtStart.current = leftShare;
    else if (folding) {
      setFolded(folding);
      setLeftShare(shareAtStart.current); // comes back at the width it had before
    }
    if (!on) setFolding(0);
  };

  // The exercise shown, and (for sheets from the textbook) where it is in the book.
  const exercisesNow = sheet.data?.exercises ?? [];
  const current = exercisesNow.find((e) => e.id === Number(params.get("e"))) ?? exercisesNow[0];
  const book = useQuery({ ...bookQuery(current?.id ?? -1), enabled: !!sheet.data?.book_id && !!current });
  const courseNow = sem.data?.courses.find((c) => c.id === sheet.data?.course_id) ?? null;
  useClaudeContext(sheet.data ? workspaceScreen(sheet.data, current, courseNow) : null);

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
  const index = current ? exercises.indexOf(current) : -1;
  const select = (e: Exercise) => setParams({ e: String(e.id) }, { replace: true });
  const worked = new Map((summary.data ?? []).map((x) => [x.exercise_id, x.notes || x.code || x.photos > 0]));
  const { done, total } = sheetCounts(s);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <header className="shrink-0 space-y-2.5">
        {practice ? (
          <PracticeSetHeader set={s} course={course} courses={sem.data!.courses} slug={slug!} />
        ) : s.kind === "test" ? (
          <TestHeader test={s} course={course} slug={slug!} today={sem.data!.today} />
        ) : (
          <Breadcrumbs
            items={[
              { label: "Overview", to: `/s/${slug}` },
              { label: <CourseCrumb {...course!} />, to: `/s/${slug}/c/${course!.code}` },
              current ? { label: s.title, to: `/s/${slug}/c/${course!.code}` } : { label: s.title },
              ...(current ? [{ label: <span className="font-mono font-semibold">{current.label}</span> }] : []),
            ]}
          />
        )}
        {exercises.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <ExercisePicker exercises={exercises} current={current} worked={worked} onSelect={select} />
            {own ? (
              <AddProblem sheetId={s.id} onAdded={select} compact noun={noun} />
            ) : (
              <span className="shrink-0 text-xs text-zinc-500">
                {week ? `${weekLabel(week)} · ` : ""}
                {done} of {total} done
              </span>
            )}
          </div>
        )}
      </header>

      {/* Phones: the exercise or your answer, one at a time */}
      <div className="flex shrink-0 rounded-lg bg-zinc-900 p-1 text-sm lg:hidden" role="tablist" aria-label="Show">
        {(["pdf", "answer"] as const).map((p) => (
          <button
            key={p}
            role="tab"
            aria-selected={mobilePane === p}
            onClick={() => setMobilePane(p)}
            className={`flex-1 rounded-md py-1.5 ${mobilePane === p ? "bg-zinc-800 font-medium text-white" : "text-zinc-400"}`}
          >
            {p === "pdf" ? (own ? noun : "Exercise") : "Answer"}
          </button>
        ))}
      </div>

      <div ref={columns} className="flex min-h-0 flex-1 gap-4 lg:gap-0" style={{ "--left": `${clampShare(leftShare) * 100}%` } as CSSProperties}>
        <section
          aria-label={own ? noun : "The exercise"}
          className={`min-h-0 min-w-0 flex-1 flex-col transition-opacity ${folded === 1 ? "" : "lg:w-(--left) lg:flex-none"} ${
            mobilePane === "pdf" ? "flex" : "hidden"
          } ${folded === -1 ? "lg:hidden" : "lg:flex"} ${folding === -1 ? "lg:opacity-40" : ""}`}
        >
          {own ? (
            <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl bg-zinc-900/60 p-3">
              {/* "relative" on the panes: KaTeX's hidden absolute spans otherwise escape the pane and
                  make the whole page scroll. */}
              {/* One video player for the set, kept while you move between its problems. */}
              <VideoPlayerProvider>
                {practice && <WatchFirst setId={s.id} />}
                {current ? (
                  <ProblemPane key={current.id} exercise={current} sheetId={s.id} slug={slug!} noun={noun} />
                ) : (
                  <p className="p-3 text-sm text-zinc-500">No {noun.toLowerCase()}s yet. Add one above.</p>
                )}
              </VideoPlayerProvider>
            </div>
          ) : (
            <SheetSide
              slug={slug!}
              sheetMaterialId={s.material_id}
              materials={(materials.data ?? []).filter((m) => m.course_id === s.course_id)}
              weekStart={s.week_start}
              exercise={current}
              exerciseFromBook={!!book.data?.applies}
              course={course}
            />
          )}
        </section>

        {folded === -1 && <FoldedBar label={own ? noun : "Exercise"} side="left" onOpen={() => setFolded(0)} />}
        <ResizeHandle
          label="Resize the exercise and your answer"
          className="mx-0.5"
          danger={folding !== 0}
          onMove={dragLeft}
          onStep={(d) => (folded ? setFolded(0) : setLeftShare(clampShare(leftShare + d * 0.05)))}
          onReset={() => {
            setFolded(0);
            setLeftShare(0.5);
          }}
          onDragging={dragging}
        />
        {folded === 1 && <FoldedBar label="Your answer" side="right" onOpen={() => setFolded(0)} />}

        <section
          aria-label="Your answer"
          className={`min-h-0 min-w-0 flex-1 flex-col transition-opacity ${mobilePane === "answer" ? "flex" : "hidden"} ${
            folded === 1 ? "lg:hidden" : "lg:flex"
          } ${folding === 1 ? "lg:opacity-40" : ""}`}
        >
          <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1">
            {/* At least as tall as the pane, so the notes or code editor can fill what's left. */}
            <div className="flex min-h-full flex-col gap-4">
            {exercises.length === 0 ? (
              own ? (
                <AddProblem sheetId={s.id} onAdded={select} noun={noun} />
              ) : (
                <div className="space-y-2 rounded-xl border p-4 border-zinc-800 bg-zinc-900">
                  <p className="text-sm text-zinc-300">Split this sheet into exercises to write answers for each one.</p>
                  <SplitInput sheet={s} slug={slug!} onClose={() => void sheet.refetch()} />
                </div>
              )
            ) : (
              <>
                <StatusBar exercise={current} slug={slug!} courseId={s.course_id} sheetId={s.id} noun={own ? noun : "Exercise"} />
                <ExerciseWork key={current.id} exercise={current} course={course} sheetId={s.id} slug={slug!} py={py} r={r} />
                <div className="flex justify-between border-t pt-3 text-sm border-zinc-800">
                  <button
                    disabled={index <= 0}
                    onClick={() => select(exercises[index - 1])}
                    className="text-zinc-500 disabled:opacity-30 hover:text-white"
                  >
                    ← {index > 0 ? exercises[index - 1].label : ""}
                  </button>
                  {own ? (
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
                  ) : (
                    <span className="text-xs text-zinc-500">
                      {index + 1} of {exercises.length}
                    </span>
                  )}
                  <button
                    disabled={index >= exercises.length - 1}
                    onClick={() => select(exercises[index + 1])}
                    className="text-zinc-500 disabled:opacity-30 hover:text-white"
                  >
                    {index < exercises.length - 1 ? exercises[index + 1].label : ""} →
                  </button>
                </div>
              </>
            )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

/** The left side's share of the width, kept sensible if the window got narrower since. */
const clampShare = (share: number) => Math.min(Math.max(share, 0.2), 0.8);

/** A folded-away side: a slim bar at the edge; click it to bring the side back. */
function FoldedBar(props: { label: string; side: "left" | "right"; onOpen: () => void }) {
  return (
    <button
      onClick={props.onOpen}
      title={`Show ${props.label.toLowerCase()}`}
      className="hidden w-8 shrink-0 flex-col items-center gap-2 rounded-xl bg-zinc-900/60 py-3 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white lg:flex"
    >
      <span aria-hidden="true">{props.side === "left" ? "›" : "‹"}</span>
      <span className="[writing-mode:vertical-rl]">{props.label}</span>
    </button>
  );
}

/** What the left side can show: the exercise from the book, the notes, or a PDF (its material id). */
type View = "book" | "notes" | number;

/** The left side for a teacher's sheet: the exercise cut out of the textbook (when it's from the
 * book), the sheet's PDF, or any other PDF of the course. */
function SheetSide(props: {
  slug: string;
  sheetMaterialId: number | null;
  materials: Material[];
  weekStart: string;
  exercise: Exercise | undefined;
  exerciseFromBook: boolean;
  course: Course | null;
}) {
  const { sheetMaterialId, exercise, exerciseFromBook, course } = props;
  // "book", "notes" or a PDF's id; null = the default (the book when the exercise is from it, else the sheet).
  const [choice, setChoice] = useState<"book" | "notes" | number | null>(null);
  const showNotes = choice === "notes" && !!course && !!exercise;
  const others = [
    ...props.materials.filter((m) => m.id !== sheetMaterialId && m.week_start === props.weekStart),
    ...props.materials.filter((m) => m.id !== sheetMaterialId && m.week_start !== props.weekStart),
  ];
  const pdf = typeof choice === "number" ? choice : (sheetMaterialId ?? others[0]?.id ?? null);
  const showBook = !showNotes && exerciseFromBook && exercise && (choice === "book" || choice === null);
  const tab = (active: boolean) =>
    `rounded-md px-2.5 py-1 text-sm ${active ? "bg-zinc-800 text-white" : "text-zinc-400 hover:text-white"}`;

  // Every view you've opened stays on the page in its own scrolling pane, hidden while another is
  // shown, so coming back to it finds it where you left it (scroll position, search, open rows).
  const shown: View | null = showNotes ? "notes" : showBook ? "book" : pdf;
  const [opened, setOpened] = useState<View[]>([]);
  if (shown !== null && !opened.includes(shown)) setOpened([...opened, shown]);
  const panes = opened.filter((v) => (v === "notes" ? !!course && !!exercise : v === "book" ? exerciseFromBook && !!exercise : true));

  return (
    <>
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-2">
        <div className="flex gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900 p-0.5" role="tablist" aria-label="Show">
          {exerciseFromBook && exercise && (
            <button role="tab" aria-selected={!!showBook} onClick={() => setChoice("book")} className={tab(!!showBook)}>
              Exercise {exercise.label}
            </button>
          )}
          {course && exercise && (
            <button role="tab" aria-selected={showNotes} onClick={() => setChoice("notes")} className={tab(showNotes)}>
              Notes
            </button>
          )}
          {sheetMaterialId && (
            <button
              role="tab"
              aria-selected={!showNotes && !showBook && pdf === sheetMaterialId}
              onClick={() => setChoice(sheetMaterialId)}
              className={tab(!showNotes && !showBook && pdf === sheetMaterialId)}
            >
              Sheet PDF
            </button>
          )}
        </div>
        {others.length > 0 && (
          <select
            aria-label="Other material"
            value={!showNotes && !showBook && pdf !== sheetMaterialId && pdf !== null ? pdf : ""}
            onChange={(e) => e.target.value && setChoice(Number(e.target.value))}
            className={`${inputClass} w-auto max-w-[16rem]`}
          >
            <option value="">Other material…</option>
            {others.map((m) => (
              <option key={m.id} value={m.id}>
                {KIND_LABEL[m.kind]}: {m.title}
              </option>
            ))}
          </select>
        )}
        {!showNotes && !showBook && pdf !== null && (
          <a href={materialFileUrl(pdf)} target="_blank" rel="noreferrer" className="ml-auto shrink-0 text-sm text-zinc-500 hover:text-white">
            Open ↗
          </a>
        )}
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-xl bg-zinc-900/60">
        {panes.map((v) => (
          // "invisible", not "hidden": a pane that isn't laid out forgets how far it was scrolled.
          <div key={v} className={`absolute inset-0 overflow-y-auto overscroll-contain p-2 ${v === shown ? "" : "invisible"}`}>
            {v === "notes" ? (
              <ExerciseNotes exerciseId={exercise!.id} exerciseLabel={exercise!.label} courseId={course!.id} courseCode={course!.code} slug={props.slug} />
            ) : v === "book" ? (
              <BookView exerciseId={exercise!.id} slug={props.slug} />
            ) : (
              <PdfViewer url={materialFileUrl(v)} />
            )}
          </div>
        ))}
        {shown === null && <p className="p-6 text-sm text-zinc-500">This sheet has no PDF. Upload course material to show it here.</p>}
      </div>
    </>
  );
}

const PICK_STYLE: Record<string, string> = {
  not_started: "hover:border-zinc-400 border-zinc-600 text-zinc-200",
  in_progress: "border-amber-400 hover:border-amber-300 bg-amber-950 text-amber-200",
  done: "border-emerald-600 bg-emerald-600 text-white hover:border-emerald-400 hover:bg-emerald-500",
  skipped: "text-zinc-400 line-through hover:border-zinc-500 border-zinc-700",
};

function ExercisePicker(props: { exercises: Exercise[]; current: Exercise; worked: Map<number, boolean>; onSelect: (e: Exercise) => void }) {
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ inline: "nearest", block: "nearest" }); // (returns a Promise: not the cleanup)
  }, [props.current.id]);
  return (
    <ScrollRow className="-my-1 gap-1.5 px-1 py-1.5" role="tablist" label="Exercises">
      {props.exercises.map((e) => (
        <button
          key={e.id}
          ref={e.id === props.current.id ? currentRef : undefined}
          role="tab"
          aria-selected={e.id === props.current.id}
          onClick={() => props.onSelect(e)}
          className={`relative min-w-9 shrink-0 rounded-md border px-2 py-1 font-mono text-[13px] font-medium tabular-nums ${PICK_STYLE[e.status]} ${
            e.optional ? "border-dashed" : ""
          } ${e.id === props.current.id ? "ring-2 ring-zinc-100 ring-offset-2 ring-offset-zinc-950" : ""}`}
        >
          {e.label}
          {props.worked.get(e.id) && e.status !== "done" && (
            <span className="absolute -top-1 -right-1 size-2 rounded-full bg-sky-500" title="Has work saved" />
          )}
        </button>
      ))}
    </ScrollRow>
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
                ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500"
                : "border-zinc-500 hover:border-zinc-400 bg-zinc-700"
              : "hover:border-zinc-500 border-zinc-700 text-zinc-300"
          }`}
        >
          {b.label}
        </button>
      ))}
      {error && <span className="text-xs text-rose-600">{error}</span>}
    </div>
  );
}

/** What the Claude panel is told about this screen. */
function workspaceScreen(s: Sheet, current: Exercise | undefined, course: Course | null): ScreenContext {
  const code = course ? `${course.code} ` : "";
  const key = current ? `exercise:${current.id}` : `sheet:${s.id}`;
  const rule = s.ai_policy === "no_ai" ? "graded, NO AI" : s.ai_policy === "hints_only" ? "graded, HINTS ONLY" : "";
  const exercise = current && (s.kind === "practice" ? `problem ${current.label} of practice set ${s.id} “${s.title}”` : `${s.kind === "test" ? "question" : "exercise"} ${current.label} on ${s.title}`);
  const args: Record<string, string> = {
    ...((course || s.kind === "practice") && { course: course?.code ?? "no course" }), // a practice set may have none
    ...(exercise && { exercise }),
    ...(s.kind === "exercise" && { sheet: sheetArg(s.title) }),
    ...(s.kind === "practice" && { practice_set: String(s.id) }),
  };
  if (s.kind === "practice")
    return {
      key,
      args,
      label: `${code}practice set “${s.title}”${current ? `, problem ${current.label}` : ""}`,
      detail: `practice set id ${s.id}${current ? `, exercise id ${current.id}` : ""}`,
      suggestions: current ? [`Give me a hint for problem ${current.label}`, "Check my answer", "Explain the idea behind this problem"] : undefined,
    };
  return {
    key,
    args,
    label: `${code}${s.title}${current ? `, ${s.kind === "test" ? "question" : "exercise"} ${current.label}` : ""}`,
    detail: [`sheet id ${s.id}`, current && `exercise id ${current.id}`, rule].filter(Boolean).join(", "),
    suggestions:
      s.ai_policy === "no_ai" ? [] : current ? ["Give me a hint to get started", "Check my answer", "Which lecture pages does this build on?"] : undefined,
  };
}

/** "Exercise sheet 3 (week 38, part 1)" → "3 (week 38, part 1)": the prompts say "exercise sheet" themselves. */
const sheetArg = (title: string) => title.replace(/^(exercise )?sheet /i, "");
