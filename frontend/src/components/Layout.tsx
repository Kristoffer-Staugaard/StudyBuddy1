import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from "react";
import { Link, Outlet, ScrollRestoration, useLocation, useMatch } from "react-router";

import { ClaudeIcon } from "../ask/ClaudeIcon";
import { ClaudeProvider, useClaude } from "../ask/ClaudeProvider";
import { SearchButtonIcon, SearchProvider, useSearch } from "./Search";
import { UploadProvider } from "../upload/UploadProvider";
import { ConfirmProvider } from "./Confirm";
import { ResizeHandle, useStoredNumber } from "./ResizeHandle";
import { Rail, Sidebar } from "./Sidebar";
import { Loading } from "./States";
import { ToastProvider } from "./Toast";

const ClaudePanel = lazy(() => import("../ask/ClaudePanel")); // brings the notes renderer

export function Layout() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <UploadProvider>
          <ClaudeProvider>
            <SearchProvider>
              <Shell />
              <ScrollRestoration />
            </SearchProvider>
          </ClaudeProvider>
        </UploadProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}

// Wide screens: the sidebar on the left (a slim rail while working on an exercise).
// Phones: a top bar whose menu button opens the same sidebar as a drawer.
// The exercise view fills the window exactly and the page itself never scrolls: the sheet and
// your answer each scroll on their own (otherwise scrolling one moved both).
function Shell() {
  const slug = useMatch("/s/:slug/*")?.params.slug;
  const workspace = !!useMatch("/s/:slug/w/*");
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMenuOpen(false), [pathname]); // a link in the drawer was followed
  const claude = useClaude();
  const search = useSearch();
  const [opened, setOpened] = useState(false); // the panel's code loads on the first open
  // Wide screens: Claude's column width, set by dragging its left edge.
  const [claudeWidth, setClaudeWidth] = useStoredNumber("studybuddy:claude-width", CLAUDE_WIDTH);
  const [resizing, setResizing] = useState(false); // no slide animation while dragging
  const dragClaude = (clientX: number) => setClaudeWidth(Math.round(clampClaude(window.innerWidth - clientX, window.innerWidth)));
  useEffect(() => {
    if (claude.open) setOpened(true);
  }, [claude.open]);

  return (
    <div className={workspace ? "flex h-dvh flex-col overflow-hidden lg:flex-row" : "min-h-screen lg:flex"}>
      <header className="sticky top-0 z-20 flex shrink-0 items-center gap-1 border-b border-zinc-800 bg-[#0f131a] px-1.5 py-1 lg:hidden print:hidden">
        {slug && (
          <button
            onClick={() => setMenuOpen(true)}
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex size-11 items-center justify-center rounded-lg text-zinc-100 hover:bg-zinc-800"
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
        )}
        <Link to="/" className="px-2 font-semibold tracking-tight">
          StudyBuddy
        </Link>
        {slug && (
          <button onClick={search.open} aria-label="Search (⌘K)" className="ml-auto flex size-11 items-center justify-center rounded-lg text-zinc-200 hover:bg-zinc-800">
            <SearchButtonIcon size={20} />
          </button>
        )}
        {slug && (
          <button
            onClick={() => claude.setOpen(!claude.open)}
            aria-expanded={claude.open}
            className="flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-zinc-200 hover:bg-zinc-800"
          >
            <ClaudeIcon /> Claude
          </button>
        )}
      </header>

      {slug && (
        <aside
          aria-label="Navigation"
          className={`sticky top-0 hidden h-screen shrink-0 overflow-y-auto border-r border-zinc-800 bg-[#0f131a] lg:block print:hidden ${workspace ? "w-[60px]" : "w-64"}`}
        >
          {workspace ? <Rail slug={slug} /> : <Sidebar slug={slug} />}
        </aside>
      )}
      {slug && menuOpen && <Drawer slug={slug} onClose={() => setMenuOpen(false)} />}

      <main className={workspace ? "flex min-h-0 min-w-0 flex-1 flex-col" : "min-w-0 flex-1"}>
        <div className={workspace ? "flex min-h-0 flex-1 flex-col px-4 pt-3 pb-3" : "mx-auto max-w-6xl px-4 py-6 lg:px-8 lg:py-7 print:max-w-none print:p-0"}>
          <Outlet />
        </div>
      </main>

      {/* Claude: a column beside the page on wide screens, the whole screen on phones. It slides
          in and out: on wide screens the column grows from nothing (the page makes room as it
          comes) while the panel inside keeps its width; on phones it slides across. Once opened it
          stays mounted, so closing can slide too; hidden (invisible) once it's out. */}
      {slug && (
        <aside
          aria-label="Claude"
          aria-hidden={!claude.open}
          style={{ "--claude-w": `${clampClaude(claudeWidth)}px` } as CSSProperties}
          className={`fixed inset-0 z-40 overflow-hidden lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:shrink-0 lg:translate-x-0 print:hidden ${
            resizing ? "" : "transition-[translate,width,visibility] duration-300 ease-[cubic-bezier(0.2,0,0,1)]"
          } ${claude.open ? "visible translate-x-0 lg:w-(--claude-w)" : "invisible translate-x-full lg:w-0"}`}
        >
          <div className="flex h-full w-full border-l border-zinc-800 lg:w-(--claude-w) lg:border-l-0">
            <ResizeHandle
              label="Resize the Claude panel"
              onMove={dragClaude}
              onStep={(d) => setClaudeWidth(clampClaude(clampClaude(claudeWidth) - d * 40, window.innerWidth))}
              onReset={() => setClaudeWidth(CLAUDE_WIDTH)}
              onDragging={setResizing}
            />
            <div className="h-full min-w-0 flex-1">
              {opened && (
                <Suspense fallback={<Loading />}>
                  <ClaudePanel />
                </Suspense>
              )}
            </div>
          </div>
        </aside>
      )}
    </div>
  );
}

const CLAUDE_WIDTH = 420;

/** Claude's column: 320–900px, and while dragging, leaving the page at least 700px. */
const clampClaude = (width: number, windowWidth = Infinity) => Math.max(320, Math.min(width, 900, windowWidth - 60 - 700));

function Drawer({ slug, onClose }: { slug: string; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <button aria-label="Close menu" tabIndex={-1} onClick={onClose} className="animate-fade-in absolute inset-0 bg-black/60 active:transform-none" />
      <div className="animate-slide-in-left absolute inset-y-0 left-0 w-[19rem] max-w-[85vw] overflow-y-auto border-r border-zinc-800 bg-[#0f131a]">
        <button
          ref={close}
          onClick={onClose}
          aria-label="Close menu"
          className="absolute top-2.5 right-2 flex size-11 items-center justify-center rounded-lg text-2xl text-zinc-400 hover:bg-zinc-800"
        >
          ×
        </button>
        <Sidebar slug={slug} />
      </div>
    </div>
  );
}
