// Where you are: "Overview › DS820 Discrete Methods › Exercise sheet 4". Every step but the
// last is a link back up; the last is the page you're on.

import { Fragment, type ReactNode } from "react";
import { Link } from "react-router";

export interface Crumb {
  label: ReactNode;
  to?: string; // left out for the page you're on
}

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {items.map((c, i) => (
          <Fragment key={i}>
            {i > 0 && (
              <li aria-hidden="true" className="text-zinc-600">
                ›
              </li>
            )}
            <li className="min-w-0" aria-current={c.to ? undefined : "page"}>
              {c.to ? (
                <Link to={c.to} className="text-zinc-400 hover:text-white">
                  {c.label}
                </Link>
              ) : (
                <span className="text-zinc-100">{c.label}</span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}

/** A course as a breadcrumb: its code in its colour, then a short name. */
export function CourseCrumb({ code, name, color }: { code: string; name: string; color: string }) {
  return (
    <>
      <span className="font-mono text-xs font-semibold" style={{ color }}>
        {code}
      </span>{" "}
      {shortCourseName(name)}
    </>
  );
}

/** "Discrete Methods for Data Science" → "Discrete Methods", "Introduction to Programming" →
 * "Programming": short enough for the sidebar and breadcrumbs. */
export function shortCourseName(name: string): string {
  return name.replace(/^introduction to\s+/i, "").replace(/\s+for\s+.+$/i, "").trim() || name;
}
