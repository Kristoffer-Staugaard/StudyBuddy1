"""Sheets, exercises and progress.

Sheets for library PDFs (kind "sheet" or "assignment") are created and kept in sync by
`sync_sheet_with_material`; standalone sheets (quizzes, book exercises) are created here.
"""

from dataclasses import replace
from datetime import date, datetime, time

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from studybuddy import book_exercises
from studybuddy.common import check_week, get_or_404, get_semester
from studybuddy.db import get_session
from studybuddy.exercise_spec import SpecError, parse_exercise_spec
from studybuddy.models import (
    GRADED_KINDS,
    SHEET_KIND_FOR_MATERIAL,
    AnswerRevision,
    Course,
    Exercise,
    Material,
    Sheet,
    StatusEvent,
)
from studybuddy.progress import ExerciseFacts, SheetFacts, course_progress, overall_weeks_behind
from studybuddy.schemas import (
    CourseProgressOut,
    DeadlineOut,
    ExerciseOut,
    ExerciseSpecIn,
    ExerciseUpdate,
    ParsedExerciseOut,
    ProgressOut,
    SheetComplete,
    SheetCreate,
    SheetOut,
    SheetUpdate,
)
from studybuddy.weeks import monday_of, week_containing

router = APIRouter()


def check_opens(kind: str, opens_at: datetime, due_at: datetime | None) -> None:
    """Only a test has an opening time, and it opens before its deadline."""
    if kind != "test":
        raise HTTPException(422, "Only a test has an opening time.")
    if due_at is not None and opens_at >= due_at:
        raise HTTPException(422, "A test has to open before its deadline.")


# --- Keeping sheets in sync with library PDFs ----------------------------------------------


def sync_sheet_with_material(db: Session, material: Material) -> None:
    """Called whenever a material is created or edited."""
    kind = SHEET_KIND_FOR_MATERIAL.get(material.kind)
    sheet = material.sheet
    if kind is None:
        if sheet is not None:
            if sheet.exercises:
                raise HTTPException(
                    409,
                    f"“{material.title}” has {len(sheet.exercises)} tracked exercises. "
                    "Delete them on the course page first, or keep it as a sheet.",
                )
            db.delete(sheet)
        return
    if sheet is None:
        sheet = Sheet(kind=kind, ai_policy="hints_only" if kind == "graded" else "full")
        material.sheet = sheet
    sheet.course = material.course
    sheet.week_start = material.week_start
    sheet.title = material.title
    sheet.kind = kind


# --- Helpers -------------------------------------------------------------------------------


def _log(db: Session, sheet: Sheet, exercise: Exercise | None, old: str, new: str) -> None:
    if old != new:
        db.add(StatusEvent(sheet_id=sheet.id, exercise_id=exercise.id if exercise else None, from_status=old, to_status=new))


def _set_status(db: Session, target: Sheet | Exercise, status: str, confidence: str | None) -> None:
    sheet = target if isinstance(target, Sheet) else target.sheet
    _log(db, sheet, target if isinstance(target, Exercise) else None, target.status, status)
    if isinstance(target, Exercise) and status == "done" and target.status != "done" and target.answer:
        # Keep the version you finished with
        db.add(AnswerRevision(exercise_id=target.id, notes_md=target.answer.notes_md, code=target.answer.code))
    target.status = status
    target.confidence = confidence if status == "done" else None


def _load_sheet(db: Session, sheet_id: int) -> Sheet:
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None:
        raise HTTPException(404, f"Unknown sheet {sheet_id}")
    return sheet


# --- Sheets --------------------------------------------------------------------------------


@router.get("/courses/{course_id}/sheets", response_model=list[SheetOut])
def course_sheets(course_id: int, db: Session = Depends(get_session)):
    get_or_404(db, Course, course_id)
    return db.scalars(
        select(Sheet)
        .options(selectinload(Sheet.exercises))
        .where(Sheet.course_id == course_id, Sheet.kind.not_in(("practice", "test")))  # their own pages
        .order_by(Sheet.week_start, Sheet.id)
    ).all()


@router.post("/sheets", response_model=SheetOut, status_code=201)
def create_sheet(body: SheetCreate, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, body.course_id)
    if body.kind == "practice":
        raise HTTPException(422, "Practice sets are made on the Practice page.")
    if body.kind in GRADED_KINDS and body.due_at is None:
        raise HTTPException(422, "A graded item needs a due date.")
    if body.opens_at is not None:
        check_opens(body.kind, body.opens_at, body.due_at)
    week_start = body.week_start or (monday_of(body.due_at.date()) if body.due_at else None)
    if week_start is None:
        raise HTTPException(422, "Choose the week this sheet belongs to.")
    check_week(course, week_start)
    sheet = Sheet(
        course=course,
        title=body.title.strip(),
        kind=body.kind,
        week_start=week_start,
        due_at=body.due_at,
        opens_at=body.opens_at,
        weight_pct=body.weight_pct,
        ai_policy=body.ai_policy or ("hints_only" if body.kind in GRADED_KINDS else "full"),
    )
    if body.kind == "test":
        sheet.exercises.append(Exercise(label="1", sort=1))  # ready for the first question
    db.add(sheet)
    db.commit()
    return sheet


@router.patch("/sheets/{sheet_id}", response_model=SheetOut)
def update_sheet(sheet_id: int, body: SheetUpdate, db: Session = Depends(get_session)):
    sheet = _load_sheet(db, sheet_id)
    fields = body.model_fields_set

    if {"title", "week_start"} & fields:
        if sheet.material is not None:
            raise HTTPException(409, "This sheet is a PDF: rename or move it in the library.")
        if body.title:
            sheet.title = body.title.strip()
        if body.week_start:
            if sheet.course is None:
                raise HTTPException(409, "A practice set has no weeks.")
            check_week(sheet.course, body.week_start)
            sheet.week_start = body.week_start
    if body.kind and body.kind != sheet.kind:
        if "practice" in (body.kind, sheet.kind):
            raise HTTPException(409, "A practice set can't become a course sheet, or the other way round.")
        if "test" in (body.kind, sheet.kind) and ({body.kind, sheet.kind} != {"graded", "test"} or sheet.material is not None):
            raise HTTPException(409, "Only graded work without a PDF can become a test, or the other way round.")
        sheet.kind = body.kind
        if body.kind != "test":
            sheet.opens_at = None
        if body.kind in GRADED_KINDS and sheet.ai_policy == "full":
            sheet.ai_policy = "hints_only"
        if sheet.material is not None:
            sheet.material.kind = "assignment" if body.kind == "graded" else "sheet"
    if "due_at" in fields:
        if sheet.kind == "test" and body.due_at is None:
            raise HTTPException(422, "A test needs a deadline.")
        sheet.due_at = body.due_at
        if sheet.kind == "test":  # a test sits in the week of its deadline
            check_week(sheet.course, monday_of(body.due_at.date()))
            sheet.week_start = monday_of(body.due_at.date())
    if "opens_at" in fields:
        sheet.opens_at = body.opens_at
    if sheet.opens_at is not None and {"opens_at", "due_at", "kind"} & fields:
        check_opens(sheet.kind, sheet.opens_at, sheet.due_at)
    if "weight_pct" in fields:
        sheet.weight_pct = body.weight_pct
    if body.ai_policy:
        sheet.ai_policy = body.ai_policy
    if {"score", "score_max"} & fields and sheet.kind not in GRADED_KINDS:
        raise HTTPException(409, "Only tests and hand-ins have a score.")
    if "score" in fields:
        sheet.score = body.score
    if "score_max" in fields:
        sheet.score_max = body.score_max
    if "book_id" in fields:
        book = get_or_404(db, Material, body.book_id) if body.book_id is not None else None
        if book is not None and book.course_id != sheet.course_id:
            raise HTTPException(422, f"“{book.title}” belongs to another course.")
        sheet.book = book  # the relationship, not just the id, so sheet.book is current right away
    if body.status:
        # For exercise sheets the sheet's own status only matters until it's split into exercises;
        # for graded items it means "handed in".
        if sheet.exercises and sheet.kind == "exercise":
            raise HTTPException(409, "This sheet is split into exercises; mark those instead.")
        _set_status(db, sheet, body.status, body.confidence)
    db.commit()
    return sheet


@router.delete("/sheets/{sheet_id}", status_code=204)
def delete_sheet(sheet_id: int, db: Session = Depends(get_session)):
    sheet = _load_sheet(db, sheet_id)
    if sheet.material is not None:
        raise HTTPException(409, "This sheet is a PDF: delete it in the library.")
    db.delete(sheet)
    db.commit()
    return Response(status_code=204)


@router.post("/sheets/{sheet_id}/complete", response_model=SheetOut)
def complete_sheet(sheet_id: int, body: SheetComplete, db: Session = Depends(get_session)):
    """Mark everything on a sheet done (or reset it). Skipped exercises stay skipped."""
    sheet = _load_sheet(db, sheet_id)
    targets = [e for e in sheet.exercises if e.status != "skipped"] or [sheet]
    for target in targets:
        if target.status != body.status:  # already-done exercises keep their confidence
            _set_status(db, target, body.status, body.confidence)
    db.commit()
    return sheet


# --- Exercises -----------------------------------------------------------------------------


@router.post("/exercise-spec/parse", response_model=list[ParsedExerciseOut])
def parse_spec(body: ExerciseSpecIn):
    """Preview what a quick-entry string like "1-6, 7a-c" turns into."""
    try:
        return [ParsedExerciseOut(**e.__dict__) for e in parse_exercise_spec(body.spec)]
    except SpecError as e:
        raise HTTPException(422, str(e))


@router.post("/sheets/{sheet_id}/exercises", response_model=SheetOut)
def add_exercises(sheet_id: int, body: ExerciseSpecIn, db: Session = Depends(get_session)):
    sheet = _load_sheet(db, sheet_id)
    try:
        parsed = parse_exercise_spec(body.spec)
    except SpecError as e:
        raise HTTPException(422, str(e))

    # Splitting a sheet you already ticked off keeps it ticked off.
    first_split = not sheet.exercises
    inherited = sheet.status if first_split and sheet.status in ("done", "skipped") else "not_started"
    existing = {e.label.lower() for e in sheet.exercises}
    sort = max((e.sort for e in sheet.exercises), default=0)
    for p in parsed:
        if p.label.lower() in existing:
            continue
        sort += 1
        sheet.exercises.append(
            Exercise(
                label=p.label, sort=sort, effort=p.effort, optional=p.optional,
                status=inherited, confidence=sheet.confidence if inherited == "done" else None,
            )
        )
    if first_split and sheet.book_id is None:
        sheet.book = book_exercises.guess_book(db, sheet)  # "1.1.13aceg" on a sheet citing Rosen §1.1
    db.commit()
    return sheet


@router.patch("/exercises/{exercise_id}", response_model=ExerciseOut)
def update_exercise(exercise_id: int, body: ExerciseUpdate, db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    if body.label:
        exercise.label = body.label.strip()
    if body.effort:
        exercise.effort = body.effort
    if body.optional is not None:
        exercise.optional = body.optional
    if body.prompt_md is not None:
        exercise.prompt_md = body.prompt_md
    if body.status:
        _set_status(db, exercise, body.status, body.confidence)
    elif body.confidence and exercise.status == "done":
        exercise.confidence = body.confidence
    exercise.updated_at = datetime.now()
    db.commit()
    return exercise


@router.delete("/exercises/{exercise_id}", status_code=204)
def delete_exercise(exercise_id: int, db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    exercise.sheet.exercises.remove(exercise)  # delete-orphan: removes the row, keeps the session consistent
    db.commit()
    return Response(status_code=204)


# --- Progress ------------------------------------------------------------------------------


@router.get("/semesters/{slug}/progress", response_model=ProgressOut)
def semester_progress(slug: str, today: date | None = None, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    today = today or date.today()
    current = week_containing(sem.weeks(), today)
    # Outside the semester, "this week" is simply the calendar week: before it starts nothing
    # is expected yet, after it ends everything is.
    current_start = current.start if current else monday_of(today)

    sheets = db.scalars(
        select(Sheet)
        .options(selectinload(Sheet.exercises))
        .join(Course)
        .where(Course.semester_id == sem.id, Sheet.kind != "practice")  # practice never counts
        .order_by(Sheet.week_start, Sheet.id)
    ).all()

    # A test you haven't done by its deadline puts its course behind (exercise sheets are measured
    # in effort; a test is simply missed). With ?today= (time travel), as at the start of that day.
    now = datetime.now() if today == date.today() else datetime.combine(today, time.min)

    def overdue(s: Sheet) -> bool:
        return s.kind == "test" and s.status not in ("done", "skipped") and s.due_at is not None and s.due_at < now

    per_course = []
    for course in sem.courses:
        mine = [s for s in sheets if s.course_id == course.id]
        facts = [
            SheetFacts(s.week_start, s.kind, s.status, tuple(ExerciseFacts(e.effort, e.status, e.optional) for e in s.exercises))
            for s in mine
        ]
        p = course_progress(facts, current_start)
        missed = sum(map(overdue, mine))
        if missed:
            p = replace(p, state="behind")
        per_course.append((course, p, missed))

    overall = overall_weeks_behind([(c.ects, p) for c, p, _ in per_course])
    states = {p.state for _, p, _ in per_course}
    overall_state = (
        "behind" if "behind" in states
        else "no_sheets" if states <= {"no_sheets"}
        else "ahead" if states <= {"ahead", "no_sheets"}
        else "on_track"
    )

    def deadline(s: Sheet) -> DeadlineOut:
        counted = [e for e in s.exercises if e.status != "skipped"]
        return DeadlineOut(
            sheet_id=s.id, course_id=s.course_id, material_id=s.material_id, title=s.title,
            due_at=s.due_at, opens_at=s.opens_at, weight_pct=s.weight_pct, status=s.status, ai_policy=s.ai_policy,
            exercises_total=len(counted), exercises_done=sum(e.status == "done" for e in counted),
            score=s.score, score_max=s.score_max,
        )

    dated = sorted((s for s in sheets if s.due_at is not None), key=lambda s: s.due_at)

    return ProgressOut(
        today=today,
        current_week_start=current_start,
        overall_state=overall_state,
        overall_weeks_behind=overall,
        courses=[CourseProgressOut(course_id=c.id, tests_overdue=missed, **p.__dict__) for c, p, missed in per_course],
        deadlines=[deadline(s) for s in dated if s.kind == "graded"],
        tests=[deadline(s) for s in dated if s.kind == "test"],
    )
