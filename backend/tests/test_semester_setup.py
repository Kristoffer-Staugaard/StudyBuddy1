from datetime import date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import semester_setup
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app
from studybuddy.models import ClassSession, Semester, Topic
from studybuddy.timetable import FeedEvent

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    break_weeks=[date(2026, 10, 12)],
    courses=[CourseFile(code="DS820", name="Discrete Methods", ects=10, color="#6366f1")],
)


@pytest.fixture
def db(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    Session = sessionmaker(engine, expire_on_commit=False)
    with Session() as session:
        yield session


@pytest.fixture
def client(db):
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()


def feed_event(day: date, summary: str, hour: int = 10) -> FeedEvent:
    start = datetime.combine(day, datetime.min.time()) + timedelta(hours=hour - 1)  # 10:00 in Copenhagen in winter
    return FeedEvent(
        uid=f"{summary}-{day}-{hour}", summary=summary, starts_at=start, ends_at=start + timedelta(hours=2),
        kind="lecture", team=None, room="U1", teacher="", topic="", cancelled=False,
    )


STATS = "DS809: Statistik II, forår 27. f: Common lessons - Odense U1"
SHARED = "MM538, DS821, forår 27: f - Common lessons - Odense U55"
OLD = "MM537, DM547, DM549, DS820, efterår 26: f - Common lessons - Odense U55"


def spring_feed() -> list[FeedEvent]:
    """Spring 2027 from week 5 (1 Feb) to week 20, nothing in Easter week 13, plus autumn's last classes."""
    events = [feed_event(date(2026, 12, 10), OLD)]
    monday = date(2027, 2, 1)
    while monday <= date(2027, 5, 17):
        if monday != date(2027, 3, 22):
            events += [feed_event(monday, STATS), feed_event(monday + timedelta(days=1), SHARED)]
        monday += timedelta(weeks=1)
    return events


def test_suggests_the_next_term_from_the_calendar(db):
    import_semester(db, AUTUMN)
    found = semester_setup.suggest(spring_feed(), list(db.query(Semester)), today=date(2026, 12, 1))

    assert (found.slug, found.name, found.term) == ("2027-spring", "Spring 2027", "forår 27")
    assert found.start_date == date(2027, 2, 1)
    assert not found.start_may_be_earlier  # autumn's classes show the calendar reaches further back
    assert found.teaching_end_date == date(2027, 5, 18)  # the day of the last class
    assert found.break_weeks == [date(2027, 3, 22)]
    assert found.end_date == date(2027, 6, 30)  # exams: estimated
    courses = {c.code: c for c in found.courses}
    assert set(courses) == {"DS809", "DS821"}  # DS, like your DS820, not MM538
    assert courses["DS809"].name == "Statistik II"
    assert courses["DS821"].name == "" and courses["DS821"].other_codes == ["MM538"]
    assert courses["DS809"].classes == 15
    assert len({c.color for c in found.courses}) == 2


def test_no_suggestion_when_every_term_is_a_semester_already(db):
    import_semester(db, AUTUMN)
    assert semester_setup.suggest([feed_event(date(2026, 12, 10), OLD)], list(db.query(Semester)), date(2026, 12, 1)) is None


def test_start_may_be_earlier_when_the_calendar_begins_with_the_term():
    events = [feed_event(date(2027, 2, 15), STATS), feed_event(date(2027, 3, 1), STATS)]
    found = semester_setup.suggest(events, [], today=date(2027, 3, 1))
    assert found.start_may_be_earlier


def test_suggestion_endpoint_without_a_calendar_link(client):
    r = client.get("/api/semester-setup/suggestion")
    assert r.status_code == 404 and "ITSLEARNING_CALENDAR" in r.json()["detail"]


def test_create_with_only_a_name_and_first_week_estimates_the_rest(client):
    r = client.post("/api/semesters", json={
        "name": "Spring 2027", "start_date": "2027-02-03",  # a Wednesday: its Monday is used
        "break_weeks": ["2027-03-24"],
        "courses": [{"code": "ds809", "name": " Statistics II ", "ects": 5, "editors": ["r"]}],
    })
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["slug"] == "2027-spring"
    assert body["start_date"] == "2027-02-01"
    assert body["break_weeks"] == ["2027-03-22"]
    assert body["teaching_end_date"] == "2027-05-14"  # Friday of the 14th teaching week, the break skipped
    assert body["end_date"] == "2027-06-30" and body["end_date_estimated"]
    assert body["teaching_weeks_total"] == 14
    assert [(c["code"], c["name"]) for c in body["courses"]] == [("DS809", "Statistics II")]


def test_create_refuses_bad_input(client):
    assert client.post("/api/semesters", json={"name": "X", "start_date": "2027-02-01", "courses": [
        {"code": "DS1", "name": "A", "ects": 5}, {"code": "DS1", "name": "B", "ects": 5},
    ]}).status_code == 422
    assert client.post("/api/semesters", json={"name": "X", "start_date": "2027-02-01", "courses": [
        {"code": "DS1", "name": "A", "ects": 5, "color": "red"},
    ]}).status_code == 422
    assert client.post("/api/semesters", json={
        "name": "X", "start_date": "2027-02-01", "teaching_end_date": "2027-01-15",
    }).status_code == 422
    assert client.get("/api/semesters").json() == []


def test_overlap_is_refused_but_an_estimated_end_makes_room(db, client):
    import_semester(db, AUTUMN)  # exams until 31 Jan, set by you
    r = client.post("/api/semesters", json={"name": "Spring 2027", "start_date": "2027-01-25"})
    assert r.status_code == 409 and "Autumn 2026" in r.json()["detail"]
    assert [s["slug"] for s in client.get("/api/semesters").json()] == ["2026-autumn"]  # nothing half-saved

    db.get(Semester, 1).end_date_estimated = True
    db.commit()
    assert client.post("/api/semesters", json={"name": "Spring 2027", "start_date": "2027-01-25"}).status_code == 201
    assert client.get("/api/semesters/2026-autumn").json()["end_date"] == "2027-01-24"


def test_slug_taken(db, client):
    import_semester(db, AUTUMN)
    assert client.post("/api/semesters", json={"name": "Again", "start_date": "2026-08-31"}).status_code == 409


def test_patch_dates_and_setting_the_end_clears_estimated(client):
    client.post("/api/semesters", json={"name": "Spring 2027", "start_date": "2027-02-01"})
    body = client.patch("/api/semesters/2027-spring", json={"end_date": "2027-06-25", "name": "Forår 2027"}).json()
    assert (body["end_date"], body["end_date_estimated"], body["name"]) == ("2027-06-25", False, "Forår 2027")
    r = client.patch("/api/semesters/2027-spring", json={"break_weeks": ["2027-06-07"]})  # after teaching
    assert r.status_code == 422
    assert client.get("/api/semesters/2027-spring").json()["break_weeks"] == []


def test_courses_add_edit_delete(db, client):
    import_semester(db, AUTUMN)
    r = client.post("/api/semesters/2026-autumn/courses", json={"code": "DS803", "name": "Statistics", "ects": 5})
    assert r.status_code == 201
    course_id = r.json()["id"]
    assert client.post("/api/semesters/2026-autumn/courses", json={"code": "DS803", "name": "Again", "ects": 5}).status_code == 409

    body = client.patch(f"/api/courses/{course_id}", json={"color": "#f43f5e", "aliases": [" OpenIntro ", "", "OpenIntro"]}).json()
    assert (body["color"], body["aliases"], body["name"]) == ("#f43f5e", ["OpenIntro"], "Statistics")
    assert client.patch(f"/api/courses/{course_id}", json={"code": "XX1"}).status_code == 422  # the code stays

    db.add(Topic(course_id=course_id, title="Sampling"))
    db.commit()
    assert client.delete(f"/api/courses/{course_id}").status_code == 409
    db.query(Topic).delete()
    db.commit()
    assert client.delete(f"/api/courses/{course_id}").status_code == 204
    assert [c["code"] for c in client.get("/api/semesters/2026-autumn").json()["courses"]] == ["DS820"]


def test_delete_semester_only_when_empty(db, client):
    import_semester(db, AUTUMN)
    db.add(Topic(course_id=1, title="Logic"))
    db.commit()
    assert client.delete("/api/semesters/2026-autumn").status_code == 409
    db.query(Topic).delete()
    db.commit()
    assert client.delete("/api/semesters/2026-autumn").status_code == 204
    assert client.get("/api/semesters").json() == []


def add_class(db, day: date, course_id: int = 1):
    start = datetime.combine(day, datetime.min.time()) + timedelta(hours=9)
    db.add(ClassSession(uid=f"c-{day}", course_id=course_id, kind="lecture", team=None, starts_at=start, ends_at=start + timedelta(hours=2)))


def test_calendar_check_finds_differences_and_applies_or_dismisses_them(db, client):
    import_semester(db, AUTUMN)
    monday = date(2026, 9, 21)  # the calendar was connected late: weeks before this aren't judged
    while monday <= date(2026, 12, 14):
        if monday not in (date(2026, 10, 12), date(2026, 11, 2)):  # fall break, and a week without classes
            add_class(db, monday + timedelta(days=1))
        monday += timedelta(weeks=1)
    db.commit()

    items = {i["id"]: i for i in client.get("/api/semesters/2026-autumn/calendar-check").json()}
    assert set(items) == {"teaching_end:2026-12-15", "break:2026-11-02"}
    assert "week 51" in items["teaching_end:2026-12-15"]["message"]
    assert "week 45" in items["break:2026-11-02"]["message"]

    body = client.post("/api/semesters/2026-autumn/calendar-check/teaching_end:2026-12-15/apply").json()
    assert body["teaching_end_date"] == "2026-12-15"
    assert client.post("/api/semesters/2026-autumn/calendar-check/break:2026-11-02/dismiss").status_code == 204
    assert client.get("/api/semesters/2026-autumn/calendar-check").json() == []
    assert client.post("/api/semesters/2026-autumn/calendar-check/break:2026-11-02/apply").status_code == 404


def test_calendar_check_asks_about_a_break_week_with_classes(db, client):
    import_semester(db, AUTUMN)
    for day in (date(2026, 10, 6), date(2026, 10, 13), date(2026, 10, 20)):
        add_class(db, day)
    db.commit()
    [item] = client.get("/api/semesters/2026-autumn/calendar-check").json()
    assert item["id"] == "not_break:2026-10-12"
    assert client.post(f"/api/semesters/2026-autumn/calendar-check/{item['id']}/apply").json()["break_weeks"] == []
