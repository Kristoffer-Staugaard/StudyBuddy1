"""Import (or update) a semester and its courses from a TOML file.

    python -m studybuddy.import_semester semesters/2026-autumn.toml

Idempotent: matches the semester by slug and courses by code, so you can edit the file and
re-run it. Courses removed from the file are NOT deleted (that would delete their data);
the command just warns about them.
"""

import sys
import tomllib
from datetime import date
from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.db import SessionLocal
from studybuddy.models import Course, Semester


class CourseFile(BaseModel):
    model_config = ConfigDict(extra="forbid")  # catch typos in field names

    code: str
    name: str
    ects: float
    language: str = "en"
    color: str = "#6366f1"
    editors: list[str] = []
    exam_format: str = ""
    aliases: list[str] = []


class SemesterFile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str
    name: str
    start_date: date
    teaching_end_date: date
    end_date: date
    break_weeks: list[date] = []
    courses: list[CourseFile] = []


def import_semester(db: Session, data: SemesterFile) -> tuple[Semester, list[str]]:
    """Upsert the semester and its courses. Returns the semester and any warnings."""
    warnings: list[str] = []
    if data.start_date.weekday() != 0:
        warnings.append(f"start_date {data.start_date} is not a Monday; weeks start on its Monday.")
    for b in data.break_weeks:
        if b.weekday() != 0:
            warnings.append(f"break week {b} is not a Monday; its whole week is treated as a break.")

    sem = db.scalar(select(Semester).where(Semester.slug == data.slug))
    if sem is None:
        sem = Semester(slug=data.slug)
        db.add(sem)
    sem.name = data.name
    sem.start_date = data.start_date
    sem.teaching_end_date = data.teaching_end_date
    sem.end_date = data.end_date
    sem.break_weeks = [b.isoformat() for b in data.break_weeks]

    existing = {c.code: c for c in sem.courses}
    for cf in data.courses:
        course = existing.get(cf.code)
        if course is None:
            course = Course(code=cf.code)
            sem.courses.append(course)
        for field, value in cf.model_dump().items():
            setattr(course, field, value)

    missing = set(existing) - {cf.code for cf in data.courses}
    for code in sorted(missing):
        warnings.append(f"course {code} is in the database but not in the file; kept it.")

    db.commit()
    return sem, warnings


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__)
        return 2
    path = Path(argv[1])
    try:
        data = SemesterFile.model_validate(tomllib.loads(path.read_text()))
    except FileNotFoundError:
        print(f"File not found: {path}")
        return 1
    except (tomllib.TOMLDecodeError, ValidationError) as e:
        print(f"Invalid semester file {path}:\n{e}")
        return 1

    with SessionLocal() as db:
        sem, warnings = import_semester(db, data)
        for w in warnings:
            print(f"warning: {w}")
        print(f"Imported {sem.name} ({sem.slug}) with {len(sem.courses)} courses.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
