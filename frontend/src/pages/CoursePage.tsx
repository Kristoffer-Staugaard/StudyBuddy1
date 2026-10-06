import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { api, type Sheet, type SheetKind } from "../api";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { NextClass } from "../components/ThisWeek";
import { STATE_STYLE, stateLabel } from "../labels";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { SheetCard } from "../progress/SheetCard";
import { isComplete, progressQuery, sheetsQuery } from "../progress/sheetLogic";

export function CoursePage() {
  const { slug, code } = useParams();
  const semQuery = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const course = semQuery.data?.courses.find((c) => c.code === code);
  const progress = useQuery({ ...progressQuery(slug!) });
  const sheets = useQuery({ ...sheetsQuery(course?.id ?? -1), enabled: !!course });
  const [adding, setAdding] = useState<SheetKind | null>(null);
  const [showDone, setShowDone] = useState(false);

  if (semQuery.isPending || progress.isPending || (course && sheets.isPending)) return <Loading />;
  const error = semQuery.error ?? progress.error ?? sheets.error;
  if (error) return <ErrorState error={error} />;
  const sem = semQuery.data!;
  if (!course) return <ErrorState error={new Error(`${code} isn't a course in ${sem.name}.`)} />;

  const p = progress.data!.courses.find((c) => c.course_id === course.id)!;
  const today = progress.data!.today;
  const now = progress.data!.current_week_start;
  const all = sheets.data ?? [];
  const weekOf = (s: Sheet) => sem.weeks.find((w) => w.start === s.week_start);

  const graded = all.filter((s) => s.kind === "graded").sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  const exercise = all.filter((s) => s.kind === "exercise");
  const catchUp = exercise.filter((s) => s.week_start < now && !isComplete(s));
  const thisWeek = exercise.filter((s) => s.week_start === now);
  const upcoming = exercise.filter((s) => s.week_start > now);
  const done = exercise.filter((s) => s.week_start < now && isComplete(s)).reverse();
  const style = STATE_STYLE[p.state];

  const cards = (list: Sheet[]) => (
    <div className="space-y-3">
      {list.map((s) => (
        <SheetCard key={s.id} sheet={s} slug={sem.slug} week={weekOf(s)} today={today} />
      ))}
    </div>
  );

  return (
    <div className="space-y-8">
      <header className="space-y-3">
        <Breadcrumbs items={[{ label: "Overview", to: `/s/${sem.slug}` }, { label: <CourseCrumb {...course} /> }]} />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-mono text-xs font-semibold" style={{ color: course.color }}>
              {course.code} · {course.ects} ECTS
            </p>
            <h1 className="text-2xl font-semibold tracking-tight">{course.name}</h1>
          </div>
          <div className="flex gap-2">
            <Link
              to={`/s/${sem.slug}/library?course=${course.code}`}
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700"
            >
              Library
            </Link>
            <button onClick={() => setAdding("exercise")} className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700">
              + Sheet
            </button>
            <button
              onClick={() => setAdding("graded")}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
            >
              + Deadline
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span className={`flex items-center gap-2 text-lg font-medium ${style.text}`}>
            <span className={`size-2.5 rounded-full ${style.dot}`} />
            {stateLabel(p.state, p.weeks_behind)}
          </span>
          {p.state !== "no_sheets" && (
            <span className="text-sm text-zinc-500">
              {p.sheets_behind > 0 && `${p.sheets_behind} sheet${p.sheets_behind === 1 ? "" : "s"} to catch up · `}
              past weeks {Math.round((100 * p.done_effort) / (p.expected_effort || 1))}% done
            </span>
          )}
        </div>
        <NextClass course={course} slug={sem.slug} />
        {p.unsplit_sheets > 0 && (
          <p className="rounded-lg bg-zinc-100 px-3 py-2 text-sm text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
            {p.unsplit_sheets} sheet{p.unsplit_sheets === 1 ? " isn't" : "s aren't"} split into exercises yet, so each
            counts as one. Split them (⋯ → Split into exercises) for more precise tracking.
          </p>
        )}
      </header>

      {all.length === 0 && (
        <p className="rounded-xl border-2 border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No sheets yet. Upload exercise sheets as PDFs (type “Exercise sheet”), or add one without a PDF with “+ Sheet”.
        </p>
      )}

      {graded.length > 0 && <Section title="Graded work">{cards(graded)}</Section>}
      {catchUp.length > 0 && (
        <Section title="To catch up" hint="Oldest first">
          {cards(catchUp)}
        </Section>
      )}
      {thisWeek.length > 0 && <Section title="This week">{cards(thisWeek)}</Section>}
      {upcoming.length > 0 && <Section title="Coming up">{cards(upcoming)}</Section>}
      {done.length > 0 && (
        <Section
          title={`Done (${done.length})`}
          action={
            <button onClick={() => setShowDone(!showDone)} className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
              {showDone ? "Hide" : "Show"}
            </button>
          }
        >
          {showDone && cards(done)}
        </Section>
      )}

      {all.some((s) => s.exercises.length > 0) && <Legend />}
      {adding && <NewSheetDialog sem={sem} courseId={course.id} kind={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

function Section({ title, hint, action, children }: { title: string; hint?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">
          {title}
          {hint && <span className="ml-2 font-normal tracking-normal normal-case">{hint}</span>}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Legend() {
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block size-3 rounded-sm border ${cls}`} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-zinc-200 pt-4 text-xs text-zinc-500 dark:border-zinc-800">
      {item("border-zinc-300", "Not started")}
      {item("border-amber-400 bg-amber-100", "In progress")}
      {item("border-emerald-600 bg-emerald-600", "Done on my own")}
      {item("border-emerald-400 bg-emerald-200 dark:border-emerald-600 dark:bg-emerald-600/35", "With hints")}
      {item("border-emerald-500 border-dashed", "Saw the solution")}
      {item("border-dotted border-zinc-400", "Optional")}
      <span>Click an exercise to change it · keys 1–3, i, s, n</span>
    </div>
  );
}
