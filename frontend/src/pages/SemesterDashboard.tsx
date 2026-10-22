// The Overview: today's date and how far behind you are, the week's classes with their material,
// and three cards: this week's sheets (with when each is discussed in class), your to do list,
// and tests and hand-ins.

import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { api, type Course, type Deadline, type SemesterDetail, type Sheet, type Todo } from "../api";
import { ErrorState, Loading } from "../components/States";
import { isoDate, mondayOf, nowFor, timetableQuery, WeekCalendar } from "../components/WeekCalendar";
import { formatLong } from "../dates";
import { STATE_STYLE, stateLabel } from "../labels";
import { formatDue } from "../progress/dueDates";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { progressQuery, sheetCounts, sheetsQuery } from "../progress/sheetLogic";
import { isMissed, isNotOpen } from "../progress/TestList";
import { SemesterNotices } from "../semesters/SemesterNotices";

const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** "today 16:00", "Wed 08:00" */
function when(d: Date, today: string): string {
  return `${isoDate(d) === today ? "today" : weekday.format(d)} ${clock.format(d)}`;
}

export function SemesterDashboard() {
  const { slug } = useParams();
  const { data: sem, error, isPending } = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const { data: progress } = useQuery(progressQuery(slug!));

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} />;

  const missed = progress?.tests.filter((t) => isMissed(t, progress.today)).length ?? 0;
  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[28px] font-semibold tracking-tight">{formatLong(sem.today)}</h1>
        {progress && progress.overall_state !== "no_sheets" && (
          <p className={`rounded-full px-3 py-1 text-sm font-medium ${STATE_STYLE[progress.overall_state].badge}`}>
            {stateLabel(progress.overall_state, progress.overall_weeks_behind)} overall
            {missed > 0 && ` · ${missed} test${missed === 1 ? "" : "s"} missed`}
          </p>
        )}
      </header>

      <SemesterNotices sem={sem} />

      <WeekCalendar sem={sem} />

      <div className="grid auto-rows-fr grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4">
        <SheetsCard sem={sem} />
        <TodoCard />
        <TestsCard sem={sem} />
      </div>
    </div>
  );
}

function Card({ title, action, children }: { title: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3.5 rounded-xl border border-zinc-800 bg-zinc-900 px-5 py-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Code({ course }: { course?: Course | null }) {
  return course ? (
    <span className="font-mono text-[13px]" style={{ color: course.color }}>
      {course.code}
    </span>
  ) : (
    <span className="text-[13px] text-zinc-400">Practice</span>
  );
}

function Bar({ done, total, color }: { done: number; total: number; color: string }) {
  return (
    <span className="block h-1 overflow-hidden rounded-full bg-zinc-700/60">
      <span className="block h-full rounded-full" style={{ width: `${total ? (100 * done) / total : 0}%`, background: color }} />
    </span>
  );
}

/** This week's exercise sheets, how far you are, and when each is discussed in class. */
function SheetsCard({ sem }: { sem: SemesterDetail }) {
  const monday = mondayOf(sem.today);
  const sheets = useQueries({ queries: sem.courses.map((c) => sheetsQuery(c.id)) });
  const { data: timetable } = useQuery(timetableQuery(sem.slug, monday));
  const courses = new Map(sem.courses.map((c) => [c.id, c]));
  const now = nowFor(sem.today);
  const thisWeek: Sheet[] = sheets.flatMap((q) => q.data ?? []).filter((s) => s.kind === "exercise" && s.week_start === monday);

  const discussed = (sheet: Sheet) =>
    (timetable?.sessions ?? []).filter((s) => !s.cancelled && s.links.some((l) => l.type === "sheet" && l.id === sheet.id)).map((s) => new Date(s.starts_at));

  return (
    <Card title="This week's sheets">
      {thisWeek.length === 0 ? (
        <p className="text-sm text-zinc-400">No exercise sheets this week.</p>
      ) : (
        thisWeek.map((sheet) => {
          const course = courses.get(sheet.course_id!);
          const { done, total } = sheetCounts(sheet);
          const times = discussed(sheet);
          const upcoming = times.filter((t) => t > now);
          const soon = upcoming.length > 0 && isoDate(upcoming[0]) === sem.today && done < total;
          return (
            <Link key={sheet.id} to={`/s/${sem.slug}/w/${sheet.id}`} className="flex flex-col gap-1.5 hover:no-underline">
              <span className="flex justify-between gap-3">
                <span className="min-w-0 truncate">
                  <Code course={course} /> {sheet.title.replace(/\s*\(week [^)]*\)\s*$/i, "")}
                </span>
                <span className="shrink-0 text-sm text-zinc-400 tabular-nums">
                  {done}/{total}
                </span>
              </span>
              <Bar done={done} total={total} color={course?.color ?? "#8696a7"} />
              {times.length > 0 && (
                <span className={`text-xs ${soon ? "text-amber-400" : "text-zinc-400"}`}>
                  Discussed {times.map((t) => when(t, sem.today)).join(" and ")}
                </span>
              )}
            </Link>
          );
        })
      )}
    </Card>
  );
}

/** Your own to do list: write, tick off, and drag into order. Done ones fold away at the bottom. */
function TodoCard() {
  const qc = useQueryClient();
  const { data: todos } = useQuery({ queryKey: ["todos"], queryFn: api.todos });
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<number | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [dragging, setDragging] = useState<{ id: number; order: number[] } | null>(null);

  // Every change shows straight away; the list is fetched again once the server has it.
  const change = (next: (list: Todo[]) => Todo[], save: () => Promise<unknown>) => {
    qc.setQueryData<Todo[]>(["todos"], (list) => next(list ?? []));
    save().finally(() => qc.invalidateQueries({ queryKey: ["todos"] }));
  };
  const add = () => {
    if (!text.trim()) return;
    const t = text.trim();
    setText("");
    change((list) => [...list, { id: -Date.now(), text: t, done: false }], () => api.createTodo(t));
  };
  const update = (id: number, patch: Partial<Omit<Todo, "id">>) =>
    change((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)), () => api.updateTodo(id, patch));
  const remove = (id: number) => change((list) => list.filter((t) => t.id !== id), () => api.deleteTodo(id));
  /** Put the open ones in this order (done ones keep theirs, after them). */
  const reorder = (openIds: number[]) => {
    const byId = new Map((todos ?? []).map((t) => [t.id, t]));
    const list = [...openIds.map((id) => byId.get(id)!), ...(todos ?? []).filter((t) => t.done)];
    change(() => list, () => api.reorderTodos(list.map((t) => t.id)));
  };

  const all = todos ?? [];
  const open = all.filter((t) => !t.done);
  const done = all.filter((t) => t.done);
  const byId = new Map(all.map((t) => [t.id, t]));
  const shown = dragging ? dragging.order.map((id) => byId.get(id)!).filter(Boolean) : open;

  return (
    <Card title="To do">
      {todos && open.length === 0 && <p className="text-sm text-zinc-400">{done.length ? "All done." : "Nothing yet. Write your first to do below."}</p>}
      {shown.length > 0 && (
        <ul className="-mx-2 flex flex-col">
          {shown.map((t) => (
            <li
              key={t.id}
              draggable={editing !== t.id && t.id > 0}
              onDragStart={(e) => {
                e.dataTransfer.effectAllowed = "move";
                setDragging({ id: t.id, order: open.map((o) => o.id) });
              }}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                if (dragging.id === t.id) return;
                const order = dragging.order.filter((id) => id !== dragging.id);
                order.splice(order.indexOf(t.id) + (dragging.order.indexOf(dragging.id) < dragging.order.indexOf(t.id) ? 1 : 0), 0, dragging.id);
                setDragging({ ...dragging, order });
              }}
              onDrop={(e) => e.preventDefault()}
              onDragEnd={() => {
                if (dragging && dragging.order.join() !== open.map((o) => o.id).join()) reorder(dragging.order);
                setDragging(null);
              }}
              className={`group flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-zinc-800/60 ${dragging?.id === t.id ? "opacity-40" : ""}`}
            >
              <span className="cursor-grab text-zinc-600 select-none group-hover:text-zinc-400" title="Drag to reorder">
                ⠿
              </span>
              <Check checked={false} onClick={() => update(t.id, { done: true })} />
              {editing === t.id ? (
                <TodoEdit
                  initial={t.text}
                  onDone={(next) => {
                    setEditing(null);
                    if (next && next !== t.text) update(t.id, { text: next });
                  }}
                />
              ) : (
                <span onClick={() => t.id > 0 && setEditing(t.id)} className="min-w-0 flex-1 cursor-text break-words">
                  {t.text}
                </span>
              )}
              {editing !== t.id && !dragging && (
                <span className="shrink-0 text-zinc-500 opacity-0 group-hover:opacity-100">
                  <IconButton label="Delete" onClick={() => remove(t.id)}>
                    ×
                  </IconButton>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        placeholder="Add a to do…"
        className="rounded-md border border-zinc-700 bg-zinc-950/40 px-2.5 py-1.5 text-sm placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none"
      />
      {done.length > 0 && (
        <div className="mt-auto flex flex-col">
          <button onClick={() => setShowDone(!showDone)} className="self-start text-xs text-zinc-400 hover:text-white">
            {showDone ? "▾" : "▸"} Done ({done.length})
          </button>
          {showDone && (
            <ul className="-mx-2 mt-1 flex flex-col">
              {done.map((t) => (
                <li key={t.id} className="group flex items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-zinc-800/60">
                  <Check checked onClick={() => update(t.id, { done: false })} />
                  <span className="min-w-0 flex-1 break-words text-zinc-500 line-through">{t.text}</span>
                  <span className="shrink-0 text-zinc-500 opacity-0 group-hover:opacity-100">
                    <IconButton label="Delete" onClick={() => remove(t.id)}>
                      ×
                    </IconButton>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function Check({ checked, onClick }: { checked: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={checked ? "Mark as not done" : "Mark as done"}
      className={`flex size-4 shrink-0 items-center justify-center rounded border text-[11px] leading-none ${checked ? "border-emerald-500 bg-emerald-500 text-zinc-950" : "border-zinc-500 hover:border-zinc-300"}`}
    >
      {checked && "✓"}
    </button>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="rounded px-1 hover:bg-zinc-700 hover:text-white">
      {children}
    </button>
  );
}

/** Edit a to do in place: Enter or clicking away saves, Esc cancels. */
function TodoEdit({ initial, onDone }: { initial: string; onDone: (text: string | null) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(null);
      }}
      className="min-w-0 flex-1 rounded border border-zinc-600 bg-zinc-950/40 px-1.5 py-0.5 text-sm focus:outline-none"
    />
  );
}

/** Tests and hand-ins that aren't done (missed ones first), else the latest done. */
function TestsCard({ sem }: { sem: SemesterDetail }) {
  const { data: progress } = useQuery(progressQuery(sem.slug));
  const [adding, setAdding] = useState(false);
  const courses = new Map(sem.courses.map((c) => [c.id, c]));
  const all: (Deadline & { test: boolean })[] = [
    ...(progress?.tests ?? []).map((d) => ({ ...d, test: true })),
    ...(progress?.deadlines ?? []).map((d) => ({ ...d, test: false })),
  ];
  const finished = (d: Deadline) => d.status === "done" || d.status === "skipped";
  const open = all.filter((d) => !finished(d)).sort((a, b) => a.due_at.localeCompare(b.due_at));
  const recent = all.filter(finished).sort((a, b) => b.due_at.localeCompare(a.due_at)).slice(0, open.length ? 0 : 2);

  return (
    <Card
      title="Tests and hand-ins"
      action={
        <Link to={`/s/${sem.slug}/tests`} className="text-xs text-zinc-400 hover:text-white">
          All tests →
        </Link>
      }
    >
      {[...open, ...recent].map((d) => {
        const missed = d.test && progress && isMissed(d, progress.today);
        const notOpen = d.test && progress && isNotOpen(d, progress.today);
        return (
          <Link key={d.sheet_id} to={d.test ? `/s/${sem.slug}/w/${d.sheet_id}` : `/s/${sem.slug}/c/${courses.get(d.course_id)?.code}`} className="-mx-2 -my-1 flex flex-col gap-0.5 rounded-md px-2 py-1 text-sm hover:bg-zinc-800/60">
            <span className="flex justify-between gap-3">
              <span className="min-w-0 truncate">
                <Code course={courses.get(d.course_id)} /> {d.title}
              </span>
              {finished(d) && <span className="shrink-0 text-emerald-400">✓ Done</span>}
            </span>
            {!finished(d) && progress && (
              <span className={`text-xs ${missed ? "font-medium text-rose-400" : "text-zinc-400"}`}>
                {missed ? "Missed: " : d.test ? "Test · " : "Hand-in · "}
                {notOpen ? `opens ${formatDue(d.opens_at!, progress.today)}` : formatDue(d.due_at, progress.today)}
              </span>
            )}
          </Link>
        );
      })}
      {open.length === 0 && <p className="text-sm text-zinc-400">Nothing else due.</p>}
      <button onClick={() => setAdding(true)} className="mt-auto self-start text-xs text-zinc-400 hover:text-white">
        + Hand-in
      </button>
      {adding && <NewSheetDialog sem={sem} kind="graded" onClose={() => setAdding(false)} />}
    </Card>
  );
}
