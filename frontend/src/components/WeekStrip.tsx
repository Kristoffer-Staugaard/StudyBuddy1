import { useEffect, useRef } from "react";

import type { SemesterDetail } from "../api";
import { formatShort } from "../dates";

const HATCH = {
  backgroundImage: "repeating-linear-gradient(135deg, transparent 0 4px, rgb(127 127 127 / 0.18) 4px 8px)",
};

export function WeekStrip({ sem }: { sem: SemesterDetail }) {
  const currentStart = sem.current_week?.start;
  const currentRef = useRef<HTMLLIElement>(null);

  // On narrow screens the strip scrolls sideways; keep the current week in view.
  useEffect(() => {
    currentRef.current?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [currentStart]);

  return (
    <section aria-label="Semester weeks">
      <ol className="flex gap-1 overflow-x-auto pb-1">
        {sem.weeks.filter((w) => w.kind !== "exam").map((w) => {
          const isCurrent = w.start === currentStart;
          // ISO date strings compare correctly as strings. A week that started before today and
          // isn't the current one is fully in the past.
          const isPast = !isCurrent && w.start < sem.today;
          const tone = isCurrent
            ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900"
            : isPast
              ? "bg-zinc-200/70 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
              : "border border-zinc-200 text-zinc-700 dark:border-zinc-800 dark:text-zinc-300";
          return (
            <li
              key={w.start}
              ref={isCurrent ? currentRef : undefined}
              title={`Week ${w.iso_week}, from ${formatShort(w.start)}${w.kind === "break" ? " (break)" : ""}`}
              aria-current={isCurrent ? "date" : undefined}
              className={`flex min-w-10 flex-1 flex-col items-center rounded-md py-1.5 ${tone}`}
              style={w.kind === "break" && !isCurrent ? HATCH : undefined}
            >
              <span className="text-[10px] leading-tight opacity-70">W{w.iso_week}</span>
              <span className="text-sm font-medium">{w.kind === "break" ? "–" : w.teaching_no}</span>
            </li>
          );
        })}
        <li
          className={`flex shrink-0 items-center rounded-md px-3 text-xs font-medium ${
            sem.phase === "exams"
              ? "bg-amber-500 text-white"
              : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
          }`}
        >
          Exams
        </li>
      </ol>
      <div className="mt-1.5 flex justify-between text-xs text-zinc-500">
        <span>Teaching from {formatShort(sem.start_date)}</span>
        <span>Exams until {formatShort(sem.end_date)}</span>
      </div>
    </section>
  );
}
