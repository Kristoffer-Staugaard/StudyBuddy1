// One topic of a course's notes: its summary, the exercises on it, and its concepts, each with
// the pages it comes from and how it was checked. You approve the tutor's checked blocks, add your
// own notes, and edit anything (an edit makes the text yours).

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";

import { api, type TopicDetail } from "../api";
import { AskClaudeMenu } from "../ask/AskClaudeMenu";
import { useClaudeContext } from "../ask/ClaudeProvider";
import { Breadcrumbs, CourseCrumb } from "../components/Breadcrumbs";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { ErrorState, Loading } from "../components/States";
import { CheatSheetTable, useApprovedOnly } from "../notes/CheatSheet";
import { exerciseChip, NoteBlockCard, NoteForm, useNotesRefresh } from "../notes/NoteBlockCard";
import { topicMeta } from "../notes/noteLabels";

export function TopicPage() {
  const { slug, topicId } = useParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const topic = useQuery({ queryKey: ["topic", Number(topicId)], queryFn: () => api.topic(Number(topicId)) });
  const [adding, setAdding] = useState(false);
  const [editingTopic, setEditingTopic] = useState(false);
  const [params, setParams] = useSearchParams();
  const cheat = params.get("view") === "cheat";
  const [approvedOnly, setApprovedOnly] = useApprovedOnly();
  // A link to one block (a search result: #block-12) scrolls to it once the topic has loaded.
  const { hash } = useLocation();
  const loaded = !!topic.data;
  const topicCourse = sem.data?.courses.find((c) => c.id === topic.data?.course_id);
  useClaudeContext(
    topic.data && topicCourse
      ? {
          key: `topic:${topic.data.id}`,
          label: `${topicCourse.code} notes topic “${topic.data.title}”`,
          detail: `topic id ${topic.data.id}`,
          suggestions: ["Quiz me on this topic", "Explain the hardest idea here with an example", "Which sheet exercises practise this?"],
        }
      : null,
  );
  useEffect(() => {
    if (loaded && hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [loaded, hash, cheat]);

  if (sem.isPending || topic.isPending) return <Loading />;
  const error = sem.error ?? topic.error;
  if (error) return <ErrorState error={error} />;
  const t = topic.data!;
  const course = sem.data!.courses.find((c) => c.id === t.course_id);
  if (!course) return <ErrorState error={new Error("This topic belongs to another semester's course.")} />;

  const concepts = t.note_blocks.filter((b) => b.kind === "concept");
  const rows = t.note_blocks.filter((b) => b.kind === "cheat");
  const exercises = new Map(t.exercises.map((e) => [e.id, e]));
  const notesLink = `/s/${slug}/notes?course=${course.code}`;
  const tutorBlocks = t.note_blocks.filter((b) => b.made_by === "tutor" && !b.edited_by_user);
  const allChecked = tutorBlocks.length > 0 && tutorBlocks.every((b) => b.check_status === "checked");

  return (
    <div className="print-sheet flex flex-col gap-[18px]">
      <div className="no-print">
      <Breadcrumbs
        items={[
          { label: "Overview", to: `/s/${slug}` },
          { label: "Notes", to: notesLink },
          { label: <CourseCrumb {...course} />, to: notesLink },
          { label: t.title },
        ]}
      />
      </div>

      <header className="flex flex-col gap-3">
        {editingTopic ? (
          <TopicForm topic={t} onDone={() => setEditingTopic(false)} />
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="font-mono text-[13px]" style={{ color: course.color }}>
                {[course.code, topicMeta(t, sem.data!.weeks)].filter(Boolean).join(" · ")}
              </p>
              <h1 className="mt-1 text-[28px] font-semibold tracking-tight">{t.title}</h1>
            </div>
            <div className="no-print flex flex-wrap items-center gap-2">
              <AskClaudeMenu
                items={[
                  { label: "Practice this topic", prompt: "practice_topic", args: { topic: t.title, course: course.code } },
                  ...(tutorBlocks.some((b) => b.check_status === "unchecked")
                    ? [{ label: "Check new notes", prompt: "check_notes", args: { course: course.code }, newChat: true }]
                    : []),
                ]}
              />
              <div role="tablist" aria-label="Show" className="flex gap-0.5 rounded-lg border border-zinc-800 bg-zinc-900 p-[3px]">
                {(["Notes", "Cheat sheet"] as const).map((label) => {
                  const selected = (label === "Cheat sheet") === cheat;
                  return (
                    <button
                      key={label}
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setParams(label === "Cheat sheet" ? { view: "cheat" } : {}, { replace: true })}
                      className={`rounded-md px-3 py-1 text-[13px] ${selected ? "bg-zinc-700/70 text-zinc-100" : "text-zinc-400 hover:text-white"}`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              {cheat ? (
                <>
                  <label className="flex items-center gap-1.5 text-[13px] text-zinc-300">
                    <input type="checkbox" checked={approvedOnly} onChange={(e) => setApprovedOnly(e.target.checked)} className="accent-indigo-500" /> Only print approved rows
                  </label>
                  <button onClick={() => window.print()} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:border-zinc-500">
                    Print
                  </button>
                </>
              ) : (
                <button onClick={() => setAdding(true)} className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:border-zinc-500">
                  + Your note
                </button>
              )}
              <button onClick={() => setEditingTopic(true)} className="rounded-lg px-2.5 py-1.5 text-sm text-zinc-400 hover:text-white">
                Edit topic
              </button>
            </div>
          </div>
        )}

        <div className="no-print flex flex-wrap items-center gap-x-3.5 gap-y-2 text-sm text-zinc-400">
          <span>
            {t.blocks} block{t.blocks === 1 ? "" : "s"}
            {allChecked && <span className="text-emerald-300"> · ✓ all checked</span>}
            {t.waiting > 0 && <span className="text-amber-300"> · {t.waiting} waiting for a check</span>}
            {t.failed > 0 && <span className="text-rose-300"> · {t.failed} failed a check</span>}
            {t.to_approve > 0 && <span className="text-blue-300"> · {t.to_approve} new to approve</span>}
          </span>
          {t.to_approve > 1 && <ApproveAll topic={t} />}
          {t.exercises.length > 0 && (
            <span className="flex flex-wrap items-center gap-1">
              Your exercises on this{t.exercises_total > 0 && t.exercises_done === t.exercises_total ? ", all done" : ""}:
              {t.exercises.map((e) => (
                <Link key={e.id} to={`/s/${slug}/w/${e.sheet_id}?e=${e.id}`} className={`rounded-md border px-[7px] py-px font-mono text-xs hover:no-underline ${exerciseChip(e)} ${e.optional ? "border-dashed" : ""}`}>
                  {e.label}
                </Link>
              ))}
            </span>
          )}
        </div>
        {t.summary && <p className={`rounded-[10px] border border-zinc-800 bg-[#10151c] px-4 py-3 text-zinc-200 ${cheat ? "no-print" : ""}`}>{t.summary}</p>}
      </header>

      {cheat ? (
        rows.length === 0 ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-zinc-400">No cheat-sheet rows in this topic yet.</p>
            <CheatSheetTable rows={[]} slug={slug!} approvedOnly={approvedOnly} topicId={t.id} code={t.from_sheets} />
          </div>
        ) : (
          <>
            <p className="no-print text-[13px] text-zinc-400">
              <span className="text-emerald-300">✓</span> means checked: the row matches the page named next to it,{" "}
              {t.from_sheets ? "and its code was run and does what it says" : "and for logic StudyBuddy’s own truth table agrees"}. Rows that aren’t checked yet,
              or failed, are never printed.
            </p>
            <CheatSheetTable rows={rows} slug={slug!} approvedOnly={approvedOnly} topicId={t.id} code={t.from_sheets} />
          </>
        )
      ) : (

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-3.5">
          {adding && <NoteForm topicId={t.id} onDone={() => setAdding(false)} />}
          {concepts.map((b) => (
            <NoteBlockCard key={b.id} block={b} slug={slug!} exercises={exercises} />
          ))}
          {concepts.length === 0 && !adding && <p className="text-sm text-zinc-400">No notes in this topic yet.</p>}
          {rows.length > 0 && (
            <button onClick={() => setParams({ view: "cheat" }, { replace: true })} className="self-start text-[13px] text-zinc-400 hover:text-white">
              {rows.length} row{rows.length === 1 ? "" : "s"} on the cheat sheet →
            </button>
          )}
        </div>

        <aside className="flex min-w-0 flex-[1_1_260px] flex-col gap-4" aria-label="On this page">
          {concepts.length > 1 && (
            <section className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4 text-sm">
              <h2 className="text-[15px] font-semibold">On this page</h2>
              {concepts.map((b) => (
                <a key={b.id} href={`#block-${b.id}`} className="text-zinc-300">
                  {b.heading}
                </a>
              ))}
            </section>
          )}
          <Sources topic={t} slug={slug!} />
        </aside>
      </div>
      )}
    </div>
  );
}

/** Approving every checked block at once, after reading the topic through. */
function ApproveAll({ topic }: { topic: TopicDetail }) {
  const refresh = useNotesRefresh();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const approve = async () => {
    const question = `Approve all ${topic.to_approve} checked blocks in “${topic.title}”? Approve what you’ve read: approved rows go on your printed cheat sheet.`;
    if (!(await confirm(question, { action: `Approve ${topic.to_approve}` }))) return;
    try {
      await api.approveCheckedNotes(topic.id);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <button onClick={() => void approve()} className="rounded-md bg-zinc-100 px-2.5 py-0.5 text-[13px] font-medium text-zinc-950 hover:bg-white">
        Approve all {topic.to_approve}
      </button>
      {error && <span className="text-[13px] text-rose-300">{error}</span>}
    </>
  );
}

/** Every page the topic's blocks cite, per lecture or book. */
function Sources({ topic, slug }: { topic: TopicDetail; slug: string }) {
  const byMaterial = new Map<number, { title: string; pages: Set<number>; first: number }>();
  for (const s of topic.note_blocks.flatMap((b) => b.sources)) {
    const entry = byMaterial.get(s.material_id) ?? { title: s.title, pages: new Set<number>(), first: s.first_page };
    for (const part of s.pages.split(",")) {
      const [a, b] = part.split("-").map(Number);
      for (let p = a; p <= (b || a); p++) entry.pages.add(p);
    }
    entry.first = Math.min(entry.first, s.first_page);
    byMaterial.set(s.material_id, entry);
  }
  if (byMaterial.size === 0) return null;
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-[18px] py-4 text-sm">
      <h2 className="text-[15px] font-semibold">Sources</h2>
      {[...byMaterial].map(([id, m]) => {
        const pages = [...m.pages].sort((a, b) => a - b);
        return (
          <Link key={id} to={`/s/${slug}/m/${id}#page=${m.first}`} className="flex justify-between gap-2 hover:no-underline">
            <span className="min-w-0 truncate hover:underline">{m.title}</span>
            <span className="shrink-0 text-[13px] text-zinc-500">
              {pages.length === 1 ? "p." : "pp."} {pageRanges(pages)}
            </span>
          </Link>
        );
      })}
    </section>
  );
}

/** [1, 2, 3, 5] → "1–3, 5" */
function pageRanges(pages: number[]): string {
  const runs: [number, number][] = [];
  for (const p of pages) {
    const last = runs.at(-1);
    if (last && p === last[1] + 1) last[1] = p;
    else runs.push([p, p]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(", ");
}

function TopicForm({ topic, onDone }: { topic: TopicDetail; onDone: () => void }) {
  const refresh = useNotesRefresh();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { slug } = useParams();
  const [title, setTitle] = useState(topic.title);
  const [summary, setSummary] = useState(topic.summary);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    try {
      await api.updateTopic(topic.id, { title: title.trim(), summary: summary.trim() });
      await refresh();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const remove = async () => {
    const what = `Delete the topic “${topic.title}” and its ${topic.blocks} block${topic.blocks === 1 ? "" : "s"}, your own notes in it too?`;
    if (!(await confirm(what, { action: "Delete topic", danger: true }))) return;
    try {
      await api.deleteTopic(topic.id);
      await refresh();
      navigate(`/s/${slug}/notes`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <form
      className="flex flex-col gap-2.5 rounded-xl border border-zinc-700 bg-zinc-900 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input aria-label="Title" className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      <textarea aria-label="Summary" className={inputClass} rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What the topic is about, in a sentence or two" />
      <p className="text-[13px] text-zinc-400">Your title and summary stay: the tutor won’t change them again.</p>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => void remove()} className="mr-auto rounded-md px-2.5 py-1.5 text-sm text-rose-300 hover:bg-rose-950">
          Delete topic
        </button>
        {error && <span className="text-[13px] text-rose-300">{error}</span>}
        <button type="button" onClick={onDone} className="rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
          Cancel
        </button>
        <button type="submit" disabled={!title.trim()} className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-40">
          Save
        </button>
      </div>
    </form>
  );
}
