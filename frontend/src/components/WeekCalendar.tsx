// The week on the Overview: your classes from the itslearning calendar as a Mon–Fri calendar, each
// with its material (slides for a lecture, the sheet for an exercise class). The semester's week
// strip above it picks the week. On phones, one day at a time.

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { api, type ClassSession, type Course, type SemesterDetail, type SessionKind, type Week } from "../api";
import { parseDate } from "../dates";
import { ScrollRow } from "./ScrollRow";

export const SESSION_KIND: Record<SessionKind, string> = { lecture: "Lecture", exercise_class: "Exercise class", lab: "Lab", other: "Class" };
const HOUR = 34; // px per hour in the calendar
const dayName = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric" });
const monthDay = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Local YYYY-MM-DD (toISOString would give the UTC date). */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function addDays(iso: string, n: number): string {
  const d = parseDate(iso);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}
export const mondayOf = (iso: string) => addDays(iso, -((parseDate(iso).getDay() + 6) % 7));
export const shortRoom = (room: string) => room.replace(/^Odense\s+/, ""); // every room is in Odense
const hours = (d: Date) => d.getHours() + d.getMinutes() / 60;
/** "08", "08:15" */
export const hh = (d: Date) => String(d.getHours()).padStart(2, "0") + (d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, "0")}` : "");

/** With ?today=… time travel, pretend it's the start of that day. */
export function nowFor(today: string): Date {
  return today === isoDate(new Date()) ? new Date() : parseDate(today);
}

export function timetableQuery(slug: string, monday: string) {
  return { queryKey: ["timetable", slug, monday], queryFn: () => api.timetable(slug, monday) };
}

function tint(color: string, alpha: number): string {
  const n = parseInt(color.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

type State = "past" | "now" | "next" | "";

export function WeekCalendar({ sem }: { sem: SemesterDetail }) {
  const currentMonday = mondayOf(sem.today);
  const [monday, setMonday] = useState(currentMonday);
  const queryClient = useQueryClient();
  const { data } = useQuery({ ...timetableQuery(sem.slug, monday), placeholderData: keepPreviousData });
  const refresh = useMutation({
    mutationFn: api.syncTimetable,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["timetable", sem.slug] }),
  });

  const week = sem.weeks.find((w) => w.start === monday);
  const now = nowFor(sem.today);
  const sessions = data?.sessions ?? [];
  const next = monday === currentMonday ? sessions.find((s) => !s.cancelled && new Date(s.starts_at) > now) : undefined;
  const stateOf = (s: ClassSession): State =>
    new Date(s.ends_at) <= now ? "past" : new Date(s.starts_at) <= now ? "now" : s === next ? "next" : "";

  // Mon–Fri, plus a weekend day only if something's on it.
  const days = [0, 1, 2, 3, 4, 5, 6]
    .map((i) => addDays(monday, i))
    .filter((d, i) => i < 5 || sessions.some((s) => isoDate(new Date(s.starts_at)) === d));
  const byDay = (d: string) => sessions.filter((s) => isoDate(new Date(s.starts_at)) === d);
  const courses = new Map(sem.courses.map((c) => [c.id, c]));

  const heading = week
    ? `Week ${week.iso_week}${week.kind === "break" ? " · break" : week.kind === "exam" ? " · exams" : ""}`
    : `Week of ${monthDay.format(parseDate(monday))}`;
  const range = `${parseDate(monday).getDate()}–${monthDay.format(parseDate(addDays(monday, 4)))}`;

  return (
    <section aria-label="Week" className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          {heading} <span className="font-normal text-zinc-400">· {range}</span>
        </h2>
        <span className="text-xs text-zinc-500">
          <span className="mr-1 inline-block h-0.5 w-2.5 bg-sky-300 align-middle" /> now · outlined: next class · pick a week below
        </span>
      </div>

      <WeekPicker weeks={sem.weeks} today={sem.today} selected={monday} onPick={setMonday} />

      {!data?.configured ? (
        <p className="rounded-lg bg-zinc-950/50 px-3 py-4 text-sm text-zinc-400">
          Add your itslearning calendar link to <code>.env</code> (STUDYBUDDY_ITSLEARNING_CALENDAR) to see your classes here.
        </p>
      ) : sessions.length === 0 ? (
        <p className="rounded-lg bg-zinc-950/50 px-3 py-6 text-center text-sm text-zinc-400">
          {week?.kind === "break" ? "Break: no classes this week." : "No classes in the calendar this week."}
        </p>
      ) : (
        <>
          <Grid days={days} byDay={byDay} today={isoDate(now)} now={now} courses={courses} slug={sem.slug} stateOf={stateOf} />
          <DayList days={days} byDay={byDay} today={isoDate(now)} courses={courses} slug={sem.slug} stateOf={stateOf} />
        </>
      )}

      {data?.configured && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-zinc-500">
          <span>From your itslearning calendar{data.synced_at && ` · updated ${timeAgo(data.synced_at)}`}</span>
          <button onClick={() => refresh.mutate()} disabled={refresh.isPending} className="underline hover:text-white disabled:opacity-50">
            {refresh.isPending ? "Refreshing…" : "Refresh"}
          </button>
          {data.error && <span className="w-full text-amber-400">{data.error}</span>}
        </p>
      )}
    </section>
  );
}

/** The semester's weeks: past ones dim, this week filled, the break hatched; pick one to show it. */
function WeekPicker({ weeks, today, selected, onPick }: { weeks: Week[]; today: string; selected: string; onPick: (monday: string) => void }) {
  const currentMonday = mondayOf(today);
  const selectedRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ inline: "nearest", block: "nearest" }); // (returns a Promise: not the cleanup)
  }, [selected]);
  const shown = weeks.filter((w) => w.kind !== "exam");
  const exams = weeks.find((w) => w.kind === "exam");
  return (
    <ScrollRow className="-mx-1 gap-[3px] px-1 py-1" role="group" label="Semester weeks: pick one to show it">
      {shown.map((w) => {
        const current = w.start === currentMonday;
        const past = w.start < currentMonday;
        const tone = current
          ? "border-zinc-100 bg-zinc-100 text-zinc-950 hover:bg-white"
          : past
            ? "border-transparent bg-[#1a2230] text-zinc-500 hover:bg-[#232d3d] hover:text-zinc-300"
            : "border-zinc-700 text-zinc-300 hover:border-zinc-500 hover:text-white";
        return (
          <button
            key={w.start}
            ref={w.start === selected ? selectedRef : undefined}
            aria-pressed={w.start === selected}
            title={`Week ${w.iso_week}${w.kind === "break" ? " (break)" : ""}`}
            onClick={() => onPick(w.start)}
            className={`flex min-w-9 flex-1 flex-col items-center rounded-md border py-0.5 leading-tight ${tone} ${
              w.start === selected && !current ? "ring-2 ring-sky-300" : ""
            }`}
            style={w.kind === "break" && !current ? { backgroundImage: "repeating-linear-gradient(135deg, transparent 0 4px, rgb(150 160 175 / 0.18) 4px 8px)" } : undefined}
          >
            <span className="text-[10px] opacity-75">W{w.iso_week}</span>
            <span className={`text-sm ${current ? "font-semibold" : "font-medium"}`}>{w.kind === "break" ? "–" : w.teaching_no}</span>
          </button>
        );
      })}
      {exams && (
        <button
          onClick={() => onPick(exams.start)}
          aria-pressed={selected >= exams.start}
          className="flex shrink-0 items-center rounded-md bg-amber-950/60 px-3 text-xs font-medium text-amber-300 hover:bg-amber-900/60 hover:text-amber-200"
        >
          Exams
        </button>
      )}
    </ScrollRow>
  );
}

interface DaysProps {
  days: string[];
  byDay: (d: string) => ClassSession[];
  today: string;
  courses: Map<number, Course>;
  slug: string;
  stateOf: (s: ClassSession) => State;
}

/** Wide screens: one column per day, classes placed by time. */
function Grid({ now, ...p }: DaysProps & { now: Date }) {
  const all = p.days.flatMap(p.byDay);
  const first = Math.min(8, ...all.map((s) => Math.floor(hours(new Date(s.starts_at)))));
  const last = Math.max(18, ...all.map((s) => Math.ceil(hours(new Date(s.ends_at)))));
  const height = (last - first) * HOUR;
  const cols = { gridTemplateColumns: `36px repeat(${p.days.length}, minmax(0, 1fr))` };
  return (
    <div className="hidden overflow-x-auto sm:block">
      <div className="min-w-[620px] space-y-1">
        <div className="grid gap-1.5 text-[13px]" style={cols}>
          <span />
          {p.days.map((d) => (
            <span key={d} className={`pl-1 ${d === p.today ? "font-semibold text-white" : "text-zinc-400"}`}>
              {dayName.format(parseDate(d))}
              {d === p.today && <span className="ml-1 text-[11px] font-medium text-sky-300">TODAY</span>}
            </span>
          ))}
        </div>
        <div className="grid gap-1.5" style={cols}>
          <div className="relative text-[11px] text-zinc-500" style={{ height }}>
            {Array.from({ length: Math.floor((last - first) / 2) + 1 }, (_, i) => first + 2 * i)
              .filter((h) => h < last)
              .map((h) => (
                <span key={h} className="absolute right-1" style={{ top: (h - first) * HOUR - 2 }}>
                  {String(h).padStart(2, "0")}
                </span>
              ))}
          </div>
          {p.days.map((d) => (
            <div
              key={d}
              className={`relative rounded-md ${d === p.today ? "bg-[#152030]" : "bg-[#10151c]"}`}
              style={{
                height,
                backgroundImage: `repeating-linear-gradient(to bottom, ${d === p.today ? "#22304a" : "#1c2430"} 0 1px, transparent 1px ${2 * HOUR}px)`,
                backgroundPositionY: `${((first % 2) * HOUR) % (2 * HOUR)}px`,
              }}
            >
              {p.byDay(d).map((s) => {
                const start = new Date(s.starts_at);
                const end = new Date(s.ends_at);
                return (
                  <div
                    key={s.id}
                    className="absolute inset-x-[3px]"
                    style={{ top: (hours(start) - first) * HOUR + 1, height: (hours(end) - hours(start)) * HOUR - 2 }}
                  >
                    <ClassBox session={s} course={p.courses.get(s.course_id)} slug={p.slug} state={p.stateOf(s)} compact />
                  </div>
                );
              })}
              {d === p.today && hours(now) > first && hours(now) < last && (
                <span className="absolute inset-x-0 h-0.5 bg-sky-300" style={{ top: (hours(now) - first) * HOUR }} aria-hidden="true" />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Phones: tabs for the days, the chosen day's classes as a list. */
function DayList(p: DaysProps) {
  const [day, setDay] = useState(p.days.includes(p.today) ? p.today : p.days[0]);
  const shown = p.days.includes(day) ? day : p.days[0];
  return (
    <div className="space-y-2 sm:hidden">
      <div className="flex gap-0.5 rounded-lg border border-zinc-800 bg-zinc-950/50 p-0.5" role="tablist" aria-label="Day">
        {p.days.map((d) => (
          <button
            key={d}
            role="tab"
            aria-selected={d === shown}
            onClick={() => setDay(d)}
            className={`h-10 flex-1 rounded-md text-[13px] ${d === shown ? "bg-zinc-800 font-semibold text-white" : "text-zinc-400"}`}
          >
            {dayName.format(parseDate(d))}
          </button>
        ))}
      </div>
      {p.byDay(shown).length === 0 ? (
        <p className="py-4 text-center text-sm text-zinc-500">No classes.</p>
      ) : (
        p.byDay(shown).map((s) => <ClassBox key={s.id} session={s} course={p.courses.get(s.course_id)} slug={p.slug} state={p.stateOf(s)} />)
      )}
    </div>
  );
}

/** One class: course and kind, time and room, and its material (or the topic the teacher wrote). */
function ClassBox({ session: s, course, slug, state, compact = false }: { session: ClassSession; course?: Course; slug: string; state: State; compact?: boolean }) {
  const color = course?.color ?? "#8696a7";
  const strong = state === "now" || state === "next";
  const start = new Date(s.starts_at);
  const end = new Date(s.ends_at);
  const topic = s.cancelled ? s.topic.replace(/^\s*(cancel+ed|aflyst)!?\s*/i, "") : s.topic;
  return (
    <div
      className={`flex h-full flex-col overflow-hidden rounded-md border px-2 py-1 leading-[1.4] ${compact ? "text-xs" : "gap-0.5 px-3 py-2 text-sm"} ${
        state === "past" ? "opacity-50" : ""
      } ${state === "next" ? "ring-2 ring-sky-300" : ""}`}
      style={{ background: tint(color, strong ? 0.2 : 0.15), borderColor: tint(color, strong ? 0.6 : 0.45) }}
      title={topic || undefined}
    >
      <span className={`truncate font-medium ${s.cancelled ? "line-through" : ""}`}>
        <span className="font-mono" style={{ color: course ? undefined : color }}>
          <span style={{ color }}>{course?.code}</span>
        </span>{" "}
        {SESSION_KIND[s.kind]}
        {!compact && s.team && <span className="text-zinc-400"> {s.team}</span>}
      </span>
      <span className="truncate text-zinc-300">
        {compact ? `${hh(start)}–${hh(end)}` : `${clock.format(start)}–${clock.format(end)}`} · {shortRoom(s.room)}
        {state === "now" && " · now"}
        {state === "next" && !compact && " · next"}
      </span>
      <span className="truncate">
        {s.cancelled ? (
          <span className="font-medium text-rose-300">Cancelled</span>
        ) : s.links.length > 0 ? (
          s.links.slice(0, 2).map((link, i) => (
            <span key={`${link.type}-${link.id}`}>
              {i > 0 && " · "}
              <Link
                to={link.type === "sheet" ? `/s/${slug}/w/${link.id}` : `/s/${slug}/m/${link.id}`}
                title={`${link.type === "sheet" ? "Work on" : "Open"} “${link.title}”${link.named ? "" : " (same week)"}`}
                className="text-zinc-100 underline decoration-zinc-100/35 underline-offset-2 hover:decoration-zinc-100"
              >
                {shortTitle(link.title)}
              </Link>
            </span>
          ))
        ) : topic ? (
          <span className="text-zinc-400">{topic}</span>
        ) : (
          <span className="text-zinc-500">No material linked</span>
        )}
      </span>
    </div>
  );
}

/** "Exercise sheet 8 (week 41, part 1)" → "Sheet 8": the calendar has little room. */
export function shortTitle(title: string): string {
  return title.replace(/^exercise sheet\s+/i, "Sheet ").replace(/\s*\(week [^)]*\)\s*$/i, "");
}

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const h = Math.round(minutes / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} days ago`;
}
