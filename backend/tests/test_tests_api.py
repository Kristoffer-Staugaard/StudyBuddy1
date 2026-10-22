"""itslearning tests: graded, with questions written in, off the course page, and "behind" once
missed."""

from datetime import date

import pytest
from fastapi.testclient import TestClient
from mcp import Client
from sqlalchemy.orm import sessionmaker

from studybuddy import mcp_server
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    courses=[CourseFile(code="DS820", name="Discrete", ects=10), CourseFile(code="DS827", name="Linear Algebra", ects=5)],
)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(mcp_server, "session_factory", factory)
    db = factory()
    import_semester(db, AUTUMN)
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()
    db.close()


@pytest.fixture
def anyio_backend():
    return "asyncio"


def course_id(client, code="DS820"):
    return next(c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"] if c["code"] == code)


def new_test(client, due="2026-09-10T23:59:00", **extra):
    body = {"course_id": course_id(client), "title": "Mandatory Test 1", "kind": "test", "due_at": due, **extra}
    r = client.post("/api/sheets", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def progress(client, today):
    return client.get(f"/api/semesters/2026-autumn/progress?today={today}").json()


def test_a_test_is_graded_with_a_first_question(client):
    t = new_test(client)
    assert (t["kind"], t["ai_policy"], t["week_start"]) == ("test", "hints_only", "2026-09-07")  # its deadline's week
    assert [e["label"] for e in t["exercises"]] == ["1"]
    t = client.post(f"/api/sheets/{t['id']}/problems").json()
    assert [e["label"] for e in t["exercises"]] == ["1", "2"]
    assert client.post("/api/sheets", json={"course_id": course_id(client), "title": "x", "kind": "test"}).status_code == 422

    # Not on the course page; in progress as a test, not a hand-in.
    assert client.get(f"/api/courses/{course_id(client)}/sheets").json() == []
    p = progress(client, "2026-09-09")
    assert [d["title"] for d in p["tests"]] == ["Mandatory Test 1"] and p["deadlines"] == []
    assert p["tests"][0]["ai_policy"] == "hints_only"


def test_a_missed_test_puts_its_course_behind(client):
    t = new_test(client)
    ds820 = lambda p: next(c for c in p["courses"] if c["course_id"] == course_id(client))  # noqa: E731

    before = progress(client, "2026-09-10")  # due tonight: not missed yet
    assert ds820(before)["tests_overdue"] == 0 and ds820(before)["state"] == "no_sheets"

    after = progress(client, "2026-09-11")
    assert ds820(after)["tests_overdue"] == 1 and ds820(after)["state"] == "behind"
    assert after["overall_state"] == "behind"
    assert after["overall_weeks_behind"] is None  # weeks measure exercise sheets, not tests

    client.patch(f"/api/sheets/{t['id']}", json={"status": "done"})  # handed in on itslearning
    assert ds820(progress(client, "2026-09-11"))["state"] == "no_sheets"
    client.patch(f"/api/sheets/{t['id']}", json={"status": "skipped"})  # missed it for good: not counted
    assert ds820(progress(client, "2026-09-11"))["tests_overdue"] == 0


def test_moving_the_deadline_moves_the_week(client):
    t = new_test(client)
    t = client.patch(f"/api/sheets/{t['id']}", json={"due_at": "2026-10-01T12:00:00"}).json()
    assert t["week_start"] == "2026-09-28"
    assert client.patch(f"/api/sheets/{t['id']}", json={"due_at": None}).status_code == 422


def test_only_graded_work_without_a_pdf_becomes_a_test(client):
    hand_in = client.post(
        "/api/sheets", json={"course_id": course_id(client), "title": "Quiz", "kind": "graded", "due_at": "2026-09-10T23:59:00"}
    ).json()
    assert client.patch(f"/api/sheets/{hand_in['id']}", json={"kind": "test"}).json()["kind"] == "test"
    sheet = client.post("/api/sheets", json={"course_id": course_id(client), "title": "Set 1", "week_start": "2026-08-31"}).json()
    assert client.patch(f"/api/sheets/{sheet['id']}", json={"kind": "test"}).status_code == 409


def test_score(client):
    t = new_test(client, weight_pct=10)
    assert (t["score"], t["score_max"]) == (None, None)
    t = client.patch(f"/api/sheets/{t['id']}", json={"score": 8, "score_max": 10}).json()
    assert (t["score"], t["score_max"]) == (8, 10)
    [listed] = progress(client, "2026-09-09")["tests"]
    assert (listed["score"], listed["score_max"], listed["weight_pct"]) == (8, 10, 10)

    t = client.patch(f"/api/sheets/{t['id']}", json={"score": None}).json()  # cleared
    assert (t["score"], t["score_max"]) == (None, 10)
    assert client.patch(f"/api/sheets/{t['id']}", json={"score_max": 0}).status_code == 422
    assert client.patch(f"/api/sheets/{t['id']}", json={"score": -1}).status_code == 422

    sheet = client.post("/api/sheets", json={"course_id": course_id(client), "title": "Set 1", "week_start": "2026-08-31"}).json()
    assert client.patch(f"/api/sheets/{sheet['id']}", json={"score": 3}).status_code == 409  # only graded work


@pytest.mark.anyio
async def test_the_tutor_keeps_to_a_tests_ai_rule(client):
    hints = new_test(client, due="2026-12-01T12:00:00")
    q = hints["exercises"][0]["id"]
    client.patch(f"/api/exercises/{q}", json={"prompt_md": "Is $p \\to q$ equivalent to $\\neg q \\to \\neg p$?"})
    no_ai = new_test(client, due="2026-12-02T12:00:00", title="Test 2", ai_policy="no_ai")
    client.patch(f"/api/exercises/{no_ai['exercises'][0]['id']}", json={"prompt_md": "Secret question"})

    async with Client(mcp_server.server) as tutor:
        sheet = "\n".join(c.text for c in (await tutor.call_tool("get_sheet", {"sheet_id": hints["id"]})).content)
        work = "\n".join(c.text for c in (await tutor.call_tool("get_my_work", {"exercise_id": q})).content)
        secret = "\n".join(c.text for c in (await tutor.call_tool("get_sheet", {"sheet_id": no_ai["id"]})).content)
        listing = "\n".join(c.text for c in (await tutor.call_tool("list_sheets", {"course": "DS820"})).content)
        overview = "\n".join(c.text for c in (await tutor.call_tool("overview", {})).content)
    assert "HINTS ONLY" in sheet and "\\neg q" in sheet in sheet
    assert "HINTS ONLY" in work
    assert "NO AI" in secret and "Secret question" not in secret
    assert "TEST due" in listing
    assert "Tests on itslearning, not done yet" in overview and "Mandatory Test 1" in overview and "AI: NO AI" in overview


def test_a_test_can_have_an_opening_time(client):
    t = new_test(client, opens_at="2026-09-08T09:00:00")
    assert t["opens_at"] == "2026-09-08T09:00:00"
    assert progress(client, "2026-09-07")["tests"][0]["opens_at"] == "2026-09-08T09:00:00"

    # It opens before its deadline, whichever one changes.
    assert client.patch(f"/api/sheets/{t['id']}", json={"opens_at": "2026-09-11T09:00:00"}).status_code == 422
    assert client.patch(f"/api/sheets/{t['id']}", json={"due_at": "2026-09-08T08:00:00"}).status_code == 422
    assert new_test_status(client, opens_at="2026-09-10T23:59:00") == 422
    # Optional, and cleared with null.
    assert client.patch(f"/api/sheets/{t['id']}", json={"opens_at": None}).json()["opens_at"] is None
    assert new_test(client)["opens_at"] is None

    # Only tests have one; a test that becomes a hand-in loses it.
    hand_in = {"course_id": course_id(client), "title": "Hand-in 1", "kind": "graded", "due_at": "2026-09-10T23:59:00"}
    assert client.post("/api/sheets", json={**hand_in, "opens_at": "2026-09-08T09:00:00"}).status_code == 422
    client.patch(f"/api/sheets/{t['id']}", json={"opens_at": "2026-09-08T09:00:00"})
    assert client.patch(f"/api/sheets/{t['id']}", json={"kind": "graded"}).json()["opens_at"] is None


def new_test_status(client, **extra):
    body = {"course_id": course_id(client), "title": "Test", "kind": "test", "due_at": "2026-09-10T23:59:00", **extra}
    return client.post("/api/sheets", json=body).status_code
