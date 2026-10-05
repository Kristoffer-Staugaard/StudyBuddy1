import io
import os
import time
import zipfile
from datetime import date

import pymupdf
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import inbox
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    courses=[CourseFile(code="DS820", name="Discrete", ects=10), CourseFile(code="DS827", name="LinAlg", ects=5)],
)


def make_pdf(text: str) -> bytes:
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), text)
    return doc.tobytes()


def make_zip(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name, data in files.items():
            zf.writestr(name, data)
    return buf.getvalue()


@pytest.fixture
def downloads(tmp_path, monkeypatch):
    folder = tmp_path / "Downloads"
    folder.mkdir()
    monkeypatch.setattr(settings, "inbox_dir", str(folder))
    return folder


@pytest.fixture
def client(tmp_path, monkeypatch, downloads):
    monkeypatch.setattr(settings, "data_dir", tmp_path / "data")
    (tmp_path / "data").mkdir()
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    db = sessionmaker(engine, expire_on_commit=False)()
    import_semester(db, AUTUMN)
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()
    db.close()


def put(folder, name: str, data: bytes, minutes_ago: float = 0):
    path = folder / name
    path.write_bytes(data)
    t = time.time() - minutes_ago * 60
    os.utime(path, (t, t))
    return path


def get_inbox(client):
    r = client.get("/api/semesters/2026-autumn/inbox")
    assert r.status_code == 200, r.text
    return r.json()


def course_id(client, code):
    return next(c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"] if c["code"] == code)


def add_to_library(client, filename, data, code="DS820"):
    a = client.post(
        "/api/semesters/2026-autumn/uploads", files={"file": (filename, data, "application/pdf")}
    ).json()
    r = client.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": filename, "course_id": course_id(client, code),
        "week_start": "2026-09-28", "kind": "sheet", "title": filename,
    })
    assert r.status_code == 201, r.text


def test_new_course_pdfs_and_zips_show_up(client, downloads):
    put(downloads, "Sheet 5.pdf", make_pdf("DS820 Exercise sheet 5"), minutes_ago=10)
    put(downloads, "Exercises.zip", make_zip({
        "Uge 40/linalg.pdf": make_pdf("DS827 Problems for week 40"),
        "__MACOSX/Uge 40/._linalg.pdf": b"junk",
        "Uge 40/notes.docx": b"not a pdf",
    }), minutes_ago=5)
    put(downloads, "ticket.pdf", make_pdf("Train ticket Odense - Copenhagen"), minutes_ago=1)
    put(downloads, "old.pdf", make_pdf("DS820 from last month"), minutes_ago=40 * 24 * 60)
    put(downloads, "half.pdf.crdownload", b"%PDF-1.7 still downloading")
    put(downloads, "firefox.pdf", b"")
    put(downloads, "firefox.pdf.part", b"%PDF-1.7 still downloading")
    put(downloads, "photo.jpg", b"not a pdf")

    body = get_inbox(client)
    assert body["error"] is None and body["folder"].endswith("Downloads")
    items = body["items"]
    assert [i["name"] for i in items] == ["ticket.pdf", "Exercises.zip", "Sheet 5.pdf"]  # newest first
    ticket, zipped, sheet = items
    assert ticket["course_ids"] == []  # no course recognised: "Other downloads"
    assert zipped["kind"] == "zip" and zipped["course_ids"] == [course_id(client, "DS827")]
    assert [p["name"] for p in zipped["new"]] == ["linalg.pdf"] and zipped["known"] == 0
    assert sheet["kind"] == "pdf" and sheet["course_ids"] == [course_id(client, "DS820")]


def test_only_pdfs_not_in_the_library_or_skipped_are_new(client, downloads):
    sheet1, sheet2, sheet3 = (make_pdf(f"DS820 Exercise sheet {n}") for n in (1, 2, 3))
    add_to_library(client, "Sheet 1.pdf", sheet1)
    put(downloads, "Exercises.zip", make_zip({"Sheet 1.pdf": sheet1, "Sheet 2.pdf": sheet2}))

    [item] = get_inbox(client)["items"]
    assert [p["name"] for p in item["new"]] == ["Sheet 2.pdf"] and item["known"] == 1

    # Dismissed (or unticked in the review): gone, and it stays gone.
    r = client.post("/api/inbox/ignore", json={"pdfs": [{"sha256": item["new"][0]["sha256"], "filename": "Sheet 2.pdf"}]})
    assert r.status_code == 204
    assert get_inbox(client)["items"] == []

    # Next week the whole folder is downloaded again, with one new sheet in it.
    put(downloads, "Exercises (1).zip", make_zip({"Sheet 1.pdf": sheet1, "Sheet 2.pdf": sheet2, "Sheet 3.pdf": sheet3}))
    [item] = get_inbox(client)["items"]
    assert item["name"] == "Exercises (1).zip"
    assert [p["name"] for p in item["new"]] == ["Sheet 3.pdf"] and item["known"] == 2

    # Added through the normal upload: no longer new.
    add_to_library(client, "Sheet 3.pdf", sheet3)
    assert get_inbox(client)["items"] == []


def test_nested_zips_and_duplicates_inside_a_zip(client, downloads):
    inner = make_zip({"Week 41/slides.pdf": make_pdf("DS827 Lecture 6")})
    pdf = make_pdf("DS820 Exercise sheet 6")
    put(downloads, "Course.zip", make_zip({"inner.zip": inner, "a/sheet.pdf": pdf, "b/sheet copy.pdf": pdf}))
    [item] = get_inbox(client)["items"]
    assert sorted(p["name"] for p in item["new"]) == ["sheet.pdf", "slides.pdf"]


def test_file_is_served_while_it_is_there(client, downloads):
    data = make_pdf("DS820 Exercise sheet 7")
    path = put(downloads, "Sheet 7.pdf", data)
    [item] = get_inbox(client)["items"]
    r = client.get(f"/api/inbox/{item['id']}/file")
    assert r.status_code == 200 and r.content == data and r.headers["content-type"] == "application/pdf"

    path.unlink()
    assert client.get(f"/api/inbox/{item['id']}/file").status_code == 404
    assert get_inbox(client)["items"] == []
    assert client.get(f"/api/inbox/{item['id']}/file").status_code == 404  # row removed by the scan


def test_files_are_read_once_until_they_change(client, downloads, monkeypatch):
    reads = []
    real = inbox.read_file
    monkeypatch.setattr(inbox, "read_file", lambda path: reads.append(path.name) or real(path))
    path = put(downloads, "Sheet 8.pdf", make_pdf("DS820 Exercise sheet 8"))
    get_inbox(client)
    get_inbox(client)
    assert reads == ["Sheet 8.pdf"]

    put(downloads, "Sheet 8.pdf", make_pdf("DS820 Exercise sheet 8, corrected version"))
    os.utime(path, (time.time() + 5, time.time() + 5))  # make sure the modified time differs
    get_inbox(client)
    assert reads == ["Sheet 8.pdf", "Sheet 8.pdf"]


def test_unreadable_files_are_shown_and_can_be_dismissed(client, downloads):
    put(downloads, "broken.pdf", b"%PDF-1.7 this is not really a pdf")
    put(downloads, "broken.zip", b"PK not really a zip")
    items = {i["name"]: i for i in get_inbox(client)["items"]}
    assert "Couldn't read" in items["broken.pdf"]["error"]
    assert items["broken.zip"]["error"] == "Couldn't unpack this zip."

    client.post("/api/inbox/ignore", json={"pdfs": [{"sha256": items["broken.zip"]["sha256"], "filename": "broken.zip"}]})
    assert [i["name"] for i in get_inbox(client)["items"]] == ["broken.pdf"]


def test_folder_problems(client, downloads, monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "inbox_dir", str(tmp_path / "nowhere"))
    assert "doesn't exist" in get_inbox(client)["error"]

    locked = tmp_path / "locked"
    locked.mkdir()
    locked.chmod(0)
    try:
        monkeypatch.setattr(settings, "inbox_dir", str(locked))
        assert "Privacy & Security" in get_inbox(client)["error"]
    finally:
        locked.chmod(0o755)

    monkeypatch.setattr(settings, "inbox_dir", "")
    assert get_inbox(client) == {"folder": None, "error": None, "items": []}


def test_ignore_validates_fingerprints(client):
    r = client.post("/api/inbox/ignore", json={"pdfs": [{"sha256": "../../etc/passwd", "filename": "x"}]})
    assert r.status_code == 422
