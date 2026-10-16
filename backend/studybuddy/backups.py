"""Daily backups of what can't be downloaded again: the database (progress, notes, code, statuses)
and the answer photos, one zip a day. Plus one up-to-date copy of the course PDFs (they could be
downloaded from itslearning again, so they aren't kept per day).

Where (settings.backup_dir, iCloud Drive/StudyBuddy Backups by default):
    daily/studybuddy-2026-10-06-0914.zip                    one a day
    daily/studybuddy-2026-10-06-0920-before-migration.zip   before every database update
    files/<semester>/<course>/<week>/...pdf                 added to, never deleted from
When: when the app or the tutor starts and every hour while they run, if the newest backup is a
day old; and before every database migration. The newest `backup_keep` zips are kept.
Restore with `make restore` (studybuddy.restore).

The database is copied with SQLite's backup API, a consistent snapshot even while the app is
writing (copying the file itself can catch it halfway).
"""

import fcntl
import json
import re
import shutil
import sqlite3
import tempfile
import threading
import time
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from studybuddy.config import settings

router = APIRouter()

DUE_AFTER = timedelta(hours=24)
STALE_AFTER = timedelta(days=2)  # the dashboard warns
_NAME = re.compile(r"^studybuddy-(\d{4}-\d{2}-\d{2}-\d{4})(?:-([a-z-]+))?\.zip$")

README = """StudyBuddy backup

studybuddy.db   the database: courses, sheets, exercises, progress, notes, code
answers/        photos of your answers
problems/       screenshots in your practice problems
chat-photos/    photos you sent to Claude in the app's chat

To restore, run this in the StudyBuddy folder (with the app and Claude Desktop closed):
    make restore BACKUP=<the date, e.g. 2026-10-06>
"""


@dataclass(frozen=True)
class Backup:
    path: Path
    made_at: datetime  # local time
    reason: str  # "" for the daily one, "before-migration"


def backup_root() -> Path | None:
    return Path(settings.backup_dir).expanduser() if settings.backup_dir else None


def list_backups() -> list[Backup]:
    """Newest first."""
    root = backup_root()
    daily = root / "daily" if root else None
    if daily is None or not daily.is_dir():
        return []
    found = []
    for path in daily.iterdir():
        m = _NAME.match(path.name)
        if m:
            found.append(Backup(path, datetime.strptime(m[1], "%Y-%m-%d-%H%M"), m[2] or ""))
    return sorted(found, key=lambda b: (b.made_at, b.path.name), reverse=True)


@contextmanager
def _one_at_a_time() -> Iterator[None]:
    """The web app and the tutor are separate processes; only one backs up at a time."""
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    with open(settings.data_dir / ".backup.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def backup_now(reason: str = "") -> Path:
    """Make a backup now. Raises if it fails (and records why, for the dashboard)."""
    root = backup_root()
    if root is None:
        raise RuntimeError("Backups are switched off (STUDYBUDDY_BACKUP_DIR is empty).")
    with _one_at_a_time():
        try:
            path = _write_zip(root, reason)
            _mirror_pdfs(root)
            _prune()
        except Exception as e:
            _record_error(f"{type(e).__name__}: {e}")
            raise
        _record_error(None)
        return path


def backup_if_due(now: datetime | None = None) -> Path | None:
    """A backup if the newest is a day old (or there is none). Never raises."""
    if backup_root() is None:
        return None
    newest = next(iter(list_backups()), None)
    if newest and (now or datetime.now()) - newest.made_at < DUE_AFTER:
        return None
    try:
        return backup_now()
    except Exception:
        return None  # recorded; shown on the dashboard


def start_schedule(every_seconds: int = 3600) -> None:
    """Check now and then hourly, in the background, for as long as this process runs."""

    def loop() -> None:
        while True:
            backup_if_due()
            time.sleep(every_seconds)

    threading.Thread(target=loop, name="backups", daemon=True).start()


def _write_zip(root: Path, reason: str) -> Path:
    daily = root / "daily"
    daily.mkdir(parents=True, exist_ok=True)
    name = f"studybuddy-{datetime.now():%Y-%m-%d-%H%M}{'-' + reason if reason else ''}.zip"
    partial = daily / f".{name}.partial"  # renamed when complete: a backup is never half there
    with tempfile.TemporaryDirectory() as tmp:
        snapshot = Path(tmp) / "studybuddy.db"
        db = settings.data_dir / "studybuddy.db"
        if db.exists():
            source, target = sqlite3.connect(db), sqlite3.connect(snapshot)
            try:
                source.backup(target)
            finally:
                source.close()
                target.close()
        with zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as z:
            z.writestr("README.txt", README)
            if snapshot.exists():
                z.write(snapshot, "studybuddy.db")
            for folder in ("answers", "problems", "chat-photos"):  # photos of your work, screenshots in problems, chat photos
                for f in sorted((settings.data_dir / folder).rglob("*")):
                    if f.is_file():
                        z.write(f, f.relative_to(settings.data_dir).as_posix())
    return partial.replace(daily / name)


def _mirror_pdfs(root: Path) -> None:
    source = settings.data_dir / "files"
    if not source.is_dir():
        return
    for f in source.rglob("*"):
        if not f.is_file():
            continue
        target = root / "files" / f.relative_to(source)
        if target.exists() and target.stat().st_size == f.stat().st_size:
            continue  # library files are named by content, so same name + size = same file
        target.parent.mkdir(parents=True, exist_ok=True)
        partial = target.with_name(f".{target.name}.partial")
        shutil.copy2(f, partial)
        partial.replace(target)


def _prune() -> None:
    for old in list_backups()[settings.backup_keep :]:
        old.path.unlink(missing_ok=True)


# --- Status, for the dashboard ---------------------------------------------------------------


def _status_file() -> Path:
    return settings.data_dir / "backup-status.json"


def _record_error(error: str | None) -> None:
    data = {"error": error, "at": datetime.now().isoformat(timespec="seconds")}
    try:
        _status_file().write_text(json.dumps(data))
    except OSError:
        pass


class BackupStatus(BaseModel):
    enabled: bool
    folder: str | None  # as you'd find it in Finder
    last_backup_at: datetime | None  # local time
    count: int
    error: str | None  # why the last attempt failed, if it did
    stale: bool  # none, or the newest is over two days old


@router.get("/backup", response_model=BackupStatus)
def status() -> BackupStatus:
    root = backup_root()
    if root is None:
        return BackupStatus(enabled=False, folder=None, last_backup_at=None, count=0, error=None, stale=False)
    backups = list_backups()
    newest = backups[0].made_at if backups else None
    error = None
    try:
        recorded = json.loads(_status_file().read_text())
        if recorded.get("error") and (newest is None or datetime.fromisoformat(recorded["at"]) > newest):
            error = recorded["error"]
    except (OSError, ValueError):
        pass
    folder = str(root).replace(str(Path.home() / "Library" / "Mobile Documents" / "com~apple~CloudDocs"), "iCloud Drive")
    folder = folder.replace(str(Path.home()), "~")
    stale = newest is None or datetime.now() - newest > STALE_AFTER
    return BackupStatus(enabled=True, folder=folder, last_backup_at=newest, count=len(backups), error=error, stale=stale)
