from dataclasses import dataclass
from datetime import date

from studybuddy.weeks import monday_of, pick_current, semester_phase, semester_weeks, week_containing

START = date(2026, 8, 31)  # Monday, ISO week 36
TEACHING_END = date(2026, 12, 11)  # Friday, week 50
END = date(2027, 1, 31)
FALL_BREAK = date(2026, 10, 12)  # week 42

WEEKS = semester_weeks(START, TEACHING_END, END, [FALL_BREAK])


def phase(today: date) -> str:
    return semester_phase(START, TEACHING_END, END, WEEKS, today)


def test_monday_of():
    assert monday_of(date(2026, 10, 5)) == date(2026, 10, 5)  # Monday
    assert monday_of(date(2026, 10, 11)) == date(2026, 10, 5)  # Sunday


def test_autumn_2026_has_14_teaching_weeks_a_break_and_an_exam_period():
    kinds = [w.kind for w in WEEKS]
    assert kinds.count("teaching") == 14
    assert kinds.count("break") == 1
    assert [w.iso_week for w in WEEKS if w.kind != "exam"] == list(range(36, 51))
    exam = [w for w in WEEKS if w.kind == "exam"]
    assert (exam[0].iso_year, exam[0].iso_week) == (2026, 51)
    assert (exam[-1].iso_year, exam[-1].iso_week) == (2027, 4)  # Monday 25 Jan


def test_break_week_has_no_number_and_numbering_continues():
    by_iso = {w.iso_week: w for w in WEEKS}
    assert by_iso[41].teaching_no == 6
    assert by_iso[42].is_break and by_iso[42].teaching_no is None
    assert by_iso[43].teaching_no == 7


def test_today_week_41():
    week = week_containing(WEEKS, date(2026, 10, 5))
    assert week is not None and week.iso_week == 41 and week.teaching_no == 6


def test_phases():
    assert phase(date(2026, 8, 20)) == "upcoming"
    assert phase(date(2026, 10, 5)) == "teaching"
    assert phase(date(2026, 10, 14)) == "break"
    assert phase(date(2027, 1, 12)) == "exams"
    assert phase(date(2027, 2, 15)) == "finished"


def test_weeks_across_new_year():
    weeks = semester_weeks(date(2026, 12, 21), date(2027, 1, 15), date(2027, 1, 22), [date(2026, 12, 28)])
    assert [(w.iso_year, w.iso_week) for w in weeks] == [(2026, 52), (2026, 53), (2027, 1), (2027, 2), (2027, 3)]
    assert [w.teaching_no for w in weeks] == [1, None, 2, 3, None]
    assert [w.kind for w in weeks] == ["teaching", "break", "teaching", "teaching", "exam"]


@dataclass
class Sem:
    slug: str
    start_date: date
    end_date: date


AUTUMN = Sem("2026-autumn", date(2026, 8, 31), date(2027, 1, 31))
SPRING = Sem("2027-spring", date(2027, 2, 1), date(2027, 6, 30))


def test_pick_current_by_date():
    sems = [AUTUMN, SPRING]
    assert pick_current(sems, date(2026, 10, 5)) is AUTUMN
    assert pick_current(sems, date(2027, 1, 20)) is AUTUMN  # exam period still counts
    assert pick_current(sems, date(2027, 3, 1)) is SPRING


def test_pick_current_between_semesters_prefers_upcoming():
    assert pick_current([SPRING, AUTUMN], date(2026, 8, 1)) is AUTUMN
    assert pick_current([SPRING], date(2027, 8, 1)) is SPRING  # nothing newer: latest past
    assert pick_current([], date(2027, 8, 1)) is None
