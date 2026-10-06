import { Link, NavLink, Outlet, ScrollRestoration, useMatch } from "react-router";

import { InboxButton } from "../inbox/InboxButton";
import { UploadProvider, useUpload } from "../upload/UploadProvider";
import { ConfirmProvider } from "./Confirm";
import { SemesterSwitcher } from "./SemesterSwitcher";
import { ToastProvider } from "./Toast";

export function Layout() {
  return (
    <ToastProvider>
      <ConfirmProvider>
        <UploadProvider>
          <div className="min-h-screen">
            <Header />
            <Main />
          </div>
          <ScrollRestoration />
        </UploadProvider>
      </ConfirmProvider>
    </ToastProvider>
  );
}

function Main() {
  // The workspace uses the full width for its side-by-side panes.
  const wide = useMatch("/s/:slug/w/*");
  return (
    <main className={wide ? "px-4 py-4" : "mx-auto max-w-5xl px-4 py-8"}>
      <Outlet />
    </main>
  );
}

function Header() {
  const slug = useMatch("/s/:slug/*")?.params.slug;
  const { enabled, pickFiles } = useUpload();
  const navClass = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-1 text-sm ${
      isActive
        ? "bg-zinc-100 font-medium text-zinc-900 dark:bg-zinc-800 dark:text-white"
        : "text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white"
    }`;

  return (
    <header className="relative z-20 border-b border-zinc-200 bg-white/80 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/80">
      {/* Phone: logo + semester on top, nav below. Wider: one row. */}
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <Link to="/" className="order-1 flex shrink-0 items-center gap-2 font-semibold tracking-tight">
          <span aria-hidden>📚</span> StudyBuddy
        </Link>
        {slug && (
          <nav className="relative order-3 flex w-full items-center gap-1 sm:order-2 sm:w-auto">
            <NavLink to={`/s/${slug}`} end className={navClass}>
              Dashboard
            </NavLink>
            <NavLink to={`/s/${slug}/library`} className={navClass}>
              Library
            </NavLink>
            <NavLink to={`/s/${slug}/tests`} className={navClass}>
              Tests
            </NavLink>
            <NavLink to={`/s/${slug}/practice`} className={navClass}>
              Practice
            </NavLink>
            <div className="ml-auto flex items-center gap-1 sm:ml-2">
              <InboxButton slug={slug} />
              {enabled && (
                <button
                  onClick={pickFiles}
                  className="rounded-md bg-zinc-900 px-2.5 py-1 text-sm font-medium text-white dark:bg-white dark:text-zinc-900"
                >
                  Upload
                </button>
              )}
            </div>
          </nav>
        )}
        <div className="order-2 ml-auto min-w-0 sm:order-3">
          <SemesterSwitcher />
        </div>
      </div>
    </header>
  );
}
