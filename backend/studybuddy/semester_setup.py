"""Setting up semesters and courses in the app, with help from itslearning's calendar.

The calendar (see timetable.py) holds every class of your starred courses, months ahead, and
each class's title names its course and term: "DS827: Lineær Algebra for Data Science, efterår
26. f: Common lessons - Odense U1". That is enough to suggest a new semester: the first and last
week with classes, the weeks without any (breaks), and the courses. Exams aren't in it, so the end
of the exam period is estimated (end of June / end of January) and marked as such until you set it.

Once a semester exists, its classes are stored as usual, and `calendar_check` compares the two:
classes after the last teaching week, a week without classes that isn't a break, and so on. Each
difference comes with the change that fixes it; nothing changes until you apply it.
"""

import re
import urllib.error
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import exists, select
from sqlalchemy.orm import Session

from studybuddy import timetable
from studybuddy.api import _all_semesters, _detail
from studybuddy.common import get_or_404, get_semester
from studybuddy.config import settings
from studybuddy.db import get_session
from studybuddy.models import AppState, ClassSession, Course, Material, Semester, Sheet, Topic, Video
from studybuddy.schemas import (
    CalendarCheckItem, CourseIn, CourseOut, CoursePatch, SemesterDetail, SemesterIn, SemesterPatch,
    SemesterSuggestion, SuggestedCourse,
)
from studybuddy.weeks import monday_of, pick_current

router = APIRouter()

TEACHING_WEEKS = 14  # SDU's usual semester, used when the last teaching week isn't given
PALETTE = ["#6366f1", "#10b981", "#f59e0b", "#f43f5e", "#0ea5e9", "#a855f7", "#14b8a6", "#f97316"]
_TERM = re.compile(r"\b(efterår|forår|autumn|fall|spring)\s+(\d{2})\b", re.I)
_DISMISSED = "calendar_check_dismissed"  # app_state: {slug: [item ids you said no to]}


# --- Dates ---------------------------------------------------------------------------------


def season_of(start: date) -> str:
    return "spring" if start.month <= 6 else "autumn"


def default_teaching_end(start: date, breaks: set[date]) -> date:
    """The Friday of the 14th teaching week, skipping break weeks."""
    monday, n = monday_of(start), 0
    while True:
        if monday not in breaks:
            n += 1
            if n == TEACHING_WEEKS:
                return monday + timedelta(days=4)
        monday += timedelta(weeks=1)


def estimated_end(start: date, teaching_end: date) -> date:
    """Exams end by the end of June (spring) or January (autumn) at SDU."""
    guess = date(start.year, 6, 30) if season_of(start) == "spring" else date(start.year + 1, 1, 31)
    return max(guess, teaching_end + timedelta(weeks=4))


def _week_label(d: date) -> str:
    return f"week {d.isocalendar().week}"


def _day_label(d: date) -> str:
    return f"{d:%a} {d.day} {d:%b}"


def _check_dates(db: Session, sem: Semester) -> None:
    """Order, breaks inside teaching, and no overlap with another semester (a class would belong
    to both). A neighbour whose end of exams is only estimated is moved out of the way instead."""
    if sem.teaching_end_date < sem.start_date:
        raise HTTPException(422, "The last teaching week is before the first.")
    if sem.end_date < sem.teaching_end_date:
        raise HTTPException(422, "The exam period ends before teaching does.")
    for b in sem.break_weeks:
        if not sem.start_date <= date.fromisoformat(b) <= sem.teaching_end_date:
            raise HTTPException(422, f"Break {_week_label(date.fromisoformat(b))} is outside the teaching weeks.")
    for other in _all_semesters(db):
        if other is sem or other.end_date < sem.start_date or sem.end_date < other.start_date:
            continue
        if other.start_date < sem.start_date and other.end_date_estimated and other.teaching_end_date < sem.start_date:
            other.end_date = sem.start_date - timedelta(days=1)  # its exams were a guess anyway
        elif sem.start_date < other.start_date and sem.end_date_estimated and sem.teaching_end_date < other.start_date:
            sem.end_date = other.start_date - timedelta(days=1)
        else:
            raise HTTPException(
                409,
                f"These dates overlap {other.name} ({other.start_date:%d %b %Y} – {other.end_date:%d %b %Y}). "
                "Semesters can't overlap: a class would belong to both.",
            )


def _checked(db: Session, sem: Semester) -> None:
    """_check_dates, undoing the half-made change when it refuses."""
    try:
        _check_dates(db, sem)
    except HTTPException:
        db.rollback()
        raise


def _apply_patch(db: Session, sem: Semester, patch: SemesterPatch) -> None:
    if patch.name is not None:
        sem.name = patch.name.strip()
    if patch.start_date is not None:
        sem.start_date = monday_of(patch.start_date)
    if patch.teaching_end_date is not None:
        sem.teaching_end_date = patch.teaching_end_date
    if patch.end_date is not None:
        sem.end_date, sem.end_date_estimated = patch.end_date, False
    if patch.break_weeks is not None:
        sem.break_weeks = sorted({monday_of(b).isoformat() for b in patch.break_weeks})
    _checked(db, sem)


def _semester_detail(db: Session, sem: Semester) -> SemesterDetail:
    today = date.today()
    return _detail(sem, today, is_current=sem is pick_current(_all_semesters(db), today))


def _resync(db: Session) -> None:
    """Classes are filed under a semester's courses by date: fetch them again after a change."""
    try:
        timetable.sync(db, force=True)
    except Exception:  # never lose the change itself over the calendar
        db.rollback()


# --- Reading the calendar ------------------------------------------------------------------


def _local_day(utc: datetime) -> date:
    return utc.replace(tzinfo=UTC).astimezone(ZoneInfo(settings.timezone)).date()


def term_of(summary: str) -> tuple[str, str, int] | None:
    """("forår 27", "spring", 2027) from a class title, or None."""
    m = _TERM.search(summary)
    if m is None:
        return None
    season = "autumn" if m[1].lower() in ("efterår", "autumn", "fall") else "spring"
    return m[0], season, 2000 + int(m[2])


def _course_parts(summary: str) -> tuple[list[str], str]:
    """The codes before the first colon, and the course name if the title has one:
    "DS830, DM857: Introduktion til programmering, efterår 26: f - …" → (["DS830", "DM857"], "Introduktion til programmering").
    "MM537, DM547, DM549, DS820, efterår 26: f - …" → ([…, "DS820"], "")."""
    head, _, rest = summary.partition(":")
    codes = timetable._CODE.findall(head)
    name = ""
    term = _TERM.search(rest)
    if term and not _TERM.search(head):
        name = rest[: term.start()].strip(" ,.")
    return codes, name


def _pick_code(codes: list[str], usual_prefixes: Counter[str]) -> str:
    """A class listed under several courses' codes is yours under the one that looks like your
    other courses (DS820, not MM537); the first code when there's nothing to go by."""
    return max(codes, key=lambda c: (usual_prefixes[c[:2]], -codes.index(c)))


def suggest(events: list[timetable.FeedEvent], semesters: list[Semester], today: date) -> SemesterSuggestion | None:
    """The earliest term in the calendar that isn't a semester in StudyBuddy yet."""
    slugs = {s.slug for s in semesters}
    taken = [(s.start_date - timedelta(days=7), s.end_date) for s in semesters]
    by_term: dict[tuple[str, str, int], list[timetable.FeedEvent]] = {}
    for e in events:
        term = term_of(e.summary)
        if term is not None:
            by_term.setdefault(term, []).append(e)

    candidates = []
    for (label, season, year), evs in by_term.items():
        days = sorted(_local_day(e.starts_at) for e in evs)
        if f"{year}-{season}" in slugs or any(lo <= days[0] <= hi for lo, hi in taken):
            continue
        candidates.append((days[0], label, season, year, evs, days))
    if not candidates:
        return None
    first, label, season, year, evs, days = min(candidates, key=lambda c: c[0])

    start, last = monday_of(first), days[-1]
    with_classes = {monday_of(d) for d in days}
    breaks, monday = [], start
    while monday < monday_of(last):
        if monday not in with_classes:
            breaks.append(monday)
        monday += timedelta(weeks=1)
    earliest_in_feed = min(_local_day(e.starts_at) for e in events)

    known = {c.code: c for s in semesters for c in s.courses}  # later semesters win
    parts = [_course_parts(e.summary) for e in evs]
    # Your earlier courses' prefixes count most; then how common a prefix is in this term's codes
    # (DS803, DS827, DS830 make "MM537, DM547, DM549, DS820" yours as DS820).
    usual = Counter({p: 100 * n for p, n in Counter(code[:2] for code in known).items()})
    usual.update(code[:2] for code in {c for codes, _ in parts for c in codes})
    groups: dict[str, tuple[list[str], str, int]] = {}
    for codes, name in parts:
        if not codes:
            continue
        code = _pick_code(codes, usual)
        _, old_name, n = groups.get(code, (codes, "", 0))
        groups[code] = (codes, old_name or name, n + 1)
    courses: list[SuggestedCourse] = []
    used: set[str] = set()
    for code, (codes, name, n) in sorted(groups.items()):
        before = known.get(code)
        free = [c for c in PALETTE if c not in used] or PALETTE
        color = before.color if before and before.color not in used else free[0]
        used.add(color)
        courses.append(SuggestedCourse(
            code=code, other_codes=[c for c in codes if c != code], name=name or (before.name if before else ""),
            color=color, classes=n, known=CourseOut.model_validate(before) if before else None,
        ))

    return SemesterSuggestion(
        slug=f"{year}-{season}", name=f"{season.capitalize()} {year}", term=label,
        start_date=start, start_may_be_earlier=first <= earliest_in_feed and first < today,
        teaching_end_date=last, end_date=estimated_end(start, last),
        break_weeks=breaks, courses=courses,
    )


def _read_feed() -> list[timetable.FeedEvent]:
    if not settings.itslearning_calendar:
        raise HTTPException(404, "No itslearning calendar link yet: add ITSLEARNING_CALENDAR to .env.")
    try:
        return timetable.parse(timetable.fetch(settings.itslearning_calendar))
    except urllib.error.HTTPError as e:  # never say the link: it's private
        raise HTTPException(502, f"itslearning refused the calendar link (HTTP {e.code}).") from None
    except OSError:
        raise HTTPException(502, "Couldn't reach itslearning. Try again in a moment.") from None
    except ValueError:
        raise HTTPException(502, "itslearning sent something that isn't a calendar.") from None


# --- Comparing a semester with the calendar -----------------------------------------------


def calendar_check(db: Session, sem: Semester) -> list[CalendarCheckItem]:
    """Differences between the semester and its classes. Only the stretch the calendar covers is
    judged: it reaches ~2 weeks back, so earlier weeks are never called "without classes"."""
    sessions = db.scalars(
        select(ClassSession).where(ClassSession.course_id.in_([c.id for c in sem.courses]))
    ).all()
    if not sessions:
        return []
    days = sorted(_local_day(s.starts_at) for s in sessions)  # cancelled ones count: a cancelled class isn't a break
    first, last = days[0], days[-1]
    with_classes = Counter(monday_of(d) for d in days)
    breaks = [date.fromisoformat(b) for b in sem.break_weeks]
    items = []

    if first < sem.start_date:
        start = monday_of(first)
        items.append(CalendarCheckItem(
            id=f"start:{start}",
            message=f"itslearning has classes from {_day_label(first)} ({_week_label(first)}), "
                    f"but teaching starts in {_week_label(sem.start_date)}.",
            change=SemesterPatch(start_date=start),
        ))
    if last > sem.teaching_end_date:
        items.append(CalendarCheckItem(
            id=f"teaching_end:{last}",
            message=f"itslearning has classes until {_day_label(last)} ({_week_label(last)}), "
                    f"but teaching ends in {_week_label(sem.teaching_end_date)}.",
            change=SemesterPatch(teaching_end_date=last),
        ))
    monday = max(monday_of(first), sem.start_date)
    while monday < min(monday_of(last), monday_of(sem.teaching_end_date)):
        if monday not in with_classes and monday not in breaks:
            items.append(CalendarCheckItem(
                id=f"break:{monday}",
                message=f"itslearning has no classes in {_week_label(monday)} "
                        f"({_day_label(monday)} – {_day_label(monday + timedelta(days=4))}). Is it a break?",
                change=SemesterPatch(break_weeks=sorted([*breaks, monday])),
            ))
        monday += timedelta(weeks=1)
    for b in breaks:
        if with_classes[b]:
            items.append(CalendarCheckItem(
                id=f"not_break:{b}",
                message=f"{_week_label(b).capitalize()} is a break, but itslearning has "
                        f"{with_classes[b]} class{'es' if with_classes[b] > 1 else ''} in it. Is it a teaching week?",
                change=SemesterPatch(break_weeks=[x for x in breaks if x != b]),
            ))

    state = db.get(AppState, _DISMISSED)
    dismissed = set(state.value.get(sem.slug, [])) if state else set()
    return [i for i in items if i.id not in dismissed]


# --- Endpoints -----------------------------------------------------------------------------


@router.get("/semester-setup/suggestion", response_model=SemesterSuggestion)
def get_suggestion(today: date | None = None, db: Session = Depends(get_session)):
    found = suggest(_read_feed(), _all_semesters(db), today or date.today())
    if found is None:
        raise HTTPException(
            404,
            "Your itslearning calendar has no classes for a semester that isn't here yet. They show up once "
            "next semester's timetable is out and you've starred its courses.",
        )
    return found


@router.post("/semesters", response_model=SemesterDetail, status_code=201)
def create_semester(body: SemesterIn, db: Session = Depends(get_session)):
    start = monday_of(body.start_date)
    slug = body.slug or f"{start.year}-{season_of(start)}"
    if db.scalar(select(Semester).where(Semester.slug == slug)):
        raise HTTPException(409, f"There is already a semester '{slug}'.")
    codes = [c.code for c in body.courses]
    if len(codes) != len(set(codes)):
        raise HTTPException(422, "Two courses have the same code.")
    breaks = {monday_of(b) for b in body.break_weeks}
    teaching_end = body.teaching_end_date or default_teaching_end(start, breaks)
    sem = Semester(
        slug=slug, name=body.name.strip(), start_date=start, teaching_end_date=teaching_end,
        end_date=body.end_date or estimated_end(start, teaching_end), end_date_estimated=body.end_date is None,
        break_weeks=sorted(b.isoformat() for b in breaks),
    )
    sem.courses = [Course(**c.model_dump()) for c in body.courses]
    _checked(db, sem)  # before adding it, so it isn't saved half-checked
    db.add(sem)
    db.commit()
    _resync(db)
    return _semester_detail(db, sem)


@router.patch("/semesters/{slug}", response_model=SemesterDetail)
def update_semester(slug: str, patch: SemesterPatch, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    _apply_patch(db, sem, patch)
    db.commit()
    _resync(db)
    return _semester_detail(db, sem)


def _course_has_work(db: Session, course: Course) -> bool:
    return any(
        db.scalar(select(exists().where(model.course_id == course.id)))
        for model in (Material, Sheet, Topic, Video)
    )


@router.delete("/semesters/{slug}", status_code=204)
def delete_semester(slug: str, db: Session = Depends(get_session)):
    """Only an empty semester (a mistake, a test): one with material, sheets or notes stays."""
    sem = get_semester(db, slug)
    if any(_course_has_work(db, c) for c in sem.courses):
        raise HTTPException(409, f"{sem.name} has material, sheets or notes, so it can't be deleted.")
    db.delete(sem)  # its courses go with it, and their classes (ON DELETE CASCADE)
    state = db.get(AppState, _DISMISSED)
    if state and slug in state.value:
        state.value = {k: v for k, v in state.value.items() if k != slug}
    db.commit()
    return Response(status_code=204)


@router.post("/semesters/{slug}/courses", response_model=CourseOut, status_code=201)
def add_course(slug: str, body: CourseIn, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    if any(c.code == body.code for c in sem.courses):
        raise HTTPException(409, f"{sem.name} already has {body.code}.")
    course = Course(**body.model_dump())
    sem.courses.append(course)
    db.commit()
    _resync(db)
    return course


@router.patch("/courses/{course_id}", response_model=CourseOut)
def update_course(course_id: int, patch: CoursePatch, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, course_id)
    for field, value in patch.model_dump(exclude_none=True).items():
        setattr(course, field, value)
    db.commit()
    return course


@router.delete("/courses/{course_id}", status_code=204)
def delete_course(course_id: int, db: Session = Depends(get_session)):
    """Only a course without material, sheets or notes; its classes go with it (they come back
    from itslearning if you add it again)."""
    course = get_or_404(db, Course, course_id)
    if _course_has_work(db, course):
        raise HTTPException(409, f"{course.code} has material, sheets or notes, so it can't be deleted.")
    course.semester.courses.remove(course)  # deleted as an orphan, and gone from the loaded list too
    db.commit()
    return Response(status_code=204)


@router.get("/semesters/{slug}/calendar-check", response_model=list[CalendarCheckItem])
def get_calendar_check(slug: str, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    timetable.sync(db)
    return calendar_check(db, sem)


def _find_item(db: Session, sem: Semester, item_id: str) -> CalendarCheckItem:
    item = next((i for i in calendar_check(db, sem) if i.id == item_id), None)
    if item is None:
        raise HTTPException(404, "That difference with itslearning is gone already.")
    return item


@router.post("/semesters/{slug}/calendar-check/{item_id}/apply", response_model=SemesterDetail)
def apply_calendar_item(slug: str, item_id: str, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    _apply_patch(db, sem, _find_item(db, sem, item_id).change)
    db.commit()
    _resync(db)
    return _semester_detail(db, sem)


@router.post("/semesters/{slug}/calendar-check/{item_id}/dismiss", status_code=204)
def dismiss_calendar_item(slug: str, item_id: str, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    _find_item(db, sem, item_id)
    state = db.get(AppState, _DISMISSED) or AppState(key=_DISMISSED, value={})
    db.add(state)
    state.value = {**state.value, slug: sorted({*state.value.get(slug, []), item_id})}  # a new dict: JSON changes are only seen on assignment
    db.commit()
    return Response(status_code=204)
