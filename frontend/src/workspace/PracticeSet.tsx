// A practice set in the workspace: its header (rename, course, tags, delete) and adding or removing
// problems. The problems' text is in ProblemPane.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";

import { api, type Course, type Exercise, type Sheet } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { useConfirm } from "../components/Confirm";
import { CourseSelect, inputClass } from "../components/Fields";
import { knownTags, parseTags, Tags, TagsInput } from "../components/TagsInput";

export function PracticeSetHeader({ set, course, courses, slug }: { set: Sheet; course: Course | null; courses: Course[]; slug: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(set.title);
  const [courseId, setCourseId] = useState(set.course_id);
  const [tags, setTags] = useState(set.tags.join(", "));
  const [error, setError] = useState<string | null>(null);
  const { data: allSets } = useQuery({ queryKey: ["practice-sets"], queryFn: api.practiceSets, enabled: editing });

  const save = async () => {
    setError(null);
    try {
      const updated = await api.updatePracticeSet(set.id, { title: title.trim(), course_id: courseId, tags: parseTags(tags) });
      queryClient.setQueryData(["sheet", set.id], updated);
      void queryClient.invalidateQueries({ queryKey: ["practice-sets"] });
      setEditing(false);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    const n = set.exercises.length;
    const what = n === 0 ? "" : n === 1 ? ", its problem and your work on it" : `, its ${n} problems and your work on them`;
    if (!(await confirm(`Delete “${set.title}”${what}?`, { action: "Delete set", danger: true }))) return;
    try {
      await api.deleteSheet(set.id);
      void queryClient.invalidateQueries({ queryKey: ["practice-sets"] });
      navigate(`/s/${slug}/practice`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <header className="space-y-1">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Practice", to: `/s/${slug}/practice` }, { label: set.title }]} />
      {editing ? (
        <form
          className="grid gap-2 rounded-lg bg-zinc-100 p-3 sm:grid-cols-[1.5fr_1fr_auto] dark:bg-zinc-900"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input aria-label="Title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
          {/* A course from another semester isn't in the list: keep it unless you pick another. */}
          <CourseSelect courses={courses} value={courses.some((c) => c.id === courseId) ? courseId : null} onChange={setCourseId} placeholder="No course" />
          <div className="sm:col-span-2">
            <TagsInput value={tags} onChange={setTags} known={knownTags(allSets ?? [])} />
          </div>
          <div className="flex gap-1 sm:col-start-3 sm:row-start-1">
            <button type="submit" disabled={!title.trim()} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900">
              Save
            </button>
            <button type="button" onClick={() => setEditing(false)} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-200 dark:hover:bg-zinc-800">
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{set.title}</h1>
            <p className="text-xs text-zinc-500">
              {course ? `${course.code} · ${course.name}` : set.course_id ? "A course from another semester" : "No course"} · practice, doesn't count
              towards progress{set.made_by === "tutor" && " · made by the tutor"}
            </p>
            {set.tags.length > 0 && (
              <p className="mt-1 flex flex-wrap gap-1">
                <Tags tags={set.tags} />
              </p>
            )}
          </div>
          <div className="flex gap-1 text-sm">
            <button
              onClick={() => {
                setTitle(set.title);
                setCourseId(set.course_id);
                setTags(set.tags.join(", "));
                setEditing(true);
              }}
              className="rounded-md px-2 py-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Edit
            </button>
            <button onClick={() => void remove()} className="rounded-md px-2 py-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950">
              Delete set
            </button>
          </div>
        </div>
      )}
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </header>
  );
}

/** A new, empty problem (practice set) or question (test) at the end; opens it. */
export function AddProblem(props: { sheetId: number; onAdded: (e: Exercise) => void; compact?: boolean; noun?: "Problem" | "Question" }) {
  const { sheetId, onAdded, compact = false, noun = "Problem" } = props;
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      const set = await api.addProblem(sheetId);
      queryClient.setQueryData(["sheet", sheetId], set);
      void queryClient.invalidateQueries({ queryKey: ["practice-sets"] });
      void queryClient.invalidateQueries({ queryKey: ["progress"] });
      onAdded(set.exercises[set.exercises.length - 1]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button
        onClick={() => void add()}
        disabled={busy}
        title={`Add a ${noun.toLowerCase()}`}
        className={
          compact
            ? "rounded-md border border-dashed border-zinc-300 px-2 py-1 text-sm text-zinc-500 hover:border-zinc-500 hover:text-zinc-900 dark:border-zinc-700 dark:hover:text-white"
            : "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
        }
      >
        + {noun}
      </button>
      {error && <span className="text-xs text-rose-600">{error}</span>}
    </>
  );
}

export function DeleteProblem(props: { exercise: Exercise; sheetId: number; hasWork: boolean; onDeleted: () => void; noun?: "Problem" | "Question" }) {
  const noun = props.noun ?? "Problem";
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const { exercise } = props;
  const remove = async () => {
    const written = exercise.prompt_md.trim() || props.hasWork;
    if (written && !(await confirm(`Delete ${noun.toLowerCase()} ${exercise.label} and what's written for it?`, { action: "Delete", danger: true }))) return;
    try {
      await api.deleteExercise(exercise.id);
      props.onDeleted();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sheet", props.sheetId] }),
        queryClient.invalidateQueries({ queryKey: ["practice-sets"] }),
        queryClient.invalidateQueries({ queryKey: ["progress"] }),
      ]);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <span className="text-xs">
      <button onClick={() => void remove()} className="text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400">
        Delete {noun.toLowerCase()} {exercise.label}
      </button>
      {error && <span className="ml-2 text-rose-600">{error}</span>}
    </span>
  );
}
