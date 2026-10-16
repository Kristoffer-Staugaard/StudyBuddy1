"""The Inbox: course PDFs and zips that appeared in the Downloads folder and aren't in the
library yet.

Nothing watches the folder in the background. The web app asks for the inbox when you switch to
its tab and once a minute; each time, `scan` lists the folder (milliseconds) and only reads files
that are new or changed since the last look. What it read is kept in the inbox_file table, so a
restart doesn't re-read everything, and the tutor (a separate process) can see the inbox without
touching Downloads.

A PDF counts as new when its fingerprint (SHA-256 of its bytes) is neither in the library nor in
inbox_ignored. A zip is fingerprinted per PDF inside it, so downloading a whole itslearning folder
again next week only shows the PDFs that weren't there before.
"""

import hashlib
import io
import os
import threading
import time
import zipfile
from collections import Counter
from datetime import UTC, date, datetime
from pathlib import Path, PurePosixPath

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.common import get_or_404, get_semester
from studybuddy.config import settings
from studybuddy.db import get_session
from studybuddy.guess import CourseRef, PdfFacts, guess_placement
from studybuddy.models import InboxFile, InboxIgnored, Material, Semester
from studybuddy.pdf import PdfError, read_pdf_info
from studybuddy.schemas import InboxIgnoreIn, InboxItemOut, InboxOut, InboxPdfOut
from studybuddy.storage import MAX_UPLOAD_BYTES

router = APIRouter()

# Same limits as unpacking a dropped zip in the browser (frontend/src/upload/expandZips.ts).
MAX_ZIP_BYTES = 1024**3
MAX_NESTING = 2

PERMISSION_HELP = (
    "macOS doesn't let StudyBuddy read {folder}. Allow it in System Settings → Privacy & Security → "
    "Files and Folders: turn on “Downloads Folder” for the app that runs `make dev` (e.g. Terminal)."
)

_scan_lock = threading.Lock()  # the web app may ask twice at once (tab focus + timer)


def inbox_folder() -> Path | None:
    return Path(settings.inbox_dir).expanduser() if settings.inbox_dir else None


def scan(db: Session) -> str | None:
    """Bring inbox_file up to date with the folder. Returns a message if it can't be read."""
    folder = inbox_folder()
    if folder is None:
        return None
    try:
        entries = list(os.scandir(folder))
    except FileNotFoundError:
        return f"The inbox folder {folder} doesn't exist (set STUDYBUDDY_INBOX_DIR in .env)."
    except PermissionError:
        return PERMISSION_HELP.format(folder=folder)

    names = {e.name for e in entries}
    cutoff = time.time() - settings.inbox_days * 86400
    found: dict[str, os.stat_result] = {}
    for e in entries:
        if e.name.startswith(".") or PurePosixPath(e.name).suffix.lower() not in (".pdf", ".zip"):
            continue  # Chrome (.crdownload) and Safari (.download) name unfinished downloads differently
        if f"{e.name}.part" in names:
            continue  # Firefox: still downloading
        try:
            st = e.stat()
        except OSError:
            continue
        if e.is_file() and st.st_size > 0 and st.st_mtime >= cutoff:
            found[e.name] = st

    with _scan_lock:
        rows = {row.name: row for row in db.scalars(select(InboxFile))}
        for name, row in rows.items():
            if name not in found:
                db.delete(row)
        for name, st in found.items():
            row = rows.get(name)
            if row and row.size_bytes == st.st_size and row.mtime_ns == st.st_mtime_ns:
                continue  # unchanged since we read it
            if row is None:
                row = InboxFile(name=name)
                db.add(row)
            row.size_bytes, row.mtime_ns = st.st_size, st.st_mtime_ns
            row.sha256, row.pdfs, row.error = read_file(folder / name)
        db.commit()
    return None


def read_file(path: Path) -> tuple[str, list[dict], str | None]:
    """(SHA-256 of the file, the readable PDFs in it, why it can't be added)."""
    sha = _sha256_file(path)
    is_zip = path.suffix.lower() == ".zip"
    limit = MAX_ZIP_BYTES if is_zip else MAX_UPLOAD_BYTES
    if path.stat().st_size > limit:
        return sha, [], f"Larger than {limit // 2**20} MB, too large to add."
    if not is_zip:
        try:
            return sha, [_pdf_entry(path.read_bytes(), path.name, "")], None
        except PdfError as e:
            return sha, [], str(e)
    pdfs: list[dict] = []
    try:
        with zipfile.ZipFile(path) as zf:
            _read_zip(zf, path.stem, 0, pdfs)
    except (zipfile.BadZipFile, OSError):
        return sha, [], "Couldn't unpack this zip."
    return sha, pdfs, None


def _read_zip(zf: zipfile.ZipFile, folder: str, depth: int, out: list[dict]) -> None:
    for info in zf.infolist():
        *dirs, base = info.filename.split("/")
        if info.is_dir() or info.filename.startswith("__MACOSX/") or base.startswith("._"):
            continue  # macOS adds __MACOSX/ folders and "._name" resource forks to zips
        where = "/".join([folder, *dirs])  # like the browser: zip name, then folders inside
        try:
            if base.lower().endswith(".zip") and depth < MAX_NESTING and info.file_size <= MAX_ZIP_BYTES:
                with zipfile.ZipFile(io.BytesIO(zf.read(info))) as nested:
                    _read_zip(nested, f"{where}/{base[:-4]}", depth + 1, out)
            elif base.lower().endswith(".pdf") and info.file_size <= MAX_UPLOAD_BYTES:
                out.append(_pdf_entry(zf.read(info), base, where))
        except Exception:  # an encrypted, damaged or unreadable entry: leave it out, keep the rest
            continue


def _pdf_entry(data: bytes, name: str, folder: str) -> dict:
    info = read_pdf_info(data)  # raises PdfError
    return {
        "sha256": hashlib.sha256(data).hexdigest(),
        "name": name,
        "folder": folder,
        # What the guesser needs, so guessing again later doesn't have to re-read the file.
        "facts": {
            "text": info.text,
            "landscape": info.landscape,
            "pdf_title": info.title,
            "page_count": info.page_count,
            "created": info.created.isoformat() if info.created else None,
        },
    }


def pdf_bytes(db: Session, sha256: str) -> tuple[bytes, dict]:
    """A new PDF's bytes and its entry (name, folder, facts), read from the inbox folder: the PDF
    itself, or the one inside a zip with that fingerprint. Raises LookupError if it's gone."""
    folder = inbox_folder()
    for row in db.scalars(select(InboxFile)):
        entry = next((p for p in row.pdfs if p["sha256"] == sha256), None)
        if entry is None or folder is None:
            continue
        path = folder / row.name
        if not path.is_file():
            break
        if not row.name.lower().endswith(".zip"):
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() == sha256:
                return data, entry
            break
        with zipfile.ZipFile(path) as zf:
            data = _find_in_zip(zf, sha256, 0)
        if data is not None:
            return data, entry
        break
    raise LookupError("That PDF is no longer in the inbox folder.")


def _find_in_zip(zf: zipfile.ZipFile, sha256: str, depth: int) -> bytes | None:
    for info in zf.infolist():
        base = info.filename.rsplit("/", 1)[-1]
        if info.is_dir() or info.filename.startswith("__MACOSX/") or base.startswith("._"):
            continue
        try:
            if base.lower().endswith(".zip") and depth < MAX_NESTING and info.file_size <= MAX_ZIP_BYTES:
                with zipfile.ZipFile(io.BytesIO(zf.read(info))) as nested:
                    if (found := _find_in_zip(nested, sha256, depth + 1)) is not None:
                        return found
            elif base.lower().endswith(".pdf") and info.file_size <= MAX_UPLOAD_BYTES:
                data = zf.read(info)
                if hashlib.sha256(data).hexdigest() == sha256:
                    return data
        except Exception:
            continue
    return None


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def items(db: Session, sem: Semester, today: date | None = None) -> list[InboxItemOut]:
    """What's waiting, newest first, as of the last scan. Courses are guessed per new PDF."""
    known = set(db.scalars(select(Material.sha256))) | set(db.scalars(select(InboxIgnored.sha256)))
    courses = [CourseRef(c.id, c.code, c.name, tuple(c.aliases)) for c in sem.courses]
    weeks, today = sem.weeks(), today or date.today()

    out = []
    for row in db.scalars(select(InboxFile).order_by(InboxFile.mtime_ns.desc())):
        new: list[InboxPdfOut] = []
        seen: set[str] = set()
        for p in row.pdfs:
            if p["sha256"] in seen:
                continue  # the same PDF twice in one zip
            seen.add(p["sha256"])
            if p["sha256"] in known:
                continue
            f = p["facts"]
            facts = PdfFacts(
                p["name"], f["text"], f["landscape"], f["pdf_title"], folder=p["folder"],
                page_count=f["page_count"], created=date.fromisoformat(f["created"]) if f["created"] else None,
            )
            course_id = guess_placement(facts, courses, weeks, today).course_id
            new.append(InboxPdfOut(sha256=p["sha256"], name=p["name"], course_id=course_id))
        if (row.error and row.sha256 in known) or (not row.error and not new):
            continue
        votes = Counter(p.course_id for p in new if p.course_id is not None)
        out.append(InboxItemOut(
            id=row.id,
            name=row.name,
            kind="zip" if row.name.lower().endswith(".zip") else "pdf",
            sha256=row.sha256,
            size_bytes=row.size_bytes,
            modified_at=datetime.fromtimestamp(row.mtime_ns / 1e9, UTC),
            course_ids=[course_id for course_id, _ in votes.most_common()],
            new=new,
            known=len(seen) - len(new),
            error=row.error,
        ))
    return out


@router.get("/semesters/{slug}/inbox", response_model=InboxOut)
def get_inbox(slug: str, today: date | None = None, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    folder = inbox_folder()
    if folder is None:
        return InboxOut(folder=None, error=None, items=[])
    shown = str(folder).replace(str(Path.home()), "~", 1)
    error = scan(db)
    return InboxOut(folder=shown, error=error, items=[] if error else items(db, sem, today))


@router.get("/inbox/{item_id}/file")
def inbox_file(item_id: int, db: Session = Depends(get_session)):
    """The file itself, so the browser can run it through the normal upload review."""
    row = get_or_404(db, InboxFile, item_id)
    folder = inbox_folder()
    path = folder / row.name if folder else None  # row.name is a bare filename from the folder listing
    if path is None or not path.is_file():
        raise HTTPException(404, f"“{row.name}” is no longer in the inbox folder.")
    media_type = "application/zip" if row.name.lower().endswith(".zip") else "application/pdf"
    return FileResponse(path, media_type=media_type, filename=row.name)


@router.post("/inbox/ignore", status_code=204)
def ignore(body: InboxIgnoreIn, db: Session = Depends(get_session)):
    """Remember PDFs the user saw and chose not to add, so they don't count as new again."""
    shas = {p.sha256 for p in body.pdfs}
    already = set(db.scalars(select(InboxIgnored.sha256).where(InboxIgnored.sha256.in_(shas))))
    for p in body.pdfs:
        if p.sha256 not in already:
            db.add(InboxIgnored(sha256=p.sha256, filename=p.filename))
            already.add(p.sha256)
    db.commit()
