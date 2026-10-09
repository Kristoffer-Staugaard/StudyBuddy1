from datetime import date

import pymupdf
import pytest
from fastapi.testclient import TestClient
from mcp import Client
from sqlalchemy.orm import sessionmaker

from studybuddy import mcp_server
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.import_semester import CourseFile, SemesterFile, import_semester
from studybuddy.main import app

TODAY = date.today()
SEMESTER = SemesterFile(  # spans today, so it's the "current" semester
    slug="test-sem", name="Test semester",
    start_date=date.fromordinal(TODAY.toordinal() - TODAY.weekday() - 21),
    teaching_end_date=date.fromordinal(TODAY.toordinal() + 60),
    end_date=date.fromordinal(TODAY.toordinal() + 90),
    courses=[
        CourseFile(code="DS820", name="Discrete Methods for Data Science", ects=10, language="da", aliases=["Diskrete Metoder"]),
        CourseFile(code="DS827", name="Linear Algebra for Data Science", ects=5),
    ],
)
WEEK1 = SEMESTER.start_date.isoformat()


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(mcp_server, "session_factory", factory)
    db = factory()
    import_semester(db, SEMESTER)
    app.dependency_overrides[get_session] = lambda: db
    yield TestClient(app)
    app.dependency_overrides.clear()
    db.close()


def add_pdf(api, code, kind, title, pages_text):
    course_id = next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == code)
    doc = pymupdf.open()
    for t in pages_text:
        doc.new_page().insert_text((72, 72), t)
    a = api.post("/api/semesters/test-sem/uploads", files={"file": (f"{title}.pdf", doc.tobytes(), "application/pdf")}).json()
    m = api.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": a["filename"], "course_id": course_id,
        "week_start": WEEK1, "kind": kind, "title": title,
    }).json()
    return m


def texts(result):
    return "\n".join(c.text for c in result.content if c.type == "text")


def images(result):
    return [c for c in result.content if c.type == "image"]


@pytest.mark.anyio
async def test_tools_are_listed(api):
    async with Client(mcp_server.server) as client:
        names = {t.name for t in (await client.list_tools()).tools}
    assert names == {
        "overview", "list_sheets", "get_sheet", "list_material", "search_material",
        "read_pages", "get_my_work", "update_exercise", "add_exercises", "find_in_book",
        "create_practice_set", "add_practice_problems", "list_practice_sets",
        "notes_overview", "get_topic", "create_topic", "update_topic", "add_notes", "revise_note",
        "record_check", "finish_lecture", "run_python",
    }


@pytest.mark.anyio
async def test_sheet_workflow(api):
    m = add_pdf(api, "DS820", "sheet", "Exercise sheet 1", ["Opgave 1. Vis ved kontraposition at hvis n^2 er lige, så er n lige.", "Opgave 2. Vis at summen af to ulige tal er lige."])
    lecture = add_pdf(api, "DS820", "lecture", "Lecture 1", ["Bevis ved kontraposition: p => q er det samme som ikke q => ikke p"])
    async with Client(mcp_server.server) as client:
        overview = texts(await client.call_tool("overview", {}))
        assert "DS820 Discrete Methods" in overview and "behind" not in overview.split("DS827")[1]

        listing = texts(await client.call_tool("list_sheets", {"course": "diskrete metoder"}))  # alias works
        assert "Exercise sheet 1" in listing

        sheet_id = m["sheet_id"]
        added = texts(await client.call_tool("add_exercises", {"sheet_id": sheet_id, "spec": "1-2"}))
        assert "now has 2 exercises: 1, 2" in added

        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": sheet_id}))
        assert "Lecture 1" in sheet and f"material {lecture['id']}" in sheet  # same week's lecture
        exercise_id = int(sheet.split("(exercise ")[1].split(")")[0])

        r = texts(await client.call_tool("update_exercise", {"exercise_id": exercise_id, "status": "done", "confidence": "hints"}))
        assert "done with hints" in r

        found = texts(await client.call_tool("search_material", {"query": "kontraposition", "course": "DS820"}))
        assert f"material {lecture['id']}: DS820 lecture" in found and "p. 1: " in found and "**kontraposition**" in found

        page = await client.call_tool("read_pages", {"material_id": m["id"], "pages_spec": "1-2"})
        assert "Opgave 1. Vis ved kontraposition" in texts(page) and images(page) == []
        forced = await client.call_tool("read_pages", {"material_id": m["id"], "pages_spec": "1", "as_images": True})
        assert len(images(forced)) == 1 and images(forced)[0].mime_type == "image/jpeg"

        bad = await client.call_tool("list_sheets", {"course": "DS999"})
        assert bad.is_error and "DS820" in texts(bad)


@pytest.mark.anyio
async def test_handwritten_pages_come_back_as_images(api):
    m = add_pdf(api, "DS820", "lecture", "Handwritten lecture", ["", "", ""])
    async with Client(mcp_server.server) as client:
        r = await client.call_tool("read_pages", {"material_id": m["id"], "pages_spec": "1-3"})
    assert len(images(r)) == 3


@pytest.mark.anyio
async def test_my_work_includes_notes_code_and_photos(api):
    m = add_pdf(api, "DS827", "sheet", "Sheet W41", ["Problem 1"])
    sheet = api.post(f"/api/sheets/{m['sheet_id']}/exercises", json={"spec": "1"}).json()
    ex_id = sheet["exercises"][0]["id"]
    api.put(f"/api/exercises/{ex_id}/answer", json={"notes_md": "$\\det A = 2$", "code": "print(2)", "code_output": "2\n"})
    from PIL import Image as PILImage
    import io
    buf = io.BytesIO()
    PILImage.new("RGB", (100, 80), "white").save(buf, "PNG")
    api.post(f"/api/exercises/{ex_id}/photos", files={"file": ("p.png", buf.getvalue(), "image/png")})

    async with Client(mcp_server.server) as client:
        r = await client.call_tool("get_my_work", {"exercise_id": ex_id})
    t = texts(r)
    assert "$\\det A = 2$" in t and "print(2)" in t and "Output of the last run" in t
    assert len(images(r)) == 1


@pytest.mark.anyio
async def test_graded_work_is_guarded(api):
    hand_in = add_pdf(api, "DS827", "assignment", "Home assignment 1", ["Problem 1: compute det(A) for the 3x3 matrix A given below."])
    test = add_pdf(api, "DS820", "assignment", "Mandatory test", ["Question 1"])
    api.patch(f"/api/sheets/{test['sheet_id']}", json={"ai_policy": "no_ai"})

    async with Client(mcp_server.server) as client:
        hints = texts(await client.call_tool("read_pages", {"material_id": hand_in["id"], "pages_spec": "1"}))
        assert "HINTS ONLY" in hints and "compute det(A)" in hints  # readable, but with the rule attached

        blocked = texts(await client.call_tool("read_pages", {"material_id": test["id"], "pages_spec": "1"}))
        assert "NO AI" in blocked and "Question 1" not in blocked  # content withheld

        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": test["sheet_id"]}))
        assert "NO AI" in sheet


@pytest.mark.anyio
async def test_prompts(api):
    async with Client(mcp_server.server) as client:
        names = {p.name for p in (await client.list_prompts()).prompts}
        assert names == {"study_session", "help_with_exercise", "check_my_work", "practice_topic", "make_notes", "check_notes"}
        p = await client.get_prompt("check_my_work", {"course": "DS827", "exercise": "W41 problem 2"})
        assert "W41 problem 2" in p.messages[0].content.text
        p = await client.get_prompt("practice_topic", {"topic": "proof by induction"})  # course is optional
        assert "proof by induction" in p.messages[0].content.text and "create_practice_set" in p.messages[0].content.text


def add_book(api, code, title, pages, toc=None):
    course_id = next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == code)
    doc = pymupdf.open()
    for t in pages:
        doc.new_page().insert_text((72, 72), t)
    if toc:
        doc.set_toc(toc)
    a = api.post("/api/semesters/test-sem/uploads", files={"file": ("book.pdf", doc.tobytes(), "application/pdf")}).json()
    return api.post("/api/materials", json={
        "upload_id": a["upload_id"], "filename": "book.pdf", "course_id": course_id,
        "week_start": WEEK1, "kind": "reading", "title": title,
    }).json()


@pytest.mark.anyio
async def test_find_in_book(api):
    add_book(api, "DS820", "Textbook: Rosen", [
        "1.5 Nested Quantifiers\nTheory about nested quantifiers, long enough to be text.",
        "Exercises\n1. Translate these statements.\n*2. Express the quantification uniquely.",
        "1.6 Rules of Inference\nNext section.",
    ], toc=[[1, "1 Logic", 1], [2, "1.5 Nested Quantifiers", 1], [2, "1.6 Rules of Inference", 3]])
    add_book(api, "DS827", "Textbook: OpenIntro-style", [
        "Exercises\n3.22\nExit poll. Researchers gathered exit poll results.\n3.23\nNext one. Text.",
    ])
    async with Client(mcp_server.server) as client:
        r = texts(await client.call_tool("find_in_book", {"course": "DS820", "section": "1.5", "exercise": 2}))
        assert "Section 1.5 Nested Quantifiers: pages 1-3" in r and "Exercises for 1.5 start on page 2" in r
        assert "Exercise 1.5.2 (marked difficult in the book), page 2" in r and "Express the quantification" in r
        assert "Rules of Inference" not in r.split("Exercise 1.5.2")[1]

        r = texts(await client.call_tool("find_in_book", {"course": "DS827", "section": "3.22"}))
        assert "Exercise 3.22 “Exit poll”, page 1" in r and "Next one" not in r

        missing = await client.call_tool("find_in_book", {"course": "DS820", "section": "9.9", "exercise": 1})
        assert missing.is_error and "search_material" in texts(missing)


@pytest.mark.anyio
async def test_overview_mentions_course_downloads_in_the_inbox(api, tmp_path, monkeypatch):
    downloads = tmp_path / "Downloads"
    downloads.mkdir()
    monkeypatch.setattr(settings, "inbox_dir", str(downloads))
    for name, text in [("Sheet 6.pdf", "DS820 Exercise sheet 6, Diskrete Metoder"), ("Bank statement.pdf", "Account 1234")]:
        doc = pymupdf.open()
        doc.new_page().insert_text((72, 72), text)
        (downloads / name).write_bytes(doc.tobytes())
    api.get("/api/semesters/test-sem/inbox")  # the web app looks at the folder

    async with Client(mcp_server.server) as client:
        overview = texts(await client.call_tool("overview", {}))
    assert "- Sheet 6.pdf: 1 new PDF (DS820)" in overview
    assert "Bank statement" not in overview  # not course material: never sent to Claude


@pytest.mark.anyio
async def test_overview_lists_upcoming_classes(api):
    from datetime import UTC, datetime, timedelta

    from studybuddy.models import ClassSession, Course
    db = mcp_server.session_factory()
    courses = {c.code: c.id for c in db.query(Course)}
    soon = datetime.now(UTC).replace(tzinfo=None, minute=0, second=0, microsecond=0) + timedelta(days=1)
    db.add_all([
        ClassSession(uid="a", course_id=courses["DS820"], kind="lecture", starts_at=soon, ends_at=soon + timedelta(hours=2),
                     room="Odense U55", topic="Sets and set operations\n(sections 2.1 and 2.2)"),
        ClassSession(uid="b", course_id=courses["DS827"], kind="exercise_class", team="h3e", starts_at=soon + timedelta(hours=3),
                     ends_at=soon + timedelta(hours=5), room="Odense U168", topic="CANCELLED", cancelled=True),
        ClassSession(uid="c", course_id=courses["DS820"], kind="lecture", starts_at=soon + timedelta(days=9),
                     ends_at=soon + timedelta(days=9, hours=2), room="Odense U55", topic="Too far ahead"),
    ])
    db.commit()
    db.close()

    async with Client(mcp_server.server) as client:
        overview = texts(await client.call_tool("overview", {}))
    assert "Classes in the next 7 days" in overview
    assert "DS820 lecture, Odense U55: Sets and set operations (sections 2.1 and 2.2)" in overview
    assert "DS827 exercise class, Odense U168: CANCELLED" in overview
    assert "Too far ahead" not in overview


@pytest.mark.anyio
async def test_practice_sets_show_their_problem_text(api):
    s = api.post("/api/practice-sets", json={"title": "Induction practice"}).json()
    ex_id = s["exercises"][0]["id"]
    api.patch(f"/api/exercises/{ex_id}", json={"prompt_md": "Prove $1+2+\\dots+n=\\frac{n(n+1)}{2}$."})
    api.put(f"/api/exercises/{ex_id}/answer", json={"notes_md": "Base case n=1."})
    ds820 = next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == "DS820")
    api.post("/api/practice-sets", json={"title": "Tagged practice", "course_id": ds820})

    async with Client(mcp_server.server) as client:
        work = texts(await client.call_tool("get_my_work", {"exercise_id": ex_id}))
        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": s["id"]}))
        listing = texts(await client.call_tool("list_sheets", {"course": "DS820", "which": "all"}))
    assert "practice, no course" in work and "\\frac{n(n+1)}{2}" in work and "Base case n=1." in work
    assert f"/s/test-sem/w/{s['id']}?e={ex_id}" in work  # opens in the current semester
    assert "Practice set" in sheet and "\\frac{n(n+1)}{2}" in sheet
    assert "Tagged practice" not in listing


@pytest.mark.anyio
async def test_the_tutor_makes_practice_sets(api):
    async with Client(mcp_server.server) as client:
        made = texts(await client.call_tool("create_practice_set", {
            "title": "Induktion",
            "course": "diskrete metoder",  # aliases work
            "tags": ["#Induktion", "Beviser"],
            "problems": ["Vis at \\(n^2+n\\) er lige for alle $n \\in \\mathbb{N}$.", "Vis at $$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}$$"],
        }))
        set_id = int(made.split("practice set ")[1].split(":")[0])
        more = texts(await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": ["Find $2^{10}$."]}))
        listing = texts(await client.call_tool("list_practice_sets", {"course": "DS820"}))
        empty = texts(await client.call_tool("list_practice_sets", {"course": "DS827"}))
        sheet = api.get(f"/api/sheets/{set_id}").json()
        refused = await client.call_tool("add_practice_problems", {"sheet_id": add_pdf(api, "DS827", "sheet", "Sheet", ["x"])["sheet_id"], "problems": ["x"]})
        nothing = await client.call_tool("create_practice_set", {"title": "Empty", "problems": [" "]})

    assert "Induktion" in made and "(DS820, tags induktion, beviser), 2 problems" in made and f"/w/{set_id}?e=" in made
    assert "Added 1 problems" in more and "problem 3" in more
    assert f"set {set_id}: “Induktion” · DS820 · tags induktion, beviser · 0/3 done" in listing and "by you (the tutor)" in listing
    assert "No practice sets for DS827" in empty
    assert (sheet["tags"], sheet["made_by"]) == (["induktion", "beviser"], "tutor")
    assert [e["label"] for e in sheet["exercises"]] == ["1", "2", "3"]
    assert sheet["exercises"][0]["prompt_md"] == "Vis at $n^2+n$ er lige for alle $n \\in \\mathbb{N}$.\n"
    assert sheet["exercises"][1]["prompt_md"] == "Vis at\n\n$$\n\\sum_{k=1}^n k = \\frac{n(n+1)}{2}\n$$\n"
    assert refused.is_error and "isn't a practice set" in texts(refused)
    assert nothing.is_error


@pytest.mark.anyio
async def test_the_tutor_sees_screenshots_in_a_problem(api):
    from PIL import Image as PILImage
    import io
    s = api.post("/api/practice-sets", json={"title": "From itslearning"}).json()
    ex = s["exercises"][0]["id"]
    buf = io.BytesIO()
    PILImage.new("RGB", (200, 100), "white").save(buf, "PNG")
    shot = api.post(f"/api/exercises/{ex}/problem-images", files={"file": ("q.png", buf.getvalue(), "image/png")}).json()
    api.patch(f"/api/exercises/{ex}", json={"prompt_md": f"Question 3:\n\n![]({shot['url']})\n"})
    async with Client(mcp_server.server) as client:
        r = await client.call_tool("get_my_work", {"exercise_id": ex})
    assert "Screenshot 1 in the problem" in texts(r) and len(images(r)) == 1
