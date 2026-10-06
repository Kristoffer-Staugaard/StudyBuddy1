import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import { api, type AiPolicy, type Sheet, type SheetUpdate, type Week } from "../api";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { weekLabel } from "../labels";
import { ExerciseChip } from "./ExerciseChip";
import { formatDue, toLocalInput } from "./dueDates";
import { sheetCounts, useProgressMutation } from "./sheetLogic";

export const AI_POLICY_LABEL: Record<AiPolicy, string> = {
  full: "Full help",
  hints_only: "Hints only",
  no_ai: "No AI",
};

interface Props {
  sheet: Sheet;
  slug: string;
  week?: Week;
  today: string;
}

export function SheetCard({ sheet, slug, week, today }: Props) {
  const [splitting, setSplitting] = useState(false);
  const [editingDeadline, setEditingDeadline] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [pickingBook, setPickingBook] = useState(false);
  const confirm = useConfirm();
  const { done, total } = sheetCounts(sheet);
  const courseId = sheet.course_id;
  const complete = useProgressMutation(slug, courseId, (status: "done" | "not_started") => api.completeSheet(sheet.id, status));
  const update = useProgressMutation(slug, courseId, (patch: SheetUpdate) => api.updateSheet(sheet.id, patch));
  const remove = useProgressMutation(slug, courseId, () => api.deleteSheet(sheet.id));
  const error = complete.error ?? update.error ?? remove.error;
  const graded = sheet.kind === "graded";
  const split = sheet.exercises.length > 0;

  return (
    <article className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* Opens the sheet to work on it (the PDF alone is the "PDF" link). */}
          <Link to={`/s/${slug}/w/${sheet.id}`} className="font-medium hover:underline">
            {sheet.title}
          </Link>
          <p className="mt-0.5 text-xs text-zinc-500">
            {graded && sheet.due_at ? (
              <>
                Due {formatDue(sheet.due_at, today)}
                {sheet.weight_pct != null && ` · ${sheet.weight_pct}% of grade`} · AI: {AI_POLICY_LABEL[sheet.ai_policy]}
              </>
            ) : (
              week && weekLabel(week)
            )}
            {!sheet.material_id && " · no PDF"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {sheet.material_id && (
            <Link to={`/s/${slug}/m/${sheet.material_id}`} className="px-1 text-xs text-zinc-500 hover:text-white">
              PDF
            </Link>
          )}
          <Link
            to={`/s/${slug}/w/${sheet.id}`}
            className="rounded-md border border-zinc-300 px-2 py-0.5 text-xs text-zinc-600 hover:border-zinc-500 hover:text-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:text-white"
          >
            Work on this
          </Link>
          {split && (
            <span className={`text-xs tabular-nums ${done >= total ? "text-emerald-600 dark:text-emerald-400" : "text-zinc-500"}`}>
              {done}/{total}
            </span>
          )}
          <SheetMenu
            open={menuOpen}
            setOpen={setMenuOpen}
            items={[
              split && { label: "Mark all done", onClick: () => complete.mutate("done") },
              split && { label: "Reset all", onClick: () => complete.mutate("not_started") },
              { label: split ? "Add more exercises" : "Split into exercises", onClick: () => setSplitting(true) },
              split && { label: sheet.book_id ? "Textbook…" : "Exercises are from a textbook…", onClick: () => setPickingBook(true) },
              graded
                ? { label: "Edit deadline", onClick: () => setEditingDeadline(true) }
                : { label: "Make it a graded item…", onClick: () => setEditingDeadline(true) },
              graded && { label: "Make it a regular sheet", onClick: () => update.mutate({ kind: "exercise" }) },
              !sheet.material_id && {
                label: "Delete",
                danger: true,
                onClick: async () =>
                  (await confirm(`Delete “${sheet.title}” and its exercises?`, { action: "Delete", danger: true })) && remove.mutate(undefined),
              },
            ]}
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {sheet.exercises.map((e) => (
          <ExerciseChip key={e.id} exercise={e} slug={slug} courseId={courseId} sheetId={sheet.id} hasBook={sheet.book_id !== null} />
        ))}
        {split && !splitting && (
          <button
            onClick={() => setSplitting(true)}
            title="Add exercises"
            className="rounded-md border border-dashed border-zinc-300 px-2 py-1 text-sm text-zinc-400 hover:border-zinc-500 hover:text-zinc-600 dark:border-zinc-700"
          >
            +
          </button>
        )}
        {!split && !graded && !splitting && (
          <>
            <button
              onClick={() => update.mutate({ status: sheet.status === "done" ? "not_started" : "done" })}
              className={`rounded-md border px-3 py-1 text-sm ${
                sheet.status === "done"
                  ? "border-emerald-600 bg-emerald-600 text-white"
                  : "border-zinc-300 hover:border-zinc-500 dark:border-zinc-600"
              }`}
            >
              {sheet.status === "done" ? "✓ Done" : "Mark done"}
            </button>
            <button onClick={() => setSplitting(true)} className="px-2 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
              Split into exercises…
            </button>
          </>
        )}
        {graded && !splitting && (
          <button
            onClick={() => update.mutate({ status: sheet.status === "done" ? "not_started" : "done" })}
            className={`ml-auto rounded-md border px-3 py-1 text-sm ${
              sheet.status === "done"
                ? "border-emerald-600 bg-emerald-600 text-white"
                : "border-zinc-300 hover:border-zinc-500 dark:border-zinc-600"
            }`}
          >
            {sheet.status === "done" ? "✓ Handed in" : "Mark handed in"}
          </button>
        )}
      </div>

      {splitting && <SplitInput sheet={sheet} slug={slug} onClose={() => setSplitting(false)} />}
      {pickingBook && <BookPicker sheet={sheet} slug={slug} onClose={() => setPickingBook(false)} />}
      {editingDeadline && <DeadlineForm sheet={sheet} slug={slug} onClose={() => setEditingDeadline(false)} />}
      {error && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{error.message}</p>}
    </article>
  );
}

// --- Quick entry -------------------------------------------------------------------------

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

export function SplitInput({ sheet, slug, onClose }: { sheet: Sheet; slug: string; onClose: () => void }) {
  const [spec, setSpec] = useState("");
  const debounced = useDebounced(spec.trim(), 250);
  const preview = useQuery({
    queryKey: ["parse", debounced],
    queryFn: () => api.parseSpec(debounced),
    enabled: debounced !== "",
    retry: false,
  });
  const add = useProgressMutation(slug, sheet.course_id, (s: string) => api.addExercises(sheet.id, s));
  const existing = new Set(sheet.exercises.map((e) => e.label.toLowerCase()));
  const fresh = (preview.data ?? []).filter((p) => !existing.has(p.label.toLowerCase()));

  const submit = () => {
    if (!spec.trim()) return;
    add.mutate(spec, { onSuccess: onClose });
  };

  return (
    <div className="mt-3 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/50">
      <div className="flex gap-2">
        <input
          autoFocus
          value={spec}
          onChange={(e) => setSpec(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit();
            if (e.key === "Escape") onClose();
          }}
          placeholder="e.g. 1-6, 7a-c, (8)"
          aria-label="Exercises to add"
          className={inputClass}
        />
        <button
          onClick={submit}
          disabled={!spec.trim() || add.isPending || !!preview.error}
          className="shrink-0 rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
        >
          Add{fresh.length ? ` ${fresh.length}` : ""}
        </button>
        <button onClick={onClose} className="shrink-0 px-2 text-sm text-zinc-500">
          Cancel
        </button>
      </div>
      <div className="mt-2 min-h-6 text-xs text-zinc-500">
        {preview.error ? (
          <span className="text-rose-600 dark:text-rose-400">{preview.error.message}</span>
        ) : fresh.length ? (
          <div className="flex flex-wrap gap-1">
            {fresh.map((p) => (
              <span key={p.label} className={`rounded border px-1.5 py-0.5 ${p.optional ? "border-dashed" : ""}`}>
                {p.label}
                {p.optional && " (optional)"}
              </span>
            ))}
          </div>
        ) : (
          <span>Ranges like 1-6, parts like 7a-c, (8) for optional, separated by commas.</span>
        )}
      </div>
      {add.error && <p className="mt-1 text-sm text-rose-600">{add.error.message}</p>}
    </div>
  );
}

// --- Deadline ------------------------------------------------------------------------------

function DeadlineForm({ sheet, slug, onClose }: { sheet: Sheet; slug: string; onClose: () => void }) {
  const [due, setDue] = useState(sheet.due_at ? toLocalInput(sheet.due_at) : "");
  const [weight, setWeight] = useState(sheet.weight_pct?.toString() ?? "");
  const [policy, setPolicy] = useState<AiPolicy>(sheet.kind === "graded" ? sheet.ai_policy : "hints_only");
  const save = useProgressMutation(slug, sheet.course_id, (patch: SheetUpdate) => api.updateSheet(sheet.id, patch));

  return (
    <form
      className="mt-3 grid gap-2 rounded-lg bg-zinc-50 p-3 sm:grid-cols-[1.4fr_0.7fr_1fr_auto] dark:bg-zinc-950/50"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(
          { kind: "graded", due_at: due || null, weight_pct: weight ? Number(weight) : null, ai_policy: policy },
          { onSuccess: onClose },
        );
      }}
    >
      <label className="text-xs text-zinc-500">
        Due
        <input type="datetime-local" required value={due} onChange={(e) => setDue(e.target.value)} className={inputClass} />
      </label>
      <label className="text-xs text-zinc-500">
        Weight %
        <input type="number" min={0} max={100} value={weight} onChange={(e) => setWeight(e.target.value)} className={inputClass} />
      </label>
      <label className="text-xs text-zinc-500">
        AI tutor
        <select value={policy} onChange={(e) => setPolicy(e.target.value as AiPolicy)} className={inputClass}>
          {Object.entries(AI_POLICY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      <div className="flex items-end gap-1">
        <button type="button" onClick={onClose} className="px-2 py-1.5 text-sm text-zinc-500">
          Cancel
        </button>
        <button type="submit" className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">
          Save
        </button>
      </div>
      {save.error && <p className="text-sm text-rose-600 sm:col-span-4">{save.error.message}</p>}
    </form>
  );
}

/** Which textbook the sheet's exercises come from ("1.1.13aceg" = Rosen §1.1 ex. 13), so the
 * workspace can show each one cut out of the book. */
function BookPicker({ sheet, slug, onClose }: { sheet: Sheet; slug: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: materials } = useQuery({ queryKey: ["materials", slug], queryFn: () => api.materials(slug) });
  const books = (materials ?? []).filter((m) => m.course_id === sheet.course_id && m.kind === "reading");
  const save = useMutation({
    mutationFn: (bookId: number | null) => api.updateSheet(sheet.id, { book_id: bookId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sheets", sheet.course_id] }),
        queryClient.invalidateQueries({ queryKey: ["sheet", sheet.id] }),
        queryClient.invalidateQueries({ queryKey: ["book-exercise"] }),
      ]);
      onClose();
    },
  });
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
      <span className="text-zinc-500">Exercises are from:</span>
      <select
        autoFocus
        aria-label="Textbook"
        value={sheet.book_id ?? ""}
        onChange={(e) => save.mutate(e.target.value ? Number(e.target.value) : null)}
        className="min-w-0 rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
      >
        <option value="">The sheet itself (no textbook)</option>
        {books.map((b) => (
          <option key={b.id} value={b.id}>
            {b.title}
          </option>
        ))}
      </select>
      {books.length === 0 && <span className="text-xs text-zinc-500">No readings for this course in the library yet.</span>}
      <button onClick={onClose} className="px-2 text-zinc-500">
        Cancel
      </button>
      {save.error && <span className="w-full text-rose-600">{save.error.message}</span>}
    </div>
  );
}

// --- Menu ----------------------------------------------------------------------------------

type MenuEntry = { label: string; onClick: () => void; danger?: boolean } | false;

function SheetMenu({ open, setOpen, items }: { open: boolean; setOpen: (o: boolean) => void; items: MenuEntry[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-label="Sheet actions"
        className="rounded-md px-2 py-0.5 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
      >
        ⋯
      </button>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 w-56 rounded-xl border border-zinc-200 bg-white p-1 text-sm shadow-xl dark:border-zinc-700 dark:bg-zinc-900">
          {items.filter(Boolean).map((item) => {
            const { label, onClick, danger } = item as Exclude<MenuEntry, false>;
            return (
              <button
                key={label}
                onClick={() => {
                  onClick();
                  setOpen(false);
                }}
                className={`block w-full rounded-md px-3 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                  danger ? "text-rose-600 dark:text-rose-400" : ""
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
