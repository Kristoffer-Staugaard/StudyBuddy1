from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    break_weeks=[date(2026, 10, 12)],
    courses=[
        CourseFile(code="DS820", name="Discrete Methods", ects=10, editors=["math"]),
        CourseFile(code="DS830", name="Intro to Programming", ects=10, editors=["python"]),
    ],
)
SPRING = SemesterFile(
    slug="2027-spring", name="Spring 2027",
    start_date=date(2027, 2, 1), teaching_end_date=date(2027, 5, 14), end_date=date(2027, 6, 30),
    courses=[CourseFile(code="DS830", name="Retake", ects=10)],  # same code, other semester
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


def test_import_is_idempotent_and_keeps_removed_courses(db):
    import_semester(db, AUTUMN)
    edited = AUTUMN.model_copy(update={"courses": [AUTUMN.courses[0].model_copy(update={"ects": 7.5})]})
    sem, warnings = import_semester(db, edited)
    assert {c.code: c.ects for c in sem.courses} == {"DS820": 7.5, "DS830": 10}
    assert any("DS830" in w for w in warnings)


def test_current_semester_switches_with_date(db, client):
    import_semester(db, AUTUMN)
    import_semester(db, SPRING)

    body = client.get("/api/semesters/current", params={"today": "2026-10-05"}).json()
    assert body["slug"] == "2026-autumn"
    assert body["phase"] == "teaching"
    assert body["current_week"]["iso_week"] == 41
    assert body["current_week"]["teaching_no"] == 6
    assert body["teaching_weeks_total"] == 14
    assert [c["code"] for c in body["courses"]] == ["DS820", "DS830"]

    body = client.get("/api/semesters/current", params={"today": "2027-02-10"}).json()
    assert body["slug"] == "2027-spring"


def test_list_and_lookup(db, client):
    import_semester(db, AUTUMN)
    import_semester(db, SPRING)
    listing = client.get("/api/semesters", params={"today": "2026-10-14"}).json()
    assert [s["slug"] for s in listing] == ["2027-spring", "2026-autumn"]
    assert [s["is_current"] for s in listing] == [False, True]
    assert listing[1]["phase"] == "break"

    assert client.get("/api/semesters/2027-spring").status_code == 200
    assert client.get("/api/semesters/nope").status_code == 404


def test_no_semesters_gives_404(client):
    assert client.get("/api/semesters/current").status_code == 404
