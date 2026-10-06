// One exercise as a small chip. Clicking opens a menu: done (solo / with hints / saw the
// solution), in progress, skip, effort and optional. Keys 1-3, i, s, n work while it's open.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";

import { api, type Confidence, type Effort, type Exercise, type ExerciseUpdate } from "../api";
import { BookDialog } from "../workspace/BookExercise";
import { useProgressMutation } from "./sheetLogic";

const CHIP: Record<string, string> = {
  not_started: "border-zinc-300 text-zinc-700 hover:border-zinc-500 dark:border-zinc-600 dark:text-zinc-200",
  in_progress: "border-amber-400 bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  // Solid → half → outline: how independently it was solved.
  done_solo: "border-emerald-600 bg-emerald-600 text-white",
  done_hints: "border-emerald-400 bg-emerald-200 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-600/35 dark:text-emerald-100",
  done_solution: "border-emerald-500 border-dashed bg-transparent text-emerald-700 dark:text-emerald-400",
  skipped: "border-zinc-200 text-zinc-400 line-through dark:border-zinc-700 dark:text-zinc-500",
};

const DESCRIBE: Record<string, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  done_solo: "Done on my own",
  done_hints: "Done with hints",
  done_solution: "Done after seeing the solution",
  skipped: "Skipped",
};

function chipKey(e: Exercise): string {
  return e.status === "done" ? `done_${e.confidence ?? "solo"}` : e.status;
}

export function ExerciseChip(props: { exercise: Exercise; slug: string; courseId: number | null; sheetId: number; hasBook?: boolean }) {
  const { exercise: e } = props;
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [showBook, setShowBook] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const update = useProgressMutation(props.slug, props.courseId, (patch: ExerciseUpdate) => api.updateExercise(e.id, patch));
  const remove = useProgressMutation(props.slug, props.courseId, () => api.deleteExercise(e.id));

  const set = (patch: ExerciseUpdate, close = true) => {
    update.mutate(patch);
    if (close) setOpen(false);
  };
  const done = (confidence: Confidence) => set({ status: "done", confidence });

  // Close on outside click; keyboard shortcuts while open.
  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (!wrapper.current?.contains(ev.target as Node)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      const actions: Record<string, () => void> = {
        "1": () => done("solo"),
        "2": () => done("hints"),
        "3": () => done("solution"),
        i: () => set({ status: "in_progress" }),
        s: () => set({ status: "skipped" }),
        n: () => set({ status: "not_started" }),
        Escape: () => setOpen(false),
      };
      if (actions[ev.key]) {
        ev.preventDefault();
        actions[ev.key]();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  });

  const key = chipKey(e);
  return (
    <div ref={wrapper} className="relative">
      <button
        onClick={() => setOpen(!open)}
        title={`${e.label}: ${DESCRIBE[key]}${e.optional ? " (optional)" : ""}`}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`min-w-9 rounded-md border px-2 py-1 text-sm font-medium tabular-nums transition ${CHIP[key]} ${
          e.optional ? `border-dotted ${e.status === "not_started" ? "opacity-60" : ""}` : ""
        } ${update.isPending ? "opacity-60" : ""}`}
      >
        {e.label}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute top-full left-0 z-30 mt-1 w-64 rounded-xl border border-zinc-200 bg-white p-2 text-sm shadow-xl dark:border-zinc-700 dark:bg-zinc-900"
        >
          <p className="px-2 pt-1 pb-2 text-xs text-zinc-500">
            Exercise {e.label} · {DESCRIBE[key]}
          </p>
          <MenuItem shortcut="1" onClick={() => done("solo")} active={key === "done_solo"}>
            ✓ Done on my own
          </MenuItem>
          <MenuItem shortcut="2" onClick={() => done("hints")} active={key === "done_hints"}>
            ✓ Done with hints
          </MenuItem>
          <MenuItem shortcut="3" onClick={() => done("solution")} active={key === "done_solution"}>
            ✓ Done after seeing the solution
          </MenuItem>
          <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
          <MenuItem shortcut="i" onClick={() => set({ status: "in_progress" })} active={key === "in_progress"}>
            In progress
          </MenuItem>
          <MenuItem shortcut="s" onClick={() => set({ status: "skipped" })} active={key === "skipped"}>
            Skip (won't count as behind)
          </MenuItem>
          <MenuItem shortcut="n" onClick={() => set({ status: "not_started" })} active={key === "not_started"}>
            Not started
          </MenuItem>
          <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <span className="text-xs text-zinc-500">Size</span>
            <div className="flex overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-700">
              {(["S", "M", "L"] as Effort[]).map((size) => (
                <button
                  key={size}
                  onClick={() => set({ effort: size }, false)}
                  className={`px-2.5 py-0.5 text-xs ${
                    e.effort === size ? "bg-zinc-900 text-white dark:bg-white dark:text-zinc-900" : "hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
          <label className="flex cursor-pointer items-center justify-between px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-300">
            Optional (doesn't count)
            <input type="checkbox" checked={e.optional} onChange={(ev) => set({ optional: ev.target.checked }, false)} />
          </label>
          {props.hasBook && (
            <button
              onClick={() => {
                setOpen(false);
                setShowBook(true);
              }}
              className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Show in book
            </button>
          )}
          <button
            onClick={() => navigate(`/s/${props.slug}/w/${props.sheetId}?e=${e.id}`)}
            className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            Open in workspace →
          </button>
          <button
            onClick={() => {
              remove.mutate(undefined);
              setOpen(false);
            }}
            className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950"
          >
            Delete exercise {e.label}
          </button>
        </div>
      )}
      {showBook && <BookDialog exerciseId={e.id} slug={props.slug} label={e.label} onClose={() => setShowBook(false)} />}
    </div>
  );
}

function MenuItem(props: { onClick: () => void; shortcut: string; active?: boolean; children: ReactNode }) {
  return (
    <button
      role="menuitem"
      onClick={props.onClick}
      className={`flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
        props.active ? "font-medium" : ""
      }`}
    >
      <span>{props.children}</span>
      <kbd className="rounded border border-zinc-200 px-1 text-[10px] text-zinc-400 dark:border-zinc-700">{props.shortcut}</kbd>
    </button>
  );
}
