// Course / week / kind pickers shared by the upload dialog and the library's edit form.

import type { Course, MaterialKind, Week } from "../api";
import { formatShort } from "../dates";
import { KIND_LABEL, KIND_ORDER, weekLabel } from "../labels";

export const inputClass =
  "w-full min-w-0 rounded-md border border-zinc-300 bg-white px-2 py-1.5 text-sm hover:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900";

export function CourseSelect(props: {
  courses: Course[];
  value: number | null;
  onChange: (id: number | null) => void;
  placeholder?: string;
}) {
  return (
    <select
      aria-label="Course"
      className={inputClass}
      value={props.value ?? ""}
      onChange={(e) => props.onChange(e.target.value ? Number(e.target.value) : null)}
    >
      <option value="" disabled={!props.placeholder}>
        {props.placeholder ?? "Choose course…"}
      </option>
      {props.courses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.code} · {c.name}
        </option>
      ))}
    </select>
  );
}

export function WeekSelect(props: {
  weeks: Week[];
  currentStart?: string;
  value: string | null;
  onChange: (start: string | null) => void;
  placeholder?: string;
}) {
  const option = (w: Week) => (
    <option key={w.start} value={w.start}>
      {weekLabel(w)} · {formatShort(w.start)}
      {w.start === props.currentStart ? " (now)" : ""}
    </option>
  );
  return (
    <select
      aria-label="Week"
      className={inputClass}
      value={props.value ?? ""}
      onChange={(e) => props.onChange(e.target.value || null)}
    >
      <option value="" disabled={!props.placeholder}>
        {props.placeholder ?? "Choose week…"}
      </option>
      <optgroup label="Teaching">{props.weeks.filter((w) => w.kind !== "exam").map(option)}</optgroup>
      <optgroup label="Exam period">{props.weeks.filter((w) => w.kind === "exam").map(option)}</optgroup>
    </select>
  );
}

export function KindSelect(props: {
  value: MaterialKind | null;
  onChange: (kind: MaterialKind | null) => void;
  placeholder?: string;
}) {
  return (
    <select
      aria-label="Type"
      className={inputClass}
      value={props.value ?? ""}
      onChange={(e) => props.onChange((e.target.value || null) as MaterialKind | null)}
    >
      {props.placeholder && <option value="">{props.placeholder}</option>}
      {KIND_ORDER.map((k) => (
        <option key={k} value={k}>
          {KIND_LABEL[k]}
        </option>
      ))}
    </select>
  );
}
