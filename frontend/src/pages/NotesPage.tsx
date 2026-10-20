// Notes: each course's topics, written by the tutor from the lectures and textbook (checked
// against them) and by you. Shows what you've practised per topic, what needs you (checks,
// approvals), and which lectures have no notes yet.

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";

import { api, type Course, type CourseNotes, type SemesterDetail } from "../api";
import { AskPromptButton } from "../ask/useAsk";
import { useClaudeContext } from "../ask/ClaudeProvider";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { MathRule } from "../notes/Math";
import { lectureLabel, topicMeta, topicNeeds } from "../notes/noteLabels";

export function NotesPage() {
  const { slug } = useParams();
  const [params, setParams] = useSearchParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const courses = sem.data?.courses ?? [];
  const course = courses.find((c) => c.code === params.get("course")) ?? courses[0];
  const notes = useQuery({ queryKey: ["course-notes", course?.id], queryFn: () => api.courseNotes(course!.id), enabled: !!course });
  useClaudeContext(course ? { key: `notes:${course.code}`, args: { course: course.code }, label: `the ${course.code} notes`, suggestions: [`Which ${course.code} topics should I review first?`, "Quiz me on this week's topics"] } : null);
  const [search, setSearch] = useState("");

  if (sem.isPending || (course && notes.isPending)) return <Loading />;
  const error = sem.error ?? notes.error;
  if (error) return <ErrorState error={error} />;

  return (
    <div className="flex flex-col gap-[18px]">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Notes" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[28px] font-semibold tracking-tight">Notes</h1>
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">
            Your courses by topic. Written by the tutor from your lectures and textbook, checked against them page by page, and yours to edit.
          </p>
        </div>
        {course && (
          <Link to={`/s/${slug}/notes/cheat-sheet?course=${course.code}`} className="press rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white hover:no-underline">
            {course.code} cheat sheet
          </Link>
        )}
      </header>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div role="group" aria-label="Course" className="flex flex-wrap gap-1.5">
          {courses.map((c) => (
            <button
              key={c.id}
              aria-pressed={c.id === course?.id}
              onClick={() => setParams({ course: c.code }, { replace: true })}
              className={`rounded-full border px-3 py-0.5 text-[13px] ${c.id === course?.id ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"}`}
            >
              {c.code}
            </button>
          ))}
        </div>
        <label className="flex min-w-0 flex-[1_1_280px] items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-[7px] focus-within:border-zinc-500">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-zinc-500" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search your notes, e.g. “De Morgan” or “contrapositive”"
            aria-label="Search your notes"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-zinc-500"
          />
        </label>
      </div>

      {course && notes.data && <CourseNotesView sem={sem.data!} course={course} notes={notes.data} search={search.trim().toLowerCase()} />}
    </div>
  );
}

function CourseNotesView({ sem, course, notes, search }: { sem: SemesterDetail; course: Course; notes: CourseNotes; search: string }) {
  const [allLectures, setAllLectures] = useState(false);
  const q = useDebounced(search, 250);
  const hits = useQuery({ queryKey: ["notes-search", course.id, q], queryFn: () => api.searchNotes(course.id, q), enabled: q.length >= 2 });
  const missing = notes.lectures.filter((l) => !l.done);
  const withHits = new Set((q.length >= 2 ? (hits.data ?? []) : []).map((h) => h.topic_id));
  const topics = notes.topics.filter((t) => !search || withHits.has(t.id) || `${t.title} ${t.summary}`.toLowerCase().includes(search));

  return (
    <>
      {missing.length > 0 && (
        <Strip tone="amber">
          {missingText(missing.map((l) => (notes.from_sheets ? l.title.split(":")[0] : l.title)).reverse(), notes.from_sheets ? "sheets" : "lectures")}{" "}
          <AskPromptButton label={`Make notes for new ${course.code} lectures`} prompt="make_notes" args={{ course: course.code }}>
            Make notes with Claude
          </AskPromptButton>
        </Strip>
      )}
      {notes.waiting > 0 && (
        <Strip tone="blue">
          {notes.waiting === 1 ? "1 block is" : `${notes.waiting} blocks are`} waiting for a check. Until then they stay off the cheat sheet.{" "}
          <AskPromptButton label={`Check new ${course.code} notes`} prompt="check_notes" args={{ course: course.code }} newChat>
            Check them with Claude (new chat)
          </AskPromptButton>
        </Strip>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-2.5">
          {q.length >= 2 && hits.data && (
            <section className="flex flex-col gap-2" aria-label="In your notes">
              <h2 className="mt-1 text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">
                In your notes <span className="font-normal tracking-normal normal-case">· {hits.data.length === 30 ? "first 30" : hits.data.length} for “{q}”</span>
              </h2>
              {hits.data.length === 0 && <p className="text-sm text-zinc-400">Nothing in the {course.code} notes mentions “{q}”.</p>}
              {hits.data.map((h) => (
                <Link
                  key={h.block.id}
                  to={`/s/${sem.slug}/notes/${h.topic_id}${h.block.kind === "cheat" ? "?view=cheat" : ""}#block-${h.block.id}`}
                  className="press-card flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[10px] border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 hover:border-zinc-600 hover:no-underline"
                >
                  <span className="font-medium">{h.block.heading}</span>
                  {h.block.kind === "cheat" && (
                    <span className="text-sm">
                      <MathRule latex={h.block.rule_md} />
                    </span>
                  )}
                  <span className="ml-auto text-[13px] text-zinc-400">
                    {h.topic_title}
                    {h.block.kind === "cheat" ? " · cheat sheet" : ""}
                  </span>
                </Link>
              ))}
            </section>
          )}
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-[0.06em] text-zinc-500 uppercase">
              Topics <span className="font-normal tracking-normal normal-case">· in the order they came up</span>
            </h2>
            {notes.topics.some((t) => t.video_count > 0) && (
              <span className="text-[13px]">
                <AskPromptButton label={`Add videos to the ${course.code} notes`} prompt="add_videos" args={{ course: course.code }}>
                  ▶ Link videos to each concept with Claude
                </AskPromptButton>
              </span>
            )}
          </div>
          <TranscriptsLine transcripts={notes.transcripts} />
          {notes.topics.length === 0 ? (
            <p className="rounded-xl border border-dashed border-zinc-800 bg-[#10151c] px-5 py-[18px] text-sm text-zinc-400">
              No notes for {course.code} yet. In Claude Desktop: + → StudyBuddy → Make notes for new lectures.{" "}
              {notes.from_sheets
                ? "With no lectures, the tutor collects the concepts your exercise sheets practise, explains them from the textbook, runs every code example, and writes the topics here; a second chat then checks them."
                : "The tutor reads your lectures and writes the topics here, citing the pages; a second chat then checks them."}
            </p>
          ) : topics.length === 0 ? (
            <p className="text-sm text-zinc-400">No topic matches “{search}”.</p>
          ) : (
            topics.map((t) => {
              const needs = topicNeeds(t);
              const pct = t.exercises_total ? Math.round((100 * t.exercises_done) / t.exercises_total) : 0;
              return (
                <Link key={t.id} to={`/s/${sem.slug}/notes/${t.id}`} className="lift press-card flex flex-col gap-[7px] rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3.5 hover:border-zinc-600 hover:no-underline">
                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-base font-semibold">{t.title}</span>
                    <span className="text-[13px] text-zinc-400">{topicMeta(t, sem.weeks)}</span>
                    {needs.length > 0 && (
                      <span className="ml-auto text-[13px]">
                        {needs.map((n, i) => (
                          <span key={n.text} className={n.tone}>
                            {i > 0 && " · "}
                            {n.text}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  {t.summary && <span className="text-sm text-zinc-300">{t.summary}</span>}
                  {t.exercises_total > 0 && (
                    <span className="flex items-center gap-2.5">
                      <span className="h-1 max-w-[220px] flex-1 overflow-hidden rounded-full bg-zinc-700/60">
                        <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: course.color }} />
                      </span>
                      <span className={`text-[13px] ${t.exercises_done === 0 ? "text-rose-400" : "text-zinc-400"}`}>
                        Exercises: {t.exercises_done} of {t.exercises_total} done
                      </span>
                    </span>
                  )}
                </Link>
              );
            })
          )}
        </div>

        <aside className="flex min-w-0 flex-[1_1_280px] flex-col gap-4" aria-label="Lectures and labels">
          {notes.lectures.length > 0 && (
            <section className="flex flex-col gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4">
              <h2 className="text-[15px] font-semibold">{notes.from_sheets ? "Exercise sheets" : "Lectures"}</h2>
              {(allLectures ? notes.lectures : notes.lectures.slice(0, 5)).map((l) => {
                const week = sem.weeks.find((w) => w.start === l.week_start)?.iso_week;
                return (
                  <div key={l.material_id} className="flex flex-col gap-0.5 text-sm">
                    <span>
                      <Link to={`/s/${sem.slug}/m/${l.material_id}`} className="underline-offset-2 hover:text-white hover:underline">
                        {lectureLabel([l]) || l.title}
                      </Link>
                      {week && <span className="text-zinc-500"> · W{week}</span>}
                    </span>
                    {l.videos.length > 0 && (
                      <span className="flex flex-wrap gap-x-2 text-[13px]">
                        {l.videos.map((v) => (
                          <Link key={v.topic_id} to={`/s/${sem.slug}/notes/${v.topic_id}#videos`} className="text-zinc-300 hover:text-white">
                            ▶ {v.title} · {v.videos} video{v.videos === 1 ? "" : "s"}
                          </Link>
                        ))}
                      </span>
                    )}
                    {!l.done ? (
                      <span className="text-[13px] text-amber-300">No notes yet</span>
                    ) : (
                      <span className="text-[13px] text-zinc-400">
                        {l.added_to.length === 0
                          ? l.summary || "Nothing new for the notes"
                          : [
                              l.added_to.filter((t) => !l.new_topics.includes(t)).length > 0 &&
                                `Added to ${l.added_to.filter((t) => !l.new_topics.includes(t)).join(", ")}`,
                              l.new_topics.length > 0 && `new: ${l.new_topics.join(", ")}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                      </span>
                    )}
                  </div>
                );
              })}
              {notes.lectures.length > 5 && (
                <button onClick={() => setAllLectures(!allLectures)} className="self-start text-[13px] text-zinc-400 hover:text-white">
                  {allLectures ? "Show fewer" : `Show all ${notes.lectures.length}`}
                </button>
              )}
            </section>
          )}
          <section className="flex flex-col gap-[9px] rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4 text-[13px] text-zinc-300">
            <h2 className="text-[15px] font-semibold text-zinc-100">What the labels mean</h2>
            <p>
              <span className="text-emerald-300">✓ Checked</span>:{" "}
              {notes.from_sheets
                ? "a second tutor chat re-read the sheet or book page it names, ran its code, and confirmed every claim."
                : "a second tutor chat re-read the slide or book page it names and confirmed every claim. For logic, StudyBuddy also works out the truth table itself."}
            </p>
            <p>
              <span className="text-amber-300">Waiting for a check</span>: written, not checked yet.
            </p>
            <p>
              <span className="text-blue-300">New, to approve</span>: checked, but you haven’t read it yet. Click Approve when it looks right to you.
            </p>
            <p>
              <span className="text-rose-300">Failed a check</span>: something didn’t match the source. Kept off the cheat sheet until it’s fixed.
            </p>
            {!notes.from_sheets && (
              <p>
                <span className="text-zinc-100">Exercises: 4 of 4 done</span>: the exercises on your sheets about this topic, matched by textbook section.
              </p>
            )}
          </section>
        </aside>
      </div>
    </>
  );
}

/** "Video transcripts: 62 of 129 downloaded …": Claude links videos to concepts from these. */
function TranscriptsLine({ transcripts: t }: { transcripts: CourseNotes["transcripts"] }) {
  if (t.total === 0 || t.saved === t.total) return null;
  const until = t.blocked_until && new Date(t.blocked_until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return (
    <p className="text-[13px] text-zinc-400">
      Video transcripts: {t.saved} of {t.total} downloaded.{" "}
      {until
        ? `Paused: YouTube is refusing downloads for now; StudyBuddy tries again at ${until}.`
        : "The rest download in the background, about one a minute."}{" "}
      Claude links videos only from downloaded ones.
    </p>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/** "Lecture 9 has no notes yet." · "Lectures 8 and 9 …" · "10 lectures have no notes yet, from Lecture 1 to Lecture 9." */
function missingText(titles: string[], what: "lectures" | "sheets"): string {
  if (titles.length === 1) return `${titles[0]} has no notes yet.`;
  if (titles.length <= 3) return `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)} have no notes yet.`;
  return `${titles.length} ${what} have no notes yet, from ${titles[0]} to ${titles.at(-1)}.`;
}

function Strip({ tone, children }: { tone: "amber" | "blue"; children: ReactNode }) {
  const look = tone === "amber" ? "border-amber-900 bg-[#2a2210]" : "border-[#23406b] bg-[#13213a]";
  return <p className={`rounded-xl border px-4 py-3 text-sm ${look}`}>{children}</p>;
}
