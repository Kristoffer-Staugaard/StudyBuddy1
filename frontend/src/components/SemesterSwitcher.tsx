import { useQuery } from "@tanstack/react-query";
import { useMatch, useNavigate } from "react-router";

import { api } from "../api";

export function SemesterSwitcher({ compact = false }: { compact?: boolean }) {
  const match = useMatch("/s/:slug/*");
  const navigate = useNavigate();
  const { data: semesters } = useQuery({ queryKey: ["semesters"], queryFn: api.semesters });

  if (!semesters || semesters.length === 0) return null;
  const selected = match?.params.slug ?? semesters.find((s) => s.is_current)?.slug;
  // Stay on the same page (dashboard/library) when switching; a material page has no equivalent.
  const section = match?.params["*"]?.startsWith("library") ? "/library" : "";

  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className={compact ? "sr-only" : "hidden text-zinc-500 sm:inline dark:text-zinc-400"}>Semester</span>
      <select
        value={selected}
        onChange={(e) => navigate(`/s/${e.target.value}${section}`)}
        className={`min-w-0 rounded-md border border-zinc-300 bg-white hover:border-zinc-500 dark:border-zinc-700 dark:bg-zinc-900 ${compact ? "max-w-32 px-1.5 py-0.5 text-xs text-zinc-300" : "px-2 py-1"}`}
      >
        {semesters.map((s) => (
          <option key={s.slug} value={s.slug}>
            {s.name}
            {s.is_current && !compact ? " (current)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
