// The app's navigation: the pages, your courses (how far behind, past weeks done) and upload.
// A sidebar on wide screens, the same thing in a drawer on phones, and a slim rail while you
// work on an exercise (so the sheet and your answer get the room).

import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, NavLink, useMatch } from "react-router";

import { api, type Course, type CourseProgress } from "../api";
import { ClaudeIcon } from "../ask/ClaudeIcon";
import { useClaude } from "../ask/ClaudeProvider";
import { InboxSection } from "../inbox/InboxSection";
import { progressQuery } from "../progress/sheetLogic";
import { useUpload } from "../upload/UploadProvider";
import { BackupStatusLine } from "./BackupStatusLine";
import { shortCourseName } from "./Breadcrumbs";
import { SearchButtonIcon, SearchField, useSearch } from "./Search";
import { SemesterSwitcher } from "./SemesterSwitcher";

const icon = (d: ReactNode, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {d}
  </svg>
);
const ICONS = {
  overview: <><path d="M3 11l9-7 9 7" /><path d="M5 10v10h14V10" /></>,
  tests: <><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 12l3 3 5-6" /></>,
  practice: <path d="M4 20l4-1 11-11-3-3L5 16z" />,
  notes: <><path d="M6 3h9l4 4v14H6z" /><path d="M15 3v4h4" /><path d="M9 12h7" /><path d="M9 16h5" /></>,
  work: <><path d="M12 3v3M12 18v3M3 12h3M18 12h3" /><circle cx="12" cy="12" r="5" /><path d="M10 12l1.5 1.5L14.5 10" /></>,
  scratch: <><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M8 14c1.5-3 3-3 4 0s2.5 3 4 0" /></>,
  library: <><path d="M5 4h4v16H5z" /><path d="M11 4h4v16h-4z" /><path d="M17 5l3 1-3 14-3-1z" /></>,
};

const PAGES = [
  { label: "Overview", path: "", icon: ICONS.overview, end: true },
  { label: "Tests", path: "/tests", icon: ICONS.tests, end: false },
  { label: "Practice", path: "/practice", icon: ICONS.practice, end: false },
  { label: "Notes", path: "/notes", icon: ICONS.notes, end: false },
  { label: "Scratch", path: "/scratch", icon: ICONS.scratch, end: false },
  { label: "Library", path: "/library", icon: ICONS.library, end: false },
  { label: "Claude's work", path: "/claude-work", icon: ICONS.work, end: false },
];

function useCourses(slug: string) {
  const sem = useQuery({ queryKey: ["semester", slug], queryFn: () => api.semester(slug) });
  const progress = useQuery(progressQuery(slug));
  const courses = sem.data?.courses ?? [];
  return courses.map((c) => ({ course: c, progress: progress.data?.courses.find((p) => p.course_id === c.id) }));
}

export function Sidebar({ slug }: { slug: string }) {
  const { enabled, pickFiles } = useUpload();
  const courses = useCourses(slug);
  return (
    <div className="flex h-full flex-col gap-5 px-3 py-4">
      <div className="flex items-center justify-between gap-2 px-2">
        <Link to="/" className="font-semibold tracking-tight hover:text-sky-200">
          StudyBuddy
        </Link>
        <SemesterSwitcher compact />
      </div>

      <div className="-mb-2 px-0.5">
        <SearchField />
      </div>

      <nav aria-label="Main" className="flex flex-col gap-0.5">
        {PAGES.map((p) => (
          <NavLink
            key={p.label}
            to={`/s/${slug}${p.path}`}
            end={p.end}
            className={({ isActive }) =>
              `flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm ${isActive ? "bg-[#1a2230] font-medium text-white" : "text-zinc-400 hover:text-white"}`
            }
          >
            {icon(p.icon)}
            {p.label}
          </NavLink>
        ))}
        <InboxSection slug={slug} />
      </nav>

      <div className="flex flex-col gap-0.5">
        <p className="mb-1 px-2.5 text-xs font-semibold tracking-wider text-zinc-500 uppercase">Courses</p>
        {courses.map(({ course, progress }) => (
          <CourseLink key={course.id} slug={slug} course={course} progress={progress} />
        ))}
      </div>

      <div className="mt-auto flex flex-col gap-2.5 px-1.5">
        <ClaudeButton />
        {enabled && (
          <button onClick={pickFiles} className="rounded-lg bg-zinc-100 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-white">
            Upload material
          </button>
        )}
        <BackupStatusLine compact />
      </div>
    </div>
  );
}

function CourseLink({ slug, course, progress: p }: { slug: string; course: Course; progress?: CourseProgress }) {
  const pct = p && p.expected_effort > 0 ? Math.round((100 * p.done_effort) / p.expected_effort) : null;
  const status =
    !p || p.state === "no_sheets" ? null
    : p.state === "behind" ? { text: p.tests_overdue > 0 && p.behind_effort === 0 ? "behind" : p.weeks_behind !== null ? `${p.weeks_behind} wk` : "behind", tone: "text-rose-400" }
    : p.state === "ahead" ? { text: "ahead", tone: "text-sky-400" }
    : { text: "on track", tone: "text-emerald-400" };
  return (
    <NavLink
      to={`/s/${slug}/c/${course.code}`}
      title={pct !== null ? `${course.name} · past weeks ${pct}% done` : course.name}
      className={({ isActive }) => `flex flex-col gap-1.5 rounded-lg px-2.5 py-2 ${isActive ? "bg-[#1a2230]" : "hover:bg-zinc-900"}`}
    >
      <span className="flex items-center gap-2.5 text-sm">
        <span className="min-w-0 flex-1 truncate">
          <span className="font-mono text-[13px]">{course.code}</span> <span className="text-zinc-400">{shortCourseName(course.name)}</span>
        </span>
        {status && <span className={`shrink-0 text-xs ${status.tone}`}>{status.text}</span>}
      </span>
      {pct !== null && (
        <span className="h-[3px] overflow-hidden rounded-full bg-zinc-700/60">
          <span className="block h-full rounded-full" style={{ width: `${pct}%`, background: course.color }} />
        </span>
      )}
    </NavLink>
  );
}

function ClaudeButton() {
  const { open, setOpen } = useClaude();
  return (
    <button
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium ${open ? "border-sky-700 bg-sky-950/50 text-sky-200" : "border-zinc-700 text-zinc-200 hover:border-zinc-500"}`}
    >
      <ClaudeIcon /> {open ? "Close Claude" : "Chat with Claude"}
    </button>
  );
}

/** The sidebar folded into a rail of icons and course codes, for the exercise view. */
export function Rail({ slug }: { slug: string }) {
  const courses = useCourses(slug);
  const claude = useClaude();
  const search = useSearch();
  const courseCode = useMatch("/s/:slug/c/:code")?.params.code;
  const cell = (active: boolean) =>
    `flex size-10 items-center justify-center rounded-lg ${active ? "bg-[#1a2230] text-white" : "text-zinc-400 hover:bg-zinc-900 hover:text-white"}`;
  return (
    <nav aria-label="Main" className="flex h-full flex-col items-center gap-1.5 py-3.5">
      <button onClick={search.open} aria-label="Search (⌘K)" title="Search (⌘K)" className={cell(false)}>
        <SearchButtonIcon size={18} />
      </button>
      {PAGES.map((p) => (
        <NavLink key={p.label} to={`/s/${slug}${p.path}`} end={p.end} aria-label={p.label} title={p.label} className={({ isActive }) => cell(isActive)}>
          {icon(p.icon, 18)}
        </NavLink>
      ))}
      <span className="my-1.5 h-px w-7 bg-zinc-700" />
      {courses.map(({ course }) => (
        <Link
          key={course.id}
          to={`/s/${slug}/c/${course.code}`}
          aria-label={`${course.code} ${course.name}`}
          title={course.name}
          className={`${cell(courseCode === course.code)} font-mono text-[11px]`}
          style={{ color: course.color }}
        >
          {course.code.replace(/^\D+/, "")}
        </Link>
      ))}
      <button
        onClick={() => claude.setOpen(!claude.open)}
        aria-label={claude.open ? "Close Claude" : "Chat with Claude"}
        aria-expanded={claude.open}
        title="Claude"
        className={`mt-auto ${cell(claude.open)}`}
      >
        <ClaudeIcon size={18} />
      </button>
    </nav>
  );
}
