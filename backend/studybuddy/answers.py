"""Your work on exercises: autosaved notes and code, photos, and earlier versions."""

from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from studybuddy import storage
from studybuddy.common import get_or_404, get_semester
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
from studybuddy.models import Answer, AnswerPhoto, AnswerRevision, Course, Exercise, Sheet, StatusEvent
from studybuddy.schemas import (
    AnswerOut,
    AnswerSummary,
    AnswerUpdate,
    ContinueOut,
    PhotoOut,
    RecentExercise,
    RecentWorkOut,
    RevisionOut,
    SheetOut,
)

router = APIRouter()

REVISION_EVERY = timedelta(minutes=10)


def _photo_out(p: AnswerPhoto) -> PhotoOut:
    return PhotoOut(id=p.id, url=f"/api/photos/{p.id}", width=p.width, height=p.height, created_at=p.created_at)


def _answer_out(db: Session, exercise: Exercise) -> AnswerOut:
    a = exercise.answer
    revisions = db.scalar(select(func.count()).where(AnswerRevision.exercise_id == exercise.id))
    return AnswerOut(
        exercise_id=exercise.id,
        exercise_status=exercise.status,
        notes_md=a.notes_md if a else "",
        code=a.code if a else "",
        code_language=a.code_language if a else "python",
        code_output=a.code_output if a else "",
        updated_at=a.updated_at.replace(tzinfo=UTC) if a else None,
        photos=[_photo_out(p) for p in exercise.photos],
        revision_count=revisions or 0,
    )


def _started(db: Session, exercise: Exercise) -> None:
    """Working on an exercise you hadn't started marks it "in progress"."""
    if exercise.status == "not_started":
        db.add(StatusEvent(sheet_id=exercise.sheet_id, exercise_id=exercise.id, from_status="not_started", to_status="in_progress"))
        exercise.status = "in_progress"


def _snapshot(db: Session, exercise: Exercise, answer: Answer) -> None:
    last = db.scalar(
        select(AnswerRevision.created_at)
        .where(AnswerRevision.exercise_id == exercise.id)
        .order_by(AnswerRevision.created_at.desc())
        .limit(1)
    )
    if last is None or datetime.now(UTC) - last.replace(tzinfo=UTC) >= REVISION_EVERY:
        db.add(AnswerRevision(exercise_id=exercise.id, notes_md=answer.notes_md, code=answer.code))


@router.get("/exercises/{exercise_id}/answer", response_model=AnswerOut)
def get_answer(exercise_id: int, db: Session = Depends(get_session)):
    return _answer_out(db, get_or_404(db, Exercise, exercise_id))


@router.put("/exercises/{exercise_id}/answer", response_model=AnswerOut)
def save_answer(exercise_id: int, body: AnswerUpdate, db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    answer = exercise.answer or Answer()
    exercise.answer = answer
    before = (answer.notes_md or "", answer.code or "")
    for field in ("notes_md", "code", "code_language", "code_output"):
        if (value := getattr(body, field)) is not None:
            setattr(answer, field, value)
    answer.updated_at = datetime.now(UTC)
    if (answer.notes_md or "", answer.code or "") != before:
        if (answer.notes_md or "").strip() or (answer.code or "").strip():
            _started(db, exercise)
        db.flush()
        _snapshot(db, exercise, answer)
    db.commit()
    return _answer_out(db, exercise)


@router.get("/exercises/{exercise_id}/revisions", response_model=list[RevisionOut])
def list_revisions(exercise_id: int, db: Session = Depends(get_session)):
    get_or_404(db, Exercise, exercise_id)
    return db.scalars(
        select(AnswerRevision).where(AnswerRevision.exercise_id == exercise_id).order_by(AnswerRevision.created_at.desc())
    ).all()


@router.post("/exercises/{exercise_id}/photos", response_model=PhotoOut, status_code=201)
def add_photo(exercise_id: int, file: Annotated[UploadFile, File()], db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    try:
        jpeg, width, height = normalize_photo(file.file)
    except NotAnImage as e:
        raise HTTPException(400, str(e))
    relpath = storage.save_answer_photo(exercise.id, jpeg)
    photo = AnswerPhoto(file_path=relpath, width=width, height=height)
    exercise.photos.append(photo)
    _started(db, exercise)
    try:
        db.commit()
    except Exception:
        storage.delete_answer_photo(relpath)
        raise
    return _photo_out(photo)


@router.get("/photos/{photo_id}")
def get_photo(photo_id: int, db: Session = Depends(get_session)):
    photo = get_or_404(db, AnswerPhoto, photo_id)
    return FileResponse(storage.absolute(photo.file_path), media_type="image/jpeg")


@router.delete("/photos/{photo_id}", status_code=204)
def delete_photo(photo_id: int, db: Session = Depends(get_session)):
    photo = get_or_404(db, AnswerPhoto, photo_id)
    relpath = photo.file_path
    photo.exercise.photos.remove(photo)
    db.commit()
    storage.delete_answer_photo(relpath)
    return Response(status_code=204)


# --- For the workspace -------------------------------------------------------------------


@router.get("/sheets/{sheet_id}", response_model=SheetOut)
def get_sheet(sheet_id: int, db: Session = Depends(get_session)):
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None:
        raise HTTPException(404, f"Unknown sheet {sheet_id}")
    return sheet


@router.get("/sheets/{sheet_id}/answer-summary", response_model=list[AnswerSummary])
def answer_summary(sheet_id: int, db: Session = Depends(get_session)):
    sheet = get_or_404(db, Sheet, sheet_id)
    exercises = db.scalars(
        select(Exercise)
        .options(selectinload(Exercise.answer), selectinload(Exercise.photos))
        .where(Exercise.sheet_id == sheet.id)
    ).all()
    return [
        AnswerSummary(
            exercise_id=e.id,
            notes=bool(e.answer and e.answer.notes_md.strip()),
            code=bool(e.answer and e.answer.code.strip()),
            photos=len(e.photos),
        )
        for e in exercises
    ]


# --- Continue where you left off (the Overview) ----------------------------------------------


def _recent(e: Exercise, worked_at: datetime) -> dict:
    return dict(
        exercise_id=e.id, label=e.label, status=e.status, sheet_id=e.sheet_id, sheet_title=e.sheet.title,
        course_id=e.sheet.course_id, worked_at=worked_at.replace(tzinfo=UTC),
    )


@router.get("/semesters/{slug}/recent-work", response_model=RecentWorkOut)
def recent_work(slug: str, db: Session = Depends(get_session)):
    """What you worked on last (this semester's courses, and practice), where to continue on that
    sheet, and other exercises you've started but not finished."""
    sem = get_semester(db, slug)
    rows = db.execute(
        select(Exercise, Answer.updated_at)
        .join(Answer, Answer.exercise_id == Exercise.id)
        .join(Sheet, Sheet.id == Exercise.sheet_id)
        .outerjoin(Course, Course.id == Sheet.course_id)
        .options(selectinload(Exercise.sheet).selectinload(Sheet.exercises))
        .where((Course.semester_id == sem.id) | (Sheet.kind == "practice"))
        .order_by(Answer.updated_at.desc())
        .limit(50)
    ).all()
    if not rows:
        return RecentWorkOut(last=None, started=[])

    last, last_at = rows[0]
    counted = [e for e in last.sheet.exercises if not e.optional and e.status != "skipped"]
    open_ones = [e for e in counted if e.status != "done"]
    if last.status not in ("done", "skipped"):
        nxt = last  # still working on it
    else:
        later = [e for e in open_ones if e.sort > last.sort]
        nxt = later[0] if later else (open_ones[0] if open_ones else None)
    still_open = [e.label for e in open_ones if e is not nxt and e.sort < (nxt.sort if nxt else last.sort)]
    cont = ContinueOut(
        **_recent(last, last_at), next_id=nxt.id if nxt else None, next_label=nxt.label if nxt else None,
        still_open=still_open, done=sum(e.status == "done" for e in counted), total=len(counted),
    )
    started = [
        RecentExercise(**_recent(e, at)) for e, at in rows[1:] if e.status == "in_progress" and e.id != cont.next_id
    ][:3]
    return RecentWorkOut(last=cont, started=started)


def collect_orphan_photos(db: Session) -> int:
    """Run at startup: remove photo files whose exercise no longer exists."""
    known = set(db.scalars(select(AnswerPhoto.file_path)).all())
    return storage.clean_orphan_photos(known)
