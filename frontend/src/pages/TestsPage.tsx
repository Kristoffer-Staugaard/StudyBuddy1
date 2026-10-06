// Tests: the official tests on itslearning, all in one place. Not practice: one that isn't done by
// its deadline puts its course behind. Each opens in the workspace, with its questions typed or
// pasted in, to work on them next to the question.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";

import { api, type Course, type Deadline } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { averageNote, averageScore } from "../progress/scores";
import { progressQuery } from "../progress/sheetLogic";
import { TestList } from "../progress/TestList";

export function TestsPage() {
  const { slug } = useParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const progress = useQuery(progressQuery(slug!));
  const [adding, setAdding] = useState(false);

  if (sem.isPending || progress.isPending) return <Loading />;
  const error = sem.error ?? progress.error;
  if (error) return <ErrorState error={error} />;

  const { tests, today } = progress.data!;
  const courses = sem.data!.courses;
  const open = tests.filter((t) => t.status !== "done" && t.status !== "skipped");
  const finished = tests.filter((t) => t.status === "done" || t.status === "skipped").reverse(); // latest first

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Tests" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight">Tests</h1>
          <p className="mt-1 text-sm text-zinc-400">
            Official tests on itslearning. One that isn't done by its deadline counts as behind for its course.
          </p>
        </div>
        <button onClick={() => setAdding(true)} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white">
          + New test
        </button>
      </header>

      <h2 className={SECTION}>To do</h2>
      {open.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 bg-[#10151c] px-5 py-[18px] text-zinc-400">
          Nothing to do. Add a test when it's announced on itslearning, with its deadline, and it shows on the Overview until it's done.
        </p>
      ) : (
        <TestList tests={open} courses={courses} slug={slug!} today={today} />
      )}
      {finished.length > 0 && (
        <>
          <h2 className={SECTION}>Done</h2>
          <TestList tests={finished} courses={courses} slug={slug!} today={today} />
        </>
      )}

      <GradedSoFar tests={tests} courses={courses} />
      <p className="text-[13px] text-zinc-500">
        Open a test to type or paste its questions and work on them next to each question; “What it covers” shows there too. The
        tutor keeps to each test's AI rule.
      </p>

      {adding && <NewSheetDialog sem={sem.data!} kind="test" onClose={() => setAdding(false)} />}
    </div>
  );
}

const SECTION = "mt-1 text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase";

/** Each course's average score so far. */
function GradedSoFar({ tests, courses }: { tests: Deadline[]; courses: Course[] }) {
  const rows = courses.flatMap((c) => {
    const avg = averageScore(tests.filter((t) => t.course_id === c.id));
    return avg ? [{ course: c, avg }] : [];
  });
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4">
      <h2 className="text-[15px] font-semibold">Graded so far</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-400">
          No scores yet. Once you add them, each course shows its average here and on its course page, weighted by each test's share
          of the grade.
        </p>
      ) : (
        rows.map(({ course, avg }) => (
          <div key={course.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="min-w-0 flex-[1_1_180px] truncate">
              <span className="font-mono text-[13px]" style={{ color: course.color }}>
                {course.code}
              </span>{" "}
              {course.name}
            </span>
            <span className="h-1 w-24 overflow-hidden rounded-full bg-zinc-700/60" aria-hidden="true">
              <span className="block h-full rounded-full" style={{ width: `${avg.pct}%`, background: course.color }} />
            </span>
            <span className="w-10 text-right font-medium tabular-nums">{avg.pct}%</span>
            <span className="text-[13px] text-zinc-400">{averageNote(avg)}</span>
          </div>
        ))
      )}
    </section>
  );
}
