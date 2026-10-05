export function Loading() {
  return <p className="text-sm text-zinc-500">Loading…</p>;
}

export function ErrorState({ error }: { error: Error }) {
  return (
    <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
      {error.message}
    </div>
  );
}
