"""Your work on exercises: autosaved notes and code, photos, and earlier versions."""

from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from studybuddy import storage
from studybuddy.common import get_or_404
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
from studybuddy.models import Answer, AnswerPhoto, AnswerRevision, Exercise, Sheet, StatusEvent
from studybuddy.schemas import AnswerOut, AnswerSummary, AnswerUpdate, PhotoOut, RevisionOut, SheetOut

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


def collect_orphan_photos(db: Session) -> int:
    """Run at startup: remove photo files whose exercise no longer exists."""
    known = set(db.scalars(select(AnswerPhoto.file_path)).all())
    return storage.clean_orphan_photos(known)
