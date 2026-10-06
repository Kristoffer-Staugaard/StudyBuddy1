// Tests: the official tests on itslearning, all in one place. Not practice: one that isn't done by
// its deadline puts its course behind. Each opens in the workspace, with its questions typed or
// pasted in, to work on them next to the question.

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router";

import { api } from "../api";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ErrorState, Loading } from "../components/States";
import { NewSheetDialog } from "../progress/NewSheetDialog";
import { progressQuery } from "../progress/sheetLogic";
import { TestList } from "../progress/TestList";

export function TestsPage() {
  const { slug } = useParams();
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug!) });
  const progress = useQuery(progressQuery(slug!));
  const [adding, setAdding] = useState(false);

  if (sem.isPending || progress.isPending) return <Loading />;
  const error = sem.error ?? progress.error;
  if (error) return <ErrorState error={error} />;

  const { tests, today } = progress.data!;
  const open = tests.filter((t) => t.status !== "done" && t.status !== "skipped");
  const finished = tests.filter((t) => t.status === "done" || t.status === "skipped").reverse(); // latest first

  return (
    <div className="space-y-6">
      <Breadcrumbs items={[{ label: "Overview", to: `/s/${slug}` }, { label: "Tests" }]} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tests</h1>
          <p className="text-sm text-zinc-500">
            Official tests on itslearning. One that isn't done by its deadline counts as behind for its course.
          </p>
        </div>
        <button onClick={() => setAdding(true)} className="rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-white dark:text-zinc-900">
          + New test
        </button>
      </header>

      {tests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-300 p-8 text-center text-sm text-zinc-500 dark:border-zinc-700">
          No tests yet. Add one when it's announced on itslearning, with its deadline, so it shows on the dashboard until it's done.
        </div>
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">To do</h2>
            {open.length === 0 ? (
              <p className="text-sm text-zinc-500">All done.</p>
            ) : (
              <TestList tests={open} courses={sem.data!.courses} slug={slug!} today={today} actions />
            )}
          </section>
          {finished.length > 0 && (
            <section className="space-y-2">
              <h2 className="text-sm font-medium tracking-wide text-zinc-500 uppercase">Done</h2>
              <TestList tests={finished} courses={sem.data!.courses} slug={slug!} today={today} actions />
            </section>
          )}
        </>
      )}

      {adding && <NewSheetDialog sem={sem.data!} kind="test" onClose={() => setAdding(false)} />}
    </div>
  );
}
