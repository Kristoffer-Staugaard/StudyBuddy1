import io
from datetime import date

import pillow_heif
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker

from studybuddy.answers import collect_orphan_photos
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app
from studybuddy.models import AnswerRevision

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    courses=[CourseFile(code="DS830", name="Programming", ects=10)],
)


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
def sheet(client):
    course_id = client.get("/api/semesters/2026-autumn").json()["courses"][0]["id"]
    s = client.post("/api/sheets", json={"course_id": course_id, "title": "Set 1", "week_start": "2026-08-31"}).json()
    return client.post(f"/api/sheets/{s['id']}/exercises", json={"spec": "1-3"}).json()


def image_bytes(size=(400, 300), mode="RGB", fmt="PNG", exif_orientation=None) -> bytes:
    img = Image.new(mode, size, "red" if mode == "RGB" else (255, 0, 0, 0))
    buf = io.BytesIO()
    if exif_orientation:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        img.save(buf, fmt, exif=exif)
    else:
        img.save(buf, fmt)
    return buf.getvalue()


def upload_photo(client, exercise_id, data, name="photo.png"):
    return client.post(f"/api/exercises/{exercise_id}/photos", files={"file": (name, data, "application/octet-stream")})


def test_notes_and_code_autosave(client, sheet, db):
    ex = sheet["exercises"][0]
    empty = client.get(f"/api/exercises/{ex['id']}/answer").json()
    assert (empty["notes_md"], empty["updated_at"], empty["exercise_status"]) == ("", None, "not_started")

    r = client.put(f"/api/exercises/{ex['id']}/answer", json={"notes_md": "Let $n=2k$."}).json()
    assert r["notes_md"] == "Let $n=2k$."
    assert r["exercise_status"] == "in_progress"  # starting work marks it in progress
    assert r["revision_count"] == 1

    r = client.put(f"/api/exercises/{ex['id']}/answer", json={"code": "print(1)", "code_output": "1\n"}).json()
    assert (r["notes_md"], r["code"], r["code_output"]) == ("Let $n=2k$.", "print(1)", "1\n")
    assert r["revision_count"] == 1  # at most one snapshot per 10 minutes

    # Marking it done keeps the finished version
    client.patch(f"/api/exercises/{ex['id']}", json={"status": "done", "confidence": "solo"})
    revisions = client.get(f"/api/exercises/{ex['id']}/revisions").json()
    assert len(revisions) == 2 and revisions[0]["code"] == "print(1)"

    summary = {s["exercise_id"]: s for s in client.get(f"/api/sheets/{sheet['id']}/answer-summary").json()}
    assert (summary[ex["id"]]["notes"], summary[ex["id"]]["code"]) == (True, True)
    assert summary[sheet["exercises"][1]["id"]]["notes"] is False


def test_saving_nothing_doesnt_start_an_exercise(client, sheet):
    ex = sheet["exercises"][1]
    r = client.put(f"/api/exercises/{ex['id']}/answer", json={"notes_md": "   "}).json()
    assert r["exercise_status"] == "not_started"


def test_photos_are_normalised_to_jpeg(client, sheet, tmp_path):
    ex_id = sheet["exercises"][0]["id"]

    big = upload_photo(client, ex_id, image_bytes(size=(4000, 3000))).json()
    assert (big["width"], big["height"]) == (2000, 1500)

    rotated = upload_photo(client, ex_id, image_bytes(size=(400, 300), fmt="JPEG", exif_orientation=6), "p.jpg").json()
    assert (rotated["width"], rotated["height"]) == (300, 400)  # turned upright

    transparent = upload_photo(client, ex_id, image_bytes(mode="RGBA")).json()
    r = client.get(transparent["url"])
    assert r.headers["content-type"] == "image/jpeg"
    assert Image.open(io.BytesIO(r.content)).getpixel((5, 5)) == (255, 255, 255)  # white, not black

    answer = client.get(f"/api/exercises/{ex_id}/answer").json()
    assert len(answer["photos"]) == 3
    assert answer["exercise_status"] == "in_progress"

    assert upload_photo(client, ex_id, b"not an image").status_code == 400

    assert client.delete(f"/api/photos/{big['id']}").status_code == 204
    assert len(list((tmp_path / "answers").rglob("*.jpg"))) == 2


def test_heic_from_an_iphone(client, sheet):
    buf = io.BytesIO()
    pillow_heif.from_pillow(Image.new("RGB", (640, 480), "blue")).save(buf, format="HEIF")
    r = upload_photo(client, sheet["exercises"][0]["id"], buf.getvalue(), "IMG_0001.HEIC")
    assert r.status_code == 201, r.text
    assert (r.json()["width"], r.json()["height"]) == (640, 480)


def test_orphaned_photo_files_are_cleaned_up(client, sheet, db, tmp_path):
    ex_id = sheet["exercises"][0]["id"]
    upload_photo(client, ex_id, image_bytes())
    client.delete(f"/api/sheets/{sheet['id']}")  # takes the exercise and photo row with it
    assert len(list((tmp_path / "answers").rglob("*.jpg"))) == 1  # file still on disk
    assert collect_orphan_photos(db) == 1
    assert not (tmp_path / "answers").exists() or not any((tmp_path / "answers").rglob("*.jpg"))
    assert db.scalars(select(AnswerRevision)).all() == []


def test_continue_where_you_left_off(client, sheet, db):
    a, b, c = sheet["exercises"]  # 1, 2, 3
    assert client.get("/api/semesters/2026-autumn/recent-work").json() == {"last": None, "started": []}

    client.put(f"/api/exercises/{a['id']}/answer", json={"notes_md": "started on 1"})
    client.put(f"/api/exercises/{b['id']}/answer", json={"notes_md": "2 done"})
    client.patch(f"/api/exercises/{b['id']}", json={"status": "done", "confidence": "solo"})
    work = client.get("/api/semesters/2026-autumn/recent-work").json()
    last = work["last"]
    assert (last["label"], last["status"], last["sheet_title"]) == ("2", "done", "Set 1")
    assert (last["next_label"], last["still_open"], last["done"], last["total"]) == ("3", ["1"], 1, 3)
    assert [s["label"] for s in work["started"]] == ["1"]  # in progress, worked on before

    client.put(f"/api/exercises/{c['id']}/answer", json={"notes_md": "on 3 now"})
    last = client.get("/api/semesters/2026-autumn/recent-work").json()["last"]
    assert (last["label"], last["next_label"]) == ("3", "3")  # not done yet: continue with it
