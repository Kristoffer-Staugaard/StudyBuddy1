"""The class timetable, from the itslearning calendar feed.

itslearning publishes each student's calendar as an iCalendar feed: the "Subscribe" link, kept in
.env. At SDU it holds the timetable of your starred courses (lectures, exercise classes, labs)
with room, teacher and often the session's topic. It has no hand-in or test deadlines, so those
stay manual.

The feed is fetched at most once an hour, when the dashboard asks. Every event has a permanent
UID, so fetching again updates sessions instead of duplicating them. The feed only reaches about
two weeks back; older sessions are kept here, so past topics stay visible.

What itslearning's events look like (parsed below):
    SUMMARY      "MM537, DM547, DM549, DS820, efterår 26: h1e - Team lessons  - Odense U44"
                 "DS827: Lineær Algebra for Data Science, efterår 26. f: Common lessons - Odense U1"
    DESCRIPTION  "Odense U55 Teresa Anna Steiner\\r" newline, blank line, "Functions (section 2.3)"
"""

import re
import ssl
import threading
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

import certifi
import icalendar
from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.common import get_or_404, get_semester
from studybuddy.config import settings
from studybuddy.db import get_session
from studybuddy.guess import CourseRef, guess_course, words
from studybuddy.models import ClassSession, Course, FeedSync, Material, Semester, Sheet
from studybuddy.schemas import ClassSessionOut, SessionLink, TimetableOut, TimetableStatus
from studybuddy.weeks import monday_of

router = APIRouter()

FEED = "itslearning"
FRESH_FOR = timedelta(hours=1)  # the timetable rarely changes
RETRY_AFTER = timedelta(minutes=10)  # after a failed fetch

_KINDS = [  # (kind, pattern on the summary), first match wins
    ("lecture", re.compile(r"common lessons|forelæsning", re.I)),
    ("exercise_class", re.compile(r"team lessons|holdundervisning|eksaminatorie", re.I)),
    ("lab", re.compile(r"\blab", re.I)),
]
_TEAM = re.compile(r"\b([a-z]\d+[a-z]?)\s*-\s*(?:team|lab)", re.I)  # "h1e - Team lessons"
_CODE = re.compile(r"\b[A-Z]{2}\d{3}\b")
_CANCELLED = re.compile(r"\b(cancel+ed|aflyst)\b", re.I)
# What a topic can name: "Chapter 5" (slides), "Exercise Set 2" / "sheet 3" (exercise sheets).
# Not "exercise 2.2.9": that's a book exercise.
_CHAPTER = re.compile(r"\b(?:chapter|kapitel)\s+(\d+)\b", re.I)
_SET = re.compile(r"\b(?:set|sheet|opgavesæt|ugeseddel)\s+(\d+)(?!\d|\.\d)", re.I)

_lock = threading.Lock()  # two requests at once shouldn't both fetch


@dataclass(frozen=True)
class FeedEvent:
    uid: str
    summary: str
    starts_at: datetime  # UTC, naive (like everything stored in SQLite)
    ends_at: datetime
    kind: str
    team: str | None
    room: str
    teacher: str
    topic: str
    cancelled: bool


def fetch(url: str) -> bytes:
    url = re.sub(r"^webcal://", "https://", url.strip(), flags=re.I)  # webcal:// is https for calendar apps
    # itslearning refuses Python's default User-Agent. certifi: python.org's Python ships without
    # trusted certificates.
    request = urllib.request.Request(url, headers={"User-Agent": "StudyBuddy (personal study app)"})
    context = ssl.create_default_context(cafile=certifi.where())
    with urllib.request.urlopen(request, timeout=20, context=context) as response:
        return response.read(10_000_000)


def parse(ics: bytes) -> list[FeedEvent]:
    """Raises ValueError if it isn't a calendar."""
    tz = ZoneInfo(settings.timezone)
    events = []
    for ev in icalendar.Calendar.from_ical(ics).walk("VEVENT"):
        start = ev.decoded("DTSTART")
        end = ev.decoded("DTEND") if "DTEND" in ev else start
        if not isinstance(start, datetime) or "UID" not in ev:
            continue  # all-day entries aren't classes
        summary = " ".join(str(ev.get("SUMMARY", "")).split())
        # The description's line breaks arrive as a literal "\r" plus newlines.
        lines = str(ev.get("DESCRIPTION", "")).replace("\\r", "").replace("\r", "").split("\n")
        first, rest = lines[0].strip(), [line.strip() for line in lines[1:]]
        room = summary.rsplit(" - ", 1)[1].strip() if " - " in summary else first
        topic = "\n".join(line for line in rest if line)
        team = _TEAM.search(summary)
        events.append(FeedEvent(
            uid=str(ev["UID"]),
            summary=summary,
            starts_at=_utc(start, tz),
            ends_at=_utc(end, tz),
            kind=next((kind for kind, pattern in _KINDS if pattern.search(summary)), "other"),
            team=team[1] if team else None,
            room=room[:128],
            teacher=first.removeprefix(room).strip()[:128],
            topic=topic,
            cancelled=bool(_CANCELLED.search(topic)),
        ))
    return events


def _utc(dt: datetime, tz: ZoneInfo) -> datetime:
    aware = dt if dt.tzinfo else dt.replace(tzinfo=tz)  # "floating" times are local
    return aware.astimezone(UTC).replace(tzinfo=None)


def match_course(summary: str, courses: list[Course]) -> Course | None:
    """By course code ("MM537, DM547, DM549, DS820, …" is DS820), else by name or alias."""
    codes = set(_CODE.findall(summary))
    for course in courses:
        if course.code in codes:
            return course
    refs = [CourseRef(c.id, c.code, c.name, tuple(c.aliases)) for c in courses]
    course_id, _ = guess_course([(words(summary), "title")], "", refs, None)
    return next((c for c in courses if c.id == course_id), None)


def store(db: Session, events: list[FeedEvent]) -> None:
    tz = ZoneInfo(settings.timezone)
    semesters = db.scalars(select(Semester)).all()
    rows = {row.uid: row for row in db.scalars(select(ClassSession))}
    in_feed: set[str] = set()
    for e in events:
        day = e.starts_at.replace(tzinfo=UTC).astimezone(tz).date()
        sem = next((s for s in semesters if s.start_date - timedelta(days=7) <= day <= s.end_date), None)
        course = match_course(e.summary, sem.courses) if sem else None
        if course is None:
            continue  # a course that isn't in StudyBuddy
        in_feed.add(e.uid)
        row = rows.get(e.uid)
        if row is None:
            row = rows[e.uid] = ClassSession(uid=e.uid)
            db.add(row)
        row.course_id, row.kind, row.team = course.id, e.kind, e.team
        row.starts_at, row.ends_at = e.starts_at, e.ends_at
        row.room, row.teacher, row.topic, row.cancelled = e.room, e.teacher, e.topic, e.cancelled
    # A session missing from the feed while its date is inside the feed's range was deleted in
    # itslearning. Older ones just fell out of the feed's window: keep them.
    if events:
        first, last = min(e.starts_at for e in events), max(e.starts_at for e in events)
        for uid, row in rows.items():
            if uid not in in_feed and first <= row.starts_at <= last:
                db.delete(row)


def sync(db: Session, force: bool = False, now: datetime | None = None) -> None:
    """Fetch the feed if it's due (or forced). Problems end up in FeedSync.error."""
    if not settings.itslearning_calendar:
        return
    now = now or datetime.now(UTC).replace(tzinfo=None)
    with _lock:
        state = db.get(FeedSync, FEED)
        if state and not force and now - state.tried_at < (RETRY_AFTER if state.error else FRESH_FOR):
            return
        if state is None:
            state = FeedSync(name=FEED, tried_at=now)
            db.add(state)
        state.tried_at = now
        # Error messages never include the link: it's private.
        try:
            events = parse(fetch(settings.itslearning_calendar))
        except urllib.error.HTTPError as e:
            state.error = (
                f"itslearning refused the calendar link (HTTP {e.code}). If it was reset, copy the new one "
                "from itslearning → Calendar → … → Subscribe into .env."
            )
        except OSError:  # includes URLError and timeouts
            state.error = "Couldn't reach itslearning. Showing the last copy."
        except ValueError:
            state.error = "itslearning sent something that isn't a calendar."
        else:
            store(db, events)
            state.synced_at, state.error = now, None
        db.commit()


def status(db: Session) -> TimetableStatus:
    state = db.get(FeedSync, FEED)
    return TimetableStatus(
        configured=bool(settings.itslearning_calendar),
        synced_at=state.synced_at if state else None,
        error=state.error if state else None,
    )


def week_sessions(db: Session, sem: Semester, monday: date) -> list[ClassSession]:
    """Sessions in the week starting `monday`, local time (a Monday 00:30 class is that week's)."""
    tz = ZoneInfo(settings.timezone)
    start, end = (
        datetime.combine(d, time(), tz).astimezone(UTC).replace(tzinfo=None)
        for d in (monday, monday + timedelta(days=7))
    )
    return list(db.scalars(
        select(ClassSession)
        .where(ClassSession.course_id.in_([c.id for c in sem.courses]))
        .where(ClassSession.starts_at >= start, ClassSession.starts_at < end)
        .order_by(ClassSession.starts_at)
    ))


def _utc_now(today: date | None = None) -> datetime:
    """Now, or the start of `today` (the ?today= time travel used for testing)."""
    if today is None:
        return datetime.now(UTC).replace(tzinfo=None)
    return datetime.combine(today, time(), ZoneInfo(settings.timezone)).astimezone(UTC).replace(tzinfo=None)


def upcoming(db: Session, sem: Semester, days: int = 7, today: date | None = None) -> list[ClassSession]:
    """Sessions that haven't ended yet and start within `days`."""
    now = _utc_now(today)
    return list(db.scalars(
        select(ClassSession)
        .where(ClassSession.course_id.in_([c.id for c in sem.courses]))
        .where(ClassSession.ends_at > now, ClassSession.starts_at < now + timedelta(days=days))
        .order_by(ClassSession.starts_at)
    ))


def with_links(db: Session, sessions: list[ClassSession]) -> list[ClassSessionOut]:
    """Add what goes with each session: a lecture's slides, an exercise class's sheet. Something
    the topic names ("Chapter 5", "Exercise Set 2") wins; otherwise the course's material for the
    same week."""
    course_ids = {s.course_id for s in sessions}
    lectures = db.scalars(
        select(Material).where(Material.course_id.in_(course_ids), Material.kind == "lecture").order_by(Material.title)
    ).all()
    sheets = db.scalars(
        select(Sheet).where(Sheet.course_id.in_(course_ids), Sheet.kind == "exercise").order_by(Sheet.title)
    ).all()
    out = []
    for s in sessions:
        if s.kind == "lecture":
            mine = [m for m in lectures if m.course_id == s.course_id]
            links = _links(s, mine, _CHAPTER, r"\b(?:chapter|kapitel)\s+{}\b", "material")
        elif s.kind in ("exercise_class", "lab"):
            mine = [sh for sh in sheets if sh.course_id == s.course_id]
            links = _links(s, mine, _SET, r"\b(?:set|sheet|opgavesæt|ugeseddel)\s+{}\b", "sheet")
        else:
            links = []
        out.append(ClassSessionOut.model_validate(s).model_copy(update={"links": links}))
    return out


def _links(session: ClassSession, candidates, ref: re.Pattern[str], title_pattern: str, type_: str) -> list[SessionLink]:
    numbers = dict.fromkeys(ref.findall(session.topic))  # in order, without repeats
    named = [c for n in numbers for c in candidates if re.search(title_pattern.format(n), c.title, re.I)]
    if named:
        return [SessionLink(type=type_, id=c.id, title=c.title, named=True) for c in named]
    tz = ZoneInfo(settings.timezone)
    week = monday_of(session.starts_at.replace(tzinfo=UTC).astimezone(tz).date())
    return [SessionLink(type=type_, id=c.id, title=c.title, named=False) for c in candidates if c.week_start == week]


@router.get("/semesters/{slug}/timetable", response_model=TimetableOut)
def get_timetable(slug: str, week: date | None = None, today: date | None = None, db: Session = Depends(get_session)):
    sem = get_semester(db, slug)
    sync(db)
    monday = monday_of(week or today or date.today())
    return TimetableOut(
        **status(db).model_dump(),
        week_start=monday,
        sessions=with_links(db, week_sessions(db, sem, monday)),
    )


@router.get("/courses/{course_id}/next-class", response_model=ClassSessionOut | None)
def next_class(course_id: int, today: date | None = None, db: Session = Depends(get_session)):
    """The course's next class that isn't cancelled (or the one going on now)."""
    course = get_or_404(db, Course, course_id)
    sync(db)
    session = db.scalar(
        select(ClassSession)
        .where(ClassSession.course_id == course.id, ClassSession.ends_at > _utc_now(today))
        .where(ClassSession.cancelled.is_(False))
        .order_by(ClassSession.starts_at)
        .limit(1)
    )
    return with_links(db, [session])[0] if session else None


@router.post("/timetable/sync", response_model=TimetableStatus)
def sync_now(db: Session = Depends(get_session)):
    sync(db, force=True)
    return status(db)
