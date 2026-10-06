// Practice: your own problem sets (from the web, the tutor or yourself), all in one place.
// They never count towards progress; a course is optional, for filtering.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";

import { api, type Course, type PracticeSet } from "../api";
import { CourseSelect, inputClass } from "../components/Fields";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";

const made = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

type Filter = "all" | "none" | string; // a course code

export function PracticePage() {
  const { slug } = useParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const sets = useQuery({ queryKey: ["practice-sets"], queryFn: api.practiceSets });
  const [filter, setFilter] = useState<Filter>("all");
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
  // Filter by the courses that have sets (any semester), plus this semester's.
  const codes = [...new Set([...sem.data!.courses.map((c) => c.code), ...all.flatMap((s) => (s.course_code ? [s.course_code] : []))])].sort();
  const shown = all.filter((s) => filter === "all" || (filter === "none" ? s.course_code === null : s.course_code === filter));

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Practice" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Practice</h1>
          <p className="text-sm text-zinc-500">
            Your own problems: from the web, the AI tutor or yourself. They never count towards progress.
          </p>
        </div>
        {!creating && (
          <button onClick={() => setCreating(true)} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">
            + New practice set
          </button>
        )}
      </header>

      {creating && (
        <NewSetForm
          slug={slug!}
          courses={sem.data!.courses}
          initialCourse={sem.data!.courses.find((c) => c.code === preset)?.id ?? null}
          onCancel={stopCreating}
        />
      )}

      {all.length > 0 && (
        <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-1 text-sm">
          {(["all", ...codes, "none"] as Filter[]).map((f) => (
            <button
              key={f}
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={`rounded-full border px-3 py-0.5 ${
                filter === f ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900" : "border-zinc-300 text-zinc-600 hover:border-zinc-500 dark:border-zinc-700 dark:text-zinc-300"
              }`}
            >
              {f === "all" ? "All" : f === "none" ? "No course" : f}
            </button>
          ))}
        </div>
      )}

      {all.length === 0 ? (
        !creating && (
          <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
            No practice sets yet. Make one for problems you find online, practice from the tutor, or anything else you want to work
            through.
          </div>
        )
      ) : shown.length === 0 ? (
        <p className="text-sm text-zinc-500">No practice sets for this course.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {shown.map((s) => (
            <li key={s.id}>
              <SetCard set={s} slug={slug!} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SetCard({ set, slug }: { set: PracticeSet; slug: string }) {
  const done = set.exercises.filter((e) => e.status === "done").length;
  const total = set.exercises.length;
  const started = set.exercises.some((e) => e.status !== "not_started");
  return (
    <Link
      to={`/s/${slug}/w/${set.id}`}
      className="block rounded-xl border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-zinc-600"
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-medium">{set.title}</h2>
        {set.course_code && <span className="shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">{set.course_code}</span>}
      </div>
      <p className="mt-1 text-sm text-zinc-500">
        {total === 0 ? "No problems yet" : done === total ? `All ${total} done` : `${done} of ${total} done`}
        {total > 0 && done < total && started ? " · in progress" : ""} · {made.format(new Date(set.created_at))}
      </p>
      {total > 0 && (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
          <div className="h-full bg-emerald-500" style={{ width: `${(100 * done) / total}%` }} />
        </div>
      )}
    </Link>
  );
}

function NewSetForm({ slug, courses, initialCourse, onCancel }: { slug: string; courses: Course[]; initialCourse: number | null; onCancel: () => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [courseId, setCourseId] = useState<number | null>(initialCourse);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const set = await api.createPracticeSet({ title: title.trim(), course_id: courseId });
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
