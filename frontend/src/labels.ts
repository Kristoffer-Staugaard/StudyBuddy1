import type { MaterialKind, ProgressState, Week } from "./api";
import { formatShort } from "./dates";

export const KIND_LABEL: Record<MaterialKind, string> = {
  lecture: "Lecture",
  sheet: "Exercise sheet",
  solution: "Solution",
  assignment: "Graded assignment",
  past_exam: "Past exam",
  reading: "Reading",
  other: "Other",
};

const KIND_PLURAL: Record<MaterialKind, [string, string]> = {
  lecture: ["lecture", "lectures"],
  sheet: ["sheet", "sheets"],
  solution: ["solution", "solutions"],
  assignment: ["assignment", "assignments"],
  past_exam: ["past exam", "past exams"],
  reading: ["reading", "readings"],
  other: ["other", "other"],
};

export const KIND_ORDER = Object.keys(KIND_LABEL) as MaterialKind[];

export const KIND_BADGE: Record<MaterialKind, string> = {
  lecture: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  sheet: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
  solution: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  assignment: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
  past_exam: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  reading: "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300",
  other: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

export function countLabel(kind: MaterialKind, n: number): string {
  return `${n} ${KIND_PLURAL[kind][n === 1 ? 0 : 1]}`;
}

/** "W41 · week 6", "W42 · break", "W51 · exams" */
export function weekLabel(w: Week): string {
  if (w.kind === "teaching") return `W${w.iso_week} · week ${w.teaching_no}`;
  return `W${w.iso_week} · ${w.kind === "break" ? "break" : "exams"}`;
}

/** "Week 41 · teaching week 6 · 5 Oct" */
export function weekHeading(w: Week): string {
  const what = w.kind === "teaching" ? `teaching week ${w.teaching_no}` : w.kind === "break" ? "break" : "exam period";
  return `Week ${w.iso_week} · ${what} · ${formatShort(w.start)}`;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export const STATE_STYLE: Record<ProgressState, { dot: string; text: string; badge: string }> = {
  behind: { dot: "bg-rose-500", text: "text-rose-600 dark:text-rose-400", badge: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300" },
  on_track: { dot: "bg-emerald-500", text: "text-emerald-600 dark:text-emerald-400", badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" },
  ahead: { dot: "bg-sky-500", text: "text-sky-600 dark:text-sky-400", badge: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300" },
  no_sheets: { dot: "bg-zinc-400", text: "text-zinc-500", badge: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300" },
};

/** "≈ 2.5 weeks behind", "On track", ... */
export function stateLabel(state: ProgressState, weeksBehind: number | null): string {
  switch (state) {
    case "behind":
      if (weeksBehind === null) return "Behind";
      if (weeksBehind < 0.1) return "Slightly behind";
      return `≈ ${weeksBehind} week${weeksBehind === 1 ? "" : "s"} behind`;
    case "on_track":
      return "On track";
    case "ahead":
      return "Ahead: this week done";
    case "no_sheets":
      return "No sheets yet";
  }
}
