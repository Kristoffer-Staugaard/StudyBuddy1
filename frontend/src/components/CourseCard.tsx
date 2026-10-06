import type { ReactNode } from "react";
import { Link } from "react-router";

import type { Course, CourseProgress, Material } from "../api";
import { countLabel, KIND_ORDER, STATE_STYLE, stateLabel } from "../labels";

const EDITOR_LABEL: Record<string, string> = { math: "Math", python: "Python", r: "R" };

function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
      {children}
    </span>
  );
}

interface Props {
  course: Course;
  materials?: Material[];
  progress?: CourseProgress;
  href: string;
  libraryHref: string;
}

export function CourseCard({ course, materials, progress: p, href, libraryHref }: Props) {
  const counts = KIND_ORDER.map((k) => [k, materials?.filter((m) => m.kind === k).length ?? 0] as const).filter(
    ([, n]) => n > 0,
  );
  const pct = p && p.expected_effort > 0 ? Math.round((100 * p.done_effort) / p.expected_effort) : null;

  return (
    <article className="relative overflow-hidden rounded-xl border border-zinc-200 bg-white p-5 shadow-sm transition hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-700">
      <div className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: course.color }} />

      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-mono text-xs font-semibold" style={{ color: course.color }}>
            {course.code}
          </p>
          {/* The title link stretches over the whole card (after:inset-0). */}
          <Link to={href} className="mt-0.5 block leading-snug font-semibold after:absolute after:inset-0">
            {course.name}
          </Link>
        </div>
        <span className="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
          {course.ects} ECTS
        </span>
      </div>

      {p && (
        <div className="mt-3 space-y-1.5">
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <span className={`flex items-center gap-1.5 font-medium ${STATE_STYLE[p.state].text}`}>
              <span className={`size-2 rounded-full ${STATE_STYLE[p.state].dot}`} />
              {/* Behind only because of a missed test: no weeks to speak of. */}
              {p.tests_overdue > 0 && p.behind_effort === 0 ? "Behind" : stateLabel(p.state, p.weeks_behind)}
              {p.tests_overdue > 0 && ` · ${p.tests_overdue} test${p.tests_overdue === 1 ? "" : "s"} missed`}
            </span>
            {p.current_total > 0 && (
              <span className="text-xs text-zinc-500 tabular-nums">
                this week {Math.round((100 * p.current_done) / p.current_total)}%
              </span>
            )}
          </div>
          {pct !== null && (
            <div
              className="h-1.5 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800"
              role="progressbar"
              aria-valuenow={pct}
              aria-label="Past weeks done"
            >
              <div className={`h-full rounded-full ${STATE_STYLE[p.state].dot}`} style={{ width: `${pct}%` }} />
            </div>
          )}
        </div>
      )}

      {course.exam_format && <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">Exam: {course.exam_format}</p>}

      <div className="mt-3 flex flex-wrap gap-1.5">
        {course.language.split("/").map((lang) => (
          <Chip key={lang}>{lang.toUpperCase()}</Chip>
        ))}
        {course.editors.map((e) => (
          <Chip key={e}>{EDITOR_LABEL[e] ?? e}</Chip>
        ))}
      </div>

      <Link
        to={libraryHref}
        className="relative z-10 mt-4 flex items-center justify-between border-t border-zinc-100 pt-3 text-xs text-zinc-500 hover:text-zinc-900 dark:border-zinc-800 dark:hover:text-white"
      >
        <span>{counts.length ? counts.map(([k, n]) => countLabel(k, n)).join(" · ") : "No material yet"}</span>
        <span aria-hidden className="shrink-0 whitespace-nowrap">Library →</span>
      </Link>
    </article>
  );
}
