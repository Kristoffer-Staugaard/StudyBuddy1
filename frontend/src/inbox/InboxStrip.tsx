// The Library's reminder of course downloads not added yet (the same list as the sidebar's Inbox):
// add them all through the upload review, or dismiss them so they don't count as new again.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../api";
import { useConfirm } from "../components/Confirm";
import { useUpload } from "../upload/UploadProvider";

export function InboxStrip({ slug }: { slug: string }) {
  const { data: inbox } = useQuery({ queryKey: ["inbox", slug], queryFn: () => api.inbox(slug) });
  const { addFiles } = useUpload();
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = (inbox?.items ?? []).filter((i) => i.course_ids.length > 0 && !i.error);
  if (items.length === 0) return null;
  const names = items.map((i) => i.name).join(", ");

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
      void queryClient.invalidateQueries({ queryKey: ["inbox", slug] }); // some may be gone
    } finally {
      setBusy(false);
    }
  };
  const review = () => run(async () => addFiles(await Promise.all(items.map((i) => api.inboxFile(i)))));
  const dismiss = () =>
    run(async () => {
      const what = items.length === 1 ? items[0].name : `these ${items.length} downloads`;
      if (!(await confirm(`Dismiss ${what}? They stay in Downloads but won't show up as new again.`, { action: "Dismiss" }))) return;
      await api.ignoreInInbox(items.flatMap((i) => i.new.map((p) => ({ sha256: p.sha256, filename: p.name }))));
      await queryClient.invalidateQueries({ queryKey: ["inbox", slug] });
    });

  return (
    <section aria-label="Downloads not added yet" className="flex flex-wrap items-center gap-x-3.5 gap-y-2 rounded-xl border border-[#23406b] bg-[#13213a] px-4 py-3">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#93c5fd" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 13l3-8h10l3 8v6H4z" />
        <path d="M4 13h5l1 2h4l1-2h5" />
      </svg>
      <span className="min-w-0 flex-[1_1_260px] text-sm">
        {items.length === 1 ? "1 download" : `${items.length} downloads`} not added yet: <span className="text-zinc-300">{names}</span>
      </span>
      <button onClick={() => void review()} disabled={busy} className="rounded-[7px] bg-zinc-100 px-3 py-1 text-[13px] font-medium text-zinc-950 hover:bg-white disabled:opacity-50">
        Review and add
      </button>
      <button
        onClick={() => void dismiss()}
        disabled={busy}
        className="rounded-[7px] border border-zinc-700 px-2.5 py-[3px] text-[13px] text-zinc-400 hover:border-zinc-500 hover:text-white disabled:opacity-50"
      >
        Dismiss
      </button>
      {error && <p className="w-full text-[13px] text-rose-300">{error}</p>}
    </section>
  );
}
