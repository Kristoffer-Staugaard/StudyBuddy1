"""Practice sets: your own problems, with or without a course, never counted as progress."""

import io
from datetime import date

import pytest
from PIL import Image
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import practice
from studybuddy.practice import editor_markdown
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

TODAY = date.today()
SEMESTER = SemesterFile(  # spans today, so progress has a current week
    slug="sem", name="Semester",
    start_date=date.fromordinal(TODAY.toordinal() - TODAY.weekday() - 21),
    teaching_end_date=date.fromordinal(TODAY.toordinal() + 60),
    end_date=date.fromordinal(TODAY.toordinal() + 90),
    courses=[CourseFile(code="DS820", name="Discrete", ects=10), CourseFile(code="DS827", name="Linear Algebra", ects=5)],
)


@pytest.fixture
def db(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    session = sessionmaker(engine, expire_on_commit=False)()
    import_semester(session, SEMESTER)
    yield session
    session.close()


@pytest.fixture
def client(db):
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()


def screenshot() -> bytes:
    buf = io.BytesIO()
    Image.new("RGBA", (400, 300), (255, 0, 0, 0)).save(buf, "PNG")  # transparent, like many screenshots
    return buf.getvalue()


def course_id(client, code):
    return next(c["id"] for c in client.get("/api/semesters/sem").json()["courses"] if c["code"] == code)


def test_a_set_starts_with_one_problem_and_grows(client):
    s = client.post("/api/practice-sets", json={"title": "Induction practice"}).json()
    assert (s["kind"], s["course_id"], s["course_code"]) == ("practice", None, None)
    assert [e["label"] for e in s["exercises"]] == ["1"]

    s = client.post(f"/api/sheets/{s['id']}/problems").json()
    s = client.post(f"/api/sheets/{s['id']}/problems").json()
    assert [e["label"] for e in s["exercises"]] == ["1", "2", "3"]
    client.delete(f"/api/exercises/{s['exercises'][1]['id']}")
    s = client.post(f"/api/sheets/{s['id']}/problems").json()
    assert [e["label"] for e in s["exercises"]] == ["1", "3", "4"]  # never reuses a number


def test_the_problem_text_is_saved_with_the_problem(client):
    s = client.post("/api/practice-sets", json={"title": "Loops"}).json()
    ex = s["exercises"][0]["id"]
    text = "Write `f(n)`:\n\n```python\ndef f(n):\n    return n\n```\n\nand show $f(n)\\le n^2$."
    client.patch(f"/api/exercises/{ex}", json={"prompt_md": text})
    assert client.get(f"/api/sheets/{s['id']}").json()["exercises"][0]["prompt_md"] == text
    assert client.get(f"/api/exercises/{ex}/answer").json()["exercise_status"] == "not_started"  # writing the problem isn't work


def test_listed_newest_first_with_their_course(client):
    first = client.post("/api/practice-sets", json={"title": "First"}).json()
    second = client.post("/api/practice-sets", json={"title": "Second", "course_id": course_id(client, "DS827")}).json()
    listed = client.get("/api/practice-sets").json()
    assert [(s["title"], s["course_code"]) for s in listed] == [("Second", "DS827"), ("First", None)]

    client.patch(f"/api/practice-sets/{first['id']}", json={"title": "Renamed", "course_id": course_id(client, "DS820")})
    client.patch(f"/api/practice-sets/{second['id']}", json={"course_id": None})
    listed = client.get("/api/practice-sets").json()
    assert [(s["title"], s["course_code"]) for s in listed] == [("Second", None), ("Renamed", "DS820")]

    client.delete(f"/api/sheets/{second['id']}")
    assert [s["title"] for s in client.get("/api/practice-sets").json()] == ["Renamed"]


def test_practice_never_counts_and_stays_off_the_course_page(client):
    ds820 = course_id(client, "DS820")
    before = client.get("/api/semesters/sem/progress").json()
    s = client.post("/api/practice-sets", json={"title": "Extra", "course_id": ds820}).json()
    client.patch(f"/api/exercises/{s['exercises'][0]['id']}", json={"status": "done", "confidence": "solo"})
    client.post(f"/api/sheets/{s['id']}/problems")  # an open one: not "behind" either

    assert client.get("/api/semesters/sem/progress").json() == before
    assert client.get(f"/api/courses/{ds820}/sheets").json() == []


def test_practice_sets_are_only_made_on_their_own_page(client):
    ds820 = course_id(client, "DS820")
    r = client.post("/api/sheets", json={"course_id": ds820, "title": "x", "kind": "practice", "week_start": SEMESTER.start_date.isoformat()})
    assert r.status_code == 422
    s = client.post("/api/practice-sets", json={"title": "Mine"}).json()
    assert client.patch(f"/api/sheets/{s['id']}", json={"kind": "exercise"}).status_code == 409
    assert client.patch(f"/api/sheets/{s['id']}", json={"week_start": SEMESTER.start_date.isoformat()}).status_code == 409
    assert client.patch(f"/api/practice-sets/{s['id']}", json={"course_id": 999}).status_code == 404


def test_screenshots_in_a_problem(client, db, tmp_path):
    s = client.post("/api/practice-sets", json={"title": "itslearning screenshots"}).json()
    ex = s["exercises"][0]["id"]
    r = client.post(f"/api/exercises/{ex}/problem-images", files={"file": ("shot.png", screenshot(), "image/png")})
    assert r.status_code == 201
    image = r.json()
    assert image["url"] == f"/api/problem-images/{image['id']}" and (image["width"], image["height"]) == (400, 300)
    got = client.get(image["url"])
    assert got.headers["content-type"] == "image/jpeg" and got.content[:2] == b"\xff\xd8"
    assert client.post(f"/api/exercises/{ex}/problem-images", files={"file": ("x.txt", b"hello", "text/plain")}).status_code == 400

    # Deleting the set removes the image; the file goes at the next start.
    assert list((tmp_path / "problems").rglob("*.jpg"))
    client.delete(f"/api/sheets/{s['id']}")
    assert practice.collect_orphan_images(db) == 1
    assert not (tmp_path / "problems").exists() or not list((tmp_path / "problems").rglob("*.jpg"))


def test_tutor_math_is_made_readable_for_the_editor():
    # \\( \\) and \\[ \\] become dollars; $$…$$ gets a paragraph of its own; code stays as it is.
    assert editor_markdown("Show \\(n^2+n\\) is even, then $$\\sum k$$ for $n=5$.") == "Show $n^2+n$ is even, then\n\n$$\n\\sum k\n$$\n\nfor $n=5$.\n"
    assert editor_markdown("\\[\na &= b\n\\]") == "$$\na &= b\n$$\n"
    code = "Run `echo $$HOME`:\n\n```python\nprint('$$x$$ \\\\(y\\\\)')\n```\n"
    assert editor_markdown(code) == code
    fine = "Already fine:\n\n$$\nx^2\n$$\n\nDone.\n"
    assert editor_markdown(fine) == fine


def test_tags_are_tidied_and_editable(client):
    s = client.post("/api/practice-sets", json={"title": "Proofs", "tags": ["#Induction", " strong  induction ", "induction", ""]}).json()
    assert (s["tags"], s["made_by"]) == (["induction", "strong-induction"], "me")
    s = client.patch(f"/api/practice-sets/{s['id']}", json={"tags": ["proofs"]}).json()
    assert s["tags"] == ["proofs"]
    s = client.patch(f"/api/practice-sets/{s['id']}", json={"title": "Proof practice"}).json()
    assert s["tags"] == ["proofs"]  # left alone when not sent
    assert client.get("/api/practice-sets").json()[0]["tags"] == ["proofs"]
    assert client.post("/api/practice-sets", json={"title": "x", "tags": [str(i) for i in range(13)]}).status_code == 422

