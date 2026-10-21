"""HTTP endpoints, mounted under /api.

Every endpoint that depends on "today" accepts ?today=YYYY-MM-DD so you can time-travel
while testing (e.g. ?today=2026-10-14 to see fall break).
"""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.db import get_session
from studybuddy.models import Semester
from studybuddy.schemas import CourseOut, SemesterDetail, SemesterSummary, WeekOut
from studybuddy.weeks import Week, pick_current, semester_phase, week_containing

router = APIRouter()


def _week_out(w: Week) -> WeekOut:
    return WeekOut(
        start=w.start, iso_year=w.iso_year, iso_week=w.iso_week, teaching_no=w.teaching_no, kind=w.kind
    )


def _summary_fields(sem: Semester, weeks: list[Week], today: date, is_current: bool) -> dict:
    return dict(
        id=sem.id, slug=sem.slug, name=sem.name, start_date=sem.start_date,
        teaching_end_date=sem.teaching_end_date, end_date=sem.end_date, end_date_estimated=sem.end_date_estimated,
        phase=semester_phase(sem.start_date, sem.teaching_end_date, sem.end_date, weeks, today),
        is_current=is_current,
    )


def _detail(sem: Semester, today: date, is_current: bool) -> SemesterDetail:
    weeks = sem.weeks()
    current = week_containing(weeks, today)
    return SemesterDetail(
        **_summary_fields(sem, weeks, today, is_current),
        today=today,
        break_weeks=[date.fromisoformat(d) for d in sem.break_weeks],
        weeks=[_week_out(w) for w in weeks],
        current_week=_week_out(current) if current else None,
        teaching_weeks_total=sum(1 for w in weeks if w.kind == "teaching"),
        courses=[CourseOut.model_validate(c) for c in sem.courses],
    )


def _all_semesters(db: Session) -> list[Semester]:
    return list(db.scalars(select(Semester).order_by(Semester.start_date)))


@router.get("/health")
def health() -> dict:
    return {"status": "ok"}


@router.get("/semesters", response_model=list[SemesterSummary])
def list_semesters(today: date | None = None, db: Session = Depends(get_session)):
    today = today or date.today()
    semesters = _all_semesters(db)
    current = pick_current(semesters, today)
    return [
        SemesterSummary(**_summary_fields(s, s.weeks(), today, s is current))
        for s in reversed(semesters)  # newest first
    ]


@router.get("/semesters/current", response_model=SemesterDetail)
def current_semester(today: date | None = None, db: Session = Depends(get_session)):
    today = today or date.today()
    current = pick_current(_all_semesters(db), today)
    if current is None:
        raise HTTPException(404, "No semesters yet — run `make import-semester`.")
    return _detail(current, today, is_current=True)


@router.get("/semesters/{slug}", response_model=SemesterDetail)
def semester_by_slug(slug: str, today: date | None = None, db: Session = Depends(get_session)):
    today = today or date.today()
    semesters = _all_semesters(db)
    sem = next((s for s in semesters if s.slug == slug), None)
    if sem is None:
        raise HTTPException(404, f"Unknown semester '{slug}'")
    return _detail(sem, today, is_current=sem is pick_current(semesters, today))
