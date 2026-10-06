"""Practice sets: your own problems, outside the teachers' sheets.

A practice set is a sheet of kind "practice" (so the workspace, answers, photos and history work
as for any sheet), whose exercises carry the problem's text (`prompt_md`) instead of being on a
PDF. Its course is optional, and it never counts towards progress or "behind".
"""

import re
from datetime import date

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from typing import Annotated

from studybuddy import storage
from studybuddy.common import get_or_404
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
from studybuddy.models import Course, Exercise, ProblemImage, Sheet
from studybuddy.schemas import PracticeSetCreate, PracticeSetOut, PracticeSetUpdate, ProblemImageOut, SheetOut
from studybuddy.weeks import monday_of

router = APIRouter()


def _out(sheet: Sheet) -> PracticeSetOut:
    return PracticeSetOut.model_validate(
        {**SheetOut.model_validate(sheet).model_dump(), "course_code": sheet.course.code if sheet.course else None, "created_at": sheet.created_at}
    )


def _practice_set(db: Session, sheet_id: int) -> Sheet:
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None or sheet.kind != "practice":
        raise HTTPException(404, f"Unknown practice set {sheet_id}")
    return sheet


def _next_label(sheet: Sheet) -> str:
    numbers = [int(e.label) for e in sheet.exercises if e.label.isdigit()]
    return str(max(numbers, default=0) + 1)


def clean_tags(tags: list[str]) -> list[str]:
    """"#Induction", " proofs ", "Strong induction" → ["induction", "proofs", "strong-induction"]:
    lower case, no "#", dashes for spaces, no repeats, in the order given."""
    cleaned = []
    for tag in tags:
        tag = re.sub(r"\s+", "-", tag.strip().lstrip("#").strip().lower())[:32]
        if tag and tag not in cleaned:
            cleaned.append(tag)
    return cleaned


def make_practice_set(
    db: Session, title: str, course: Course | None, problems: list[str] | None = None, tags: list[str] | None = None, made_by: str = "me"
) -> Sheet:
    """A new practice set with these problems' texts (or one empty problem, ready to fill in)."""
    sheet = Sheet(
        kind="practice",
        course=course,
        title=title.strip(),
        week_start=monday_of(date.today()),  # when you made it; practice isn't planned by week
        ai_policy="full",
        tags=clean_tags(tags or []),
        made_by=made_by,
    )
    db.add(sheet)
    add_problems(sheet, problems or [""])
    db.commit()
    return sheet


def add_problems(sheet: Sheet, problems: list[str]) -> list[Exercise]:
    """Append problems to a practice set or test, numbered after the last one (not committed)."""
    added = []
    for text in problems:
        sort = max((e.sort for e in sheet.exercises), default=0) + 1
        added.append(Exercise(label=_next_label(sheet), sort=sort, prompt_md=text))
        sheet.exercises.append(added[-1])
    return added


# Problem texts from the tutor: the editor reads equations as $…$ (in a sentence) and $$…$$ (a
# paragraph of its own), so turn LaTeX's \(…\) and \[…\] into those and give $$…$$ its own
# paragraph. Code (``` blocks and `inline`) is left alone.
_CODE = re.compile(r"(```[\s\S]*?```|`[^`\n]*`)")
_DISPLAY = re.compile(r"\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*")
_INLINE = re.compile(r"\\\((.+?)\\\)")


def editor_markdown(text: str) -> str:
    pieces = _CODE.split(text.replace("\r\n", "\n"))
    for i in range(0, len(pieces), 2):  # the even pieces are outside code
        piece = _DISPLAY.sub(lambda m: f"\n\n$$\n{(m.group(1) or m.group(2)).strip()}\n$$\n\n", pieces[i])
        pieces[i] = _INLINE.sub(lambda m: f"${m.group(1).strip()}$", piece)
    return re.sub(r"\n{3,}", "\n\n", "".join(pieces)).strip() + "\n"


@router.get("/practice-sets", response_model=list[PracticeSetOut])
def list_practice_sets(db: Session = Depends(get_session)):
    """All of them, newest first: practice isn't tied to a semester."""
    sets = db.scalars(
        select(Sheet)
        .options(selectinload(Sheet.exercises), selectinload(Sheet.course))
        .where(Sheet.kind == "practice")
        .order_by(Sheet.created_at.desc(), Sheet.id.desc())
    ).all()
    return [_out(s) for s in sets]


@router.post("/practice-sets", response_model=PracticeSetOut, status_code=201)
def create_practice_set(body: PracticeSetCreate, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, body.course_id) if body.course_id is not None else None
    return _out(make_practice_set(db, body.title, course, tags=body.tags))


@router.patch("/practice-sets/{sheet_id}", response_model=PracticeSetOut)
def update_practice_set(sheet_id: int, body: PracticeSetUpdate, db: Session = Depends(get_session)):
    sheet = _practice_set(db, sheet_id)
    if body.title:
        sheet.title = body.title.strip()
    if "course_id" in body.model_fields_set:
        sheet.course = get_or_404(db, Course, body.course_id) if body.course_id is not None else None
    if body.tags is not None:
        sheet.tags = clean_tags(body.tags)
    db.commit()
    return _out(sheet)


@router.post("/sheets/{sheet_id}/problems", response_model=SheetOut, status_code=201)
def add_problem(sheet_id: int, db: Session = Depends(get_session)):
    """A new, empty problem (practice set) or question (test) at the end, numbered after the last."""
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None or sheet.kind not in ("practice", "test"):
        raise HTTPException(404, f"Unknown practice set or test {sheet_id}")
    add_problems(sheet, [""])
    db.commit()
    return sheet


# --- Screenshots in a problem's text ----------------------------------------------------------


@router.post("/exercises/{exercise_id}/problem-images", response_model=ProblemImageOut, status_code=201)
def add_problem_image(exercise_id: int, file: Annotated[UploadFile, File()], db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    try:
        jpeg, width, height = normalize_photo(file.file)
    except NotAnImage as e:
        raise HTTPException(400, str(e))
    relpath = storage.save_answer_photo(exercise.id, jpeg, folder="problems")
    image = ProblemImage(file_path=relpath, width=width, height=height)
    exercise.problem_images.append(image)
    try:
        db.commit()
    except Exception:
        storage.delete_answer_photo(relpath)
        raise
    return ProblemImageOut(id=image.id, url=f"/api/problem-images/{image.id}", width=width, height=height)


@router.get("/problem-images/{image_id}")
def get_problem_image(image_id: int, db: Session = Depends(get_session)):
    image = get_or_404(db, ProblemImage, image_id)
    return FileResponse(storage.absolute(image.file_path), media_type="image/jpeg")


def collect_orphan_images(db: Session) -> int:
    """Run at startup: remove image files whose problem no longer exists."""
    known = set(db.scalars(select(ProblemImage.file_path)).all())
    return storage.clean_orphan_photos(known, folder="problems")
