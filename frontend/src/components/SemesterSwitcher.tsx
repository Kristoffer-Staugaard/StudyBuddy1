import { useQuery } from "@tanstack/react-query";
import { useMatch, useNavigate } from "react-router";

import { api } from "../api";

export function SemesterSwitcher() {
  const match = useMatch("/s/:slug/*");
  const navigate = useNavigate();
  const { data: semesters } = useQuery({ queryKey: ["semesters"], queryFn: api.semesters });

  if (!semesters || semesters.length === 0) return null;
  const selected = match?.params.slug ?? semesters.find((s) => s.is_current)?.slug;
  // Stay on the same page (dashboard/library) when switching; a material page has no equivalent.
  const section = match?.params["*"]?.startsWith("library") ? "/library" : "";

  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="hidden text-zinc-500 sm:inline dark:text-zinc-400">Semester</span>
      <select
        value={selected}
        onChange={(e) => navigate(`/s/${e.target.value}${section}`)}
        className="min-w-0 rounded-md border border-zinc-300 bg-white px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900"
      >
        {semesters.map((s) => (
          <option key={s.slug} value={s.slug}>
            {s.name}
            {s.is_current ? " (current)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}
