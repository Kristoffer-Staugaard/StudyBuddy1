import { useState } from "react";
import { Link } from "react-router";

import type { Course, Deadline } from "../api";
import { daysUntil, formatDue } from "./dueDates";

interface Props {
  deadlines: Deadline[];
  courses: Course[];
  slug: string;
  today: string;
}

export function DeadlineList({ deadlines, courses, slug, today }: Props) {
  const [showDone, setShowDone] = useState(false);
  const open = deadlines.filter((d) => d.status !== "done");
  const done = deadlines.filter((d) => d.status === "done");
  const visible = showDone ? [...open, ...done] : open;

  if (deadlines.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
        No graded hand-ins yet. Add them so they show up here with their deadlines (tests are on the Tests page).
      </p>
    );
  }

  return (
    <div>
      <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
        {visible.map((d) => {
          const course = courses.find((c) => c.id === d.course_id);
          const days = daysUntil(d.due_at, today);
          const urgent = d.status !== "done" && days <= 3;
          return (
            <li key={d.sheet_id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <span className="font-mono text-xs font-semibold" style={{ color: course?.color }}>
                {course?.code}
              </span>
              <Link to={`/s/${slug}/c/${course?.code}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
                {d.title}
                {d.weight_pct != null && <span className="ml-2 text-xs font-normal text-zinc-500">{d.weight_pct}%</span>}
              </Link>
              {d.exercises_total > 0 && d.status !== "done" && (
                <span className="text-xs text-zinc-500 tabular-nums">
                  {d.exercises_done}/{d.exercises_total} done
                </span>
              )}
              <span
                className={`text-sm tabular-nums ${
                  d.status === "done"
                    ? "text-emerald-600 dark:text-emerald-400"
                    : days < 0
                      ? "font-medium text-rose-600 dark:text-rose-400"
                      : urgent
                        ? "font-medium text-amber-600 dark:text-amber-400"
                        : "text-zinc-600 dark:text-zinc-400"
                }`}
              >
                {d.status === "done" ? "✓ Handed in" : formatDue(d.due_at, today)}
              </span>
            </li>
          );
        })}
      </ul>
      {done.length > 0 && (
        <button onClick={() => setShowDone(!showDone)} className="mt-2 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
          {showDone ? "Hide handed in" : `Show ${done.length} handed in`}
        </button>
      )}
    </div>
  );
}
