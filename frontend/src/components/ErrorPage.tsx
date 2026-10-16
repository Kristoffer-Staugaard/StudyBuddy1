// What you see when a page breaks or a link leads nowhere: a calm page with a way back, instead of
// React Router's developer screen. Shown inside the normal layout (sidebar, Claude panel), except
// when the layout itself broke.

import { useState, type ReactNode } from "react";
import { isRouteErrorResponse, Link, useLocation, useMatch, useRouteError } from "react-router";

/** After `make app-update`, a tab opened before it asks for code files that no longer exist. */
const isStaleBuild = (error: unknown) =>
  error instanceof Error && /dynamically imported module|Importing a module script failed|error loading dynamically imported/i.test(error.message);

export function ErrorPage() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return notFound ? <NotFound /> : <Broken error={error} />;
}

export function NotFound() {
  const { pathname } = useLocation();
  return (
    <Shell
      title="This page doesn't exist"
      text="The link may be old, or the page was moved or removed."
      detail={pathname}
      primary={<HomeLink />}
    />
  );
}

function Broken({ error }: { error: unknown }) {
  const stale = isStaleBuild(error);
  const details = error instanceof Error ? `${error.name}: ${error.message}\n\n${error.stack ?? ""}` : isRouteErrorResponse(error) ? `${error.status} ${error.statusText}\n${String(error.data ?? "")}` : String(error);
  return (
    <Shell
      title={stale ? "StudyBuddy was updated" : "Something went wrong"}
      text={stale ? "This window still has the old version. Reload to get the new one." : "This page ran into a problem. Reloading usually fixes it; your work is saved as you go."}
      detail={stale ? undefined : details}
      primary={
        <button onClick={() => window.location.reload()} className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-sm font-medium text-zinc-950 hover:bg-white">
          Reload
        </button>
      }
      secondary={<HomeLink secondary />}
    />
  );
}

function HomeLink({ secondary = false }: { secondary?: boolean }) {
  const slug = useMatch("/s/:slug/*")?.params.slug;
  return (
    <Link
      to={slug ? `/s/${slug}` : "/"}
      className={`press rounded-lg px-3.5 py-1.5 text-sm hover:no-underline ${
        secondary ? "border border-zinc-700 text-zinc-100 hover:border-zinc-500" : "bg-zinc-100 font-medium text-zinc-950 hover:bg-white"
      }`}
    >
      Back to the Overview
    </Link>
  );
}

function Shell({ title, text, detail, primary, secondary }: { title: string; text: string; detail?: string; primary: ReactNode; secondary?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto flex max-w-lg flex-col items-start gap-4 py-16">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className="text-zinc-600" aria-hidden="true">
        <path d="M5 4h4v16H5z" />
        <path d="M11 4h4v16h-4z" />
        <path d="M17 5l3 1-3 14-3-1z" />
      </svg>
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-sm text-zinc-400">{text}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {primary}
        {secondary}
      </div>
      {detail && (
        <div className="w-full">
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="text-xs text-zinc-500 hover:text-zinc-300">
            {open ? "Hide details" : "Details"}
          </button>
          {open && (
            <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-400">
              {detail}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

/** When the layout itself broke: the same page, centred on its own. */
export function RootErrorPage() {
  return (
    <div className="min-h-screen px-4">
      <ErrorPage />
    </div>
  );
}
