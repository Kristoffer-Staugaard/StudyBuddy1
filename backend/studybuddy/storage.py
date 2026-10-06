"""Where PDFs live on disk.

    data/staging/<sha256>.pdf                                  just uploaded, waiting for review
    data/files/<semester>/<course>/<year>-W<week>/<name>-<sha8>.pdf   added to the library

Files are named by their SHA-256 hash (a fingerprint of the content), which gives duplicate
detection for free. Staged files nobody confirmed are deleted after a day.
"""

import hashlib
import re
import time
import uuid
from datetime import date
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Literal

from studybuddy.config import settings

MAX_UPLOAD_BYTES = 100 * 1024 * 1024
_CHUNK = 1024 * 1024


class NotAPdf(ValueError):
    pass


class UploadTooLarge(ValueError):
    pass


def staging_dir() -> Path:
    d = settings.data_dir / "staging"
    d.mkdir(parents=True, exist_ok=True)
    return d


def staged_path(upload_id: str) -> Path:
    return staging_dir() / f"{upload_id}.pdf"


def stage_upload(src: BinaryIO) -> tuple[str, int]:
    """Stream an upload into staging while hashing it. Returns (sha256, size in bytes)."""
    digest = hashlib.sha256()
    size = 0
    tmp = staging_dir() / f"incoming-{uuid.uuid4().hex}.part"
    try:
        with open(tmp, "wb") as out:
            while chunk := src.read(_CHUNK):
                if size == 0 and b"%PDF-" not in chunk[:1024]:
                    raise NotAPdf
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise UploadTooLarge
                digest.update(chunk)
                out.write(chunk)
        if size == 0:
            raise NotAPdf
        sha = digest.hexdigest()
        tmp.replace(staged_path(sha))
        return sha, size
    finally:
        tmp.unlink(missing_ok=True)


def library_relpath(semester_slug: str, course_code: str, week_start: date, filename: str, sha: str) -> str:
    year, week, _ = week_start.isocalendar()
    stem = re.sub(r"[^\w.-]+", "_", PurePosixPath(filename).stem).strip("._")[:80] or "file"
    return str(PurePosixPath("files", semester_slug, course_code, f"{year}-W{week:02d}", f"{stem}-{sha[:8]}.pdf"))


def absolute(relpath: str) -> Path:
    root = settings.data_dir.resolve()
    path = (root / relpath).resolve()
    if root not in path.parents:
        raise ValueError(f"{relpath} is outside the data folder")
    return path


def move(src: Path, relpath: str) -> Path:
    dst = absolute(relpath)
    dst.parent.mkdir(parents=True, exist_ok=True)
    src.replace(dst)
    return dst


def remove_empty_parents(path: Path) -> None:
    """After moving or deleting a file, remove folders it left empty (up to data/files)."""
    root = (settings.data_dir / "files").resolve()
    for parent in path.parents:
        if parent == root or root not in parent.parents:
            break
        try:
            parent.rmdir()  # only succeeds if empty
        except OSError:
            break


def clean_staging(max_age_hours: float = 24) -> None:
    cutoff = time.time() - max_age_hours * 3600
    for f in staging_dir().iterdir():
        if f.stat().st_mtime < cutoff:
            f.unlink(missing_ok=True)


# --- Photos of answers, and images in problems --------------------------------------------
# answers/<exercise id>/… are photos of your work, problems/<exercise id>/… screenshots pasted
# into a practice problem's text.

PhotoFolder = Literal["answers", "problems"]


def save_answer_photo(exercise_id: int, jpeg: bytes, folder: PhotoFolder = "answers") -> str:
    """Store a photo for an exercise; returns its path relative to the data dir."""
    relpath = str(PurePosixPath(folder, str(exercise_id), f"{uuid.uuid4().hex}.jpg"))
    path = absolute(relpath)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(jpeg)
    return relpath


def delete_answer_photo(relpath: str) -> None:
    path = absolute(relpath)
    path.unlink(missing_ok=True)
    try:
        path.parent.rmdir()  # the exercise's folder, if now empty
    except OSError:
        pass


def clean_orphan_photos(known: set[str], folder: PhotoFolder = "answers") -> int:
    """Delete photo files nothing refers to any more (left behind when an exercise, sheet or
    PDF was deleted). Returns how many were removed."""
    root = settings.data_dir / folder
    if not root.exists():
        return 0
    removed = 0
    for f in root.rglob("*.jpg"):
        rel = str(PurePosixPath(f.relative_to(settings.data_dir)))
        if rel not in known:
            f.unlink()
            removed += 1
    for d in sorted(root.iterdir(), reverse=True):
        if d.is_dir() and not any(d.iterdir()):
            d.rmdir()
    return removed
