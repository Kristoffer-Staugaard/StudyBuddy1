// itslearning tests with their deadlines: on the Tests page (all of them) and the dashboard (the
// ones not done). A test not done by its deadline counts as behind (the backend decides that;
// this only colours it).

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type Course, type Deadline } from "../api";
import { parseDate } from "../dates";
import { formatDue } from "./dueDates";
import { AI_POLICY_LABEL } from "./SheetCard";

/** Past its deadline and not done, as the backend counts it (with ?today=: from the start of that day). */
export function isMissed(test: Pick<Deadline, "status" | "due_at">, today: string): boolean {
  if (test.status === "done" || test.status === "skipped") return false;
  const now = new Date();
  const realToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return new Date(test.due_at) < (today === realToday ? now : parseDate(today));
}

interface Props {
  tests: Deadline[];
  courses: Course[];
  slug: string;
  today: string;
  /** Show the "Mark done" button (the Tests page); the dashboard only links. */
  actions?: boolean;
}

export function TestList({ tests, courses, slug, today, actions = false }: Props) {
  return (
    <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
      {tests.map((t) => (
        <TestRow key={t.sheet_id} test={t} course={courses.find((c) => c.id === t.course_id)} slug={slug} today={today} actions={actions} />
      ))}
    </ul>
  );
}

function TestRow({ test: t, course, slug, today, actions }: { test: Deadline; course?: Course; slug: string; today: string; actions: boolean }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const missed = isMissed(t, today);
  const finished = t.status === "done" || t.status === "skipped";

  const mark = async (status: "done" | "not_started") => {
    setError(null);
    try {
      await api.updateSheet(t.sheet_id, { status });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["progress", slug] }),
        queryClient.invalidateQueries({ queryKey: ["sheet", t.sheet_id] }),
      ]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 ${missed ? "bg-rose-50/60 dark:bg-rose-950/20" : ""}`}>
      <span className="font-mono text-xs font-semibold" style={{ color: course?.color }}>
        {course?.code}
      </span>
      <Link to={`/s/${slug}/w/${t.sheet_id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
        {t.title}
        {t.weight_pct != null && <span className="ml-2 text-xs font-normal text-zinc-500">{t.weight_pct}%</span>}
        <span className="ml-2 text-xs font-normal text-zinc-500">AI: {AI_POLICY_LABEL[t.ai_policy]}</span>
      </Link>
      <span
        className={`text-sm tabular-nums ${
          t.status === "done"
            ? "text-emerald-600 dark:text-emerald-400"
            : t.status === "skipped"
              ? "text-zinc-500"
              : missed
                ? "font-medium text-rose-600 dark:text-rose-400"
                : "text-zinc-600 dark:text-zinc-400"
        }`}
      >
        {t.status === "done" ? "✓ Done" : t.status === "skipped" ? "Skipped" : `${missed ? "Missed: " : ""}${formatDue(t.due_at, today)}`}
      </span>
      {actions && (
        <button
          onClick={() => void mark(finished ? "not_started" : "done")}
          className="rounded-md border border-zinc-300 px-2 py-0.5 text-xs text-zinc-600 hover:border-zinc-500 dark:border-zinc-700 dark:text-zinc-300"
        >
          {finished ? "Undo" : "✓ Mark done"}
        </button>
      )}
      {error && <span className="w-full text-xs text-rose-600">{error}</span>}
    </li>
  );
}
