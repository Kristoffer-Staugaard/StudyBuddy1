"""Small helpers shared by the routers."""

from datetime import date

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.models import Course, Semester


def get_semester(db: Session, slug: str) -> Semester:
    sem = db.scalar(select(Semester).where(Semester.slug == slug))
    if sem is None:
        raise HTTPException(404, f"Unknown semester '{slug}'")
    return sem


def get_or_404[T](db: Session, model: type[T], id: int) -> T:
    obj = db.get(model, id)
    if obj is None:
        raise HTTPException(404, f"Unknown {model.__name__.lower()} {id}")
    return obj


def check_week(course: Course, week_start: date) -> None:
    if week_start not in {w.start for w in course.semester.weeks()}:
        raise HTTPException(422, f"{week_start} is not the Monday of a week in {course.semester.name}")
