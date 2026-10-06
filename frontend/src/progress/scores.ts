// Scores on graded work: "8 of 10", and a course's average so far.

import type { Deadline } from "../api";

type Scored = Pick<Deadline, "score" | "score_max" | "weight_pct">;

/** "8/10", "7.5/10", "8" (no maximum given), null when there's no score. */
export function formatScore(t: Pick<Deadline, "score" | "score_max">): string | null {
  if (t.score === null) return null;
  return t.score_max ? `${t.score}/${t.score_max}` : `${t.score}`;
}

export interface Average {
  pct: number; // 0-100
  count: number; // how many tests it's over
  weightPct: number | null; // their combined share of the course grade, when every one has a weight
}

/** The average of the tests that have a score and a maximum, weighted by each one's share of the
 * grade when all of them have one (else each counts the same). Null when none is scored yet. */
export function averageScore(tests: Scored[]): Average | null {
  const scored = tests.filter((t) => t.score !== null && t.score_max);
  if (scored.length === 0) return null;
  const weighted = scored.every((t) => t.weight_pct);
  const weight = (t: Scored) => (weighted ? t.weight_pct! : 1);
  const total = scored.reduce((sum, t) => sum + weight(t), 0);
  const sum = scored.reduce((acc, t) => acc + (weight(t) * t.score!) / t.score_max!, 0);
  return { pct: Math.round((100 * sum) / total), count: scored.length, weightPct: weighted ? total : null };
}

/** "over 2 tests · 20% of the grade" */
export function averageNote(avg: Average): string {
  return `over ${avg.count} test${avg.count === 1 ? "" : "s"}${avg.weightPct !== null ? ` · ${avg.weightPct}% of the grade` : ""}`;
}

