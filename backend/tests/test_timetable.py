import urllib.error
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import timetable
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    courses=[CourseFile(code="DS820", name="Discrete", ects=10), CourseFile(code="DS827", name="LinAlg", ects=5)],
)
LINK = "webcal://itslearning.example/Calendar/CalendarFeed.ashx?Guid=secret-guid"


def event(uid, start, summary, description, minutes=105):
    end = datetime.strptime(start, "%Y%m%dT%H%M%SZ") + timedelta(minutes=minutes)
    return "\r\n".join([
        "BEGIN:VEVENT", f"UID:{uid}@itslearning.com", f"DTSTART:{start}", f"DTEND:{end:%Y%m%dT%H%M%SZ}",
        "DTSTAMP:20261005T120000Z", "SEQUENCE:0", f"SUMMARY:{summary}", f"DESCRIPTION:{description}", "END:VEVENT",
    ])


# Same shapes as SDU's real feed: escaped commas, the description's literal "\r", a folded line.
LECTURE = event(
    "lecture", "20261006T100000Z",
    r"MM537\, DM547\, DM549\, DS820\, efterår 26: f - Common lessons - Odense U55",
    r"Odense U55 Ada Lovelace\\r\n\nFunctions (section 2.3)\, cardinality of infini" "\r\n te sets (section 2.5)",
)
CANCELLED = event(
    "team", "20261009T060000Z",
    r"DS827: Lineær Algebra for Data Science\, efterår 26. f: h3e - Team lessons  - Odense U168",
    r"Odense U168\\r\n\nCANCELLED!",
)
OTHER_COURSE = event(
    "lab", "20261007T100000Z",
    r"DS830\, DM857: Introduktion til programmering\, efterår 26: h1l - Lab exercises - Odense U174",
    "Odense U174",
)
JUST_AFTER_MIDNIGHT = event(  # Monday 12 Oct 00:30 in Copenhagen = Sunday 22:30 UTC
    "late", "20261011T223000Z", r"DS827: Lineær Algebra for Data Science\, efterår 26. f: Common lessons - Odense U1", "Odense U1 Grace Hopper",
)
AFTER_DST = event(  # 27 Oct, after the clocks went back: 12:00 local is 11:00 UTC
    "dst", "20261027T110000Z", r"MM537\, DM547\, DM549\, DS820\, efterår 26: f - Common lessons - Odense U55", "Odense U55 Ada Lovelace",
)
OLD = event(
    "old", "20260921T100000Z", r"MM537\, DM547\, DM549\, DS820\, efterår 26: f - Common lessons - Odense U55",
    r"Odense U55 Ada Lovelace\\r\n\nPropositional logic",
)


def feed(*events):
    return ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID://itslearning iCal Feed\r\n" + "\r\n".join(events) + "\r\nEND:VCALENDAR\r\n").encode()


@pytest.fixture
def db_and_client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "itslearning_calendar", LINK)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    db = sessionmaker(engine, expire_on_commit=False)()
    import_semester(db, AUTUMN)
    app.dependency_overrides[get_session] = lambda: db
    yield db, TestClient(app)
    app.dependency_overrides.clear()
    db.close()


@pytest.fixture
def serve(monkeypatch):
    """serve(feed bytes or an exception): what the next fetches return. Returns the list of fetched URLs."""
    fetched = []

    def set_response(response):
        def fake_fetch(url):
            fetched.append(url)
            if isinstance(response, Exception):
                raise response
            return response
        monkeypatch.setattr(timetable, "fetch", fake_fetch)
        return fetched
    return set_response


def week(client, monday):
    r = client.get("/api/semesters/2026-autumn/timetable", params={"week": monday})
    assert r.status_code == 200, r.text
    return r.json()


def test_sessions_are_parsed_and_stored(db_and_client, serve):
    _, client = db_and_client
    serve(feed(LECTURE, CANCELLED, OTHER_COURSE, JUST_AFTER_MIDNIGHT, AFTER_DST))
    body = week(client, "2026-10-05")
    assert body["configured"] and body["error"] is None and body["synced_at"]
    lecture, team = body["sessions"]  # the DS830 lab isn't a StudyBuddy course here
    assert lecture["kind"] == "lecture" and lecture["team"] is None
    assert lecture["starts_at"] == "2026-10-06T10:00:00Z" and lecture["ends_at"] == "2026-10-06T11:45:00Z"
    assert lecture["room"] == "Odense U55" and lecture["teacher"] == "Ada Lovelace"
    assert lecture["topic"] == "Functions (section 2.3), cardinality of infinite sets (section 2.5)"
    assert not lecture["cancelled"]
    assert team["kind"] == "exercise_class" and team["team"] == "h3e" and team["teacher"] == ""
    assert team["cancelled"] and team["topic"] == "CANCELLED!"

    # Weeks are local: Monday 00:30 in Copenhagen belongs to that Monday's week.
    assert [s["teacher"] for s in week(client, "2026-10-12")["sessions"]] == ["Grace Hopper"]
    assert [s["starts_at"] for s in week(client, "2026-10-26")["sessions"]] == ["2026-10-27T11:00:00Z"]


def test_resync_updates_removes_and_keeps_history(db_and_client, serve):
    db, client = db_and_client
    serve(feed(OLD, LECTURE, CANCELLED))
    assert len(week(client, "2026-10-05")["sessions"]) == 2

    # Two weeks later: the old lecture has fallen out of the feed's window, the exercise class was
    # deleted, and the lecture got a new topic.
    serve(feed(LECTURE.replace("Functions (section 2.3)", "Relations"), AFTER_DST))
    client.post("/api/timetable/sync")
    sessions = week(client, "2026-10-05")["sessions"]
    assert [(s["kind"], s["topic"][:9]) for s in sessions] == [("lecture", "Relations")]
    assert [s["topic"] for s in week(client, "2026-09-21")["sessions"]] == ["Propositional logic"]  # kept


def test_fetches_at_most_once_an_hour(db_and_client, serve):
    db, client = db_and_client
    fetched = serve(feed(LECTURE))
    week(client, "2026-10-05")
    week(client, "2026-10-12")
    assert fetched == [LINK]
    utc_now = datetime.now(UTC).replace(tzinfo=None)  # stored times are UTC
    timetable.sync(db, now=utc_now + timedelta(minutes=30))
    assert len(fetched) == 1
    timetable.sync(db, now=utc_now + timedelta(minutes=61))
    assert len(fetched) == 2
    client.post("/api/timetable/sync")  # "Refresh" always fetches
    assert len(fetched) == 3


def test_problems_keep_the_last_copy_and_never_show_the_link(db_and_client, serve):
    _, client = db_and_client
    serve(feed(LECTURE))
    week(client, "2026-10-05")

    serve(urllib.error.HTTPError(LINK, 403, "Forbidden", {}, None))
    r = client.post("/api/timetable/sync").json()
    assert "HTTP 403" in r["error"] and r["synced_at"]
    body = week(client, "2026-10-05")
    assert len(body["sessions"]) == 1 and "secret-guid" not in str(body)

    serve(urllib.error.URLError("offline"))
    assert "Couldn't reach itslearning" in client.post("/api/timetable/sync").json()["error"]

    serve(b"<html>Please log in</html>")
    assert "isn't a calendar" in client.post("/api/timetable/sync").json()["error"]

    serve(feed(LECTURE))
    assert client.post("/api/timetable/sync").json()["error"] is None


def test_without_a_link_nothing_is_fetched(db_and_client, serve, monkeypatch):
    _, client = db_and_client
    monkeypatch.setattr(settings, "itslearning_calendar", "")
    fetched = serve(feed(LECTURE))
    body = week(client, "2026-10-05")
    assert body == {"configured": False, "synced_at": None, "error": None, "week_start": "2026-10-05", "sessions": []}
    assert fetched == []


def add_material(client, code, kind, title, week_start):
    import pymupdf
    course_id = next(c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"] if c["code"] == code)
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), f"{code} {title}")
    a = client.post("/api/semesters/2026-autumn/uploads", files={"file": (f"{title}.pdf", doc.tobytes(), "application/pdf")}).json()
    m = client.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": f"{title}.pdf", "course_id": course_id,
        "week_start": week_start, "kind": kind, "title": title,
    })
    assert m.status_code == 201, m.text
    return m.json()


DS820_LECTURE = r"MM537\, DM547\, DM549\, DS820\, efterår 26: f - Common lessons - Odense U55"
DS820_CLASS = r"MM537\, DM547\, DM549\, DS820\, efterår 26: h1e - Team lessons  - Odense U44"
DS827_CLASS = r"DS827: Lineær Algebra for Data Science\, efterår 26. f: h3e - Team lessons  - Odense U168"


def test_sessions_link_to_slides_and_sheets(db_and_client, serve):
    _, client = db_and_client
    chapter5 = add_material(client, "DS820", "lecture", "Chapter 5: Foundations for inference", "2026-09-28")
    lecture9 = add_material(client, "DS820", "lecture", "Lecture 9", "2026-10-05")
    sheet8 = add_material(client, "DS820", "sheet", "Exercise sheet 8 (week 41)", "2026-10-05")
    add_material(client, "DS820", "assignment", "Mandatory test 1", "2026-10-05")  # graded: not an exercise sheet
    set2 = add_material(client, "DS827", "sheet", "Exercise set 2: Conditionals", "2026-09-07")
    set3 = add_material(client, "DS827", "sheet", "Exercise set 3: Working with text", "2026-09-14")
    add_material(client, "DS827", "sheet", "Exercise set 9: Inheritance", "2026-11-02")
    serve(feed(
        event("named-lecture", "20261005T080000Z", DS820_LECTURE, r"Odense U55 Ada Lovelace\\r\n\nChapter 5."),
        event("plain-lecture", "20261008T100000Z", DS820_LECTURE, "Odense U55 Ada Lovelace"),
        event("named-class", "20261006T060000Z", DS827_CLASS,
              r"Odense U168\\r\n\nExercise Set 2 minimal set exercise 2.2.9 Exercise Set 3\, Section 1"),
        event("plain-class", "20261007T060000Z", DS820_CLASS, "Odense U44"),
    ))
    links = {s["topic"][:9] or s["kind"]: s["links"] for s in week(client, "2026-10-05")["sessions"]}
    assert links["Chapter 5"] == [{"type": "material", "id": chapter5["id"], "title": chapter5["title"], "named": True}]
    assert links["lecture"] == [{"type": "material", "id": lecture9["id"], "title": "Lecture 9", "named": False}]
    assert [(link["id"], link["named"]) for link in links["Exercise "]] == [(set2["sheet_id"], True), (set3["sheet_id"], True)]
    assert [(link["id"], link["named"]) for link in links["exercise_class"]] == [(sheet8["sheet_id"], False)]


def test_next_class_of_a_course(db_and_client, serve):
    _, client = db_and_client
    serve(feed(LECTURE, CANCELLED, AFTER_DST))
    courses = {c["code"]: c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"]}
    r = client.get(f"/api/courses/{courses['DS820']}/next-class", params={"today": "2026-10-07"})
    assert r.json()["starts_at"] == "2026-10-27T11:00:00Z"  # the 6 Oct lecture is over
    r = client.get(f"/api/courses/{courses['DS827']}/next-class", params={"today": "2026-10-07"})
    assert r.json() is None  # its only class is cancelled
