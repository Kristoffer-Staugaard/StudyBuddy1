// One course: how far behind you are, its sheets (to catch up, this week, coming up, done) with
// each exercise as a chip, and on the side its next classes, newest lectures, tests and practice.

import { useQueries, useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { api, type ClassSession, type Course, type Deadline, type Material, type SemesterDetail, type Sheet, type SheetKind } from "../api";
import { useClaudeContext } from "../ask/ClaudeProvider";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { addDays, hh, isoDate, mondayOf, nowFor, SESSION_KIND, shortRoom, shortTitle, timetableQuery } from "../components/WeekCalendar";
import { STATE_STYLE, stateLabel } from "../labels";
import { formatDue } from "../progress/dueDates";
import { CHIP } from "../progress/ExerciseChip";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { averageNote, averageScore, formatScore } from "../progress/scores";
import { SheetCard } from "../progress/SheetCard";
import { isComplete, progressQuery, sheetCounts, sheetsQuery, splitSheetTitle } from "../progress/sheetLogic";
import { isMissed, isNotOpen } from "../progress/TestList";

const dayName = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

const languages = new Intl.DisplayNames(["en"], { type: "language" });
/** "da" → "Danish" */
const languageName = (code: string) => {
  try {
    return languages.of(code) ?? code;
  } catch {
    return code; // not a language code
  }
};

/** "Textbook: Rosen, Discrete Mathematics and Its Applications (8th ed.)" → "Rosen" */
const bookName = (title: string) => title.replace(/^textbook:\s*/i, "").split(/[,:(]/)[0].trim();

export function CoursePage() {
  const { slug, code } = useParams();
  const semQuery = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const course = semQuery.data?.courses.find((c) => c.code === code);
  const progress = useQuery({ ...progressQuery(slug!) });
  const sheets = useQuery({ ...sheetsQuery(course?.id ?? -1), enabled: !!course });
  const materials = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });
  const monday = semQuery.data ? mondayOf(semQuery.data.today) : "";
  const [thisWeekClasses, nextWeekClasses] = useQueries({
    queries: [monday, monday && addDays(monday, 7)].map((m) => ({ ...timetableQuery(slug!, m), enabled: !!m })),
  });
  const [adding, setAdding] = useState<SheetKind | null>(null);
  const [showDone, setShowDone] = useState(false);
  useClaudeContext(
    course ? { key: `course:${course.code}`, args: { course: course.code }, label: `the ${course.code} ${course.name} course page`, suggestions: [`What should I do next in ${course.code}?`, `Where am I behind in ${course.code}?`] } : null,
  );

  if (semQuery.isPending || progress.isPending || (course && sheets.isPending)) return <Loading />;
  const error = semQuery.error ?? progress.error ?? sheets.error;
  if (error) return <ErrorState error={error} />;
  const sem = semQuery.data!;
  if (!course) return <ErrorState error={new Error(`${code} isn't a course in ${sem.name}.`)} />;

  const p = progress.data!.courses.find((c) => c.course_id === course.id)!;
  const today = progress.data!.today;
  const now = progress.data!.current_week_start;
  const all = sheets.data ?? [];
  const weekOf = (s: Sheet) => sem.weeks.find((w) => w.start === s.week_start);
  const graded = all.filter((s) => s.kind === "graded").sort((a, b) => (a.due_at ?? "").localeCompare(b.due_at ?? ""));
  const exercise = all.filter((s) => s.kind === "exercise");
  const catchUp = exercise.filter((s) => s.week_start < now && !isComplete(s));
  const thisWeek = exercise.filter((s) => s.week_start === now);
  const upcoming = exercise.filter((s) => s.week_start > now);
  const done = exercise.filter((s) => s.week_start < now && isComplete(s));
  const style = STATE_STYLE[p.state];
  const pct = Math.round((100 * p.done_effort) / (p.expected_effort || 1));

  const books = new Map((materials.data ?? []).filter((m) => m.kind === "reading").map((m) => [m.id, bookName(m.title)]));
  const sessions = [...(thisWeekClasses.data?.sessions ?? []), ...(nextWeekClasses.data?.sessions ?? [])].filter((s) => s.course_id === course.id);
  const discussed = (sheet: Sheet) => {
    const times = sessions.filter((s) => !s.cancelled && s.links.some((l) => l.type === "sheet" && l.id === sheet.id));
    return times.map((s) => `${weekday.format(new Date(s.starts_at))} ${clock.format(new Date(s.starts_at))}`).join(", ") || undefined;
  };
  const cards = (list: Sheet[]) =>
    list.map((s) => (
      <SheetCard
        key={s.id}
        sheet={s}
        slug={sem.slug}
        week={weekOf(s)}
        today={today}
        color={course.color}
        book={s.book_id ? books.get(s.book_id) : undefined}
        discussed={discussed(s)}
      />
    ));

  return (
    <div className="flex flex-col gap-5">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${sem.slug}` }, { label: <CourseCrumb {...course} /> }]} />
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="font-mono text-[13px]" style={{ color: course.color }}>
              {course.code} · {course.ects} ECTS · {languageName(course.language)}
            </p>
            <h1 className="mt-1 text-[28px] font-semibold tracking-tight">{course.name}</h1>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Link to={`/s/${sem.slug}/library?course=${course.code}`} className={BUTTON}>
              Library
            </Link>
            <button onClick={() => setAdding("exercise")} className={BUTTON}>
              + Sheet
            </button>
            <button onClick={() => setAdding("graded")} className={BUTTON}>
              + Hand-in
            </button>
          </div>
        </div>

        {p.state !== "no_sheets" && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <span className={`flex items-center gap-2 font-medium ${style.text}`}>
              <span className={`size-2 rounded-full ${style.dot}`} />
              {stateLabel(p.state, p.weeks_behind)}
            </span>
            <span className="text-sm text-zinc-400">
              {p.sheets_behind > 0 && `${p.sheets_behind} sheet${p.sheets_behind === 1 ? "" : "s"} to catch up · `}
              {p.tests_overdue > 0 && `${p.tests_overdue} test${p.tests_overdue === 1 ? "" : "s"} missed · `}
              past weeks {pct}% done
            </span>
            <span className="h-1 max-w-[280px] min-w-0 flex-[1_1_160px] overflow-hidden rounded-full bg-zinc-700/60" aria-hidden="true">
              <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: course.color }} />
            </span>
          </div>
        )}
        {p.unsplit_sheets > 0 && (
          <p className="rounded-lg bg-zinc-900 px-3 py-2 text-sm text-zinc-400">
            {p.unsplit_sheets} sheet{p.unsplit_sheets === 1 ? " isn't" : "s aren't"} split into exercises yet, so each
            counts as one. Split them (⋯ → Split into exercises) for more precise tracking.
          </p>
        )}
      </header>

      {/* Two columns that wrap into one when there's no room for both: no breakpoints needed. */}
      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-3">
          {all.length === 0 && (
            <p className="rounded-xl border-2 border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-400">
              No sheets yet. Upload exercise sheets as PDFs (type “Exercise sheet”), or add one without a PDF with “+ Sheet”.
            </p>
          )}
          {graded.length > 0 && <SectionTitle title="Hand-ins">{cards(graded)}</SectionTitle>}
          {catchUp.length > 0 && <SectionTitle title="To catch up" hint="oldest first">{cards(catchUp)}</SectionTitle>}
          {thisWeek.length > 0 && (
            <SectionTitle title="This week" hint={`week ${sem.weeks.find((w) => w.start === now)?.iso_week ?? ""}`}>
              {cards(thisWeek)}
            </SectionTitle>
          )}
          {upcoming.length > 0 && <SectionTitle title="Coming up">{cards(upcoming)}</SectionTitle>}
          {done.length > 0 && (
            <SectionTitle title="Done">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-dashed border-zinc-800 bg-[#10151c] px-4 py-3 text-sm text-zinc-400">
                <span>{doneSummary(done, sem)}</span>
                <button
                  onClick={() => setShowDone(!showDone)}
                  aria-expanded={showDone}
                  className="ml-auto rounded-[7px] border border-zinc-700 px-2.5 py-0.5 text-[13px] text-zinc-300 hover:border-zinc-500 hover:text-white"
                >
                  {showDone ? "Hide" : "Show"}
                </button>
              </div>
              {showDone && cards([...done].reverse())}
            </SectionTitle>
          )}
          {all.some((s) => s.exercises.length > 0) && <Legend />}
        </div>

        <aside aria-label={`More for ${course.code}`} className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
          {thisWeekClasses.data?.configured && <NextClasses sessions={sessions} course={course} sem={sem} />}
          <Readings materials={materials.data ?? []} course={course} sem={sem} />
          <Tests tests={(progress.data!.tests ?? []).filter((t) => t.course_id === course.id)} course={course} sem={sem} today={today} />
          <Practice course={course} sem={sem} />
        </aside>
      </div>

      {adding && <NewSheetDialog sem={sem} courseId={course.id} kind={adding} onClose={() => setAdding(null)} />}
    </div>
  );
}

const BUTTON = "press rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-100 hover:border-zinc-500 hover:no-underline";

/** "3 sheets from weeks 37–38 are done." */
function doneSummary(done: Sheet[], sem: SemesterDetail): string {
  const weeks = [...new Set(done.map((s) => sem.weeks.find((w) => w.start === s.week_start)?.iso_week).filter((w) => w !== undefined))];
  const range = weeks.length === 0 ? "" : weeks.length === 1 ? ` from week ${weeks[0]}` : ` from weeks ${Math.min(...weeks)}–${Math.max(...weeks)}`;
  return done.length === 1 ? `1 sheet${range} is done.` : `${done.length} sheets${range} are done.`;
}

function SectionTitle({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="mt-1.5 text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">
        {title}
        {hint && <span className="font-normal tracking-normal normal-case"> · {hint}</span>}
      </h2>
      {children}
    </section>
  );
}

function Legend() {
  const item = (cls: string, label: string) => (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block size-2.5 rounded-[3px] border ${cls}`} />
      {label}
    </span>
  );
  return (
    <p className="mt-1 flex flex-wrap gap-x-3.5 gap-y-1.5 text-xs text-zinc-500">
      {item(CHIP.done_solo, "done on my own")}
      {item(CHIP.done_hints, "with hints")}
      {item(CHIP.done_solution, "saw the solution")}
      {item(CHIP.in_progress, "in progress")}
      {item(CHIP.not_started, "not started")}
      {item(`${CHIP.not_started} border-dashed`, "optional")}
      <span>Click an exercise to mark it (keys 1–3, i, s, n), or open it with Work on this</span>
    </p>
  );
}

// --- The side column ------------------------------------------------------------------------

function SideCard({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4">
      {/* Never break a heading: if both don't fit, the link moves below it instead. */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 whitespace-nowrap">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const sideLink = "text-[13px] text-zinc-400 hover:text-white";
const materialLink = "text-zinc-200 underline decoration-zinc-200/35 underline-offset-2 hover:decoration-zinc-200";

/** The course's next three classes (this week and next) and the material each covers. */
function NextClasses({ sessions, course, sem }: { sessions: ClassSession[]; course: Course; sem: SemesterDetail }) {
  const now = nowFor(sem.today);
  const next = sessions
    .filter((s) => new Date(s.ends_at) > now)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
    .slice(0, 3);
  return (
    <SideCard title="Next classes">
      {next.length === 0 && <p className="text-sm text-zinc-400">No {course.code} classes this week or next.</p>}
      {next.map((s) => {
        const start = new Date(s.starts_at);
        const end = new Date(s.ends_at);
        const day = isoDate(start) === sem.today ? "Today" : dayName.format(start);
        return (
          <div key={s.id} className={`flex flex-col gap-0.5 text-sm ${s.cancelled ? "opacity-60" : ""}`}>
            <span className={s.cancelled ? "line-through" : ""}>
              <span className="text-zinc-400">
                {day}, {hh(start)}–{hh(end)}
              </span>{" "}
              · {SESSION_KIND[s.kind]}
              {s.team && ` ${s.team}`} · {shortRoom(s.room)}
              {start <= now && <span className="text-zinc-400"> · now</span>}
            </span>
            {s.cancelled ? (
              <span className="text-[13px] font-medium text-rose-300">Cancelled</span>
            ) : (
              s.links.length > 0 && (
                <span className="text-[13px]">
                  {s.links.map((l, i) => (
                    <span key={`${l.type}-${l.id}`}>
                      {i > 0 && " · "}
                      <Link
                        to={l.type === "sheet" ? `/s/${sem.slug}/w/${l.id}` : `/s/${sem.slug}/m/${l.id}`}
                        title={`${l.type === "sheet" ? "Work on" : "Open"} “${l.title}”${l.named ? "" : " (same week)"}`}
                        className={materialLink}
                      >
                        {shortTitle(l.title)}
                      </Link>
                    </span>
                  ))}
                </span>
              )
            )}
          </div>
        );
      })}
    </SideCard>
  );
}

/** The five newest lectures and readings, up to next week's. */
function Readings({ materials, course, sem }: { materials: Material[]; course: Course; sem: SemesterDetail }) {
  const until = addDays(mondayOf(sem.today), 7);
  const shown = materials
    .filter((m) => m.course_id === course.id && (m.kind === "lecture" || m.kind === "reading") && m.week_start <= until)
    .sort((a, b) => b.week_start.localeCompare(a.week_start) || b.title.localeCompare(a.title, undefined, { numeric: true }))
    .slice(0, 5);
  const isoWeek = (m: Material) => sem.weeks.find((w) => w.start === m.week_start)?.iso_week;
  return (
    <SideCard
      title="Lectures and readings"
      action={
        <Link to={`/s/${sem.slug}/library?course=${course.code}`} title={`All ${course.code} material in the Library`} className={sideLink}>
          Library →
        </Link>
      }
    >
      {shown.length === 0 && <p className="text-sm text-zinc-400">Nothing uploaded yet.</p>}
      {shown.map((m) => (
        <Link key={m.id} to={`/s/${sem.slug}/m/${m.id}`} className="flex justify-between gap-2.5 text-sm hover:no-underline">
          <span className="min-w-0 truncate hover:underline">{m.title}</span>
          {isoWeek(m) && <span className="shrink-0 text-[13px] text-zinc-500">W{isoWeek(m)}</span>}
        </Link>
      ))}
    </SideCard>
  );
}

/** The course's tests: when each is due, missed, or done (with your score), and your average. */
function Tests({ tests, course, sem, today }: { tests: Deadline[]; course: Course; sem: SemesterDetail; today: string }) {
  const finished = (t: Deadline) => t.status === "done" || t.status === "skipped";
  const sorted = [...tests].sort((a, b) => Number(finished(a)) - Number(finished(b)) || a.due_at.localeCompare(b.due_at));
  const average = averageScore(tests);
  return (
    <SideCard
      title="Tests"
      action={
        <Link to={`/s/${sem.slug}/tests`} className={sideLink}>
          Tests →
        </Link>
      }
    >
      {tests.length === 0 && <p className="text-sm text-zinc-400">No tests for {course.code} yet.</p>}
      {sorted.map((t) => {
        const missed = isMissed(t, today);
        return (
          <Link key={t.sheet_id} to={`/s/${sem.slug}/w/${t.sheet_id}`} className="flex justify-between gap-2.5 text-sm hover:no-underline">
            <span className="min-w-0 truncate hover:underline">{t.title}</span>
            {finished(t) ? (
              <span className={`shrink-0 ${t.status === "skipped" ? "text-zinc-500" : "text-emerald-400"}`}>
                {t.status === "skipped" ? "Skipped" : `✓ ${formatScore(t) ?? "Done"}`}
              </span>
            ) : (
              <span className={`shrink-0 text-[13px] ${missed ? "font-medium text-rose-400" : "text-zinc-400"}`}>
                {missed ? "Missed" : isNotOpen(t, today) ? `Opens ${formatDue(t.opens_at!, today)}` : formatDue(t.due_at, today)}
              </span>
            )}
          </Link>
        );
      })}
      {average && (
        <p className="text-[13px] text-zinc-400">
          Average so far <span className="font-medium text-zinc-100">{average.pct}%</span> {averageNote(average)}
        </p>
      )}
    </SideCard>
  );
}

/** Your practice sets for this course, newest first. */
function Practice({ course, sem }: { course: Course; sem: SemesterDetail }) {
  const { data } = useQuery({ queryKey: ["practice-sets"], queryFn: api.practiceSets });
  const sets = (data ?? []).filter((s) => s.course_code === course.code).sort((a, b) => b.created_at.localeCompare(a.created_at));
  return (
    <SideCard
      title="Practice"
      action={
        sets.length > 4 ? (
          <Link to={`/s/${sem.slug}/practice`} className={sideLink}>
            All {sets.length} →
          </Link>
        ) : undefined
      }
    >
      {data && sets.length === 0 && <p className="text-sm text-zinc-400">No practice sets for {course.code} yet.</p>}
      {sets.slice(0, 4).map((s) => {
        const { done, total } = sheetCounts(s);
        return (
          <Link key={s.id} to={`/s/${sem.slug}/w/${s.id}`} className="flex justify-between gap-2.5 text-sm hover:no-underline">
            <span className="min-w-0 truncate hover:underline">{splitSheetTitle(s.title)[0]}</span>
            <span className="shrink-0 text-[13px] text-zinc-400 tabular-nums">{s.exercises.length > 0 ? `${done}/${total}` : "empty"}</span>
          </Link>
        );
      })}
      <Link
        to={`/s/${sem.slug}/practice?new=${course.code}`}
        className="press self-start rounded-[7px] border border-zinc-700 px-2.5 py-1 text-[13px] hover:border-zinc-500 hover:no-underline"
      >
        + New practice set
      </Link>
    </SideCard>
  );
}
