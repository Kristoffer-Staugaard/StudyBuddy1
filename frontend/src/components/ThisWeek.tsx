// "This week": your classes from the itslearning calendar, one row per lecture, exercise class or
// lab, with room and the topic the teacher wrote. ‹ › browse other weeks. Hidden when no calendar
// link is set up (STUDYBUDDY_ITSLEARNING_CALENDAR in .env).

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type ClassSession, type Course, type SemesterDetail, type SessionKind, type SessionLink } from "../api";
import { formatShort, parseDate } from "../dates";
import { weekLabel } from "../labels";

const KIND_LABEL: Record<SessionKind, string> = {
  lecture: "Lecture",
  exercise_class: "Exercise class",
  lab: "Lab",
  other: "Class",
};

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

/** Local YYYY-MM-DD (toISOString would give the UTC date). */
function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(iso: string, n: number): string {
  const d = parseDate(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

function mondayOf(iso: string): string {
  return addDays(iso, -((parseDate(iso).getDay() + 6) % 7));
}

/** "Odense U55" -> "U55": every room is in Odense. */
const shortRoom = (room: string) => room.replace(/^Odense\s+/, "");

export function ThisWeek({ sem }: { sem: SemesterDetail }) {
  const currentMonday = mondayOf(sem.today);
  const [monday, setMonday] = useState(currentMonday);
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: ["timetable", sem.slug, monday],
    queryFn: () => api.timetable(sem.slug, monday),
    placeholderData: keepPreviousData, // no flicker while browsing weeks
  });
  const refresh = useMutation({
    mutationFn: api.syncTimetable,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["timetable", sem.slug] }),
  });

  if (!data?.configured) return null;

  // With ?today=… time travel, pretend it's the start of that day.
  const now = sem.today === isoDate(new Date()) ? new Date() : parseDate(sem.today);
  const isCurrent = monday === currentMonday;
  const semWeek = sem.weeks.find((w) => w.start === monday);
  const title = isCurrent ? "This week" : semWeek ? weekLabel(semWeek) : `Week of ${formatShort(monday)}`;
  const byId = new Map(sem.courses.map((c) => [c.id, c]));
  const next = isCurrent ? data.sessions.find((s) => !s.cancelled && new Date(s.starts_at) > now) : undefined;

  const days = new Map<string, ClassSession[]>();
  for (const s of data.sessions) {
    const key = isoDate(new Date(s.starts_at));
    days.set(key, [...(days.get(key) ?? []), s]);
  }

  return (
    <section>
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">{title}</h2>
        <div className="flex items-center gap-1 text-sm">
          {!isCurrent && (
            <button
              onClick={() => setMonday(currentMonday)}
              className="rounded-md px-2 py-0.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
            >
              Today
            </button>
          )}
          <button
            onClick={() => setMonday(addDays(monday, -7))}
            aria-label="Previous week"
            className="rounded-md px-2 py-0.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            ‹
          </button>
          <span className="w-28 text-center text-xs text-zinc-500 tabular-nums">
            {formatShort(monday)} – {formatShort(addDays(monday, 4))}
          </span>
          <button
            onClick={() => setMonday(addDays(monday, 7))}
            aria-label="Next week"
            className="rounded-md px-2 py-0.5 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
          >
            ›
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
        {next && (
          <p className="border-b border-zinc-200 px-4 py-2.5 text-sm dark:border-zinc-800">
            <span className="text-zinc-500">Next: </span>
            <CourseCode course={byId.get(next.course_id)} /> {KIND_LABEL[next.kind]} ·{" "}
            {isoDate(new Date(next.starts_at)) === isoDate(now) ? "today" : day.format(new Date(next.starts_at))}{" "}
            {time.format(new Date(next.starts_at))} · {shortRoom(next.room)}
          </p>
        )}

        {days.size === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-zinc-500">
            {semWeek?.kind === "break" ? "Fall break: no classes this week." : "No classes in the calendar this week."}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {[...days].map(([date, sessions]) => {
              const isToday = date === isoDate(now);
              return (
                <li key={date} className={`px-4 py-3 ${isToday ? "bg-sky-50/60 dark:bg-sky-950/20" : ""}`}>
                  <h3 className="mb-1.5 text-xs font-medium text-zinc-500">
                    {day.format(parseDate(date))}
                    {isToday && <span className="ml-2 rounded bg-sky-600 px-1.5 py-0.5 text-[10px] text-white uppercase">Today</span>}
                  </h3>
                  <ul className="space-y-1.5">
                    {sessions.map((s) => (
                      <SessionRow key={s.id} session={s} course={byId.get(s.course_id)} slug={sem.slug} past={new Date(s.ends_at) < now} />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        )}

        <p className="flex flex-wrap items-center gap-x-2 border-t border-zinc-200 px-4 py-2 text-xs text-zinc-500 dark:border-zinc-800">
          <span>From your itslearning calendar{data.synced_at && ` · updated ${timeAgo(data.synced_at)}`}</span>
          <button onClick={() => refresh.mutate()} disabled={refresh.isPending} className="underline hover:text-zinc-900 disabled:opacity-50 dark:hover:text-white">
            {refresh.isPending ? "Refreshing…" : "Refresh"}
          </button>
          {data.error && <span className="w-full text-amber-700 dark:text-amber-400">{data.error}</span>}
        </p>
      </div>
    </section>
  );
}

function SessionRow(props: { session: ClassSession; course?: Course; slug: string; past: boolean }) {
  const { session: s, course, slug, past } = props;
  const kind = `${KIND_LABEL[s.kind]}${s.team ? ` ${s.team}` : ""}`;
  const topic = s.cancelled ? s.topic.replace(/^\s*(cancel+ed|aflyst)!?\s*/i, "") : s.topic;
  return (
    <li className={`grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 text-sm sm:grid-cols-[6.5rem_15rem_minmax(0,1fr)] ${past ? "opacity-55" : ""}`}>
      <span className={`text-zinc-500 tabular-nums ${s.cancelled ? "line-through" : ""}`}>
        {time.format(new Date(s.starts_at))}–{time.format(new Date(s.ends_at))}
      </span>
      <span className={`sm:truncate ${s.cancelled ? "line-through" : ""}`}>
        <CourseCode course={course} /> {kind} <span className="text-zinc-500">· {shortRoom(s.room)}</span>
      </span>
      <span className="col-start-2 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 sm:col-start-3">
        {s.cancelled && (
          <span className="rounded bg-rose-100 px-1.5 py-0.5 text-xs font-medium text-rose-800 dark:bg-rose-950 dark:text-rose-300">
            Cancelled
          </span>
        )}
        {topic && (
          <span className="min-w-0 max-w-full truncate text-zinc-600 dark:text-zinc-400" title={topic}>
            {topic}
          </span>
        )}
        {!s.cancelled && <SessionLinks links={s.links} slug={slug} />}
      </span>
    </li>
  );
}

/** Slides for a lecture, the sheet for an exercise class. */
function SessionLinks({ links, slug }: { links: SessionLink[]; slug: string }) {
  if (links.length === 0) return null;
  return (
    <>
      {links.slice(0, 2).map((link) => (
        <Link
          key={`${link.type}-${link.id}`}
          to={link.type === "sheet" ? `/s/${slug}/w/${link.id}` : `/s/${slug}/m/${link.id}`}
          title={`${link.type === "sheet" ? "Work on" : "Open"} “${link.title}”${link.named ? "" : " (same week)"}`}
          className="max-w-[14rem] truncate rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
        >
          {link.title} →
        </Link>
      ))}
      {links.length > 2 && <span className="text-xs text-zinc-500">+{links.length - 2} more</span>}
    </>
  );
}

/** "Next class: Lecture · Tue 13 Oct 12:00 · U55 · Functions (section 2.3)", for a course page. */
export function NextClass({ course, slug }: { course: Course; slug: string }) {
  const { data: next } = useQuery({ queryKey: ["next-class", course.id], queryFn: () => api.nextClass(course.id) });
  if (!next) return null;
  const start = new Date(next.starts_at);
  const when = isoDate(start) === isoDate(new Date()) ? "today" : day.format(start);
  return (
    <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
      <span className="text-zinc-500">Next class:</span>
      <span>
        {KIND_LABEL[next.kind]}
        {next.team && ` ${next.team}`} · {when} {time.format(start)} · {shortRoom(next.room)}
      </span>
      {next.topic && (
        <span className="min-w-0 max-w-full truncate text-zinc-600 dark:text-zinc-400" title={next.topic}>
          {next.topic}
        </span>
      )}
      <SessionLinks links={next.links} slug={slug} />
    </p>
  );
}

function CourseCode({ course }: { course?: Course }) {
  return (
    <span className="font-mono text-xs font-semibold" style={{ color: course?.color }}>
      {course?.code ?? "?"}
    </span>
  );
}

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}
