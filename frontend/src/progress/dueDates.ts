// Due dates are stored as local time without a timezone ("2026-10-09T23:59:00"). JavaScript reads
// date-time strings without an offset as local time, which is exactly what we want.

import { parseDate } from "../dates";

const dayTime = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Whole days from `today` (YYYY-MM-DD) to the due date. */
export function daysUntil(dueAt: string, today: string): number {
  const due = new Date(dueAt);
  const dueDay = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  return Math.round((dueDay.getTime() - parseDate(today).getTime()) / 86_400_000);
}

export function relativeDays(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** "Fri 9 Oct, 23:59" */
export const formatDayTime = (at: string) => dayTime.format(new Date(at));

/** "Fri 9 Oct, 23:59 (in 4 days)" */
export function formatDue(dueAt: string, today: string): string {
  return `${dayTime.format(new Date(dueAt))} (${relativeDays(daysUntil(dueAt, today))})`;
}

/** Value for <input type="datetime-local">: "2026-10-09T23:59" */
export const toLocalInput = (dueAt: string) => dueAt.slice(0, 16);
