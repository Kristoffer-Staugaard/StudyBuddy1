// A test in the workspace: its deadline and AI rule, marking it done (handed in on itslearning),
// editing and deleting it. Its questions are in ProblemPane, like practice problems.

import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";

import { api, type AiPolicy, type Course, type Sheet, type SheetUpdate } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { useConfirm } from "../components/Confirm";
import { inputClass } from "../components/Fields";
import { formatDue, toLocalInput } from "../progress/dueDates";
import { AI_POLICY_LABEL } from "../progress/SheetCard";
import { formatScore } from "../progress/scores";
import { isMissed } from "../progress/TestList";

export function TestHeader({ test, course, slug, today }: { test: Sheet; course: Course | null; slug: string; today: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = async (patch: SheetUpdate) => {
    setError(null);
    try {
      queryClient.setQueryData(["sheet", test.id], await api.updateSheet(test.id, patch));
      void queryClient.invalidateQueries({ queryKey: ["progress", slug] });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  const remove = async () => {
    if (!(await confirm(`Delete the test “${test.title}” and what you've written for it?`, { action: "Delete test", danger: true }))) return;
    try {
      await api.deleteSheet(test.id);
      void queryClient.invalidateQueries({ queryKey: ["progress", slug] });
      navigate(`/s/${slug}/tests`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const done = test.status === "done";
  const missed = test.due_at !== null && isMissed({ status: test.status, due_at: test.due_at }, today);

  return (
    <header className="space-y-2">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Tests", to: `/s/${slug}/tests` }, { label: test.title }]} />
      {editing ? (
        <EditTest test={test} onCancel={() => setEditing(false)} onSave={async (patch) => (await update(patch)) && setEditing(false)} />
      ) : (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h1 className="text-xl font-semibold tracking-tight">{test.title}</h1>
            <p className="text-xs text-zinc-500">
              {course ? `${course.code} · ${course.name}` : "Test"} · itslearning test
              {test.weight_pct != null && ` · ${test.weight_pct}% of grade`} · AI tutor: {AI_POLICY_LABEL[test.ai_policy]}
              {done && formatScore(test) && ` · score ${formatScore(test)}`}
            </p>
            {test.covers && <p className="text-sm text-zinc-300">Covers: {test.covers}</p>}
            {test.due_at && (
              <p className={`text-sm ${done ? "text-zinc-500" : missed ? "font-medium text-rose-600 dark:text-rose-400" : "text-zinc-700 dark:text-zinc-300"}`}>
                {missed ? "Missed the deadline: " : "Deadline: "}
                {formatDue(test.due_at, today)}
              </p>
            )}
          </div>
          <div className="flex gap-1 text-sm">
            <button onClick={() => setEditing(true)} className="rounded-md px-2 py-1 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
              Edit
            </button>
            <button onClick={() => void remove()} className="rounded-md px-2 py-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950">
              Delete test
            </button>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => void update({ status: done ? "not_started" : "done" })}
          className={`rounded-md border px-3 py-1 text-sm ${
            done ? "border-emerald-600 bg-emerald-600 text-white" : "border-zinc-300 text-zinc-700 hover:border-zinc-500 dark:border-zinc-700 dark:text-zinc-200"
          }`}
          title={done ? "Click to mark it not done again" : "Mark it done once you've handed it in on itslearning"}
        >
          {done ? "✓ Test done" : "✓ Mark test done"}
        </button>
        {!done && <span className="text-xs text-zinc-500">once handed in on itslearning</span>}
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
    </header>
  );
}

function EditTest({ test, onCancel, onSave }: { test: Sheet; onCancel: () => void; onSave: (patch: SheetUpdate) => void }) {
  const [title, setTitle] = useState(test.title);
  const [due, setDue] = useState(test.due_at ? toLocalInput(test.due_at) : "");
  const [weight, setWeight] = useState(test.weight_pct?.toString() ?? "");
  const [policy, setPolicy] = useState<AiPolicy>(test.ai_policy);
  const [covers, setCovers] = useState(test.covers);
  return (
    <form
      className="grid gap-2 rounded-lg bg-zinc-100 p-3 sm:grid-cols-2 dark:bg-zinc-900"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ title: title.trim(), due_at: due, weight_pct: weight ? Number(weight) : null, ai_policy: policy, covers });
      }}
    >
      <Field label="Title" wide>
        <input className={inputClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </Field>
      <Field label="Deadline">
        <input type="datetime-local" className={inputClass} value={due} onChange={(e) => setDue(e.target.value)} />
      </Field>
      <Field label="Weight %">
        <input type="number" min={0} max={100} className={inputClass} value={weight} onChange={(e) => setWeight(e.target.value)} />
      </Field>
      <Field label="What it covers" wide>
        <input className={inputClass} value={covers} maxLength={500} placeholder="e.g. Sections 1.1–1.8: logic and proofs" onChange={(e) => setCovers(e.target.value)} />
      </Field>
      <Field label="AI tutor" wide>
        <select className={inputClass} value={policy} onChange={(e) => setPolicy(e.target.value as AiPolicy)}>
          {Object.entries(AI_POLICY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      <div className="flex justify-end gap-1 sm:col-span-2">
        <button type="button" onClick={onCancel} className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-200 dark:hover:bg-zinc-800">
          Cancel
        </button>
        <button type="submit" disabled={!title.trim() || !due} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900">
          Save
        </button>
      </div>
    </form>
  );
}

function Field({ label, wide = false, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`space-y-1 text-xs text-zinc-500 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="block">{label}</span>
      {children}
    </label>
  );
}
