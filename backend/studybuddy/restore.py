"""Restore a backup (see studybuddy.backups).

    make restore                       list the backups
    make restore BACKUP=2026-10-06     restore the newest one from that day (or give the file name)

Refuses while anything has the database open (the app, or the tutor in Claude Desktop): replacing
it under a running program can corrupt it. Nothing is deleted: your current database and photos
are moved to data/before-restore-<time>/ first. Course PDFs missing from data/files are copied
back from the backup's copy.
"""

import shutil
import subprocess
import sys
import zipfile
from datetime import datetime
from pathlib import Path

from studybuddy.backups import Backup, backup_root, list_backups
from studybuddy.config import settings

DB_FILES = ("studybuddy.db", "studybuddy.db-wal", "studybuddy.db-shm")


def find(choice: str) -> Backup | None:
    """The backup named `choice` (file name), or the newest whose name contains it (a date)."""
    return next((b for b in list_backups() if b.path.name == choice or choice in b.path.name), None)


def users_of_database() -> list[str]:
    """Programs that have the database open, as "name (pid)"."""
    files = [str(settings.data_dir / f) for f in DB_FILES if (settings.data_dir / f).exists()]
    if not files:
        return []
    out = subprocess.run(["lsof", "-F", "pc", *files], capture_output=True, text=True).stdout
    users, pid = [], ""
    for line in out.splitlines():
        if line.startswith("p"):
            pid = line[1:]
        elif line.startswith("c"):
            users.append(f"{line[1:]} ({pid})")
    return sorted(set(users))


def restore(backup: Backup) -> Path:
    """Put the backup in place; returns where the previous data was moved."""
    data = settings.data_dir
    aside = data / f"before-restore-{datetime.now():%Y-%m-%d-%H%M%S}"
    aside.mkdir(parents=True)
    for name in (*DB_FILES, "answers", "problems", "chat-photos"):
        if (data / name).exists():
            shutil.move(data / name, aside / name)
    with zipfile.ZipFile(backup.path) as z:
        for member in z.namelist():
            if member == "studybuddy.db" or member.startswith(("answers/", "problems/", "chat-photos/")):
                z.extract(member, data)
    mirror = backup_root() / "files" if backup_root() else None
    if mirror and mirror.is_dir():
        for f in mirror.rglob("*"):
            target = data / "files" / f.relative_to(mirror)
            if f.is_file() and not f.name.startswith(".") and not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(f, target)
    return aside


def main(argv: list[str]) -> int:
    backups = list_backups()
    if not argv:
        if not backups:
            print(f"No backups yet in {backup_root()}.")
            return 0
        print(f"Backups in {backup_root()} (newest first):")
        for b in backups:
            note = f"  ({b.reason})" if b.reason else ""
            print(f"  {b.made_at:%a %d %b %Y %H:%M}   {b.path.name}{note}")
        print("\nRestore one with:  make restore BACKUP=<date or file name>")
        return 0

    backup = find(argv[0])
    if backup is None:
        print(f"No backup matching “{argv[0]}”. Run `make restore` to list them.")
        return 1
    users = users_of_database()
    if users:
        print("The database is in use by: " + ", ".join(users))
        print("Stop the app (Ctrl+C where `make dev` runs) and quit Claude Desktop, then try again.")
        return 1
    aside = restore(backup)
    print(f"Restored {backup.path.name} (from {backup.made_at:%a %d %b %Y %H:%M}).")
    print(f"Your data from before the restore is in {aside.relative_to(Path.cwd()) if aside.is_relative_to(Path.cwd()) else aside}.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
