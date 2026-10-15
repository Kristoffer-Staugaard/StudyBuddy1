// The Overview: today's date and how far behind you are, the week's classes with their material,
// and three cards: this week's sheets (with when each is discussed in class), where you left off,
// and tests and hand-ins.

import { useQueries, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { api, type Course, type Deadline, type SemesterDetail, type Sheet } from "../api";
import { ErrorState, Loading } from "../components/States";
import { isoDate, mondayOf, nowFor, timetableQuery, WeekCalendar } from "../components/WeekCalendar";
import { formatLong } from "../dates";
import { STATE_STYLE, stateLabel } from "../labels";
import { formatDue } from "../progress/dueDates";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { progressQuery, sheetCounts, sheetsQuery } from "../progress/sheetLogic";
import { isMissed } from "../progress/TestList";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "today 16:00", "Wed 08:00" */
function when(d: Date, today: string): string {
  return `${isoDate(d) === today ? "today" : weekday.format(d)} ${clock.format(d)}`;
}

export function SemesterDashboard() {
  const { slug } = useParams();
  const { data: sem, error, isPending } = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const { data: progress } = useQuery(progressQuery(slug!));

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} />;

  const missed = progress?.tests.filter((t) => isMissed(t, progress.today)).length ?? 0;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[28px] font-semibold tracking-tight">{formatLong(sem.today)}</h1>
        {progress && progress.overall_state !== "no_sheets" && (
          <p className={`rounded-full px-3 py-1 text-sm font-medium ${STATE_STYLE[progress.overall_state].badge}`}>
            {stateLabel(progress.overall_state, progress.overall_weeks_behind)} overall
            {missed > 0 && ` · ${missed} test${missed === 1 ? "" : "s"} missed`}
          </p>
        )}
      </header>

      <WeekCalendar sem={sem} />

      <div className="grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        <SheetsCard sem={sem} />
        <ContinueCard sem={sem} />
        <TestsCard sem={sem} />
      </div>
    </div>
  );
}

function Card({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Code({ course }: { course?: Course | null }) {
  return course ? (
    <span className="font-mono text-[13px]" style={{ color: course.color }}>
      {course.code}
    </span>
  ) : (
    <span className="text-[13px] text-zinc-400">Practice</span>
  );
}

function Bar({ done, total, color }: { done: number; total: number; color: string }) {
  return (
    <span className="block h-1 overflow-hidden rounded-full bg-zinc-700/60">
      <span className="block h-full rounded-full" style={{ width: `${total ? (100 * done) / total : 0}%`, background: color }} />
    </span>
  );
}

/** This week's exercise sheets, how far you are, and when each is discussed in class. */
function SheetsCard({ sem }: { sem: SemesterDetail }) {
  const monday = mondayOf(sem.today);
  const sheets = useQueries({ queries: sem.courses.map((c) => sheetsQuery(c.id)) });
  const { data: timetable } = useQuery(timetableQuery(sem.slug, monday));
  const courses = new Map(sem.courses.map((c) => [c.id, c]));
  const now = nowFor(sem.today);
  const thisWeek: Sheet[] = sheets.flatMap((q) => q.data ?? []).filter((s) => s.kind === "exercise" && s.week_start === monday);

  const discussed = (sheet: Sheet) =>
    (timetable?.sessions ?? []).filter((s) => !s.cancelled && s.links.some((l) => l.type === "sheet" && l.id === sheet.id)).map((s) => new Date(s.starts_at));

  return (
    <Card title="This week's sheets">
      {thisWeek.length === 0 ? (
        <p className="text-sm text-zinc-400">No exercise sheets this week.</p>
      ) : (
        thisWeek.map((sheet) => {
          const course = courses.get(sheet.course_id!);
          const { done, total } = sheetCounts(sheet);
          const times = discussed(sheet);
          const upcoming = times.filter((t) => t > now);
          const soon = upcoming.length > 0 && isoDate(upcoming[0]) === sem.today && done < total;
          return (
            <Link key={sheet.id} to={`/s/${sem.slug}/w/${sheet.id}`} className="flex flex-col gap-1.5 hover:no-underline">
              <span className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  <Code course={course} /> {sheet.title.replace(/\s*\(week [^)]*\)\s*$/i, "")}
                </span>
                <span className="shrink-0 text-sm text-zinc-400 tabular-nums">
                  {done}/{total}
                </span>
              </span>
              <Bar done={done} total={total} color={course?.color ?? "#8696a7"} />
              {times.length > 0 && (
                <span className={`text-xs ${soon ? "text-amber-400" : "text-zinc-400"}`}>
                  Discussed {times.map((t) => when(t, sem.today)).join(" and ")}
                </span>
              )}
            </Link>
          );
        })
      )}
    </Card>
  );
}

/** The exercise you worked on last and where to pick up, and others you've started. */
function ContinueCard({ sem }: { sem: SemesterDetail }) {
  const { data } = useQuery({ queryKey: ["recent-work", sem.slug], queryFn: () => api.recentWork(sem.slug) });
  const courses = new Map(sem.courses.map((c) => [c.id, c]));
  const last = data?.last;
  return (
    <Card title="Continue where you left off">
      {!data ? null : !last ? (
        <p className="text-sm text-zinc-400">Nothing yet. Open a sheet and start writing; it shows up here.</p>
      ) : (
        <>
          <Link
            to={`/s/${sem.slug}/w/${last.sheet_id}?e=${last.next_id ?? last.exercise_id}`}
            className="lift press-card flex flex-col gap-1.5 rounded-lg border border-zinc-700 bg-[#1a2230] p-3.5 hover:border-zinc-500 hover:no-underline"
          >
            <span className="text-xs text-zinc-400">Last worked on {when(new Date(last.worked_at), sem.today)}</span>
            <span className="font-semibold">
              <Code course={courses.get(last.course_id ?? -1)} /> {last.sheet_title.replace(/\s*\(week [^)]*\)\s*$/i, "")}
            </span>
            <span className="text-[13px] text-zinc-400">
              {last.status === "done" ? `Finished ${last.label}` : `Working on ${last.label}`}
              {last.still_open.length > 0 && ` · ${last.still_open.join(", ")} still open`}
            </span>
            <span className="flex items-center gap-2">
              <span className="flex-1">
                <Bar done={last.done} total={last.total} color={courses.get(last.course_id ?? -1)?.color ?? "#8696a7"} />
              </span>
              <span className="text-[13px] text-zinc-400 tabular-nums">
                {last.done}/{last.total}
              </span>
            </span>
            <span className="mt-1 self-start rounded-lg bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950">
              {last.next_label ? `Continue with ${last.next_label} →` : "All done here: open the sheet →"}
            </span>
          </Link>
          {data.started.length > 0 && (
            <>
              <p className="mt-1 text-xs font-semibold tracking-wider text-zinc-500 uppercase">Started, not finished</p>
              {data.started.map((e) => (
                <Link key={e.exercise_id} to={`/s/${sem.slug}/w/${e.sheet_id}?e=${e.exercise_id}`} className="-mx-2 -my-1 flex justify-between gap-3 rounded-md px-2 py-1 text-sm hover:bg-zinc-800/60">
                  <span className="min-w-0 truncate">
                    <Code course={courses.get(e.course_id ?? -1)} /> {e.sheet_title.replace(/\s*\(week [^)]*\)\s*$/i, "")} · {e.label}
                  </span>
                  <span className="shrink-0 text-[13px] text-zinc-400">{when(new Date(e.worked_at), sem.today)}</span>
                </Link>
              ))}
            </>
          )}
        </>
      )}
    </Card>
  );
}

/** Tests and hand-ins that aren't done (missed ones first), else the latest done. */
function TestsCard({ sem }: { sem: SemesterDetail }) {
  const { data: progress } = useQuery(progressQuery(sem.slug));
  const [adding, setAdding] = useState(false);
  const courses = new Map(sem.courses.map((c) => [c.id, c]));
  const all: (Deadline & { test: boolean })[] = [
    ...(progress?.tests ?? []).map((d) => ({ ...d, test: true })),
    ...(progress?.deadlines ?? []).map((d) => ({ ...d, test: false })),
  ];
  const finished = (d: Deadline) => d.status === "done" || d.status === "skipped";
  const open = all.filter((d) => !finished(d)).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const recent = all.filter(finished).sort((a, b) => b.due_at.localeCompare(a.due_at)).slice(0, open.length ? 0 : 2);

  return (
    <Card
      title="Tests and hand-ins"
      action={
        <Link to={`/s/${sem.slug}/tests`} className="text-xs text-zinc-400 hover:text-white">
          All tests →
        </Link>
      }
    >
      {[...open, ...recent].map((d) => {
        const missed = d.test && progress && isMissed(d, progress.today);
        return (
          <Link key={d.sheet_id} to={d.test ? `/s/${sem.slug}/w/${d.sheet_id}` : `/s/${sem.slug}/c/${courses.get(d.course_id)?.code}`} className="-mx-2 -my-1 flex flex-col gap-0.5 rounded-md px-2 py-1 text-sm hover:bg-zinc-800/60">
            <span className="flex justify-between gap-3">
              <span className="min-w-0 truncate">
                <Code course={courses.get(d.course_id)} /> {d.title}
              </span>
              {finished(d) && <span className="shrink-0 text-emerald-400">✓ Done</span>}
            </span>
            {!finished(d) && progress && (
              <span className={`text-xs ${missed ? "font-medium text-rose-400" : "text-zinc-400"}`}>
                {missed ? "Missed: " : d.test ? "Test · " : "Hand-in · "}
                {formatDue(d.due_at, progress.today)}
              </span>
            )}
          </Link>
        );
      })}
      {open.length === 0 && <p className="text-sm text-zinc-400">Nothing else due.</p>}
      <button onClick={() => setAdding(true)} className="mt-auto self-start text-xs text-zinc-400 hover:text-white">
        + Hand-in
      </button>
      {adding && <NewSheetDialog sem={sem} kind="graded" onClose={() => setAdding(false)} />}
    </Card>
  );
}
