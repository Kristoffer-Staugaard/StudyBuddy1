// itslearning tests with their deadlines, on the Tests page: one card each, with what it covers
// and, once done, your score. A test not done by its deadline counts as behind (the backend
// decides that; this only colours it).

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type Course, type Deadline, type SheetUpdate } from "../api";
import { parseDate } from "../dates";
import { formatDue } from "./dueDates";
import { formatScore } from "./scores";

/** Past its deadline and not done, as the backend counts it (with ?today=: from the start of that day). */
export function isMissed(test: Pick<Deadline, "status" | "due_at">, today: string): boolean {
  if (test.status === "done" || test.status === "skipped") return false;
  const now = new Date();
  const realToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return new Date(test.due_at) < (today === realToday ? now : parseDate(today));
}

interface Props {
  tests: Deadline[];
  courses: Course[];
  slug: string;
  today: string;
}

export function TestList({ tests, courses, slug, today }: Props) {
  return (
    <div className="flex flex-col gap-3">
      {tests.map((t) => (
        <TestCard key={t.sheet_id} test={t} course={courses.find((c) => c.id === t.course_id)} slug={slug} today={today} />
      ))}
    </div>
  );
}

const field = "rounded-[7px] border border-zinc-700 bg-[#0f131a] px-2 py-[5px] text-sm text-zinc-100 placeholder:text-zinc-600";

function TestCard({ test: t, course, slug, today }: { test: Deadline; course?: Course; slug: string; today: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const missed = isMissed(t, today);
  const finished = t.status === "done" || t.status === "skipped";
  const score = formatScore(t);

  const save = async (patch: SheetUpdate) => {
    setError(null);
    try {
      await api.updateSheet(t.sheet_id, patch);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["progress", slug] }),
        queryClient.invalidateQueries({ queryKey: ["sheet", t.sheet_id] }),
      ]);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };

  return (
    <article className={`overflow-hidden rounded-xl border bg-zinc-900 ${missed ? "border-rose-900/70" : "border-zinc-800"}`}>
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 px-[18px] py-3.5">
        <span className="font-mono text-[13px]" style={{ color: course?.color }}>
          {course?.code}
        </span>
        <Link to={`/s/${slug}/w/${t.sheet_id}`} className="min-w-0 flex-[1_1_200px] font-medium hover:underline">
          {t.title}
          {t.weight_pct != null && <span className="ml-2 text-[13px] font-normal text-zinc-400">{t.weight_pct}% of the grade</span>}
        </Link>
        <span className={`text-sm ${missed ? "font-medium text-rose-400" : "text-zinc-400"}`}>
          {missed ? "Missed: " : "Deadline "}
          {formatDue(t.due_at, today)}
        </span>
        {t.status === "done" ? (
          <span className="text-sm text-emerald-400">✓ Done{score && ` · ${score}`}</span>
        ) : t.status === "skipped" ? (
          <span className="text-sm text-zinc-500">Skipped</span>
        ) : null}
        <button
          onClick={() => void save({ status: finished ? "not_started" : "done" })}
          title={finished ? "Mark it not done again" : "Once you've handed it in on itslearning"}
          className="rounded-[7px] border border-zinc-700 px-2.5 py-0.5 text-[13px] text-zinc-300 hover:border-zinc-500 hover:text-white"
        >
          {finished ? "Undo" : "✓ Mark done"}
        </button>
      </div>
      {/* Remounted when the saved values change, so the fields start from them. */}
      <Details key={`${t.score}|${t.score_max}|${t.covers}`} test={t} withScore={t.status === "done"} onSave={save} />
      {error && <p className="px-[18px] pb-3 text-[13px] text-rose-400">{error}</p>}
    </article>
  );
}

/** What it covers, and your score once it's done. */
function Details({ test: t, withScore, onSave }: { test: Deadline; withScore: boolean; onSave: (patch: SheetUpdate) => Promise<boolean> }) {
  const [score, setScore] = useState(t.score?.toString() ?? "");
  const [max, setMax] = useState(t.score_max?.toString() ?? "");
  const [covers, setCovers] = useState(t.covers);
  const [saving, setSaving] = useState(false);
  const number = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

  const patch: SheetUpdate = {};
  if (covers.trim() !== t.covers) patch.covers = covers;
  if (withScore && number(score) !== t.score) patch.score = number(score);
  if (withScore && number(max) !== t.score_max) patch.score_max = number(max);
  const changed = Object.keys(patch).length > 0;
  const invalid = withScore && [score, max].some((v) => v.trim() !== "" && !(Number(v.replace(",", ".")) >= 0));

  return (
    <form
      className="flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-zinc-800 bg-[#10151c] px-[18px] py-3.5"
      onSubmit={async (e) => {
        e.preventDefault();
        setSaving(true);
        await onSave(patch);
        setSaving(false);
      }}
    >
      {withScore && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-zinc-500" id={`score-${t.sheet_id}`}>
            Score
          </span>
          <span className="flex items-center gap-1.5 text-sm" role="group" aria-labelledby={`score-${t.sheet_id}`}>
            <input inputMode="decimal" aria-label="Points" placeholder="8" value={score} onChange={(e) => setScore(e.target.value)} className={`${field} w-14`} />
            of
            <input inputMode="decimal" aria-label="Out of" placeholder="10" value={max} onChange={(e) => setMax(e.target.value)} className={`${field} w-14`} />
          </span>
        </div>
      )}
      <label className="flex min-w-0 flex-[1_1_220px] flex-col gap-1">
        <span className="text-xs text-zinc-500">What it covers</span>
        <input placeholder="e.g. Sections 1.1–1.8: logic and proofs" maxLength={500} value={covers} onChange={(e) => setCovers(e.target.value)} className={field} />
      </label>
      <button
        type="submit"
        disabled={!changed || invalid || saving}
        className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm text-zinc-100 hover:border-zinc-500 disabled:opacity-40 disabled:hover:border-zinc-700"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
