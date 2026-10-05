"""Semester calendar logic. Pure functions on dates — no database, easy to unit-test.

Weeks are identified by their Monday date, so they stay correct across New Year.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal, Protocol, TypeVar

Phase = Literal["upcoming", "teaching", "break", "exams", "finished"]
WeekKind = Literal["teaching", "break", "exam"]


@dataclass(frozen=True)
class Week:
    start: date  # Monday
    iso_year: int
    iso_week: int
    teaching_no: int | None  # 1-based teaching week number; None for break and exam weeks
    kind: WeekKind

    @property
    def is_break(self) -> bool:
        return self.kind == "break"


def monday_of(d: date) -> date:
    return d - timedelta(days=d.weekday())


def semester_weeks(
    start_date: date, teaching_end_date: date, end_date: date, break_weeks: Iterable[date]
) -> list[Week]:
    """Every week of the semester: teaching and break weeks, then the exam period."""
    breaks = {monday_of(b) for b in break_weeks}
    weeks: list[Week] = []
    teaching_no = 0
    monday = monday_of(start_date)
    while monday <= end_date:
        number: int | None = None
        if monday > teaching_end_date:
            kind: WeekKind = "exam"
        elif monday in breaks:
            kind = "break"
        else:
            kind = "teaching"
            teaching_no += 1
            number = teaching_no
        iso_year, iso_week, _ = monday.isocalendar()
        weeks.append(Week(monday, iso_year, iso_week, number, kind))
        monday += timedelta(weeks=1)
    return weeks


def week_containing(weeks: Sequence[Week], today: date) -> Week | None:
    monday = monday_of(today)
    return next((w for w in weeks if w.start == monday), None)


def semester_phase(
    start_date: date, teaching_end_date: date, end_date: date, weeks: Sequence[Week], today: date
) -> Phase:
    if today < start_date:
        return "upcoming"
    if today > end_date:
        return "finished"
    if today > teaching_end_date:
        return "exams"
    week = week_containing(weeks, today)
    return "break" if week is not None and week.is_break else "teaching"


class HasPeriod(Protocol):
    start_date: date
    end_date: date


P = TypeVar("P", bound=HasPeriod)


def pick_current(semesters: Sequence[P], today: date) -> P | None:
    """The semester to show by default: the one containing today, else the next upcoming
    (so a freshly created semester takes over during the summer), else the latest past one."""
    active = [s for s in semesters if s.start_date <= today <= s.end_date]
    if active:
        return max(active, key=lambda s: s.start_date)
    upcoming = [s for s in semesters if s.start_date > today]
    if upcoming:
        return min(upcoming, key=lambda s: s.start_date)
    return max(semesters, key=lambda s: s.end_date, default=None)
