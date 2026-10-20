// Short labels for notes: which lectures and weeks a topic comes from, and what needs you.

import type { NoteLectureRef, TopicSummary, Week } from "../api";

/** "Lecture 2", "Lectures 2–3", "Lectures 2, 5", "Slides 1.1", "3 lectures"; for notes made from
 * exercise sheets: "Exercise set 1", "Exercise sets 1–2". */
export function lectureLabel(lectures: NoteLectureRef[]): string {
  if (lectures.length === 0) return "";
  for (const [pattern, one, many] of [
    [/^Lecture (\d+)\b/, "Lecture", "Lectures"],
    [/^Exercise set (\d+)\b/i, "Exercise set", "Exercise sets"],
  ] as const) {
    const numbers = lectures.map((l) => l.title.match(pattern)?.[1]);
    if (!numbers.every((n) => n !== undefined)) continue;
    const ns = [...new Set(numbers.map(Number))].sort((a, b) => a - b);
    if (ns.length === 1) return `${one} ${ns[0]}`;
    const consecutive = ns.every((n, i) => i === 0 || n === ns[i - 1] + 1);
    return consecutive ? `${many} ${ns[0]}–${ns.at(-1)}` : `${many} ${ns.join(", ")}`;
  }
  return lectures.length === 1 ? lectures[0].title.split(":")[0] : `${lectures.length} lectures`;
}

/** "W36", "W36–37" */
export function weeksLabel(lectures: NoteLectureRef[], weeks: Week[]): string {
  const iso = lectures.map((l) => weeks.find((w) => w.start === l.week_start)?.iso_week).filter((w) => w !== undefined);
  if (iso.length === 0) return "";
  const lo = Math.min(...iso);
  const hi = Math.max(...iso);
  return lo === hi ? `W${lo}` : `W${lo}–${hi}`;
}

/** "DS820 · Lectures 2–3 · §1.3 · W36–37 · 3 videos" without the course */
export function topicMeta(t: TopicSummary, weeks: Week[]): string {
  const videos = t.video_count ? `${t.video_count} video${t.video_count === 1 ? "" : "s"}` : "";
  return [lectureLabel(t.lectures), t.sections.length ? `§${t.sections.join(", §")}` : "", weeksLabel(t.lectures, weeks), videos].filter(Boolean).join(" · ");
}

/** What in a topic needs you, most urgent first. */
export function topicNeeds(t: TopicSummary): { text: string; tone: string }[] {
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return [
    t.failed ? { text: `${plural(t.failed, "block", "blocks")} failed a check`, tone: "text-rose-300" } : null,
    t.waiting ? { text: `${t.waiting} waiting for a check`, tone: "text-amber-300" } : null,
    t.to_approve ? { text: `${t.to_approve} new to approve`, tone: "text-blue-300" } : null,
  ].filter((x) => x !== null);
}

/** "Lecture 2, p. 3" · "Rosen, p. 52" (a whole textbook by its author) */
export function sourceLabel(s: { title: string; pages: string }): string {
  const title = s.title.startsWith("Textbook:") ? s.title.replace(/^Textbook:\s*/, "").split(/[,:(]/)[0].trim() : s.title.replace(/\s*\(with gaps to fill in\)$/i, "");
  return `${title}, ${/[-,]/.test(s.pages) ? "pp." : "p."} ${s.pages.replace(/-/g, "–")}`;
}
