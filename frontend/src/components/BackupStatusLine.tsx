// "Backed up today 09:21 · iCloud Drive/StudyBuddy Backups", at the bottom of the sidebar (compact:
// the folder only when you point at it).
// Amber when backups have stopped working, so it doesn't go unnoticed.

import { useQuery } from "@tanstack/react-query";

import { api } from "../api";

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short" });

export function BackupStatusLine({ compact = false }: { compact?: boolean }) {
  const { data: status } = useQuery({
    queryKey: ["backup-status"],
    queryFn: api.backupStatus,
    refetchInterval: 30 * 60_000, // backups are checked hourly; this only needs to notice
  });
  if (!status?.enabled) return null;

  const last = status.last_backup_at ? new Date(status.last_backup_at) : null; // local time
  const when = last ? `${isToday(last) ? "today" : day.format(last)} ${time.format(last)}` : null;
  const problem = status.stale || status.error;

  return (
    <p className={`text-xs ${problem ? "text-amber-700 dark:text-amber-400" : "text-zinc-500"}`} title={compact ? (status.folder ?? undefined) : undefined}>
      {when ? `Backed up ${when}` : "Not backed up yet"}
      {!compact && <> · {status.folder}</>}
      {status.error && <> · last attempt failed: {status.error}</>}
      {problem && (
        <>
          {" "}
          · run <code>make backup</code> to try now
        </>
      )}
    </p>
  );
}

function isToday(d: Date): boolean {
  return d.toDateString() === new Date().toDateString();
}
