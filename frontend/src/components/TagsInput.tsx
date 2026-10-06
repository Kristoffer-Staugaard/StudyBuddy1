// Tags for a practice set, typed comma-separated ("induction, proofs"), with the tags you already
// use one click away. The backend tidies them (lower case, no "#", dashes for spaces).

import type { PracticeSet } from "../api";
import { inputClass } from "./Fields";

/** Every tag in use, most used first. */
export function knownTags(sets: PracticeSet[]): string[] {
  const counts = new Map<string, number>();
  for (const t of sets.flatMap((s) => s.tags)) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/** "induction, #Proofs ," → ["induction", "Proofs"] */
export function parseTags(text: string): string[] {
  return text
    .split(",")
    .map((t) => t.trim().replace(/^#+/, "").trim())
    .filter(Boolean);
}

export function TagsInput({ value, onChange, known }: { value: string; onChange: (text: string) => void; known: string[] }) {
  const current = new Set(parseTags(value).map((t) => t.toLowerCase().replace(/\s+/g, "-")));
  const suggestions = known.filter((t) => !current.has(t)).slice(0, 12);
  return (
    <div className="flex flex-col gap-1.5">
      <input aria-label="Tags" className={inputClass} value={value} onChange={(e) => onChange(e.target.value)} placeholder="e.g. induction, proofs" />
      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-zinc-500">Add:</span>
          {suggestions.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onChange([...parseTags(value), t].join(", "))}
              className="rounded-full bg-[#1f2937] px-2 py-px text-zinc-300 hover:text-white"
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A set's tags as small pills. */
export function Tags({ tags }: { tags: string[] }) {
  return (
    <>
      {tags.map((t) => (
        <span key={t} className="rounded-full bg-[#1f2937] px-2 py-px text-xs text-zinc-300">
          #{t}
        </span>
      ))}
    </>
  );
}
