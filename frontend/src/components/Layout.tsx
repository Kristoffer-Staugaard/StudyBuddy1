import { useEffect, useRef, useState } from "react";
import { Link, Outlet, ScrollRestoration, useLocation, useMatch } from "react-router";

import { UploadProvider } from "../upload/UploadProvider";
import { ConfirmProvider } from "./Confirm";
import { Rail, Sidebar } from "./Sidebar";
import { ToastProvider } from "./Toast";

export function Layout() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <UploadProvider>
          <Shell />
          <ScrollRestoration />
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
    </div>
  );
}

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
      <button aria-label="Close menu" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/60" />
      <div className="absolute inset-y-0 left-0 w-[19rem] max-w-[85vw] overflow-y-auto border-r border-zinc-800 bg-[#0f131a]">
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
