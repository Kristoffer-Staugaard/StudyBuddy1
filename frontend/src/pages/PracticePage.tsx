// Practice: your own problem sets (from the web, the tutor or yourself), all in one place.
// They never count towards progress; a course is optional, for filtering.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { api, type Course, type PracticeSet } from "../api";
import { CourseSelect, inputClass } from "../components/Fields";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { knownTags, parseTags, Tags, TagsInput } from "../components/TagsInput";
import { ErrorState, Loading } from "../components/States";

const made = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

type Filter = "all" | "none" | string; // a course code, or for topics a tag

export function PracticePage() {
  const { slug } = useParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const sets = useQuery({ queryKey: ["practice-sets"], queryFn: api.practiceSets });
  const [course, setCourse] = useState<Filter>("all");
  const [topic, setTopic] = useState<Filter>("all");
  // ?new=DS820 (from a course page): start a new set for that course.
  const [params, setParams] = useSearchParams();
  const preset = params.get("new");
  const [creating, setCreating] = useState(preset !== null);
  const stopCreating = () => {
    setCreating(false);
    if (preset !== null) setParams({}, { replace: true });
  };

  if (sem.isPending || sets.isPending) return <Loading />;
  const error = sem.error ?? sets.error;
  if (error) return <ErrorState error={error} />;

  const all = sets.data!;
  const courses = sem.data!.courses;
  // Filter by the courses that have sets (any semester), plus this semester's.
  const codes = [...new Set([...courses.map((c) => c.code), ...all.flatMap((s) => (s.course_code ? [s.course_code] : []))])].sort();
  const tags = knownTags(all);
  const shown = all.filter(
    (s) =>
      (course === "all" || (course === "none" ? s.course_code === null : s.course_code === course)) &&
      (topic === "all" || s.tags.includes(topic)),
  );
  const newSet = (
    <button onClick={() => setCreating(true)} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white">
      + New practice set
    </button>
  );

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Practice" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight">Practice</h1>
          <p className="mt-1 text-sm text-zinc-400">Your own problems: from the web, the AI tutor or yourself. They never count towards progress.</p>
        </div>
        {!creating && newSet}
      </header>

      {creating && <NewSetForm slug={slug!} courses={courses} known={tags} initialCourse={courses.find((c) => c.code === preset)?.id ?? null} onCancel={stopCreating} />}

      {all.length > 0 && (
        <div className="flex flex-col gap-2">
          <Pills label="Course" options={["all", ...codes, "none"]} value={course} onChange={setCourse} show={(f) => (f === "all" ? "All" : f === "none" ? "No course" : f)} />
          {tags.length > 0 && (
            <Pills label="Topic" options={["all", ...tags]} value={topic} onChange={setTopic} show={(f) => (f === "all" ? "All" : `#${f}`)} />
          )}
        </div>
      )}

      {all.length === 0 && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3.5">
          <section className={INTRO}>
            <h2 className="text-[15px] font-semibold">Make your own</h2>
            <p className="text-sm text-zinc-400">
              Type or paste problems from a website or a book: text, equations, code and screenshots. Give the set a course and tags so
              you can find it later.
            </p>
            {!creating && (
              <button onClick={() => setCreating(true)} className="self-start rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:border-zinc-500">
                + New practice set
              </button>
            )}
          </section>
          <section className={INTRO}>
            <h2 className="text-[15px] font-semibold">Ask the tutor</h2>
            <p className="text-sm text-zinc-400">
              In Claude Desktop: + → StudyBuddy → <span className="text-zinc-100">Practice a topic</span>. The problems appear here, and the
              tutor can check your answers.
            </p>
          </section>
        </div>
      )}

      <h2 className="mt-1 text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">
        Your sets
        {all.length === 0 && <span className="font-normal tracking-normal normal-case"> · none yet; an example of how one looks</span>}
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3.5">
        {all.length === 0 ? (
          <ExampleCard />
        ) : shown.length === 0 ? (
          <p className="text-sm text-zinc-400">No sets match these filters.</p>
        ) : (
          shown.map((s) => <SetCard key={s.id} set={s} slug={slug!} color={courses.find((c) => c.code === s.course_code)?.color} />)
        )}
      </div>
      {all.length > 0 && (
        <p className="text-[13px] text-zinc-500">
          Want problems on a topic? In Claude Desktop: + → StudyBuddy → Practice a topic. The tutor can check your answers too.
        </p>
      )}
    </div>
  );
}

const INTRO = "flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-[18px]";

function Pills({ label, options, value, onChange, show }: { label: string; options: Filter[]; value: Filter; onChange: (f: Filter) => void; show: (f: Filter) => string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="w-14 text-[13px] text-zinc-500">{label}</span>
      {options.map((f) => (
        <button
          key={f}
          aria-pressed={value === f}
          onClick={() => onChange(f)}
          className={`rounded-full border px-3 py-0.5 text-[13px] ${
            value === f ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"
          }`}
        >
          {show(f)}
        </button>
      ))}
    </div>
  );
}

const CARD = "flex flex-col gap-2 rounded-xl border bg-zinc-900 px-[18px] py-4";

function SetCard({ set, slug, color = "#8696a7" }: { set: PracticeSet; slug: string; color?: string }) {
  const done = set.exercises.filter((e) => e.status === "done").length;
  const total = set.exercises.length;
  const started = set.exercises.some((e) => e.status !== "not_started");
  return (
    <Link to={`/s/${slug}/w/${set.id}`} className={`${CARD} lift press-card border-zinc-800 hover:border-zinc-600 hover:no-underline`}>
      <span className="font-semibold">{set.title}</span>
      {(set.course_code || set.tags.length > 0) && (
        <span className="flex flex-wrap items-center gap-1.5">
          {set.course_code && (
            <span className="font-mono text-xs" style={{ color }}>
              {set.course_code}
            </span>
          )}
          <Tags tags={set.tags} />
        </span>
      )}
      <span className="text-[13px] text-zinc-400">
        {total === 0 ? "No problems yet" : done === total ? `All ${total} done` : `${done} of ${total} done`}
        {total > 0 && done < total && started ? " · in progress" : ""} · {set.made_by === "tutor" ? "made by the tutor" : made.format(new Date(set.created_at))}
      </span>
      {total > 0 && (
        <span className="h-1 overflow-hidden rounded-full bg-zinc-700/60">
          <span className="block h-full rounded-full" style={{ width: `${(100 * done) / total}%`, background: color }} />
        </span>
      )}
    </Link>
  );
}

/** How a set looks, while you have none. */
function ExampleCard() {
  return (
    <div className={`${CARD} border-dashed border-zinc-600`} aria-label="Example of a practice set">
      <span className="flex justify-between gap-2">
        <span className="font-semibold">Induction practice</span>
        <span className="text-[11px] font-semibold tracking-[0.06em] text-zinc-500">EXAMPLE</span>
      </span>
      <span className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-xs text-zinc-400">DS820</span>
        <Tags tags={["induction", "proofs"]} />
      </span>
      <span className="text-[13px] text-zinc-400">2 of 5 done · made by the tutor</span>
      <span className="h-1 overflow-hidden rounded-full bg-zinc-700/60">
        <span className="block h-full w-2/5 rounded-full bg-zinc-500" />
      </span>
    </div>
  );
}

function NewSetForm(props: { slug: string; courses: Course[]; known: string[]; initialCourse: number | null; onCancel: () => void }) {
  const { slug, courses, known, initialCourse, onCancel } = props;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [courseId, setCourseId] = useState<number | null>(initialCourse);
  const [tags, setTags] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const set = await api.createPracticeSet({ title: title.trim(), course_id: courseId, tags: parseTags(tags) });
      void queryClient.invalidateQueries({ queryKey: ["practice-sets"] });
      navigate(`/s/${slug}/w/${set.id}`); // straight to its first problem
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-2 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <div className="grid gap-2 sm:grid-cols-[1.5fr_1fr]">
        <label className="space-y-1 text-sm">
          <span className="text-zinc-500">Title</span>
          <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Induction practice" autoFocus />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-zinc-500">Course (optional)</span>
          <CourseSelect courses={courses} value={courseId} onChange={setCourseId} placeholder="No course" />
        </label>
      </div>
      <div className="space-y-1 text-sm">
        <span className="text-zinc-500">Tags (optional)</span>
        <TagsInput value={tags} onChange={setTags} known={known} />
      </div>
      <div className="flex items-center justify-end gap-2">
        {error && <span className="mr-auto text-xs text-rose-600">{error}</span>}
        <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
          Cancel
        </button>
        <button type="submit" disabled={!title.trim() || busy} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900">
          Create and open
        </button>
      </div>
    </form>
  );
}
