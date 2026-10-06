from datetime import date, timedelta

import pymupdf
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import materials
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    break_weeks=[date(2026, 10, 12)],
    courses=[CourseFile(code="DS820", name="Discrete", ects=10), CourseFile(code="DS827", name="LinAlg", ects=5)],
)


def make_pdf(text: str, landscape: bool = False, pages: int = 1) -> bytes:
    doc = pymupdf.open()
    for _ in range(pages):
        page = doc.new_page(width=842, height=595) if landscape else doc.new_page()
        page.insert_text((72, 72), text)
    return doc.tobytes()


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    db = sessionmaker(engine, expire_on_commit=False)()
    import_semester(db, AUTUMN)
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()
    db.close()


def upload(client, filename: str, content: bytes, **form):
    return client.post(
        "/api/semesters/2026-autumn/uploads",
        params={"today": "2026-10-07"},
        files={"file": (filename, content, "application/pdf")},
        data=form,
    )


def add(client, analysis: dict, **overrides):
    g = analysis["guess"]
    body = {
        "upload_id": analysis["upload_id"], "filename": analysis["filename"],
        "course_id": g["course_id"], "week_start": g["week_start"], "kind": g["kind"], "title": g["title"],
    } | overrides
    return client.post("/api/materials", json=body)


def test_upload_guess_add_view_move_delete(client, tmp_path):
    pdf = make_pdf("DS820 Forelaesning 8. september 2026", landscape=True, pages=3)
    r = upload(client, "induktion.pdf", pdf)
    assert r.status_code == 200, r.text
    analysis = r.json()
    assert analysis["page_count"] == 3
    assert analysis["duplicates"] == []
    g = analysis["guess"]
    assert g["kind"] == "lecture"
    assert g["week_start"] == "2026-09-07"
    assert g["course_reason"] == "“DS820” in the PDF"

    r = add(client, analysis)
    assert r.status_code == 201, r.text
    material = r.json()
    stored = tmp_path / "files/2026-autumn/DS820/2026-W37"
    assert len(list(stored.iterdir())) == 1
    assert list((tmp_path / "staging").iterdir()) == []

    listing = client.get("/api/semesters/2026-autumn/materials").json()
    assert [m["id"] for m in listing] == [material["id"]]

    r = client.get(f"/api/materials/{material['id']}/file")
    assert r.status_code == 200 and r.content == pdf
    assert r.headers["content-type"] == "application/pdf"

    # Moving to another week moves the file and removes the empty folder.
    r = client.patch(f"/api/materials/{material['id']}", json={"week_start": "2026-09-14", "title": "Induktion"})
    assert r.status_code == 200, r.text
    assert r.json()["title"] == "Induktion"
    assert not stored.exists()
    assert len(list((tmp_path / "files/2026-autumn/DS820/2026-W38").iterdir())) == 1

    assert client.delete(f"/api/materials/{material['id']}").status_code == 204
    assert not (tmp_path / "files/2026-autumn/DS820").exists()
    assert client.get("/api/semesters/2026-autumn/materials").json() == []


def test_duplicates_are_reported_and_blocked_per_course(client):
    pdf = make_pdf("Opgaver uge 38")
    first = upload(client, "DS820 opgaver.pdf", pdf).json()
    assert add(client, first).status_code == 201

    again = upload(client, "copy.pdf", pdf).json()
    assert [d["course_code"] for d in again["duplicates"]] == ["DS820"]
    r = add(client, again, course_id=first["guess"]["course_id"])
    assert r.status_code == 409


def test_context_course_and_validation(client):
    courses = client.get("/api/semesters/2026-autumn").json()["courses"]
    ds827 = next(c["id"] for c in courses if c["code"] == "DS827")
    analysis = upload(client, "notes.pdf", make_pdf("Eigenvalues"), course_id=str(ds827)).json()
    assert analysis["guess"]["course_id"] == ds827

    assert add(client, analysis, week_start="2026-10-06").status_code == 422  # not a Monday
    assert add(client, analysis, week_start="2027-03-01").status_code == 422  # outside the semester
    assert add(client, analysis, upload_id="../../etc/passwd").status_code == 422


def test_rejects_non_pdf(client):
    r = upload(client, "notes.txt", b"hello")
    assert r.status_code == 400
    assert "isn't a PDF" in r.json()["detail"]


def test_folder_from_zip_is_used_for_guessing(client):
    analysis = upload(client, "slides.pdf", make_pdf("Induction", landscape=True), source_path="DS827 export/Uge 40").json()
    assert analysis["guess"]["course_reason"] == "“DS827” in the folder name"
    assert analysis["guess"]["week_start"] == "2026-09-28"


def test_new_since_your_last_visit(client, monkeypatch):
    def visit():
        return client.post("/api/library/visit").json()["new_since"]

    assert visit() is None  # the first visit: nothing is new
    assert visit() is None  # still the same visit (opened a PDF and came back)
    monkeypatch.setattr(materials, "VISIT_GAP", timedelta(0))  # as if half an hour had passed each time
    since = visit()
    assert since is not None  # what came after the first visit is new
    assert visit() > since

