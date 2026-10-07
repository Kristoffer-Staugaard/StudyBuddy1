// The Notes tab beside an exercise: the topic it belongs to (by textbook section, else from the
// same week's lectures), in a compact form, and a search across all the course's notes. Blocks that
// failed their check aren't shown here: this is for a quick look while you work.

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router";

import { api, type NoteBlock } from "../api";
import { NotesView } from "../workspace/NotesView";
import { InlineMath, MathRule } from "./Math";
import { sourceLabel } from "./noteLabels";

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

const failed = (b: NoteBlock) => b.made_by === "tutor" && !b.edited_by_user && b.check_status === "failed";

export function ExerciseNotes(props: { exerciseId: number; exerciseLabel: string; courseId: number; courseCode: string; slug: string }) {
  const { exerciseId, exerciseLabel, courseId, courseCode, slug } = props;
  const notes = useQuery({ queryKey: ["exercise-notes", exerciseId], queryFn: () => api.exerciseNotes(exerciseId) });
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim(), 250);
  const hits = useQuery({ queryKey: ["notes-search", courseId, q], queryFn: () => api.searchNotes(courseId, q), enabled: q.length >= 2 });

  if (notes.isPending) return <p className="p-4 text-sm text-zinc-500">Loading…</p>;
  if (notes.error) return <p className="p-4 text-sm text-rose-300">{notes.error.message}</p>;
  const n = notes.data!;
  if (n.match === "hidden") {
    return <p className="p-4 text-sm text-zinc-400">This is graded work with no AI help allowed, so the tutor’s notes aren’t shown beside it.</p>;
  }

  return (
    <div className="flex flex-col gap-3 p-2">
      {n.match === "section" && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px] text-zinc-400">
          <span>
            {exerciseLabel} is from §{n.section} → <span className="font-medium text-zinc-100">{n.topics.map((t) => t.title).join(", ")}</span>
          </span>
          {n.topics.length === 1 && (
            <Link to={`/s/${slug}/notes/${n.topics[0].id}`} className="text-zinc-300">
              Open the topic ↗
            </Link>
          )}
        </p>
      )}
      {n.match === "week" && (
        <p className="text-[13px] text-zinc-400">
          No topic covers {n.section ? `§${n.section}` : exerciseLabel} yet. From the lectures of this sheet’s week:
        </p>
      )}

      <label className="flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 focus-within:border-zinc-500">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-zinc-500" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={`Search all ${courseCode} notes`}
          aria-label={`Search all ${courseCode} notes`}
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-zinc-500"
        />
      </label>

      {q.length >= 2 ? (
        hits.isPending ? (
          <p className="text-[13px] text-zinc-500">Searching…</p>
        ) : hits.data && hits.data.length === 0 ? (
          <p className="text-[13px] text-zinc-400">Nothing in the {courseCode} notes mentions “{q}”.</p>
        ) : (
          hits.data?.filter((h) => !failed(h.block)).map((h) => <CompactBlock key={h.block.id} block={h.block} slug={slug} topic={h.topic_title} topicId={h.topic_id} />)
        )
      ) : n.topics.length === 0 ? (
        <p className="text-sm text-zinc-400">
          {n.course_has_notes
            ? `No notes cover ${exerciseLabel} yet.`
            : `No notes for ${courseCode} yet. In Claude Desktop: + → StudyBuddy → Make notes for new lectures.`}{" "}
          <Link to={`/s/${slug}/notes?course=${courseCode}`} className="text-zinc-300">
            All {courseCode} notes →
          </Link>
        </p>
      ) : (
        n.topics.map((t) => {
          const concepts = t.note_blocks.filter((b) => b.kind === "concept" && !failed(b));
          const rows = t.note_blocks.filter((b) => b.kind === "cheat" && !failed(b));
          const hidden = t.note_blocks.filter(failed).length;
          return (
            <div key={t.id} className="flex flex-col gap-2.5">
              {n.topics.length > 1 || n.match === "week" ? (
                <Link to={`/s/${slug}/notes/${t.id}`} className="text-sm font-semibold">
                  {t.title} ↗
                </Link>
              ) : null}
              {concepts.map((b) => (
                <CompactBlock key={b.id} block={b} slug={slug} />
              ))}
              {rows.length > 0 && (
                <details className="rounded-[10px] border border-zinc-800 bg-zinc-900 px-3.5 py-2.5 text-sm">
                  <summary className="cursor-pointer font-semibold">Cheat sheet: {t.title} ({rows.length})</summary>
                  <div className="mt-2 flex flex-col divide-y divide-zinc-800">
                    {rows.map((r) => (
                      <div key={r.id} className="flex flex-col gap-0.5 py-1.5">
                        <span className="text-[13px] text-zinc-400">{r.heading}</span>
                        <MathRule latex={r.rule_md} />
                        {r.body_md && (
                          <span className="text-[13px] text-zinc-300">
                            <InlineMath text={r.body_md} />
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {hidden > 0 && (
                <p className="text-xs text-rose-300">
                  {hidden} block{hidden === 1 ? "" : "s"} failed a check and {hidden === 1 ? "isn’t" : "aren’t"} shown here:{" "}
                  <Link to={`/s/${slug}/notes/${t.id}`} className="text-rose-200 underline">
                    see the topic
                  </Link>
                </p>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

function CompactBlock({ block: b, slug, topic, topicId }: { block: NoteBlock; slug: string; topic?: string; topicId?: number }) {
  const waiting = b.made_by === "tutor" && !b.edited_by_user && b.check_status === "unchecked";
  return (
    <section className="flex flex-col gap-2 rounded-[10px] border border-zinc-800 bg-zinc-900 px-3.5 py-3">
      {topic && topicId !== undefined && (
        <Link to={`/s/${slug}/notes/${topicId}${b.kind === "cheat" ? "?view=cheat" : ""}#block-${b.id}`} className="text-xs text-zinc-500">
          {topic} ↗
        </Link>
      )}
      <h3 className="text-[15px] font-semibold">{b.heading}</h3>
      {b.kind === "cheat" ? (
        <>
          <MathRule latex={b.rule_md} />
          {b.body_md && (
            <span className="text-[13px] text-zinc-300">
              <InlineMath text={b.body_md} />
            </span>
          )}
        </>
      ) : (
        <NotesView markdown={b.body_md} />
      )}
      <p className="text-xs text-zinc-400">
        {b.sources.map((s) => sourceLabel(s)).join(" · ")}
        {b.sources.length > 0 && " · "}
        {waiting ? (
          <span className="text-amber-300">Waiting for a check</span>
        ) : b.made_by === "me" ? (
          "Your note"
        ) : b.edited_by_user ? (
          "Edited by you"
        ) : (
          <span className="text-emerald-300">✓ Checked</span>
        )}
      </p>
    </section>
  );
}
