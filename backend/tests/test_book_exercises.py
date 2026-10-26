import json
from datetime import date

import pymupdf
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app
from studybuddy.models import Exercise

AUTUMN = SemesterFile(
    slug="2026-autumn", name="Autumn 2026",
    start_date=date(2026, 8, 31), teaching_end_date=date(2026, 12, 11), end_date=date(2027, 1, 31),
    courses=[
        CourseFile(code="DS820", name="Discrete", ects=10),
        CourseFile(code="DS803", name="Statistics", ects=5),
        CourseFile(code="DS830", name="Programming", ects=10),
    ],
)


@pytest.fixture
def ctx(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    db = sessionmaker(engine, expire_on_commit=False)()
    import_semester(db, AUTUMN)
    app.dependency_overrides[get_session] = lambda: db
    yield db, TestClient(app)
    app.dependency_overrides.clear()
    db.close()


def add_pdf(client, code, kind, title, doc):
    course_id = next(c["id"] for c in client.get("/api/semesters/2026-autumn").json()["courses"] if c["code"] == code)
    a = client.post("/api/semesters/2026-autumn/uploads", files={"file": (f"{title}.pdf", doc.tobytes(), "application/pdf")}).json()
    r = client.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": f"{title}.pdf", "course_id": course_id,
        "week_start": "2026-08-31", "kind": kind, "title": title,
    })
    assert r.status_code == 201, r.text
    return r.json()


def rosen_like():
    """Two columns of exercises after the section's text, like Rosen."""
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 100), "1.5 Nested Quantifiers\nTheory, long enough to count as text on the page.")
    page = doc.new_page()
    page.insert_text((60, 100), "Exercises\n1. Translate these statements\ninto English.\n*2. Express the quantification\nusing logical operators.\na) the first part\nb) the second part")
    page.insert_text((320, 100), "3. The last exercise of the\nsection, in the right column.\n4. Not asked for.")
    doc.new_page().insert_text((72, 100), "1.6 Rules of Inference\nThe next section.")
    doc.set_toc([[1, "1 Logic", 1], [2, "1.5 Nested Quantifiers", 1], [2, "1.6 Rules of Inference", 3]])
    return doc


def openintro_like():
    """Exercises numbered by chapter, the number on its own line; headings in bold."""
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 100), "3.24\nSocks in a drawer. You have 4 blue and 5 gray socks.\n(a) 2 blue socks\n(b) no gray socks")
    page.insert_text((72, 200), "3.25\nChips in a bag. Imagine you have a bag of chips.")
    page.insert_text((72, 260), "3.26\nLast one. The last exercise of the section.\n0.25")
    page.insert_text((72, 330), "3.4", fontname="hebo")
    page.insert_text((72, 350), "Random variables and other theory text here.")
    return doc


def sheet(client, code, title, text, spec):
    doc = pymupdf.open()
    doc.new_page().insert_text((72, 72), text)
    m = add_pdf(client, code, "sheet", title, doc)
    return client.post(f"/api/sheets/{m['sheet_id']}/exercises", json={"spec": spec}).json()


def book(client, exercise_id):
    r = client.get(f"/api/exercises/{exercise_id}/book")
    assert r.status_code == 200, r.text
    return r.json()


def clips(db, exercise_id):
    db.expire_all()
    return db.get(Exercise, exercise_id).book_ref["clips"]


def test_rosen_style_exercises_are_cut_out(ctx):
    db, client = ctx
    rosen = add_pdf(client, "DS820", "reading", "Textbook: Rosen", rosen_like())
    s = sheet(client, "DS820", "Sheet 1", "Section 1.5: Exercise 2 a, b, Exercise 3", "1.5.2ab, 1.5.3, C2, 1.5.9 (v8:1)")
    assert s["book_id"] == rosen["id"]  # the sheet cites "Section 1.5", and 1.5.2 is in the book
    ids = {e["label"]: e["id"] for e in s["exercises"]}

    two = book(client, ids["1.5.2ab"])
    assert two["found"] and two["number"] == "1.5.2" and two["parts"] == "ab" and two["starred"] and two["page"] == 2
    assert len(two["images"]) == 1
    png = client.get(two["images"][0])
    assert png.status_code == 200 and png.headers["content-type"] == "image/png" and png.content[:4] == b"\x89PNG"
    [[page, _, y0, _, y1]] = clips(db, ids["1.5.2ab"])
    assert page == 2 and 100 < y0 and y1 < 200  # from "*2." down to its parts, not into the next column

    three = book(client, ids["1.5.3"])
    [[_, x0, _, _, _]] = clips(db, ids["1.5.3"])
    assert three["found"] and x0 > 300  # right column

    assert book(client, ids["C2"]) == {**book(client, ids["C2"]), "applies": False}
    own = book(client, ids["1.5.9 (v8:1)"])
    assert own["number"] == "1.5.1" and "1.5.9 in the course's edition is 1.5.1 in your copy" in own["note"]


def test_openintro_style_exercises_stop_at_the_next_one_or_a_heading(ctx):
    db, client = ctx
    oi = add_pdf(client, "DS803", "reading", "Textbook: OpenIntro", openintro_like())
    s = sheet(client, "DS803", "Exercise 2", "a) 3.24 Socks in a drawer b) 3.26 Last one", "3.24, 3.26, 4.2 (sheet: 4.6)")
    assert s["book_id"] == oi["id"]  # an exercise title from the book is on the sheet
    ids = {e["label"]: e["id"] for e in s["exercises"]}

    socks = book(client, ids["3.24"])
    assert socks["found"] and socks["title"] == "Socks in a drawer" and len(socks["images"]) == 1
    [[_, _, y0, _, y1]] = clips(db, ids["3.24"])
    assert 80 < y0 and y1 < 200  # (a) and (b) included, "3.25 Chips in a bag" not

    last = book(client, ids["3.26"])
    [[_, _, _, _, y1]] = clips(db, ids["3.26"])
    assert last["found"] and 280 < y1 < 330  # "0.25" (not bold) is part of it; the bold "3.4" heading isn't

    typo = book(client, ids["4.2 (sheet: 4.6)"])
    assert not typo["found"] and "Couldn't find 4.2" in typo["message"]


def test_sheets_that_dont_cite_the_book_arent_linked_and_the_book_can_be_chosen(ctx):
    db, client = ctx
    rosen = add_pdf(client, "DS830", "reading", "Some textbook", rosen_like())
    s = sheet(client, "DS830", "Exercise set 1", "1 Conditionals: exercises of our own", "1.5.1-1.5.3")
    assert s["book_id"] is None  # labels look like book numbers, but the sheet never cites the book
    first = s["exercises"][0]["id"]
    assert book(client, first)["applies"] is False

    other = add_pdf(client, "DS820", "reading", "Another course's book", rosen_like())
    assert client.patch(f"/api/sheets/{s['id']}", json={"book_id": other["id"]}).status_code == 422
    assert client.patch(f"/api/sheets/{s['id']}", json={"book_id": rosen["id"]}).json()["book_id"] == rosen["id"]
    assert book(client, first)["found"]
    assert client.patch(f"/api/sheets/{s['id']}", json={"book_id": None}).json()["book_id"] is None
    assert book(client, first)["applies"] is False


def test_a_renamed_exercise_is_looked_up_again(ctx):
    db, client = ctx
    add_pdf(client, "DS820", "reading", "Textbook: Rosen", rosen_like())
    s = sheet(client, "DS820", "Sheet 1", "Section 1.5: Exercise 1", "1.5.1")
    e = s["exercises"][0]["id"]
    first = book(client, e)["images"][0]
    client.patch(f"/api/exercises/{e}", json={"label": "1.5.3"})
    again = book(client, e)
    assert again["number"] == "1.5.3" and again["images"][0] != first  # new picture, new URL
    assert json.dumps(clips(db, e)) != "[]"


def screenshot():
    import io

    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (400, 120), "white").save(buf, "PNG")
    return ("shot.png", buf.getvalue(), "image/png")


def test_your_own_screenshot_of_a_book_exercise(ctx):
    db, client = ctx
    add_pdf(client, "DS820", "reading", "Textbook: Rosen", rosen_like())
    s = sheet(client, "DS820", "Sheet 1", "Section 1.5: Exercise 1", "1.5.1, 1.5.40, C2")
    ids = {e["label"]: e["id"] for e in s["exercises"]}
    missing = ids["1.5.40"]
    assert not book(client, missing)["found"] and book(client, missing)["own_images"] == []

    r = client.post(f"/api/exercises/{missing}/book-screenshots", files={"file": screenshot()})
    assert r.status_code == 201, r.text
    [shot] = r.json()["own_images"]
    assert (shot["width"], shot["height"]) == (400, 120) and client.get(shot["url"]).content[:2] == b"\xff\xd8"
    assert book(client, missing)["own_images"] == [shot]

    # Kept when the label changes; pasted problem screenshots aren't counted as book ones.
    client.patch(f"/api/exercises/{missing}", json={"label": "1.5.41"})
    assert book(client, missing)["own_images"] == [shot]
    pasted = client.post(f"/api/exercises/{missing}/problem-images", files={"file": screenshot()}).json()
    assert client.delete(f"/api/book-screenshots/{pasted['id']}").status_code == 404

    # Not for exercises that aren't from the book, and at most four.
    assert client.post(f"/api/exercises/{ids['C2']}/book-screenshots", files={"file": screenshot()}).status_code == 400
    db.expire_all()  # like a new request: the saved ones come back from the database
    for _ in range(3):
        assert client.post(f"/api/exercises/{missing}/book-screenshots", files={"file": screenshot()}).status_code == 201
    assert client.post(f"/api/exercises/{missing}/book-screenshots", files={"file": screenshot()}).status_code == 400

    r = client.delete(f"/api/book-screenshots/{shot['id']}")
    assert r.status_code == 200 and len(r.json()["own_images"]) == 3 and shot not in r.json()["own_images"]
    assert client.get(shot["url"]).status_code == 404
