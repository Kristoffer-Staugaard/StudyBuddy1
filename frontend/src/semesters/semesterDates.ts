// Week arithmetic for setting up a semester. Weeks are their Monday (YYYY-MM-DD), like the backend.

import { parseDate } from "../dates";

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function addDays(day: string, n: number): string {
  const d = parseDate(day);
  d.setDate(d.getDate() + n);
  return iso(d);
}

export const mondayOf = (day: string) => addDays(day, -((parseDate(day).getDay() + 6) % 7));

export const TEACHING_WEEKS = 14; // SDU's usual semester (backend: semester_setup.TEACHING_WEEKS)

/** ISO week number of a date. */
export function isoWeek(day: string): number {
  const monday = mondayOf(day);
  const year = addDays(monday, 3).slice(0, 4); // the week's Thursday decides its year
  const week1 = mondayOf(`${year}-01-04`); // 4 January is always in week 1
  // round: a daylight-saving change makes one week an hour short
  return 1 + Math.round((parseDate(monday).getTime() - parseDate(week1).getTime()) / (7 * 86_400_000));
}

/** Mondays from `from` to `to` (both included, any day of their week). */
export function mondays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) out.push(m);
  return out;
}

/** The Friday of the 14th teaching week, skipping break weeks (what the backend picks when it isn't given). */
export function defaultTeachingEnd(start: string, breaks: string[]): string {
  let monday = mondayOf(start);
  for (let n = 0; ; monday = addDays(monday, 7)) {
    if (!breaks.includes(monday) && ++n === TEACHING_WEEKS) return addDays(monday, 4);
  }
}

/** The backend's guess for the end of exams: end of June (spring) or January (autumn). */
export function estimatedEnd(start: string, teachingEnd: string): string {
  const year = Number(start.slice(0, 4));
  const guess = Number(start.slice(5, 7)) <= 6 ? `${year}-06-30` : `${year + 1}-01-31`;
  const atLeast = addDays(teachingEnd, 28);
  return guess > atLeast ? guess : atLeast;
}

/** "Spring 2027" for a semester starting in February 2027. */
export function defaultName(start: string): string {
  return `${Number(start.slice(5, 7)) <= 6 ? "Spring" : "Autumn"} ${start.slice(0, 4)}`;
}
