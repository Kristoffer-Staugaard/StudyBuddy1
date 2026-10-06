import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";

import { api, type Phase, type Progress, type SemesterDetail } from "../api";
import { BackupStatusLine } from "../components/BackupStatusLine";
import { CourseCard } from "../components/CourseCard";
import { ErrorState, Loading } from "../components/States";
import { ThisWeek } from "../components/ThisWeek";
import { WeekStrip } from "../components/WeekStrip";
import { formatLong, formatWithYear } from "../dates";
import { STATE_STYLE, stateLabel } from "../labels";
import { DeadlineList } from "../progress/DeadlineList";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { progressQuery } from "../progress/sheetLogic";
import { isMissed, TestList } from "../progress/TestList";

export function SemesterDashboard() {
  const { slug } = useParams();
  const { data: sem, error, isPending } = useQuery({
    queryKey: ["semester", slug],
    queryFn: () => api.semester(slug!),
  });
  const { data: materials } = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });
  const { data: progress } = useQuery(progressQuery(slug!));
  const [addingDeadline, setAddingDeadline] = useState(false);

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} />;

  const totalEcts = sem.courses.reduce((sum, c) => sum + c.ects, 0);

  return (
    <div className="space-y-8">
      <section className="space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{sem.name}</h1>
          <PhaseBadge phase={sem.phase} />
        </div>
        <p className="text-zinc-600 dark:text-zinc-400">{statusLine(sem)}</p>
      </section>

      <WeekStrip sem={sem} />

      {progress && <OverallBanner progress={progress} />}

      <ThisWeek sem={sem} />

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">Courses</h2>
          <span className="text-sm text-zinc-500">
            {sem.courses.length} courses · {totalEcts} ECTS
          </span>
        </div>
        {sem.courses.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-sm text-zinc-500 dark:border-zinc-700">
            No courses in this semester yet. Add them to its file in <code>semesters/</code> and run{" "}
            <code>make import-semester</code>.
          </p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            {sem.courses.map((c) => (
              <CourseCard
                key={c.id}
                course={c}
                materials={materials?.filter((m) => m.course_id === c.id)}
                progress={progress?.courses.find((p) => p.course_id === c.id)}
                href={`/s/${sem.slug}/c/${c.code}`}
                libraryHref={`/s/${sem.slug}/library?course=${c.code}`}
              />
            ))}
          </div>
        )}
      </section>

      {progress && <OpenTests progress={progress} sem={sem} />}

      <section>
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">Deadlines</h2>
          <button onClick={() => setAddingDeadline(true)} className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
            + Add deadline
          </button>
        </div>
        {progress && <DeadlineList deadlines={progress.deadlines} courses={sem.courses} slug={sem.slug} today={progress.today} />}
      </section>

      <BackupStatusLine />

      {addingDeadline && <NewSheetDialog sem={sem} kind="graded" onClose={() => setAddingDeadline(false)} />}
    </div>
  );
}

/** Tests not done yet (shown only when there are any). */
function OpenTests({ progress, sem }: { progress: Progress; sem: SemesterDetail }) {
  const open = progress.tests.filter((t) => t.status !== "done" && t.status !== "skipped");
  if (open.length === 0) return null;
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">Tests not done</h2>
        <Link to={`/s/${sem.slug}/tests`} className="text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
          All tests →
        </Link>
      </div>
      <TestList tests={open} courses={sem.courses} slug={sem.slug} today={progress.today} />
    </section>
  );
}

function OverallBanner({ progress: p }: { progress: Progress }) {
  const style = STATE_STYLE[p.overall_state];
  const tracked = p.courses.filter((c) => c.state !== "no_sheets").length;
  const missed = p.tests.filter((t) => isMissed(t, p.today)).length;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-5 py-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div>
        <p className={`flex items-center gap-2 text-lg font-semibold ${style.text}`}>
          <span className={`size-2.5 rounded-full ${style.dot}`} />
          {p.overall_state === "no_sheets" ? "Nothing to track yet" : `${stateLabel(p.overall_state, p.overall_weeks_behind)} overall`}
        </p>
        <p className="text-sm text-zinc-500">
          {p.overall_state === "no_sheets"
            ? "Upload exercise sheets to start tracking."
            : `Across ${tracked} course${tracked === 1 ? "" : "s"}, weighted by ECTS. Tick off exercises on each course page to update it.`}
          {missed > 0 && (
            <span className="ml-1 font-medium text-rose-600 dark:text-rose-400">
              {missed} test{missed === 1 ? "" : "s"} past the deadline and not done.
            </span>
          )}
        </p>
      </div>
    </section>
  );
}

function statusLine(sem: SemesterDetail): string {
  const week = sem.current_week;
  switch (sem.phase) {
    case "teaching":
      return `Teaching week ${week?.teaching_no} of ${sem.teaching_weeks_total} · Week ${week?.iso_week} · ${formatLong(sem.today)}`;
    case "break":
      return `Break week · Week ${week?.iso_week} · ${formatLong(sem.today)}`;
    case "exams":
      return `Exam period until ${formatWithYear(sem.end_date)}`;
    case "upcoming":
      return `Starts ${formatWithYear(sem.start_date)}`;
    case "finished":
      return `Ended ${formatWithYear(sem.end_date)}`;
  }
}

const PHASE_STYLE: Record<Phase, { label: string; className: string }> = {
  teaching: { label: "Teaching", className: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  break: { label: "Break", className: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  exams: { label: "Exams", className: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300" },
  upcoming: { label: "Upcoming", className: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
  finished: { label: "Finished", className: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
};

function PhaseBadge({ phase }: { phase: Phase }) {
  const { label, className } = PHASE_STYLE[phase];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${className}`}>{label}</span>;
}
