from datetime import date

import pymupdf
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app
from studybuddy.models import StatusEvent

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    break_weeks=[date(2026, 10, 12)],
    courses=[CourseFile(code="DS803", name="Statistics", ects=5), CourseFile(code="DS820", name="Discrete", ects=10)],
)
TODAY = {"today": "2026-10-05"}  # Monday, week 41


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)()
    import_semester(session, AUTUMN)
    yield session
    session.close()


@pytest.fixture
def client(db):
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture
def course_ids(client):
    return {c["code"]: c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"]}


def add_pdf(client, course_id, kind, week, title, text="x"):
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), text)
    a = client.post(
        "/api/semesters/2026-autumn/uploads", files={"file": (f"{title}.pdf", doc.tobytes(), "application/pdf")}
    ).json()
    r = client.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": a["filename"], "course_id": course_id,
        "week_start": week, "kind": kind, "title": title,
    })
    assert r.status_code == 201, r.text
    return r.json()


def sheets_of(client, course_id):
    return client.get(f"/api/courses/{course_id}/sheets").json()


def test_sheet_pdfs_become_sheets_and_stay_in_sync(client, course_ids):
    ds803 = course_ids["DS803"]
    m = add_pdf(client, ds803, "sheet", "2026-09-07", "Exercise 1")
    add_pdf(client, ds803, "lecture", "2026-09-07", "Chapter 1")  # lectures don't
    [sheet] = sheets_of(client, ds803)
    assert (sheet["title"], sheet["kind"], sheet["material_id"]) == ("Exercise 1", "exercise", m["id"])

    client.patch(f"/api/materials/{m['id']}", json={"title": "Exercise 1 (part 1)", "week_start": "2026-09-14"})
    [sheet] = sheets_of(client, ds803)
    assert (sheet["title"], sheet["week_start"]) == ("Exercise 1 (part 1)", "2026-09-14")

    client.patch(f"/api/materials/{m['id']}", json={"kind": "assignment"})
    assert sheets_of(client, ds803)[0]["kind"] == "graded"

    # Can't silently drop tracked exercises by retyping the PDF ...
    client.post(f"/api/sheets/{sheet['id']}/exercises", json={"spec": "1-2"})
    assert client.patch(f"/api/materials/{m['id']}", json={"kind": "lecture"}).status_code == 409
    # ... and title/week of a PDF sheet are edited in the library
    assert client.patch(f"/api/sheets/{sheet['id']}", json={"title": "x"}).status_code == 409
    assert client.delete(f"/api/sheets/{sheet['id']}").status_code == 409

    # Deleting the PDF deletes the sheet and its exercises
    assert client.delete(f"/api/materials/{m['id']}").status_code == 204
    assert sheets_of(client, ds803) == []


def test_split_mark_and_complete(client, course_ids, db):
    add_pdf(client, course_ids["DS820"], "sheet", "2026-09-07", "Sheet 1")
    sheet_id = sheets_of(client, course_ids["DS820"])[0]["id"]

    # Unsplit sheet: tick it off directly; splitting afterwards keeps it done
    client.patch(f"/api/sheets/{sheet_id}", json={"status": "done", "confidence": "hints"})
    sheet = client.post(f"/api/sheets/{sheet_id}/exercises", json={"spec": "1-3, 4a-b, (5)"}).json()
    assert [e["label"] for e in sheet["exercises"]] == ["1", "2", "3", "4a", "4b", "5"]
    assert {e["status"] for e in sheet["exercises"]} == {"done"}
    assert [e["effort"] for e in sheet["exercises"]] == ["M", "M", "M", "S", "S", "M"]

    # Appending skips labels that already exist ("4" is new: only 4a and 4b existed)
    sheet = client.post(f"/api/sheets/{sheet_id}/exercises", json={"spec": "3-6"}).json()
    assert [e["label"] for e in sheet["exercises"]][-2:] == ["4", "6"]
    assert len(sheet["exercises"]) == 8
    assert client.post(f"/api/sheets/{sheet_id}/exercises", json={"spec": "6-1"}).status_code == 422

    # Once split, the sheet's own status is off limits
    assert client.patch(f"/api/sheets/{sheet_id}", json={"status": "done"}).status_code == 409

    ex = sheet["exercises"][0]
    r = client.patch(f"/api/exercises/{ex['id']}", json={"status": "in_progress", "confidence": "solo"}).json()
    assert (r["status"], r["confidence"]) == ("in_progress", None)  # confidence only for done
    r = client.patch(f"/api/exercises/{ex['id']}", json={"status": "done", "confidence": "solution", "effort": "L"}).json()
    assert (r["status"], r["confidence"], r["effort"]) == ("done", "solution", "L")
    client.patch(f"/api/exercises/{sheet['exercises'][1]['id']}", json={"status": "skipped"})

    sheet = client.post(f"/api/sheets/{sheet_id}/complete", json={"status": "done"}).json()
    assert sheet["exercises"][0]["confidence"] == "solution"  # already done: left as it was
    sheet = client.post(f"/api/sheets/{sheet_id}/complete", json={"status": "not_started"}).json()
    statuses = [e["status"] for e in sheet["exercises"]]
    assert statuses.count("skipped") == 1 and statuses.count("not_started") == 7

    events = db.scalars(select(StatusEvent)).all()
    assert len(events) >= 4

    assert client.delete(f"/api/exercises/{ex['id']}").status_code == 204
    assert len(sheets_of(client, course_ids["DS820"])[0]["exercises"]) == 7


def test_standalone_graded_items_and_deadlines(client, course_ids):
    ds803 = course_ids["DS803"]
    r = client.post("/api/sheets", json={"course_id": ds803, "title": "Quiz 2", "kind": "graded"})
    assert r.status_code == 422  # needs a due date
    r = client.post("/api/sheets", json={
        "course_id": ds803, "title": "Quiz 2", "kind": "graded", "due_at": "2026-10-09T23:59", "weight_pct": 10,
    })
    assert r.status_code == 201, r.text
    quiz = r.json()
    assert (quiz["week_start"], quiz["ai_policy"]) == ("2026-10-05", "hints_only")

    deadlines = client.get("/api/semesters/2026-autumn/progress", params=TODAY).json()["deadlines"]
    assert [(d["title"], d["status"]) for d in deadlines] == [("Quiz 2", "not_started")]

    client.patch(f"/api/sheets/{quiz['id']}", json={"status": "done"})  # handed in
    deadlines = client.get("/api/semesters/2026-autumn/progress", params=TODAY).json()["deadlines"]
    assert deadlines[0]["status"] == "done"

    assert client.post("/api/sheets", json={"course_id": ds803, "title": "Book 2.1-2.5"}).status_code == 422
    book = client.post("/api/sheets", json={"course_id": ds803, "title": "Book 2.1-2.5", "week_start": "2026-09-14"})
    assert book.status_code == 201
    assert client.delete(f"/api/sheets/{book.json()['id']}").status_code == 204


def test_progress(client, course_ids):
    ds803, ds820 = course_ids["DS803"], course_ids["DS820"]
    add_pdf(client, ds803, "sheet", "2026-09-28", "Ex 5")  # week 40: expected by week 41
    add_pdf(client, ds803, "sheet", "2026-10-05", "Ex 7")  # this week
    ex5 = next(s for s in sheets_of(client, ds803) if s["title"] == "Ex 5")
    client.post(f"/api/sheets/{ex5['id']}/exercises", json={"spec": "1-4"})

    p = client.get("/api/semesters/2026-autumn/progress", params=TODAY).json()
    assert p["current_week_start"] == "2026-10-05"
    by_course = {c["course_id"]: c for c in p["courses"]}
    assert by_course[ds803]["state"] == "behind"
    assert by_course[ds803]["behind_effort"] == 8
    assert by_course[ds803]["unsplit_sheets"] == 1
    assert by_course[ds820]["state"] == "no_sheets"
    assert p["overall_state"] == "behind"

    client.post(f"/api/sheets/{ex5['id']}/complete", json={"status": "done"})
    p = client.get("/api/semesters/2026-autumn/progress", params=TODAY).json()
    assert {c["course_id"]: c["state"] for c in p["courses"]}[ds803] == "on_track"
    assert p["overall_weeks_behind"] == 0.0

    # Time travel: during the fall break week 41's sheet is overdue too
    p = client.get("/api/semesters/2026-autumn/progress", params={"today": "2026-10-14"}).json()
    assert {c["course_id"]: c["state"] for c in p["courses"]}[ds803] == "behind"


def test_parse_preview(client):
    r = client.post("/api/exercise-spec/parse", json={"spec": "1-2, 3a-b, (4)"}).json()
    assert [(e["label"], e["optional"], e["effort"]) for e in r] == [
        ("1", False, "M"), ("2", False, "M"), ("3a", False, "S"), ("3b", False, "S"), ("4", True, "M"),
    ]
    assert client.post("/api/exercise-spec/parse", json={"spec": "9-1"}).status_code == 422
