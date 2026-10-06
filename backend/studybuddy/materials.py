"""Material endpoints: upload → review → add to library, plus list, view, edit, delete.

Uploading is two steps so nothing lands in the library unreviewed:
  1. POST /semesters/{slug}/uploads   stores the PDF in staging, returns guesses
  2. POST /materials                  you confirm course/week/kind/title; the file moves into place
"""

from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from studybuddy import pages, storage
from studybuddy.common import check_week, get_or_404, get_semester
from studybuddy.db import get_session
from studybuddy.guess import CourseRef, PdfFacts, guess_placement
from studybuddy.models import AppState, Course, Material, Semester
from studybuddy.pdf import PdfError, read_pdf_info
from studybuddy.sheets import sync_sheet_with_material
from studybuddy.schemas import (
    SearchHit,
    DuplicateOut,
    Guess,
    LibraryVisitOut,
    MaterialCreate,
    MaterialOut,
    MaterialUpdate,
    UploadAnalysis,
)

router = APIRouter()


def _check_not_duplicate(db: Session, course: Course, sha256: str) -> None:
    existing = db.scalar(select(Material).where(Material.course_id == course.id, Material.sha256 == sha256))
    if existing is not None:
        raise HTTPException(409, f"Already in {course.code} as “{existing.title}”")


@router.post("/semesters/{slug}/uploads", response_model=UploadAnalysis)
def upload(
    slug: str,
    file: Annotated[UploadFile, File()],
    course_id: Annotated[int | None, Form()] = None,  # course being viewed, used as a fallback guess
    source_path: Annotated[str, Form(max_length=1024)] = "",  # folder inside a dropped zip, a clue for guessing
    today: date | None = None,
    db: Session = Depends(get_session),
):
    sem = get_semester(db, slug)
    filename = file.filename or "upload.pdf"
    try:
        sha, size = storage.stage_upload(file.file)
    except storage.NotAPdf:
        raise HTTPException(400, f"“{filename}” isn't a PDF.")
    except storage.UploadTooLarge:
        raise HTTPException(413, f"“{filename}” is larger than {storage.MAX_UPLOAD_BYTES // 2**20} MB.")

    staged = storage.staged_path(sha)
    try:
        info = read_pdf_info(staged)
    except PdfError as e:
        staged.unlink(missing_ok=True)
        raise HTTPException(400, f"“{filename}”: {e}")

    duplicates = db.execute(
        select(Material, Course, Semester)
        .join(Course, Material.course_id == Course.id)
        .join(Semester, Course.semester_id == Semester.id)
        .where(Material.sha256 == sha)
    ).all()

    courses = [CourseRef(c.id, c.code, c.name, tuple(c.aliases)) for c in sem.courses]
    context = course_id if any(c.id == course_id for c in courses) else None
    placement = guess_placement(
        PdfFacts(
            filename, info.text, info.landscape, info.title,
            folder=source_path, page_count=info.page_count, created=info.created,
        ),
        courses, sem.weeks(), today or date.today(), context,
    )

    return UploadAnalysis(
        upload_id=sha,
        filename=filename,
        size_bytes=size,
        page_count=info.page_count,
        duplicates=[
            DuplicateOut(material_id=m.id, semester_slug=s.slug, course_code=c.code, title=m.title, week_start=m.week_start)
            for m, c, s in duplicates
        ],
        guess=Guess(**placement.__dict__),
    )


@router.post("/materials", response_model=MaterialOut, status_code=201)
def create_material(body: MaterialCreate, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, body.course_id)
    check_week(course, body.week_start)
    _check_not_duplicate(db, course, body.upload_id)
    staged = storage.staged_path(body.upload_id)
    if not staged.exists():
        raise HTTPException(404, "That upload has expired. Please upload the file again.")

    info = read_pdf_info(staged)
    relpath = storage.library_relpath(course.semester.slug, course.code, body.week_start, body.filename, body.upload_id)
    material = Material(
        course=course,
        week_start=body.week_start,
        kind=body.kind,
        title=body.title.strip(),
        original_filename=body.filename,
        file_path=relpath,
        sha256=body.upload_id,
        size_bytes=staged.stat().st_size,
        page_count=info.page_count,
    )
    db.add(material)
    sync_sheet_with_material(db, material)  # exercise sheets and assignments become trackable
    db.flush()  # surface database errors before touching the file
    stored = storage.move(staged, relpath)
    try:
        db.commit()
    except Exception:
        stored.replace(staged)  # put the file back so a retry works
        raise
    pages.index_material(db, material)  # make its text searchable
    db.commit()
    return material


@router.get("/semesters/{slug}/materials", response_model=list[MaterialOut])
def list_materials(slug: str, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    return db.scalars(
        select(Material)
        .options(selectinload(Material.sheet))
        .join(Course)
        .where(Course.semester_id == sem.id)
        .order_by(Material.week_start.desc(), Material.created_at)
    ).all()


# A visit lasts while you come back to the Library within this long: opening a PDF and going back
# keeps the "new" badges; the next day it's a new visit.
VISIT_GAP = timedelta(minutes=30)


@router.post("/library/visit", response_model=LibraryVisitOut)
def library_visit(db: Session = Depends(get_session)):
    """You opened the Library: says since when material counts as new (added after your previous
    visit ended)."""
    now = datetime.now(UTC)
    state = db.get(AppState, "library_visit")
    if state is None:
        state = AppState(key="library_visit", value={"new_since": None})
        db.add(state)
    value = dict(state.value)
    last = value.get("last")
    if last is not None and now - datetime.fromisoformat(last) > VISIT_GAP:
        value["new_since"] = last  # a new visit: what came after the previous one is new
    value["last"] = now.isoformat()
    state.value = value  # a new dict, so SQLAlchemy sees the change
    db.commit()
    new_since = value["new_since"]
    return LibraryVisitOut(new_since=datetime.fromisoformat(new_since) if new_since else None)


@router.get("/materials/{material_id}/file")
def material_file(material_id: int, db: Session = Depends(get_session)):
    material = get_or_404(db, Material, material_id)
    return FileResponse(
        storage.absolute(material.file_path),
        media_type="application/pdf",
        filename=material.original_filename,
        content_disposition_type="inline",  # show in the browser instead of downloading
    )


@router.patch("/materials/{material_id}", response_model=MaterialOut)
def update_material(material_id: int, body: MaterialUpdate, db: Session = Depends(get_session)):
    material = get_or_404(db, Material, material_id)
    course = get_or_404(db, Course, body.course_id) if body.course_id is not None else material.course
    week_start = body.week_start or material.week_start
    if course.id != material.course_id or week_start != material.week_start:
        check_week(course, week_start)
    if course.id != material.course_id:
        _check_not_duplicate(db, course, material.sha256)

    material.course = course
    material.week_start = week_start
    if body.kind is not None:
        material.kind = body.kind
    if body.title is not None:
        material.title = body.title.strip()
    sync_sheet_with_material(db, material)  # may refuse (409) before anything moves on disk

    # Course or week changed -> the file moves to the matching folder.
    new_relpath = storage.library_relpath(
        course.semester.slug, course.code, week_start, material.original_filename, material.sha256
    )
    if new_relpath == material.file_path:
        db.commit()
        return material
    old_path = storage.absolute(material.file_path)
    new_path = storage.move(old_path, new_relpath)
    material.file_path = new_relpath
    try:
        db.commit()
    except Exception:
        new_path.replace(old_path)
        raise
    storage.remove_empty_parents(old_path)
    return material


@router.delete("/materials/{material_id}", status_code=204)
def delete_material(material_id: int, db: Session = Depends(get_session)):
    material = get_or_404(db, Material, material_id)
    path = storage.absolute(material.file_path)
    pages.remove_material(db, material.id)
    db.delete(material)
    db.commit()
    path.unlink(missing_ok=True)
    storage.remove_empty_parents(path)
    return Response(status_code=204)


@router.get("/semesters/{slug}/search", response_model=list[SearchHit])
def search_material(slug: str, q: str, course: str | None = None, db: Session = Depends(get_session)):
    """Pages of the semester's PDFs that mention all words of `q` (best first)."""
    sem = get_semester(db, slug)
    courses = [c for c in sem.courses if course is None or c.code.lower() == course.lower()]
    materials = {m.id: m for c in courses for m in c.materials}
    hits = pages.search(db, q, list(materials), limit=60)
    return [
        SearchHit(
            material_id=h.material_id, course_id=materials[h.material_id].course_id,
            title=materials[h.material_id].title, kind=materials[h.material_id].kind,
            week_start=materials[h.material_id].week_start, page=h.page_no, snippet=h.snippet,
        )
        for h in hits
    ]
