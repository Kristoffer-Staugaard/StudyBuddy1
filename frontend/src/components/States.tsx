import { useEffect, useState } from "react";

/** A soft placeholder while something loads: it fades in only if loading takes a moment, so fast
 * loads don't flash. */
export function Loading() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 150);
    return () => clearTimeout(t);
  }, []);
  return (
    <div role="status" aria-label="Loading" className={`flex flex-col gap-3 py-1 transition-opacity duration-300 ${shown ? "opacity-100" : "opacity-0"}`}>
      <span className="h-7 w-48 max-w-full animate-pulse rounded-lg bg-zinc-800/80" />
      <span className="h-4 w-80 max-w-full animate-pulse rounded bg-zinc-800/60" />
      <span className="h-28 w-full animate-pulse rounded-xl bg-zinc-900" />
    </div>
  );
}

export function ErrorState({ error }: { error: Error }) {
  return <div className="rounded-lg border border-rose-900 bg-rose-950 p-4 text-sm text-rose-200">{error.message}</div>;
}
