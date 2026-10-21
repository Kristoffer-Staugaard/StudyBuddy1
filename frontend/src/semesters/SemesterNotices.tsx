// Lines at the top of the Overview about the semester itself: the end of exams is still an
// estimate, or itslearning's calendar disagrees with its weeks (with the fix, one click away).

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, type CalendarCheckItem, type SemesterDetail } from "../api";
import { formatWithYear } from "../dates";

const box = "flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border px-3.5 py-2 text-sm";

export function SemesterNotices({ sem }: { sem: SemesterDetail }) {
  const { data: items = [] } = useQuery({
    queryKey: ["calendar-check", sem.slug],
    queryFn: () => api.calendarCheck(sem.slug),
    staleTime: 60 * 60 * 1000, // the calendar is fetched at most hourly anyway
  });
  if (!sem.end_date_estimated && items.length === 0) return null;
  return (
    <div className="space-y-2">
      {sem.end_date_estimated && (
        <p className={`${box} border-zinc-800 text-zinc-300`}>
          <span className="flex-1">
            Exam dates for {sem.name} aren't set yet: the end of exams is estimated as {formatWithYear(sem.end_date)}.
          </span>
          <Link to={`/s/${sem.slug}/semesters#${sem.slug}`} className="font-medium text-sky-300 hover:text-sky-200">
            Set them
          </Link>
        </p>
      )}
      {items.map((item) => (
        <CalendarItem key={item.id} sem={sem} item={item} />
      ))}
    </div>
  );
}

function CalendarItem({ sem, item }: { sem: SemesterDetail; item: CalendarCheckItem }) {
  const queryClient = useQueryClient();
  const apply = useMutation({
    mutationFn: () => api.applyCalendarItem(sem.slug, item.id),
    onSuccess: () => queryClient.invalidateQueries(), // the weeks changed: progress, calendar, library
  });
  const dismiss = useMutation({
    mutationFn: () => api.dismissCalendarItem(sem.slug, item.id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["calendar-check", sem.slug] }),
  });
  const busy = apply.isPending || dismiss.isPending;
  return (
    <div className={`${box} border-amber-900/70 bg-amber-950/30 text-amber-100`}>
      <span className="flex-1">{item.message}</span>
      {(apply.error || dismiss.error) && <span className="text-rose-300">{(apply.error ?? dismiss.error)!.message}</span>}
      <span className="flex gap-1">
        <button disabled={busy} onClick={() => apply.mutate()} className="rounded-md bg-amber-200 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-amber-100 disabled:opacity-40">
          Update
        </button>
        <button disabled={busy} onClick={() => dismiss.mutate()} className="rounded-md px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-950/60 disabled:opacity-40">
          No
        </button>
      </span>
    </div>
  );
}
