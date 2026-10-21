// Semesters: set up a new one (filled in from itslearning's calendar when its classes are out) and
// change the dates and courses of the ones you have. Only the first teaching week is needed: the
// last one defaults to 14 teaching weeks, and the end of exams is an estimate until you set it.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate, useParams } from "react-router";

import { api, ApiError, type Course, type CourseIn, type Editor, type SemesterDetail, type SemesterIn, type SemesterSuggestion } from "../api";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { ErrorState, Loading } from "../components/States";
import { useToast } from "../components/Toast";
import { formatShort, formatWithYear } from "../dates";
import { addDays, defaultName, defaultTeachingEnd, estimatedEnd, isoWeek, mondayOf, mondays } from "../semesters/semesterDates";

const PALETTE = ["#6366f1", "#10b981", "#f59e0b", "#f43f5e", "#0ea5e9", "#a855f7", "#14b8a6", "#f97316"];
const EDITORS: { value: Editor; label: string }[] = [
  { value: "math", label: "Maths" },
  { value: "python", label: "Python" },
  { value: "r", label: "R" },
];
const LANGUAGES = [
  { value: "en", label: "English" },
  { value: "da", label: "Danish" },
  { value: "da/en", label: "Danish and English" },
];

const primary = "rounded-lg px-3 py-1.5 text-sm font-medium disabled:opacity-40 bg-zinc-100 text-zinc-950 enabled:hover:bg-white";
const quiet = "rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800";
const danger = "rounded-md px-3 py-1.5 text-sm text-rose-300 hover:bg-rose-950/60";

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const weekOption = (monday: string) => `Week ${isoWeek(monday)} · ${formatShort(monday)} ${monday.slice(0, 4)}`;

/** Every query may depend on the semester's weeks (progress, calendar, library): refetch them all. */
function useRefreshAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

export function SemestersPage() {
  const { slug } = useParams();
  const { data: semesters, error, isPending } = useQuery({ queryKey: ["semesters"], queryFn: api.semesters });
  const [creating, setCreating] = useState(false);
  const { hash } = useLocation();

  // "Set them" on the Overview links to #<slug>: show that semester once the cards are there.
  useEffect(() => {
    if (!hash || !semesters) return;
    const t = setTimeout(() => {
      document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
    return () => clearTimeout(t);
  }, [hash, semesters]);

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight">Semesters</h1>
          <p className="text-sm text-zinc-400">StudyBuddy switches to a semester by itself when it starts.</p>
        </div>
        {!creating && (
          <button onClick={() => setCreating(true)} className={primary}>
            + New semester
          </button>
        )}
      </header>
      {creating && <NewSemester after={semesters[0]?.end_date ?? null} onDone={() => setCreating(false)} />}
      {semesters.map((s) => (
        <SemesterCard key={s.slug} slug={s.slug} viewing={s.slug === slug} />
      ))}
    </div>
  );
}

// --- Dates ---------------------------------------------------------------------------------

interface Dates {
  name: string;
  start: string; // Monday
  teachingEnd: string | null; // null: 14 teaching weeks (new semesters only)
  end: string | null; // null: estimated (new semesters only)
  breaks: string[]; // Mondays
}

function DatesFields({ value, onChange, estimated }: { value: Dates; onChange: (d: Dates) => void; estimated: boolean }) {
  const set = (patch: Partial<Dates>) => onChange({ ...value, ...patch });
  const teachingEnd = value.teachingEnd ?? defaultTeachingEnd(value.start, value.breaks);
  const end = value.end ?? estimatedEnd(value.start, teachingEnd);
  const startChoices = mondays(addDays(value.start, -26 * 7), addDays(value.start, 52 * 7));
  const endChoices = mondays(value.start, addDays(value.start, 30 * 7));
  const teachingWeeks = mondays(value.start, teachingEnd);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Name">
          <input className={inputClass} value={value.name} onChange={(e) => set({ name: e.target.value })} />
        </Labelled>
        <Labelled label="First teaching week">
          <select
            className={inputClass}
            value={value.start}
            onChange={(e) => set({ start: e.target.value, breaks: value.breaks.filter((b) => b > e.target.value) })}
          >
            {startChoices.map((m) => <option key={m} value={m}>{weekOption(m)}</option>)}
          </select>
        </Labelled>
        <Labelled label="Last teaching week">
          <select
            className={inputClass}
            value={value.teachingEnd === null ? "" : mondayOf(value.teachingEnd)}
            // A week counts as teaching up to its last day with classes; its Friday covers any of them.
            onChange={(e) => set({ teachingEnd: e.target.value ? addDays(e.target.value, 4) : null })}
          >
            {value.teachingEnd === null && <option value="">{weekOption(mondayOf(teachingEnd))} (14 teaching weeks)</option>}
            {endChoices.map((m) => <option key={m} value={m}>{weekOption(m)}</option>)}
          </select>
        </Labelled>
        <Labelled label={<>End of exams {(value.end === null || estimated) && <Estimated />}</>}>
          <input type="date" className={inputClass} value={end} min={teachingEnd} onChange={(e) => e.target.value && set({ end: e.target.value })} />
        </Labelled>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-medium text-zinc-500">Break weeks: click a week without teaching</p>
        <div className="flex flex-wrap gap-1">
          {teachingWeeks.map((m) => {
            const on = value.breaks.includes(m);
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                title={`Week ${isoWeek(m)} · ${formatShort(m)}${on ? " · break" : ""}`}
                onClick={() => set({ breaks: on ? value.breaks.filter((b) => b !== m) : [...value.breaks, m].sort() })}
                className={`min-w-9 rounded-md border px-1.5 py-1 font-mono text-xs tabular-nums ${on ? "border-amber-600 bg-amber-950/60 text-amber-200" : "border-zinc-700 text-zinc-400 hover:border-zinc-500"}`}
              >
                {isoWeek(m)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Estimated() {
  return <span className="ml-1 rounded bg-zinc-800 px-1.5 py-0.5 text-[11px] font-normal text-zinc-400">estimated</span>;
}

// --- Courses -------------------------------------------------------------------------------

const emptyCourse = (color: string): CourseIn => ({
  code: "", name: "", ects: 5, language: "en", color, editors: [], exam_format: "", aliases: [],
});

/** The editable fields of a course (the server refuses anything else, like its id). */
const courseIn = (c: Course): CourseIn => ({
  code: c.code, name: c.name, ects: c.ects, language: c.language, color: c.color,
  editors: c.editors as Editor[], exam_format: c.exam_format, aliases: c.aliases,
});

const nextColor = (used: string[]) => PALETTE.find((c) => !used.includes(c)) ?? PALETTE[used.length % PALETTE.length];

const courseValid = (c: CourseIn) => /^[A-Za-z0-9]{2,16}$/.test(c.code.trim()) && c.name.trim() !== "" && c.ects > 0;

function CourseFields({ value, onChange, codeLocked }: { value: CourseIn; onChange: (c: CourseIn) => void; codeLocked?: boolean }) {
  const set = (patch: Partial<CourseIn>) => onChange({ ...value, ...patch });
  const [aliases, setAliases] = useState(value.aliases.join(", "));
  return (
    <div className="grid gap-3 sm:grid-cols-[7rem_1fr_5rem]">
      <Labelled label="Code">
        <input
          className={`${inputClass} font-mono uppercase disabled:opacity-60`}
          value={value.code}
          disabled={codeLocked}
          title={codeLocked ? "The code stays: it's how itslearning's classes find the course" : undefined}
          placeholder="DS820"
          onChange={(e) => set({ code: e.target.value.toUpperCase() })}
        />
      </Labelled>
      <Labelled label="Name">
        <input className={inputClass} value={value.name} onChange={(e) => set({ name: e.target.value })} />
      </Labelled>
      <Labelled label="ECTS">
        <input type="number" min={0.5} step={0.5} className={inputClass} value={value.ects} onChange={(e) => set({ ects: Number(e.target.value) })} />
      </Labelled>
      <div className="grid gap-3 sm:col-span-3 sm:grid-cols-2">
        <Labelled label="Language">
          <select className={inputClass} value={value.language} onChange={(e) => set({ language: e.target.value })}>
            {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </Labelled>
        <Labelled label="Exam format">
          <input className={inputClass} value={value.exam_format} placeholder="e.g. Multiple choice" onChange={(e) => set({ exam_format: e.target.value })} />
        </Labelled>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 sm:col-span-3">
        <fieldset className="flex items-center gap-1.5">
          <legend className="sr-only">Colour</legend>
          {PALETTE.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={`Colour ${c}`}
              aria-pressed={value.color === c}
              onClick={() => set({ color: c })}
              className={`size-5 rounded-full ${value.color === c ? "ring-2 ring-white ring-offset-2 ring-offset-zinc-900" : ""}`}
              style={{ background: c }}
            />
          ))}
        </fieldset>
        <fieldset className="flex items-center gap-3 text-sm">
          <legend className="sr-only">Editors</legend>
          {EDITORS.map((ed) => (
            <label key={ed.value} className="flex items-center gap-1.5 text-zinc-300">
              <input
                type="checkbox"
                checked={value.editors.includes(ed.value)}
                onChange={(e) => set({ editors: e.target.checked ? [...value.editors, ed.value] : value.editors.filter((x) => x !== ed.value) })}
              />
              {ed.label}
            </label>
          ))}
        </fieldset>
      </div>
      <div className="sm:col-span-3">
        <Labelled label="Other names in PDFs, comma-separated (helps guess the course of a download)">
          <input
            className={inputClass}
            value={aliases}
            placeholder="e.g. Lineær Algebra, Nicholson, the teacher's name"
            onChange={(e) => {
              setAliases(e.target.value);
              set({ aliases: e.target.value.split(",").map((a) => a.trim()).filter(Boolean) });
            }}
          />
        </Labelled>
      </div>
    </div>
  );
}

function CourseRow({ course, onEdit }: { course: Course; onEdit: () => void }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <span className="size-2.5 shrink-0 rounded-full" style={{ background: course.color }} />
      <span className="min-w-0 flex-1 truncate text-sm">
        <span className="font-mono text-[13px]">{course.code}</span> <span className="text-zinc-300">{course.name}</span>
        <span className="text-zinc-500"> · {course.ects} ECTS</span>
      </span>
      <button onClick={onEdit} className={quiet}>Edit</button>
    </li>
  );
}

function EditCourse({ course, onClose }: { course: Course; onClose: () => void }) {
  const [value, setValue] = useState<CourseIn>(() => courseIn(course));
  const refresh = useRefreshAll();
  const confirm = useConfirm();
  const toast = useToast();
  const save = useMutation({
    mutationFn: () => {
      const { code: _code, ...patch } = value;
      return api.updateCourse(course.id, patch);
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteCourse(course.id),
    onSuccess: async () => {
      await refresh();
      toast(`Deleted ${course.code}`);
    },
  });
  return (
    <li className="space-y-3 rounded-lg border border-zinc-800 p-3">
      <CourseFields value={value} onChange={setValue} codeLocked />
      <MutationError error={save.error ?? remove.error} />
      <div className="flex justify-between gap-2">
        <button
          className={danger}
          onClick={async () => {
            if (await confirm(`Delete ${course.code}? Only a course without material, sheets or notes can be deleted.`, { action: "Delete", danger: true })) remove.mutate();
          }}
        >
          Delete
        </button>
        <span className="flex gap-2">
          <button className={quiet} onClick={onClose}>Cancel</button>
          <button className={primary} disabled={!courseValid(value) || save.isPending} onClick={() => save.mutate()}>Save</button>
        </span>
      </div>
    </li>
  );
}

function AddCourse({ sem, onClose }: { sem: SemesterDetail; onClose: () => void }) {
  const [value, setValue] = useState(() => emptyCourse(nextColor(sem.courses.map((c) => c.color))));
  const refresh = useRefreshAll();
  const add = useMutation({
    mutationFn: () => api.addCourse(sem.slug, value),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <li className="space-y-3 rounded-lg border border-zinc-800 p-3">
      <CourseFields value={value} onChange={setValue} />
      <MutationError error={add.error} />
      <div className="flex justify-end gap-2">
        <button className={quiet} onClick={onClose}>Cancel</button>
        <button className={primary} disabled={!courseValid(value) || add.isPending} onClick={() => add.mutate()}>Add course</button>
      </div>
    </li>
  );
}

// --- An existing semester ------------------------------------------------------------------

const datesOf = (sem: SemesterDetail): Dates => ({
  name: sem.name, start: sem.start_date, teachingEnd: sem.teaching_end_date, end: sem.end_date, breaks: sem.break_weeks,
});

function SemesterCard({ slug, viewing }: { slug: string; viewing: boolean }) {
  const { data: sem, error } = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug) });
  if (error) return <ErrorState error={error} />;
  if (!sem) return null;
  return <SemesterEditor key={JSON.stringify(datesOf(sem))} sem={sem} viewing={viewing} />;
}

function SemesterEditor({ sem, viewing }: { sem: SemesterDetail; viewing: boolean }) {
  const [dates, setDates] = useState(() => datesOf(sem));
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const refresh = useRefreshAll();
  const confirm = useConfirm();
  const toast = useToast();
  const navigate = useNavigate();
  const changed = JSON.stringify(dates) !== JSON.stringify(datesOf(sem));

  const save = useMutation({
    mutationFn: () =>
      api.updateSemester(sem.slug, {
        name: dates.name.trim(),
        start_date: dates.start,
        teaching_end_date: dates.teachingEnd!,
        break_weeks: dates.breaks,
        ...(dates.end !== sem.end_date ? { end_date: dates.end! } : {}),
      }),
    onSuccess: async () => {
      await refresh();
      toast(`Saved ${dates.name.trim()}`);
    },
  });
  const remove = useMutation({
    mutationFn: () => api.deleteSemester(sem.slug),
    onSuccess: async () => {
      if (viewing) navigate("/", { replace: true });
      await refresh();
      toast(`Deleted ${sem.name}`);
    },
  });

  return (
    <section id={sem.slug} className="space-y-5 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">
          {sem.name} {sem.is_current && <span className="ml-1 text-xs font-normal text-sky-300">current</span>}
        </h2>
        <p className="text-xs text-zinc-500">
          {formatWithYear(sem.start_date)} – {formatWithYear(sem.end_date)} · {sem.teaching_weeks_total} teaching weeks
        </p>
      </div>
      <DatesFields value={dates} onChange={setDates} estimated={sem.end_date_estimated && dates.end === sem.end_date} />
      {changed && (
        <div className="flex items-center justify-end gap-2">
          <MutationError error={save.error} />
          <button className={quiet} onClick={() => setDates(datesOf(sem))}>Undo changes</button>
          <button className={primary} disabled={!dates.name.trim() || save.isPending} onClick={() => save.mutate()}>Save dates</button>
        </div>
      )}

      <div>
        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">Courses</h3>
        <ul className="divide-y divide-zinc-800">
          {sem.courses.map((c) =>
            editing === c.id ? (
              <EditCourse key={c.id} course={c} onClose={() => setEditing(null)} />
            ) : (
              <CourseRow key={c.id} course={c} onEdit={() => setEditing(c.id)} />
            ),
          )}
          {editing === "new" && <AddCourse sem={sem} onClose={() => setEditing(null)} />}
        </ul>
        {editing !== "new" && (
          <button className={`${quiet} mt-1 -ml-3`} onClick={() => setEditing("new")}>+ Add course</button>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-zinc-800 pt-3">
        <MutationError error={remove.error} />
        <button
          className={`${danger} ml-auto`}
          onClick={async () => {
            if (await confirm(`Delete ${sem.name}? Only a semester without material, sheets or notes can be deleted.`, { action: "Delete", danger: true }))
              remove.mutate();
          }}
        >
          Delete semester
        </button>
      </div>
    </section>
  );
}

// --- A new semester ------------------------------------------------------------------------

/** `after`: the end of the latest semester; the new one starts the week after it (or this week). */
function NewSemester({ after, onDone }: { after: string | null; onDone: () => void }) {
  const [dates, setDates] = useState<Dates>(() => {
    const next = after ? mondayOf(addDays(after, 7)) : today(); // the first Monday after `after`
    const start = mondayOf(next > today() ? next : today());
    return { name: defaultName(start), start, teachingEnd: null, end: null, breaks: [] };
  });
  // The name follows the first teaching week until you type your own.
  const changeDates = (d: Dates) =>
    setDates(d.start !== dates.start && dates.name === defaultName(dates.start) ? { ...d, name: defaultName(d.start) } : d);
  const [courses, setCourses] = useState<CourseIn[]>([]);
  const [suggestion, setSuggestion] = useState<SemesterSuggestion | null>(null);
  const refresh = useRefreshAll();
  const toast = useToast();

  const fill = useMutation({
    mutationFn: api.semesterSuggestion,
    onSuccess: (s) => {
      setSuggestion(s);
      setDates({ name: s.name, start: s.start_date, teachingEnd: s.teaching_end_date, end: null, breaks: s.break_weeks });
      setCourses(
        s.courses.map((c) => ({
          ...(c.known ? courseIn(c.known) : emptyCourse(c.color)),
          code: c.code,
          name: c.name || c.known?.name || "",
          color: c.color,
        })),
      );
    },
  });
  const create = useMutation({
    mutationFn: () => {
      const body: SemesterIn = {
        name: dates.name.trim(), start_date: dates.start, teaching_end_date: dates.teachingEnd, end_date: dates.end,
        break_weeks: dates.breaks, courses,
      };
      return api.createSemester(body);
    },
    onSuccess: async (sem) => {
      await refresh();
      toast(`Created ${sem.name}`);
      onDone();
    },
  });
  const valid = dates.name.trim() !== "" && courses.every(courseValid);

  return (
    <section className="space-y-5 rounded-xl border border-sky-900 bg-zinc-900 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">New semester</h2>
        <button className={quiet} disabled={fill.isPending} onClick={() => fill.mutate()}>
          {fill.isPending ? "Reading itslearning…" : "Fill in from itslearning"}
        </button>
      </div>
      {fill.error && <p className="text-sm text-amber-200">{fill.error.message}</p>}
      {suggestion && (
        <p className="text-sm text-zinc-400">
          From itslearning's calendar ({suggestion.term}): classes from {formatShort(suggestion.start_date)} to{" "}
          {formatWithYear(suggestion.teaching_end_date)}
          {suggestion.break_weeks.length > 0 && `, none in week ${suggestion.break_weeks.map(isoWeek).join(", ")}`}.
          {suggestion.start_may_be_earlier && " The calendar only reaches two weeks back, so teaching may have started earlier."}
          {" "}Exams aren't in the calendar: their end is an estimate.
        </p>
      )}
      <DatesFields value={dates} onChange={changeDates} estimated={false} />

      <div className="space-y-2">
        <h3 className="text-xs font-semibold tracking-wider text-zinc-500 uppercase">Courses</h3>
        {courses.length === 0 && <p className="text-sm text-zinc-500">None yet. You can also add them later.</p>}
        <ul className="space-y-2">
          {courses.map((c, i) => (
            <li key={i} className="space-y-2 rounded-lg border border-zinc-800 p-3">
              {suggestion?.courses[i] && <SuggestedNote code={c.code} suggestion={suggestion} />}
              <CourseFields value={c} onChange={(next) => setCourses(courses.map((x, j) => (j === i ? next : x)))} />
              <div className="flex justify-end">
                <button className={danger} onClick={() => setCourses(courses.filter((_, j) => j !== i))}>Remove</button>
              </div>
            </li>
          ))}
        </ul>
        <button className={`${quiet} -ml-3`} onClick={() => setCourses([...courses, emptyCourse(nextColor(courses.map((c) => c.color)))])}>
          + Add course
        </button>
      </div>

      <MutationError error={create.error} />
      <div className="flex justify-end gap-2">
        <button className={quiet} onClick={onDone}>Cancel</button>
        <button className={primary} disabled={!valid || create.isPending} onClick={() => create.mutate()}>Create semester</button>
      </div>
    </section>
  );
}

function SuggestedNote({ code, suggestion }: { code: string; suggestion: SemesterSuggestion }) {
  const c = suggestion.courses.find((x) => x.code === code);
  if (!c) return null;
  return (
    <p className="text-xs text-zinc-500">
      {c.classes} classes in itslearning
      {c.other_codes.length > 0 && `, also listed as ${c.other_codes.join(", ")}`}
      {c.known && ". Copied from the course with this code in an earlier semester"}
      {!c.name && !c.known && ". itslearning doesn't name it: type its name"}
    </p>
  );
}

// --- Small parts ---------------------------------------------------------------------------

function Labelled({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="block text-xs font-medium text-zinc-500">
      <span className="mb-1 block">{label}</span>
      {children}
    </label>
  );
}

function MutationError({ error }: { error: Error | null }) {
  if (!error) return null;
  return <p className="text-sm text-rose-300">{error instanceof ApiError ? error.message : String(error)}</p>;
}
