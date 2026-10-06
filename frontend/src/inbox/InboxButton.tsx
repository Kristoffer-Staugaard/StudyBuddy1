// The Inbox: course PDFs and zips that showed up in Downloads and aren't in the library yet.
// The backend looks at the folder whenever this asks: when you come back to the tab (you've
// probably just downloaded something) and once a minute, which also keeps the tab title's count
// current. "Add" runs the file through the normal upload review.

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { api, type Course, type InboxItem } from "../api";
import { useToast } from "../components/Toast";
import { formatSize } from "../labels";
import { useUpload } from "../upload/UploadProvider";

export function InboxButton({ slug, variant = "bar" }: { slug: string; variant?: "bar" | "sidebar" }) {
  const { data: inbox } = useQuery({
    queryKey: ["inbox", slug],
    queryFn: () => api.inbox(slug),
    refetchOnWindowFocus: true,
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const { data: sem } = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug) });
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (!wrapper.current?.contains(ev.target as Node)) setOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!inbox || inbox.folder === null) return null;

  const sidebar = variant === "sidebar";
  return (
    // In the sidebar the panel opens beside it; on phones (the drawer) over the page instead.
    <div ref={wrapper} className="sm:relative">
      <button
        onClick={() => setOpen(!open)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={
          sidebar
            ? `flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm ${open ? "bg-[#1a2230] text-white" : "text-zinc-400 hover:text-white"}`
            : "flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
        }
      >
        {sidebar && (
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 13l3-8h10l3 8v6H4z" />
            <path d="M4 13h5l1 2h4l1-2h5" />
          </svg>
        )}
        <span className={sidebar ? "flex-1 text-left" : ""}>Inbox</span>
        {count > 0 && (
          <span className="rounded-full bg-sky-600 px-1.5 text-xs leading-5 font-semibold text-white tabular-nums">
            {count}
          </span>
        )}
        {inbox.error && <span aria-label="Problem reading the folder" className="size-2 rounded-full bg-amber-500" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Inbox"
          className={`${
            sidebar
              ? "fixed top-16 right-3 left-3 sm:absolute sm:top-0 sm:right-auto sm:left-full sm:ml-3 sm:w-96"
              : "absolute top-full right-0 mt-2 w-[min(24rem,calc(100vw-2rem))] sm:right-auto sm:left-0"
          } z-50 overflow-hidden rounded-xl border border-zinc-200 bg-white text-sm shadow-xl dark:border-zinc-700 dark:bg-zinc-900`}
        >
          <header className="border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
            <h2 className="font-semibold">Inbox</h2>
            <p className="text-xs text-zinc-500">New course PDFs and zips in {inbox.folder}</p>
          </header>

          <div className="max-h-[70vh] overflow-y-auto">
            {inbox.error ? (
              <p className="px-4 py-4 text-amber-700 dark:text-amber-400">{inbox.error}</p>
            ) : courseItems.length === 0 ? (
              <p className="px-4 py-6 text-center text-zinc-500">
                Nothing new. Course files you download show up here.
              </p>
            ) : (
              <ItemList slug={slug} items={courseItems} courses={sem?.courses ?? []} onAdded={() => setOpen(false)} />
            )}

            {otherItems.length > 0 && (
              <details className="border-t border-zinc-200 dark:border-zinc-800">
                <summary className="cursor-pointer px-4 py-2.5 text-xs text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
                  Other downloads ({otherItems.length}) · no course recognised
                </summary>
                <ItemList slug={slug} items={otherItems} courses={[]} onAdded={() => setOpen(false)} />
              </details>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ItemList(props: { slug: string; items: InboxItem[]; courses: Course[]; onAdded: () => void }) {
  const { slug, items, courses, onAdded } = props;
  const { addFiles } = useUpload();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [fetching, setFetching] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  const add = async (item: InboxItem) => {
    setFetching(item.id);
    setError(null);
    try {
      const file = await api.inboxFile(item);
      onAdded();
      addFiles([file]);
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
    <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
      {items.map((item) => {
        const itemCourses = item.course_ids.map((id) => courses.find((c) => c.id === id)).filter((c) => c !== undefined);
        return (
          <li key={item.id} className="px-4 py-3">
            <div className="flex items-baseline gap-2">
              {itemCourses.map((c) => (
                <span key={c.id} className="shrink-0 font-mono text-xs font-semibold" style={{ color: c.color }}>
                  {c.code}
                </span>
              ))}
              <span className="min-w-0 flex-1 truncate font-medium" title={item.name}>
                {item.name}
              </span>
              <span className="shrink-0 text-xs text-zinc-500">{timeAgo(item.modified_at)}</span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-500">{describe(item)}</p>
            {item.error && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{item.error}</p>}
            {error?.id === item.id && <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{error.message}</p>}
            <div className="mt-2 flex gap-2">
              {!item.error && (
                <button
                  onClick={() => add(item)}
                  disabled={fetching !== null}
                  className="rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40 dark:bg-white dark:text-zinc-900"
                >
                  {fetching === item.id ? "Opening…" : "Add…"}
                </button>
              )}
              <button
                onClick={() => dismiss.mutate(item)}
                disabled={dismiss.isPending}
                className="rounded-md px-2.5 py-1 text-xs text-zinc-600 hover:bg-zinc-100 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                Dismiss
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** "2 new PDFs: Sheet 5.pdf, Sheet 6.pdf · 9 already added or skipped" */
function describe(item: InboxItem): string {
  if (item.kind === "pdf") return `PDF · ${formatSize(item.size_bytes)}`;
  const n = item.new.length;
  const names = item.new.map((p) => p.name);
  const shown = names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
  const parts = [n ? `${n} new PDF${n === 1 ? "" : "s"}: ${shown}` : "Zip"];
  if (item.known) parts.push(`${item.known} already added or skipped`);
  return parts.join(" · ");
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
