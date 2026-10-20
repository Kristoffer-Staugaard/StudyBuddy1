// The Inbox: course PDFs and zips that showed up in Downloads and aren't in the library yet,
// folded open under its sidebar item.
// The backend looks at the folder whenever this asks: when you come back to the tab (you've
// probably just downloaded something), when you go to another page or fold the Inbox open, and
// once a minute, which also keeps the tab title's count current. "Add" runs the file through the normal upload review.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";

import { api, type Course, type InboxItem } from "../api";
import { useToast } from "../components/Toast";
import { useUpload } from "../upload/UploadProvider";

/** The sidebar's Inbox: a menu item with the count that folds open underneath to list the downloads. */
export function InboxSection({ slug }: { slug: string }) {
  const { data: inbox, refetch } = useQuery({
    queryKey: ["inbox", slug],
    queryFn: () => api.inbox(slug),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const { data: sem } = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug) });
  const [open, setOpen] = useState(false);

  // Look again on every page change: other pages (Claude's work) scan the folder themselves, and
  // the sidebar shouldn't lag a minute behind them. The first render already fetches.
  const { pathname } = useLocation();
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    void refetch();
  }, [pathname, refetch]);

  const courseItems = inbox?.items.filter((i) => i.course_ids.length > 0) ?? [];
  const otherItems = inbox?.items.filter((i) => i.course_ids.length === 0) ?? [];
  const count = courseItems.length;

  // "(2) StudyBuddy" in the tab bar, so new downloads are noticed from other tabs too.
  useEffect(() => {
    document.title = count ? `(${count}) StudyBuddy` : "StudyBuddy";
    return () => {
      document.title = "StudyBuddy";
    };
  }, [count]);

  if (!inbox || inbox.folder === null) return null;

  return (
    <div>
      <button
        onClick={() => {
          if (!open) void refetch();
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-controls="inbox-list"
        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm ${open ? "text-white" : "text-zinc-400 hover:text-white"}`}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 13l3-8h10l3 8v6H4z" />
          <path d="M4 13h5l1 2h4l1-2h5" />
        </svg>
        <span className="flex-1 text-left">Inbox</span>
        {count > 0 && <span className="rounded-full bg-sky-600 px-1.5 text-xs leading-5 font-semibold text-white tabular-nums">{count}</span>}
        {inbox.error && <span aria-label="Problem reading the folder" className="size-2 rounded-full bg-amber-500" />}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div id="inbox-list" className="mx-1 mt-0.5 mb-1.5 flex flex-col rounded-lg bg-zinc-900/70 p-1 text-sm">
          {inbox.error ? (
            <p className="px-2 py-1.5 text-xs text-amber-400">{inbox.error}</p>
          ) : courseItems.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-zinc-500">Nothing new</p>
          ) : (
            <>
              <ItemList slug={slug} items={courseItems} courses={sem?.courses ?? []} />
              <Link
                to={`/s/${slug}/claude-work`}
                className="mx-1 mt-1 mb-0.5 rounded-md border border-zinc-700 px-2 py-1 text-center text-xs text-zinc-300 hover:border-zinc-500 hover:text-white hover:no-underline"
              >
                Let Claude import these
              </Link>
            </>
          )}
          {otherItems.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer list-none rounded-md px-2 py-1 text-xs text-zinc-500 hover:text-white">
                {otherItems.length} other download{otherItems.length === 1 ? "" : "s"}
                <span className="ml-1 inline-block transition-transform group-open:rotate-90">›</span>
              </summary>
              <ItemList slug={slug} items={otherItems} courses={[]} />
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** "Exercise_Set_4.pdf" → "Exercise Set 4" */
const tidyName = (name: string) => name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim();

const iconButton = "flex size-6 shrink-0 items-center justify-center rounded-md disabled:opacity-40";

function ItemList(props: { slug: string; items: InboxItem[]; courses: Course[] }) {
  const { slug, items, courses } = props;
  const { addFiles } = useUpload();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [fetching, setFetching] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  const add = async (item: InboxItem) => {
    setFetching(item.id);
    setError(null);
    try {
      addFiles([await api.inboxFile(item)]); // opens the upload review
    } catch (e) {
      setError({ id: item.id, message: (e as Error).message });
      void queryClient.invalidateQueries({ queryKey: ["inbox", slug] }); // it may be gone
    } finally {
      setFetching(null);
    }
  };

  const dismiss = useMutation({
    mutationFn: (item: InboxItem) =>
      api.ignoreInInbox(
        item.new.length
          ? item.new.map((p) => ({ sha256: p.sha256, filename: p.name }))
          : [{ sha256: item.sha256, filename: item.name }], // unreadable: remember the file itself
      ),
    onSuccess: (_, item) => {
      toast(`Dismissed ${item.name}`);
      return queryClient.invalidateQueries({ queryKey: ["inbox", slug] });
    },
  });

  return (
    <ul className="flex max-h-72 flex-col overflow-y-auto overscroll-contain">
      {items.map((item) => {
        const course = courses.find((c) => c.id === item.course_ids[0]);
        const note = item.error ?? (error?.id === item.id ? error.message : item.kind === "zip" ? zipNote(item) : null);
        return (
          <li key={item.id} className="flex items-center gap-1 rounded-md py-1 pr-1 pl-2 hover:bg-zinc-800/60" title={`${item.name} · ${timeAgo(item.modified_at)}`}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-baseline gap-1.5">
                {course && (
                  <span className="shrink-0 font-mono text-xs" style={{ color: course.color }}>
                    {course.code}
                  </span>
                )}
                <span className="truncate text-zinc-200">{tidyName(item.name)}</span>
              </span>
              {note && <span className={`truncate text-xs ${item.error || error?.id === item.id ? "text-amber-400" : "text-zinc-500"}`}>{note}</span>}
            </span>
            {!item.error && (
              <button
                onClick={() => void add(item)}
                disabled={fetching !== null}
                aria-label={`Add ${item.name}`}
                title="Add to the Library"
                className={`${iconButton} bg-zinc-100 text-zinc-950 hover:bg-white`}
              >
                {fetching === item.id ? (
                  <span className="size-2 animate-pulse rounded-full bg-zinc-950" />
                ) : (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                )}
              </button>
            )}
            <button
              onClick={() => dismiss.mutate(item)}
              disabled={dismiss.isPending}
              aria-label={`Dismiss ${item.name}`}
              title="Dismiss: don't suggest it again"
              className={`${iconButton} text-zinc-500 hover:bg-zinc-700 hover:text-white`}
            >
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** "zip · 2 new PDFs" */
function zipNote(item: InboxItem): string {
  const n = item.new.length;
  return n ? `zip · ${n} new PDF${n === 1 ? "" : "s"}` : "zip";
}

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}
