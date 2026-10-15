// A course's whole cheat sheet: every topic's rows in course order, on screen with how each was
// checked, and printable (only checked rows, and approved ones if you choose; light on paper).

import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";

import { api } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { CheatSheetTable, printable, useApprovedOnly } from "../notes/CheatSheet";

export function CheatSheetPage() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const course = sem.data?.courses.find((c) => c.code === params.get("course")) ?? sem.data?.courses[0];
  const sheet = useQuery({ queryKey: ["cheat-sheet", course?.id], queryFn: () => api.courseCheatSheet(course!.id), enabled: !!course });
  const [approvedOnly, setApprovedOnly] = useApprovedOnly();

  if (sem.isPending || (course && sheet.isPending)) return <Loading />;
  const error = sem.error ?? sheet.error;
  if (error) return <ErrorState error={error} />;
  if (!course) return <ErrorState error={new Error("This semester has no courses.")} />;
  const topics = sheet.data ?? [];
  const rows = topics.flatMap((t) => t.rows);
  const onPaper = rows.filter((r) => printable(r, approvedOnly)).length;

  return (
    <div className="print-sheet flex flex-col gap-[18px]">
      <div className="no-print">
        <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Notes", to: `/s/${slug}/notes?course=${course.code}` }, { label: `${course.code} cheat sheet` }]} />
      </div>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-[13px]" style={{ color: course.color }}>
            {course.code} · {course.name}
          </p>
          <h1 className="mt-1 text-[28px] font-semibold tracking-tight">Cheat sheet</h1>
          <p className="no-print mt-1 text-sm text-zinc-400">
            {topics.length} topic{topics.length === 1 ? "" : "s"} · {rows.length} row{rows.length === 1 ? "" : "s"} · {onPaper} would be printed
          </p>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <label className="flex cursor-pointer items-center gap-1.5 text-[13px] text-zinc-300 hover:text-white">
            <input type="checkbox" checked={approvedOnly} onChange={(e) => setApprovedOnly(e.target.checked)} className="accent-indigo-500" /> Only print approved rows
          </label>
          <button onClick={() => window.print()} disabled={onPaper === 0} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white disabled:opacity-40">
            Print
          </button>
        </div>
      </header>

      {topics.length === 0 ? (
        <p className="rounded-xl border border-dashed border-zinc-800 bg-[#10151c] px-5 py-[18px] text-sm text-zinc-400">
          No cheat-sheet rows for {course.code} yet. They come with the notes: in Claude Desktop, + → StudyBuddy → Make notes for new lectures.
        </p>
      ) : (
        <>
          <p className="no-print text-[13px] text-zinc-400">
            <span className="text-emerald-300">✓</span> means checked: the row matches the page named next to it, and for logic StudyBuddy’s own truth table agrees.
            Rows that aren’t checked yet, or failed, are never printed.
          </p>
          {topics.map((t) => (
            <section key={t.topic_id} className={`flex flex-col gap-3 ${t.rows.some((r) => printable(r, approvedOnly)) ? "" : "no-print"}`}>
              <h2 className="text-lg font-semibold">
                <Link to={`/s/${slug}/notes/${t.topic_id}?view=cheat`} className="hover:underline">
                  {t.title}
                </Link>
              </h2>
              <CheatSheetTable rows={t.rows} slug={slug!} approvedOnly={approvedOnly} />
            </section>
          ))}
        </>
      )}
    </div>
  );
}
