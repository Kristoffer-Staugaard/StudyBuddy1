// Search everything (⌘K): pages, courses, exercises, notes, PDF pages and Claude chats in one box,
// opened from anywhere with ⌘K (Ctrl+K) or the search button. ↑↓ to move, Enter to open, Esc to
// close. The last row asks Claude instead.

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, Fragment, useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMatch, useNavigate } from "react-router";

import { api, type Course } from "../api";
import { useClaude } from "../ask/ClaudeProvider";

const SearchContext = createContext<{ open: () => void }>({ open: () => {} });
export const useSearch = () => useContext(SearchContext);

export function SearchProvider({ children }: { children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const slug = useMatch("/s/:slug/*")?.params.slug;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const value = useMemo(() => ({ open: () => setOpen(true) }), []);
  return (
    <SearchContext.Provider value={value}>
      {children}
      {isOpen && slug && <SearchBox slug={slug} onClose={() => setOpen(false)} />}
    </SearchContext.Provider>
  );
}

interface Item {
  id: string;
  title: ReactNode;
  meta?: ReactNode;
  snippet?: string;
  run: () => void;
}

/** "… **Gaussian** elimination …" -> text with the matched words highlighted. */
function Marked({ text }: { text: string }) {
  return (
    <>
      {text.split("**").map((part, i) =>
        i % 2 ? (
          <mark key={i} className="rounded bg-amber-500/30 px-0.5 text-amber-100">
            {part}
          </mark>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const STATUS_DOT: Record<string, string> = {
  done: "bg-emerald-400",
  in_progress: "bg-amber-400",
  not_started: "bg-zinc-600",
  skipped: "bg-zinc-700",
};

function SearchBox({ slug, onClose }: { slug: string; onClose: () => void }) {
  const navigate = useNavigate();
  const claude = useClaude();
  const [q, setQ] = useState("");
  const [course, setCourse] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug) });
  const query = useDebounced(q.trim(), 150);
  const found = useQuery({
    queryKey: ["find", slug, query, course],
    queryFn: () => api.find(slug, query, course ?? undefined),
    enabled: query.length >= 2,
    placeholderData: keepPreviousData,
  });
  const courses = sem.data?.courses ?? [];
  const go = (to: string) => {
    onClose();
    navigate(to);
  };

  const groups = useMemo(() => {
    const out: { title: string; items: Item[] }[] = [];
    const goTo = goToItems(slug, courses, go, () => {
      onClose();
      claude.setOpen(true);
    }).filter((g) => !q.trim() || g.match.includes(q.trim().toLowerCase()));
    if (goTo.length) out.push({ title: "Go to", items: q.trim() ? goTo.slice(0, 4) : goTo });
    const data = query.length >= 2 && q.trim().length >= 2 ? found.data : undefined;
    if (data?.exercises.length) {
      out.push({
        title: "Exercises",
        items: data.exercises.map((e) => ({
          id: `e${e.sheet_id}-${e.exercise_id}`,
          title: (
            <span className="flex items-center gap-2">
              <span className={`size-1.5 shrink-0 rounded-full ${STATUS_DOT[e.status] ?? "bg-zinc-600"}`} />
              {e.exercise_id ? (
                <>
                  <span className="font-mono">{e.label}</span>
                  <span className="truncate text-zinc-400">{e.sheet_title}</span>
                </>
              ) : (
                <span className="truncate">{e.sheet_title}</span>
              )}
            </span>
          ),
          meta: e.course_code ?? (e.sheet_kind === "practice" ? "Practice" : ""),
          snippet: e.snippet,
          run: () => go(`/s/${slug}/w/${e.sheet_id}${e.exercise_id ? `?e=${e.exercise_id}` : ""}`),
        })),
      });
    }
    if (data?.notes.length) {
      out.push({
        title: "Notes",
        items: data.notes.map((n) => ({
          id: `n${n.block_id}`,
          title: (
            <span className="truncate">
              {n.heading} <span className="text-zinc-500">· {n.topic_title}</span>
            </span>
          ),
          meta: `${n.course_code}${n.kind === "cheat" ? " · cheat sheet" : ""}`,
          snippet: n.snippet,
          run: () => go(`/s/${slug}/notes/${n.topic_id}${n.kind === "cheat" ? "?view=cheat" : ""}#block-${n.block_id}`),
        })),
      });
    }
    if (data?.pages.length) {
      out.push({
        title: "In your course PDFs",
        items: data.pages.map((p) => ({
          id: `p${p.material_id}-${p.page}`,
          title: (
            <span className="truncate">
              {p.title} <span className="text-zinc-500">· p. {p.page}</span>
            </span>
          ),
          meta: p.course_code,
          snippet: p.snippet,
          run: () => go(`/s/${slug}/m/${p.material_id}#page=${p.page}`),
        })),
      });
    }
    if (data?.chats.length) {
      out.push({
        title: "Claude chats",
        items: data.chats.map((c) => ({
          id: `c${c.id}`,
          title: <span className="truncate">{c.title}</span>,
          meta: new Date(c.updated_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
          snippet: c.snippet,
          run: () => {
            onClose();
            void claude.openChat(c.id);
          },
        })),
      });
    }
    if (q.trim()) {
      out.push({
        title: "Claude",
        items: [
          {
            id: "ask",
            title: (
              <span className="truncate">
                Ask Claude about “<span className="text-white">{q.trim()}</span>”
              </span>
            ),
            meta: claude.busy ? "busy" : "",
            run: () => {
              if (claude.busy) return;
              onClose();
              claude.send(q.trim());
            },
          },
        ],
      });
    }
    return out;
  }, [q, query, found.data, courses, slug, claude.busy]); // go, onClose and claude don't change while it's open

  const items = groups.flatMap((g) => g.items);
  const current = Math.min(active, Math.max(0, items.length - 1));
  useEffect(() => setActive(0), [q, course]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setActive((current + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      items[current]?.run();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  const searching = q.trim().length >= 2 && (found.isFetching || query !== q.trim());
  const nothing = q.trim().length >= 2 && !searching && !groups.some((g) => g.title !== "Go to" && g.title !== "Claude");
  let index = -1;

  return (
    <div className="animate-fade-in fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-[10vh]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKey}
        className="animate-pop-in flex max-h-[75vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-zinc-700 bg-zinc-900 shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-zinc-800 px-4">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="shrink-0 text-zinc-500" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search exercises, notes, your PDFs, chats…"
            aria-label="Search"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={items[current] ? `search-${items[current].id}` : undefined}
            className="min-w-0 flex-1 bg-transparent py-3.5 text-[15px] outline-none placeholder:text-zinc-500"
          />
          {searching && <span className="size-1.5 animate-pulse rounded-full bg-sky-400" aria-label="Searching" />}
          <kbd className="rounded border border-zinc-700 px-1.5 py-0.5 font-mono text-[11px] text-zinc-500">esc</kbd>
        </div>
        <div role="group" aria-label="Course" className="flex flex-wrap gap-1.5 border-b border-zinc-800 px-4 py-2">
          {[null, ...courses.map((c) => c.code)].map((code) => (
            <button
              key={code ?? "all"}
              aria-pressed={course === code}
              onClick={() => setCourse(code)}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${course === code ? "border-zinc-100 bg-zinc-100 text-zinc-950" : "border-zinc-700 text-zinc-300 hover:border-zinc-500"}`}
            >
              {code ?? "All courses"}
            </button>
          ))}
        </div>
        <div ref={list} id="search-results" role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {groups.map((g) => (
            <section key={g.title} className="mb-1.5">
              <h3 className="px-2.5 pt-1.5 pb-1 text-[11px] font-semibold tracking-[0.06em] text-zinc-500 uppercase">{g.title}</h3>
              {g.items.map((item) => {
                index++;
                const i = index;
                const on = i === current;
                return (
                  <div
                    key={item.id}
                    id={`search-${item.id}`}
                    role="option"
                    aria-selected={on}
                    data-index={i}
                    onMouseMove={() => active !== i && setActive(i)}
                    onClick={item.run}
                    className={`cursor-pointer rounded-lg px-2.5 py-2 ${on ? "bg-zinc-800" : ""}`}
                  >
                    <div className="flex items-center gap-3 text-sm">
                      <span className="min-w-0 flex-1 truncate">{item.title}</span>
                      {item.meta && <span className="shrink-0 text-xs text-zinc-500">{item.meta}</span>}
                      {on && <span className="shrink-0 text-xs text-zinc-500">↵</span>}
                    </div>
                    {item.snippet && (
                      <p className="mt-0.5 truncate text-xs text-zinc-400">
                        <Marked text={item.snippet} />
                      </p>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
          {nothing && <p className="px-2.5 py-3 text-sm text-zinc-400">Nothing in StudyBuddy matches “{q.trim()}”.</p>}
          {!q.trim() && <p className="px-2.5 pt-1 pb-2 text-xs text-zinc-500">Type to search exercises (e.g. “1.5.9”), notes, the text of your PDFs and Claude chats.</p>}
        </div>
      </div>
    </div>
  );
}

/** Pages and courses to jump to, matched by name. */
function goToItems(slug: string, courses: Course[], go: (to: string) => void, openClaude: () => void) {
  const page = (id: string, title: string, to: string, extra = "") => ({
    id: `go-${id}`,
    title: <span>{title}</span>,
    match: `${title} ${extra}`.toLowerCase(),
    run: () => go(to),
  });
  return [
    page("overview", "Overview", `/s/${slug}`, "home dashboard this week"),
    ...courses.map((c) => ({ ...page(c.code, `${c.code} ${c.name}`, `/s/${slug}/c/${c.code}`, "course"), meta: "Course" })),
    page("tests", "Tests", `/s/${slug}/tests`, "itslearning quiz"),
    page("practice", "Practice", `/s/${slug}/practice`, "practice sets"),
    page("notes", "Notes", `/s/${slug}/notes`, "topics"),
    page("cheat", "Cheat sheet", `/s/${slug}/notes/cheat-sheet`, "notes rules"),
    page("library", "Library", `/s/${slug}/library`, "pdf material lectures slides"),
    { id: "go-claude", title: <span>Chat with Claude</span>, match: "chat with claude ask tutor", run: openClaude },
  ];
}

export function SearchButtonIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.5-3.5" />
    </svg>
  );
}

/** The sidebar's search field look-alike: opens the search box. */
export function SearchField() {
  const { open } = useSearch();
  const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <button
      onClick={open}
      className="flex w-full items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900/60 px-2.5 py-1.5 text-left text-sm text-zinc-500 hover:border-zinc-600 hover:text-zinc-300"
    >
      <SearchButtonIcon size={15} />
      <span className="flex-1">Search</span>
      <kbd className="rounded border border-zinc-700 px-1.5 font-mono text-[11px]">{mac ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}
