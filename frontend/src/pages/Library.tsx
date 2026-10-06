import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { api, type Course, type Material, type MaterialKind, type MaterialUpdate, type SemesterDetail } from "../api";
import { CourseSelect, inputClass, KindSelect, WeekSelect } from "../components/Fields";
import { SearchResults } from "../components/SearchResults";
import { useConfirm } from "../components/Confirm";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { useToast } from "../components/Toast";
import { KIND_BADGE, KIND_LABEL, weekHeading } from "../labels";
import { useUpload } from "../upload/UploadProvider";

export function Library() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const semQuery = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const matQuery = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });
  const { pickFiles } = useUpload();
  // Search box text; the debounced copy goes into the URL (?q=) and drives the results.
  const [typed, setTyped] = useState(params.get("q") ?? "");
  useEffect(() => {
    const t = setTimeout(() => {
      const next = new URLSearchParams(params);
      if (typed.trim()) next.set("q", typed.trim());
      else next.delete("q");
      if (next.toString() !== params.toString()) setParams(next, { replace: true });
    }, 250);
    return () => clearTimeout(t);
  }, [typed, params, setParams]);

  if (semQuery.isPending || matQuery.isPending) return <Loading />;
  if (semQuery.error) return <ErrorState error={semQuery.error} />;
  if (matQuery.error) return <ErrorState error={matQuery.error} />;
  const sem = semQuery.data;

  const courseCode = params.get("course");
  const query = (params.get("q") ?? "").trim();
  const kind = params.get("kind") as MaterialKind | null;
  const courseById = new Map(sem.courses.map((c) => [c.id, c]));
  const visible = matQuery.data.filter(
    (m) => (!courseCode || courseById.get(m.course_id)?.code === courseCode) && (!kind || m.kind === kind),
  );

  // The backend sorts newest week first; group by week. Material published ahead of time goes
  // in an "Upcoming" list below, so this week stays at the top.
  const groups = new Map<string, Material[]>();
  for (const m of visible) groups.set(m.week_start, [...(groups.get(m.week_start) ?? []), m]);
  const weekByStart = new Map(sem.weeks.map((w) => [w.start, w]));
  const now = sem.current_week?.start ?? sem.today;
  const current = [...groups].filter(([start]) => start <= now);
  const upcoming = [...groups].filter(([start]) => start > now).reverse(); // nearest first

  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Library" }]} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
        <button
          onClick={pickFiles}
          className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
        >
          Upload PDFs
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <FilterChip active={!courseCode} onClick={() => setFilter("course", null)}>
          All courses
        </FilterChip>
        {sem.courses.map((c) => (
          <FilterChip key={c.id} active={courseCode === c.code} onClick={() => setFilter("course", c.code)}>
            <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} />
            {c.code}
          </FilterChip>
        ))}
        <div className="ml-auto w-44">
          <KindSelect value={kind} placeholder="All types" onChange={(k) => setFilter("kind", k)} />
        </div>
      </div>

      <input
        type="search"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        placeholder="Search inside your PDFs, e.g. “Gaussian elimination” or “hypothesis test”"
        aria-label="Search inside your PDFs"
        className={inputClass}
      />

      {query.length >= 2 ? (
        <SearchResults slug={sem.slug} query={query} course={courseCode ?? undefined} courses={sem.courses} />
      ) : groups.size === 0 ? (
        <div className="rounded-xl border-2 border-dashed border-zinc-300 p-10 text-center text-sm text-zinc-500 dark:border-zinc-700">
          {matQuery.data.length === 0
            ? "Nothing here yet. Drop PDFs or zip files anywhere on this page, or click Upload PDFs."
            : "Nothing matches these filters."}
        </div>
      ) : (
        <>
          {[...current, ...upcoming].map(([weekStart, items], i) => {
            const week = weekByStart.get(weekStart);
            return (
              <section key={weekStart}>
                {i === current.length && (
                  <h2 className="mt-10 mb-4 border-t border-zinc-200 pt-6 text-sm font-semibold tracking-wide text-zinc-500 uppercase dark:border-zinc-800">
                    Upcoming
                  </h2>
                )}
                <h3 className="mb-2 text-sm font-medium text-zinc-500">
                  {week ? weekHeading(week) : weekStart}
                  {weekStart === sem.current_week?.start && (
                    <span className="ml-2 rounded-full bg-zinc-900 px-2 py-0.5 text-xs text-white dark:bg-white dark:text-zinc-900">
                      this week
                    </span>
                  )}
                </h3>
                <ul className="divide-y divide-zinc-200 overflow-hidden rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
                  {items.map((m) => (
                    <MaterialRow key={m.id} material={m} course={courseById.get(m.course_id)!} sem={sem} />
                  ))}
                </ul>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
        active
          ? "border-zinc-900 bg-zinc-900 text-white dark:border-white dark:bg-white dark:text-zinc-900"
          : "border-zinc-300 text-zinc-700 hover:border-zinc-400 dark:border-zinc-700 dark:text-zinc-300"
      }`}
    >
      {children}
    </button>
  );
}

function MaterialRow({ material: m, course, sem }: { material: Material; course: Course; sem: SemesterDetail }) {
  const [editing, setEditing] = useState(false);
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["materials", sem.slug] });

  const remove = useMutation({
    mutationFn: () => api.deleteMaterial(m.id),
    onSuccess: () => {
      refresh();
      toast(`Deleted “${m.title}”`);
    },
  });

  if (editing) return <EditRow material={m} sem={sem} onDone={() => setEditing(false)} />;

  return (
    <li className="group flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
      <span className="font-mono text-xs font-semibold" style={{ color: course.color }}>
        {course.code}
      </span>
      <span className={`rounded-md px-1.5 py-0.5 text-xs ${KIND_BADGE[m.kind]}`}>{KIND_LABEL[m.kind]}</span>
      <Link to={`/s/${sem.slug}/m/${m.id}`} className="min-w-0 flex-1 truncate font-medium hover:underline">
        {m.title}
      </Link>
      <span className="text-xs text-zinc-500">
        {m.page_count} {m.page_count === 1 ? "page" : "pages"}
      </span>
      <div className="flex gap-1 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
        <button onClick={() => setEditing(true)} className="rounded px-2 py-0.5 text-xs text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
          Edit
        </button>
        <button
          onClick={async () =>
            (await confirm(`Delete “${m.title}”? The PDF is removed from StudyBuddy, along with any exercises you've tracked for it.`, {
              action: "Delete",
              danger: true,
            })) && remove.mutate()
          }
          disabled={remove.isPending}
          className="rounded px-2 py-0.5 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950"
        >
          Delete
        </button>
      </div>
      {remove.error && <p className="w-full text-sm text-rose-600">{remove.error.message}</p>}
    </li>
  );
}

function EditRow({ material: m, sem, onDone }: { material: Material; sem: SemesterDetail; onDone: () => void }) {
  const [draft, setDraft] = useState({ course_id: m.course_id, week_start: m.week_start, kind: m.kind, title: m.title });
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (patch: MaterialUpdate) => api.updateMaterial(m.id, patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["materials", sem.slug] });
      onDone();
    },
  });

  return (
    <li className="bg-zinc-50 px-4 py-3 dark:bg-zinc-950/40">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(draft);
        }}
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.5fr)_auto]"
      >
        <CourseSelect courses={sem.courses} value={draft.course_id} onChange={(id) => id && setDraft({ ...draft, course_id: id })} />
        <WeekSelect
          weeks={sem.weeks}
          currentStart={sem.current_week?.start}
          value={draft.week_start}
          onChange={(w) => w && setDraft({ ...draft, week_start: w })}
        />
        <KindSelect value={draft.kind} onChange={(k) => k && setDraft({ ...draft, kind: k })} />
        <input
          aria-label="Title"
          className={inputClass}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
        <div className="flex gap-1">
          <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-sm hover:bg-zinc-200 dark:hover:bg-zinc-800">
            Cancel
          </button>
          <button
            type="submit"
            disabled={save.isPending || !draft.title.trim()}
            className="rounded-md bg-zinc-900 px-2.5 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
          >
            Save
          </button>
        </div>
      </form>
      {save.error && <p className="mt-2 text-sm text-rose-600">{save.error.message}</p>}
    </li>
  );
}
