import { useEffect, type ReactNode } from "react";

import type { SemesterDetail } from "../api";
import { CourseSelect, inputClass, KindSelect, WeekSelect } from "../components/Fields";
import { formatSize } from "../labels";
import type { RowPatch, UploadRow } from "./UploadProvider";

interface Props {
  sem: SemesterDetail;
  rows: UploadRow[];
  notices: string[];
  unpacking: boolean;
  onChange: (key: string, patch: RowPatch) => void;
  onChangeAll: (patch: RowPatch) => void;
  onSubmit: () => void;
  onClose: () => void;
  onAddMore: () => void;
}

/** A file the user looked at and chose not to add. Once the others are added, it's remembered so
 * the Inbox doesn't suggest it again. (Duplicates are in the library already; a `note` marks the
 * second copy of a file dropped twice.) */
export const isSkipped = (r: UploadRow) =>
  r.status === "ready" && !r.include && !r.note && r.analysis !== undefined && r.analysis.duplicates.length === 0;

export function UploadDialog(props: Props) {
  const { sem, rows, notices, unpacking, onChange, onChangeAll, onSubmit, onClose, onAddMore } = props;
  const uploading = rows.filter((r) => r.status === "uploading").length;
  const adding = rows.some((r) => r.status === "adding");
  const included = rows.filter((r) => r.include && r.status === "ready");
  const incomplete = included.filter((r) => !r.courseId || !r.weekStart || !r.title.trim()).length;
  const canSubmit = !unpacking && !uploading && !adding && included.length > 0 && incomplete === 0;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !adding) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [adding, onClose]);

  const status = unpacking
    ? "Unpacking zip…"
    : uploading
    ? `Reading ${uploading} file${uploading === 1 ? "" : "s"}…`
    : incomplete
      ? `Choose a course and week for ${incomplete} file${incomplete === 1 ? "" : "s"}`
      : `${included.length} of ${rows.length} selected`;
  const skipping = rows.filter(isSkipped).length;

  return (
    <div
      className="animate-fade-in fixed inset-0 z-40 flex items-end justify-center bg-zinc-950/50 sm:items-center sm:p-6"
      onMouseDown={(e) => e.target === e.currentTarget && !adding && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-title"
        className="flex max-h-[92vh] w-full max-w-5xl flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl dark:bg-zinc-900"
      >
        <header className="flex items-start justify-between gap-4 border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h2 id="upload-title" className="font-semibold">
              Add to {sem.name}
            </h2>
            <p className="text-sm text-zinc-500">Check the guesses, fix anything that's off, then add.</p>
          </div>
          <button
            onClick={onAddMore}
            className="shrink-0 rounded-md px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            + More files
          </button>
        </header>

        {rows.length > 1 && (
          <div className="grid items-center gap-2 border-b border-zinc-200 bg-zinc-50 px-5 py-2.5 sm:grid-cols-[auto_repeat(3,minmax(0,1fr))] dark:border-zinc-800 dark:bg-zinc-950/40">
            <span className="text-xs font-medium text-zinc-500">Set all selected:</span>
            <CourseSelect
              courses={sem.courses}
              value={null}
              placeholder="Course…"
              onChange={(id) => id && onChangeAll({ courseId: id })}
            />
            <WeekSelect
              weeks={sem.weeks}
              currentStart={sem.current_week?.start}
              value={null}
              placeholder="Week…"
              onChange={(w) => w && onChangeAll({ weekStart: w })}
            />
            <KindSelect value={null} placeholder="Type…" onChange={(k) => k && onChangeAll({ kind: k })} />
          </div>
        )}

        {notices.length > 0 && (
          <ul className="space-y-0.5 border-b border-zinc-200 px-5 py-2.5 text-sm text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
            {notices.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        )}

        <ul className="flex-1 divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800">
          {unpacking && rows.length === 0 && <li className="px-5 py-4 text-sm text-zinc-500">Unpacking…</li>}
          {rows.map((row) => (
            <UploadRowView key={row.key} row={row} sem={sem} onChange={(p) => onChange(row.key, p)} />
          ))}
        </ul>

        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 px-5 py-3 dark:border-zinc-800">
          <p className="text-sm text-zinc-500">
            {status}
            {skipping > 0 && !uploading && !unpacking && ` · unticked file${skipping === 1 ? "" : "s"} won't show up in the Inbox again`}
          </p>
          <div className="flex gap-2">
            <button
              onClick={onClose}
              disabled={adding}
              className="rounded-md px-3 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              onClick={onSubmit}
              disabled={!canSubmit}
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
            >
              {adding ? "Adding…" : `Add ${included.length} file${included.length === 1 ? "" : "s"}`}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

function UploadRowView({ row, sem, onChange }: { row: UploadRow; sem: SemesterDetail; onChange: (p: RowPatch) => void }) {
  const a = row.analysis;
  const g = a?.guess;
  const editable = row.status === "ready";

  return (
    <li className={`px-5 py-4 ${row.include || row.status === "uploading" ? "" : "opacity-60"}`}>
      <div className="flex items-center gap-3">
        <input
          type="checkbox"
          checked={row.include}
          disabled={!editable}
          onChange={(e) => onChange({ include: e.target.checked })}
          aria-label={`Include ${row.file.name}`}
          className="size-4 shrink-0"
        />
        <span className="min-w-0 flex-1 truncate text-sm" title={[row.folder, row.file.name].filter(Boolean).join("/")}>
          {row.folder && <span className="text-zinc-500">{row.folder.split("/").join(" › ")} › </span>}
          <span className="font-medium">{row.file.name}</span>
        </span>
        {a && (
          <span className="hidden shrink-0 text-xs text-zinc-500 sm:inline">
            {a.page_count} {a.page_count === 1 ? "page" : "pages"} · {formatSize(a.size_bytes)}
          </span>
        )}
        <StatusPill status={row.status} />
      </div>

      {row.error && <p className="mt-1 ml-7 text-sm text-rose-600 dark:text-rose-400">{row.error}</p>}
      {row.note && <p className="mt-1 ml-7 text-sm text-amber-700 dark:text-amber-400">{row.note}</p>}
      {a?.duplicates.map((d) => (
        <p key={d.material_id} className="mt-1 ml-7 text-sm text-amber-700 dark:text-amber-400">
          Already uploaded to {d.course_code}
          {d.semester_slug !== sem.slug ? ` (${d.semester_slug})` : ""} as “{d.title}”.
        </p>
      ))}

      {a && g && (
        <div className="mt-3 ml-7 grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,1.5fr)]">
          <Field
            label="Course"
            hint={
              row.courseFromSiblings && row.courseId === row.courseFromSiblings.id
                ? { text: `Guess: ${row.courseFromSiblings.reason}` }
                : hint(row.courseId, g.course_id, g.course_reason, "No course found — choose one")
            }
          >
            <CourseSelect courses={sem.courses} value={row.courseId} onChange={(id) => onChange({ courseId: id })} />
          </Field>
          <Field label="Week" hint={hint(row.weekStart, g.week_start, g.week_reason, "Couldn't tell — choose one")}>
            <WeekSelect
              weeks={sem.weeks}
              currentStart={sem.current_week?.start}
              value={row.weekStart}
              onChange={(w) => onChange({ weekStart: w })}
            />
          </Field>
          <Field label="Type" hint={hint(row.kind, g.kind, g.kind_reason)}>
            <KindSelect value={row.kind} onChange={(k) => k && onChange({ kind: k })} />
          </Field>
          <Field label="Title">
            <input
              aria-label="Title"
              className={inputClass}
              value={row.title}
              onChange={(e) => onChange({ title: e.target.value })}
            />
          </Field>
        </div>
      )}
    </li>
  );
}

/** Show why we guessed a value, but only while it's still the guessed value. */
function hint<T>(value: T, guessed: T, reason: string | null, missing?: string): { text: string; warn?: boolean } | null {
  if (guessed === null || guessed === undefined) return value === null && missing ? { text: missing, warn: true } : null;
  return value === guessed && reason ? { text: `Guess: ${reason}` } : null;
}

function Field({ label, hint, children }: { label: string; hint?: { text: string; warn?: boolean } | null; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-medium text-zinc-500">{label}</div>
      {children}
      {hint && (
        <p className={`mt-1 truncate text-xs ${hint.warn ? "text-amber-700 dark:text-amber-400" : "text-zinc-500"}`} title={hint.text}>
          {hint.text}
        </p>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: UploadRow["status"] }) {
  const map: Partial<Record<UploadRow["status"], [string, string]>> = {
    uploading: ["Reading…", "text-zinc-500"],
    adding: ["Adding…", "text-zinc-500"],
    added: ["Added ✓", "text-emerald-600 dark:text-emerald-400"],
    failed: ["Failed", "text-rose-600 dark:text-rose-400"],
  };
  const entry = map[status];
  return entry ? <span className={`shrink-0 text-xs font-medium ${entry[1]}`}>{entry[0]}</span> : null;
}
