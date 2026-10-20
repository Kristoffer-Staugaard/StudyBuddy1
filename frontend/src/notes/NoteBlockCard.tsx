// One concept of a topic: its note, the pages it comes from, how it was checked, and what you
// can do with it (approve once it's checked, edit, delete). Editing the tutor's text makes it
// yours: the tutor never changes it again.

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type NoteBlock, type NoteExercise } from "../api";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { CHIP } from "../progress/ExerciseChip";
import { NotesEditor } from "../workspace/NotesEditor";
import { NotesView } from "../workspace/NotesView";
import { WatchPart } from "../workspace/VideoPlayer";

export function useNotesRefresh() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["topic"] }),
      queryClient.invalidateQueries({ queryKey: ["course-notes"] }),
      queryClient.invalidateQueries({ queryKey: ["cheat-sheet"] }),
    ]);
}

export function exerciseChip(e: NoteExercise): string {
  return CHIP[e.status === "done" ? `done_${e.confidence ?? "solo"}` : e.status];
}

function tutorText(b: NoteBlock) {
  return b.made_by === "tutor" && !b.edited_by_user;
}

/** How the block was checked, in words. */
function CheckLine({ block: b }: { block: NoteBlock }) {
  const truth = b.truth_table === "ok" ? "a truth table agrees" : null;
  if (b.truth_table === "wrong") {
    return <span className="text-rose-300">✗ StudyBuddy’s truth table disagrees: {b.truth_table_note}</span>;
  }
  if (!tutorText(b)) {
    const who = b.made_by === "me" ? "Your note" : "Edited by you";
    return <span className="text-zinc-400">{who}{truth && <span className="text-emerald-300"> · ✓ Checked: {truth}</span>}</span>;
  }
  if (b.check_status === "failed") return <span className="text-rose-300">Failed a check: {b.check_note}</span>;
  if (b.check_status === "unchecked") return <span className="text-amber-300">Waiting for a check</span>;
  return (
    <span className="text-emerald-300" title={b.check_note}>
      ✓ Checked: matches {b.sources.length === 1 && !b.sources[0].pages.match(/[-,]/) ? "this page" : "these pages"}
      {truth && `, and ${truth}`}
    </span>
  );
}

export function NoteBlockCard(props: { block: NoteBlock; slug: string; exercises: Map<number, NoteExercise> }) {
  const { block: b, slug, exercises } = props;
  const refresh = useNotesRefresh();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fresh = tutorText(b) && b.check_status === "checked" && !b.approved;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  if (editing) return <NoteForm block={b} onDone={() => setEditing(false)} />;

  return (
    <section
      id={`block-${b.id}`}
      className={`flex scroll-mt-4 flex-col gap-2.5 rounded-xl border px-[18px] py-4 ${
        b.made_by === "me" ? "border-dashed border-zinc-600 bg-[#10151c]" : fresh ? "border-[#23406b] bg-zinc-900" : "border-zinc-800 bg-zinc-900"
      }`}
    >
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <h2 className="text-[17px] font-semibold">{b.heading}</h2>
        {fresh && <span className="rounded-full bg-blue-900 px-[7px] py-px text-[11px] font-semibold text-blue-200">NEW</span>}
        {fresh && b.from_lecture && <span className="text-[13px] text-zinc-400">added from {b.from_lecture}</span>}
      </div>
      <NotesView markdown={b.body_md} />
      {b.video && (
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <WatchPart video={b.video} className="rounded-md border border-zinc-700 px-2.5 py-1 text-[13px] text-zinc-200 hover:border-zinc-500" />
          {!b.video.checked && <span className="text-amber-300">Not checked yet</span>}
        </p>
      )}
      {b.exercise_ids.length > 0 && (
        <p className="flex flex-wrap items-center gap-1 text-[13px] text-zinc-400">
          Your exercises on this:
          {b.exercise_ids.map((id) => exercises.get(id)).filter((e) => e !== undefined).map((e) => (
            <Link key={e.id} to={`/s/${slug}/w/${e.sheet_id}?e=${e.id}`} className={`rounded-md border px-[7px] py-px font-mono text-xs hover:no-underline ${exerciseChip(e)}`}>
              {e.label}
            </Link>
          ))}
        </p>
      )}
      <footer className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-t border-zinc-800 pt-2.5 text-xs">
        {b.sources.map((s) => (
          <Link key={`${s.material_id}-${s.pages}`} to={`/s/${slug}/m/${s.material_id}#page=${s.first_page}`} className="rounded-full border border-zinc-700 px-2 py-px text-zinc-300 hover:border-zinc-500 hover:no-underline">
            {s.title} · p. {s.pages}
          </Link>
        ))}
        <CheckLine block={b} />
        <span className="ml-auto flex items-center gap-2">
          {fresh && (
            <>
              <span className="text-blue-300">New, not approved yet</span>
              <button onClick={() => void run(() => api.approveNoteBlock(b.id))} className="rounded-md bg-zinc-100 px-2.5 py-0.5 font-medium text-zinc-950 hover:bg-white">
                Approve
              </button>
            </>
          )}
          <button onClick={() => setEditing(true)} className="text-zinc-400 hover:text-white">
            Edit
          </button>
          <button
            onClick={async () =>
              (await confirm(`Delete “${b.heading}”?`, { action: "Delete", danger: true })) && void run(() => api.deleteNoteBlock(b.id))
            }
            className="text-zinc-400 hover:text-rose-300"
          >
            Delete
          </button>
        </span>
      </footer>
      {error && <p className="text-[13px] text-rose-300">{error}</p>}
    </section>
  );
}

/** Writing your own note, or editing a block (which makes it yours). */
export function NoteForm(props: { block?: NoteBlock; topicId?: number; onDone: () => void }) {
  const { block, topicId, onDone } = props;
  const refresh = useNotesRefresh();
  const [heading, setHeading] = useState(block?.heading ?? "");
  const [body, setBody] = useState(block?.body_md ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tutors = block !== undefined && tutorText(block);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (block) await api.updateNoteBlock(block.id, { heading: heading.trim(), body_md: body });
      else await api.addNoteBlock(topicId!, { heading: heading.trim(), body_md: body });
      await refresh();
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3 rounded-xl border border-zinc-700 bg-zinc-900 px-[18px] py-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input aria-label="Heading" className={inputClass} value={heading} onChange={(e) => setHeading(e.target.value)} placeholder="Heading, e.g. “⇒ is not associative”" autoFocus />
      <NotesEditor markdown={body} onChange={setBody} label="Note" placeholder="Write your note…" />
      {tutors && <p className="text-[13px] text-zinc-400">Saving makes this your text: the tutor won’t change it again, and its check no longer applies.</p>}
      <div className="flex items-center justify-end gap-2">
        {error && <span className="mr-auto text-[13px] text-rose-300">{error}</span>}
        <button type="button" onClick={onDone} className="rounded-md px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800">
          Cancel
        </button>
        <button type="submit" disabled={!heading.trim() || !body.trim() || busy} className="rounded-md bg-zinc-100 px-3 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-40">
          {block ? "Save" : "Add note"}
        </button>
      </div>
    </form>
  );
}
