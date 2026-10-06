// Small helpers mirroring backend/studybuddy/progress.py, for display only. The backend's
// numbers (weeks behind etc.) stay the source of truth.

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { api, type Sheet } from "../api";

/** Exercises that count: not optional, not skipped. An unsplit sheet counts as one. */
/** "Exercise sheet 4 (week 38, part 2)" → ["Exercise sheet 4", "part 2"]: the week is shown anyway. */
export function splitSheetTitle(title: string): [string, string | null] {
  const m = title.match(/^(.*?)\s*\(week [^),]*(?:,\s*([^)]*))?\)\s*$/i);
  return m ? [m[1], m[2] ?? null] : [title, null];
}

export function sheetCounts(s: Sheet): { done: number; total: number } {
  if (s.exercises.length === 0) {
    if (s.status === "skipped") return { done: 0, total: 0 };
    return { done: s.status === "done" ? 1 : 0, total: 1 };
  }
  const counted = s.exercises.filter((e) => !e.optional && e.status !== "skipped");
  return { done: counted.filter((e) => e.status === "done").length, total: counted.length };
}

export function isComplete(s: Sheet): boolean {
  if (s.kind === "graded") return s.status === "done";
  const { done, total } = sheetCounts(s);
  return done >= total;
}

/** Refresh everything that depends on sheets after a change (courseId null: a practice set
 * without a course). */
export function useRefreshProgress(slug: string, courseId: number | null) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["sheets", courseId] }),
      queryClient.invalidateQueries({ queryKey: ["progress", slug] }),
      queryClient.invalidateQueries({ queryKey: ["practice-sets"] }),
    ]);
}

/** Wrap an API call so it refreshes progress afterwards and exposes pending/error state. */
export function useProgressMutation<A>(slug: string, courseId: number | null, fn: (arg: A) => Promise<unknown>) {
  const refresh = useRefreshProgress(slug, courseId);
  return useMutation({ mutationFn: fn, onSuccess: refresh });
}

export const sheetsQuery = (courseId: number) => ({
  queryKey: ["sheets", courseId],
  queryFn: () => api.sheets(courseId),
});

export const progressQuery = (slug: string) => ({
  queryKey: ["progress", slug],
  queryFn: () => api.progress(slug),
});
