// The Library: every PDF of the semester. Past exams pinned at the top, then what's coming up,
// this week, last week, and older weeks behind a button (all weeks show when one course is picked). Material added since your last visit is
// marked NEW; downloads not added yet are offered in a strip. Search looks inside the PDFs.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router";

import { api, type Course, type LectureVideos, type Material, type MaterialKind, type MaterialUpdate, type SemesterDetail } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { useConfirm } from "../components/Confirm";
import { CourseSelect, inputClass, KindSelect, WeekSelect } from "../components/Fields";
import { SearchResults } from "../components/SearchResults";
import { ErrorState, Loading } from "../components/States";
import { useToast } from "../components/Toast";
import { InboxStrip } from "../inbox/InboxStrip";
import { KIND_BADGE } from "../labels";
import { useUpload } from "../upload/UploadProvider";
import { VideoList, VideoPlayerProvider } from "../workspace/VideoPlayer";

const KIND_SHORT: Record<MaterialKind, string> = {
  lecture: "Lecture",
  sheet: "Sheet",
  solution: "Solution",
  assignment: "Hand-in",
  past_exam: "Past exam",
  reading: "Reading",
  other: "Other",
};

/** "DS803, DS820 and DS830" */
const and = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** "weeks 36–39", "week 41" */
const weeksLabel = (isoWeeks: number[]) => {
  const lo = Math.min(...isoWeeks);
  const hi = Math.max(...isoWeeks);
  return lo === hi ? `week ${lo}` : `weeks ${lo}–${hi}`;
};

export function Library() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const semQuery = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const matQuery = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug!) });
  const videosQuery = useQuery({ queryKey: ["lecture-videos", slug], queryFn: () => api.lectureVideos(slug!) });
  const lectureVideos = new Map((videosQuery.data ?? []).map((v) => [v.material_id, v]));
  // Asked once per visit (it's cached); re-asked now and then while you stay, which keeps the
  // visit going on the server.
  const visit = useQuery({ queryKey: ["library-visit"], queryFn: api.libraryVisit, staleTime: Infinity, refetchInterval: 10 * 60_000 });
  const { pickFiles } = useUpload();
  const [showOlder, setShowOlder] = useState(false);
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
  const all = matQuery.data;

  const courseCode = params.get("course");
  const query = (params.get("q") ?? "").trim();
  const kind = params.get("kind") as MaterialKind | null;
  const courseById = new Map(sem.courses.map((c) => [c.id, c]));
  const newSince = visit.data?.new_since;
  const isNew = (m: Material) => !!newSince && new Date(m.created_at) > new Date(newSince);
  const newCount = all.filter(isNew).length;
  const visible = all.filter((m) => (!courseCode || courseById.get(m.course_id)?.code === courseCode) && (!kind || m.kind === kind));

  // Past exams are pinned at the top; everything else by week. The backend sorts newest week
  // first. Material published ahead of time is "coming up"; this week and last week show, older
  // weeks behind a button. With one course picked the list is short enough to show every week.
  const exams = visible.filter((m) => m.kind === "past_exam");
  const weekByStart = new Map(sem.weeks.map((w) => [w.start, w]));
  const now = sem.current_week?.start ?? sem.today;
  const lastWeek = sem.weeks.filter((w) => w.start < now).at(-1)?.start ?? now;
  const byWeek = new Map<string, Material[]>();
  for (const m of visible.filter((m) => m.kind !== "past_exam")) byWeek.set(m.week_start, [...(byWeek.get(m.week_start) ?? []), m]);
  const isoWeek = (start: string) => weekByStart.get(start)?.iso_week ?? 0;
  const comingUp = [...byWeek].filter(([start]) => start > now).flatMap(([, items]) => items).reverse(); // nearest first
  const recent = [...byWeek].filter(([start]) => start <= now && start >= lastWeek);
  const older = [...byWeek].filter(([start]) => start < lastWeek);
  const olderNew = older.flatMap(([, items]) => items).filter(isNew).length;
  const noExams = sem.courses.filter((c) => (!courseCode || c.code === courseCode) && !exams.some((m) => m.course_id === c.id)).map((c) => c.code);

  const setFilter = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const rows = (items: Material[], showWeek = false) =>
    items.map((m) => (
      <MaterialRow key={m.id} material={m} course={courseById.get(m.course_id)!} sem={sem} isNew={isNew(m)} week={showWeek ? isoWeek(m.week_start) : undefined} videos={lectureVideos.get(m.id)} />
    ));

  return (
    <div className="flex flex-col gap-4">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Library" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight">Library</h1>
          <p className="mt-1 text-sm text-zinc-400">
            {all.length} PDF{all.length === 1 ? "" : "s"}
            {newCount > 0 && <span className="text-blue-200"> · {newCount} new since your last visit</span>} · drag PDFs or zips anywhere to add them
          </p>
        </div>
        <button onClick={pickFiles} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white">
          Upload
        </button>
      </header>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label className="flex min-w-0 flex-[1_1_280px] items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-[7px] focus-within:border-zinc-500">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-zinc-500" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Search inside all PDFs…"
            aria-label="Search inside all PDFs"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-500"
          />
        </label>
        <div role="group" aria-label="Course" className="flex flex-wrap gap-1.5">
          <Pill active={!courseCode} onClick={() => setFilter("course", null)}>
            All
          </Pill>
          {sem.courses.map((c) => (
            <Pill key={c.id} active={courseCode === c.code} onClick={() => setFilter("course", c.code)}>
              {c.code}
            </Pill>
          ))}
        </div>
        <div className="w-40">
          <KindSelect value={kind} placeholder="All kinds" onChange={(k) => setFilter("kind", k)} />
        </div>
      </div>

      <InboxStrip slug={sem.slug} />

      {query.length >= 2 ? (
        <SearchResults slug={sem.slug} query={query} course={courseCode ?? undefined} courses={sem.courses} />
      ) : visible.length === 0 && (kind || all.length === 0) ? (
        <p className="rounded-xl border border-dashed border-zinc-800 bg-[#10151c] p-8 text-center text-sm text-zinc-400">
          {all.length === 0 ? "Nothing here yet. Drop PDFs or zip files anywhere on this page, or click Upload." : "Nothing matches these filters."}
        </p>
      ) : (
        <div className="flex flex-col gap-3.5">
          {(!kind || kind === "past_exam") && (
            <Group title="Past exams">
              {rows(exams)}
              {noExams.length > 0 && <p className="border-t border-zinc-800 px-4 pt-2 pb-2.5 text-[13px] text-zinc-500">None yet for {and(noExams)}.</p>}
            </Group>
          )}
          {comingUp.length > 0 && (
            <Group title={`Coming up · ${weeksLabel(comingUp.map((m) => isoWeek(m.week_start)))}`}>{rows(comingUp, true)}</Group>
          )}
          {recent.map(([start, items]) => (
            <Group key={start} title={`Week ${isoWeek(start)}${start === now ? " · this week" : ""}`}>
              {rows(items)}
            </Group>
          ))}
          {older.length > 0 &&
            (showOlder || courseCode ? (
              older.map(([start, items]) => (
                <Group key={start} title={`Week ${isoWeek(start)}`}>
                  {rows(items)}
                </Group>
              ))
            ) : (
              <button
                onClick={() => setShowOlder(true)}
                className="self-center rounded-lg border border-zinc-700 px-3.5 py-1.5 text-sm text-zinc-400 hover:border-zinc-500 hover:text-white"
              >
                Show {weeksLabel(older.map(([start]) => isoWeek(start)))}
                {olderNew > 0 && <span className="text-blue-200"> · {olderNew} new</span>}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-full border px-3 py-0.5 text-[13px] ${active ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"}`}
    >
      {children}
    </button>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
      <h2 className="bg-[#10151c] px-4 py-2.5 text-[13px] font-semibold text-zinc-300">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function MaterialRow(props: { material: Material; course: Course; sem: SemesterDetail; isNew: boolean; week?: number; videos?: LectureVideos }) {
  const { material: m, course, sem, isNew, week, videos } = props;
  const [editing, setEditing] = useState(false);
  const [watching, setWatching] = useState(false);
  const location = useLocation(); // the viewer's breadcrumb leads back here, filters and all
  if (editing) return <EditRow material={m} sem={sem} onDone={() => setEditing(false)} />;

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-zinc-800 px-4 py-2.5">
      <span className="w-12 font-mono text-[13px]" style={{ color: course.color }}>
        {course.code}
      </span>
      {m.kind !== "past_exam" && <span className={`w-[72px] rounded-full px-2 py-px text-center text-xs ${KIND_BADGE[m.kind]}`}>{KIND_SHORT[m.kind]}</span>}
      <span className="min-w-0 flex-[1_1_240px]">
        <Link to={`/s/${sem.slug}/m/${m.id}`} state={{ library: location.pathname + location.search }} className="hover:underline">
          {m.title}
        </Link>
        {isNew && <span className="ml-1.5 rounded-full bg-blue-900 px-[7px] py-px text-[11px] font-semibold text-blue-200">NEW</span>}
      </span>
      {videos && (
        <button
          onClick={() => setWatching(!watching)}
          aria-expanded={watching}
          className={`rounded-md border px-2 py-px text-[13px] ${watching ? "border-zinc-500 text-white" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"}`}
        >
          ▶ {videos.count} video{videos.count === 1 ? "" : "s"}
        </button>
      )}
      {week !== undefined && <span className="text-[13px] text-zinc-500">W{week}</span>}
      <span className="text-[13px] text-zinc-500">{m.page_count} p.</span>
      <button onClick={() => setEditing(true)} aria-label={`Edit “${m.title}”`} className="px-1.5 py-0.5 text-[13px] text-zinc-400 hover:text-white">
        Edit
      </button>
      {videos && watching && <LectureVideoPanel videos={videos} slug={sem.slug} />}
    </li>
  );
}

/** Under a lecture's row: the videos of the topics it added notes to, with the player. */
function LectureVideoPanel({ videos, slug }: { videos: LectureVideos; slug: string }) {
  const seen = new Set<number>();
  const all = videos.topics.flatMap((t) => t.videos).filter((v) => !seen.has(v.id) && seen.add(v.id));
  return (
    <div className="basis-full pt-1 pb-1">
      <VideoPlayerProvider>
        <VideoList title="Videos for this lecture" videos={all} />
      </VideoPlayerProvider>
      <p className="mt-1.5 text-[13px] text-zinc-400">
        From the topics it added notes to:{" "}
        {videos.topics.map((t, i) => (
          <span key={t.topic_id}>
            {i > 0 && ", "}
            <Link to={`/s/${slug}/notes/${t.topic_id}#videos`} className="text-zinc-300 hover:text-white">
              {t.title}
            </Link>
          </span>
        ))}
      </p>
    </div>
  );
}

function EditRow({ material: m, sem, onDone }: { material: Material; sem: SemesterDetail; onDone: () => void }) {
  const [draft, setDraft] = useState({ course_id: m.course_id, week_start: m.week_start, kind: m.kind, title: m.title });
  const queryClient = useQueryClient();
  const toast = useToast();
  const confirm = useConfirm();
  const remove = useMutation({
    mutationFn: () => api.deleteMaterial(m.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["materials", sem.slug] });
      toast(`Deleted “${m.title}”`);
    },
  });
  const save = useMutation({
    mutationFn: (patch: MaterialUpdate) => api.updateMaterial(m.id, patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["materials", sem.slug] });
      onDone();
    },
  });

  return (
    <li className="border-t border-zinc-800 bg-[#10151c] px-4 py-3">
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
          <button
            type="button"
            onClick={async () =>
              (await confirm(`Delete “${m.title}”? The PDF is removed from StudyBuddy, along with any exercises you've tracked for it.`, {
                action: "Delete",
                danger: true,
              })) && remove.mutate()
            }
            disabled={remove.isPending}
            className="rounded-md px-2.5 py-1.5 text-sm text-rose-400 hover:bg-rose-950"
          >
            Delete
          </button>
          <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-sm hover:bg-zinc-800">
            Cancel
          </button>
          <button
            type="submit"
            disabled={save.isPending || !draft.title.trim()}
            className="rounded-lg px-2.5 py-1.5 text-sm font-medium disabled:opacity-40 bg-zinc-100 text-zinc-950 enabled:hover:bg-white"
          >
            Save
          </button>
        </div>
      </form>
      {(save.error ?? remove.error) && <p className="mt-2 text-sm text-rose-400">{(save.error ?? remove.error)!.message}</p>}
    </li>
  );
}
