"""How far behind or ahead you are. Pure functions on plain data, no database.

Rules:
  - Only exercise sheets count (graded items have deadlines instead; a test that's overdue and
    not done also makes its course "behind", see sheets.semester_progress).
  - A sheet is *expected* once its week is over: on Monday of week 41, everything from week 40
    and earlier should be done. Break weeks shift nothing, they just have no sheets.
  - Work is measured in effort (S=1, M=2, L=4). Optional and skipped exercises don't count.
  - A sheet that isn't split into exercises counts as one exercise of average size.
  - "Weeks behind" = unfinished expected effort / the course's average effort per week.
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from typing import Literal

EFFORT_WEIGHT = {"S": 1.0, "M": 2.0, "L": 4.0}

State = Literal["behind", "on_track", "ahead", "no_sheets"]


@dataclass(frozen=True)
class ExerciseFacts:
    effort: str
    status: str
    optional: bool = False


@dataclass(frozen=True)
class SheetFacts:
    week_start: date
    kind: str  # "exercise" | "graded" | "test"
    status: str  # used when the sheet has no exercises
    exercises: tuple[ExerciseFacts, ...] = ()


@dataclass(frozen=True)
class CourseProgress:
    state: State
    expected_effort: float  # work from past weeks that counts
    done_effort: float  # ... of which done
    behind_effort: float
    weeks_behind: float | None  # None when there's nothing to compare with
    sheets_behind: int  # past sheets with unfinished work
    current_total: float  # this week's work
    current_done: float
    unsplit_sheets: int  # sheets not split into exercises yet (less precise tracking)


@dataclass(frozen=True)
class _Unit:
    weight: float
    done: bool


def _counted_units(sheet: SheetFacts, implicit_weight: float) -> list[_Unit]:
    if not sheet.exercises:
        if sheet.status == "skipped":
            return []
        return [_Unit(implicit_weight, sheet.status == "done")]
    return [
        _Unit(EFFORT_WEIGHT.get(e.effort, 2.0), e.status == "done")
        for e in sheet.exercises
        if not e.optional and e.status != "skipped"
    ]


def course_progress(sheets: Sequence[SheetFacts], current_week_start: date) -> CourseProgress:
    exercise_sheets = [s for s in sheets if s.kind == "exercise"]
    if not exercise_sheets:
        return CourseProgress("no_sheets", 0, 0, 0, None, 0, 0, 0, 0)

    # An unsplit sheet weighs as much as an average split sheet of this course.
    split_sizes = [
        sum(u.weight for u in _counted_units(s, 0)) for s in exercise_sheets if s.exercises
    ]
    implicit = sum(split_sizes) / len(split_sizes) if split_sizes else EFFORT_WEIGHT["M"]
    implicit = implicit or EFFORT_WEIGHT["M"]
    units = {id(s): _counted_units(s, implicit) for s in exercise_sheets}

    def total(s: SheetFacts) -> float:
        return sum(u.weight for u in units[id(s)])

    def done(s: SheetFacts) -> float:
        return sum(u.weight for u in units[id(s)] if u.done)

    expected = [s for s in exercise_sheets if s.week_start < current_week_start]
    current = [s for s in exercise_sheets if s.week_start == current_week_start]
    expected_effort = sum(map(total, expected))
    done_effort = sum(map(done, expected))
    behind_effort = expected_effort - done_effort
    current_total = sum(map(total, current))
    current_done = sum(map(done, current))

    # Average weekly workload, over the weeks that have sheets so far.
    per_week: dict[date, float] = defaultdict(float)
    for s in exercise_sheets:
        if s.week_start <= current_week_start:
            per_week[s.week_start] += total(s)
    weekly = sum(per_week.values()) / len(per_week) if per_week else 0
    weeks_behind = round(behind_effort / weekly, 1) if weekly else None

    if behind_effort > 0:
        state: State = "behind"
    elif current_total > 0 and current_done >= current_total:
        state = "ahead"
    else:
        state = "on_track"

    return CourseProgress(
        state=state,
        expected_effort=expected_effort,
        done_effort=done_effort,
        behind_effort=behind_effort,
        weeks_behind=weeks_behind,
        sheets_behind=sum(1 for s in expected if done(s) < total(s)),
        current_total=current_total,
        current_done=current_done,
        unsplit_sheets=sum(1 for s in exercise_sheets if not s.exercises),
    )


def overall_weeks_behind(courses: Sequence[tuple[float, CourseProgress]]) -> float | None:
    """ECTS-weighted average of weeks behind, over courses that have sheets."""
    measured = [(ects, p.weeks_behind) for ects, p in courses if p.weeks_behind is not None]
    total_ects = sum(ects for ects, _ in measured)
    if not total_ects:
        return None
    return round(sum(ects * wb for ects, wb in measured) / total_ects, 1)
