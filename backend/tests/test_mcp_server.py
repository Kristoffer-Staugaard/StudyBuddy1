from datetime import date

import pymupdf
import pytest
from fastapi.testclient import TestClient
from mcp import Client
from sqlalchemy import select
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
    def session():
        db.expire_all()  # see what the MCP server's own sessions committed, as a real request would
        return db

    app.dependency_overrides[get_session] = session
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
        "read_pages", "get_my_work", "update_exercise", "add_exercises", "unsplit_sheets", "set_sheet_textbook", "list_inbox", "read_inbox_pdf", "import_inbox_pdf", "skip_inbox_pdf", "find_in_book",
        "create_practice_set", "add_practice_problems", "list_practice_sets", "revise_practice_problem", "record_practice_check", "sheet_topics",
        "find_videos", "video_transcript", "set_watch_first",
        "notes_overview", "get_topic", "create_topic", "update_topic", "add_notes", "revise_note",
        "record_check", "finish_lecture", "run_python", "set_note_video", "set_topic_videos", "record_video_check",
        "exercises_needing_videos", "set_exercise_videos", "exercise_videos_to_check", "record_exercise_video_check",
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
        assert names == {"study_session", "help_with_exercise", "check_my_work", "practice_topic", "practice_sheet", "check_practice", "make_notes", "check_notes", "add_videos",
                         "add_exercise_videos", "check_exercise_videos", "check_my_sheet"}
        p = await client.get_prompt("check_my_work", {"course": "DS827", "exercise": "W41 problem 2"})
        assert "W41 problem 2" in p.messages[0].content.text
        p = await client.get_prompt("practice_topic", {"topic": "proof by induction"})  # course is optional
        assert "proof by induction" in p.messages[0].content.text and "create_practice_set" in p.messages[0].content.text
        p = await client.get_prompt("check_practice", {})  # every set with something waiting
        assert "Check my practice sets that have problems waiting" in p.messages[0].content.text
        p = await client.get_prompt("check_practice", {"practice_set": "Sheet 3: Nested quantifiers"})
        assert "“Sheet 3: Nested quantifiers”" in p.messages[0].content.text and "only that set" in p.messages[0].content.text
        assert "record_practice_check" in p.messages[0].content.text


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


def problem(text, **extra):
    return {"text": text, "rung": "own", "answer": "42", "asking": "Find the number.", **extra}


@pytest.mark.anyio
async def test_the_tutor_makes_practice_sets(api):
    lecture = add_pdf(api, "DS820", "lecture", "Lecture 3", ["Induktion", "Induktionsskridtet"])
    src = [{"material_id": lecture["id"], "pages": "1-2"}]
    async with Client(mcp_server.server) as client:
        made = texts(await client.call_tool("create_practice_set", {
            "title": "Induktion",
            "course": "diskrete metoder",  # aliases work
            "tags": ["#Induktion", "Beviser"],
            "problems": [
                problem("Vis at \\(n^2+n\\) er lige for alle $n \\in \\mathbb{N}$.", rung="exam", sources=src),
                problem("Vis at $$\\sum_{k=1}^n k = \\frac{n(n+1)}{2}$$", sources=src, hints=["Start med $n=1$."], steps=["Basis: \\(1 = 1\\).", "Skridt: …"]),
            ],
        }))
        set_id = int(made.split("practice set ")[1].split(":")[0])
        more = texts(await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [problem("Find $2^{10}$.", sources=src)]}))
        listing = texts(await client.call_tool("list_practice_sets", {"course": "DS820"}))
        empty = texts(await client.call_tool("list_practice_sets", {"course": "DS827"}))
        sheet = api.get(f"/api/sheets/{set_id}").json()
        refused = await client.call_tool("add_practice_problems", {"sheet_id": add_pdf(api, "DS827", "sheet", "Sheet", ["x"])["sheet_id"], "problems": [problem("x")]})
        nothing = await client.call_tool("create_practice_set", {"title": "Empty", "problems": []})
        no_sources = await client.call_tool("create_practice_set", {"title": "Unsourced", "course": "DS820", "problems": [problem("x")]})
        no_solution = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [{"text": "x", "rung": "own", "asking": "?", "sources": src}]})
        wrong = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [
            problem("ok", sources=src), problem("Simplify", sources=src, steps=["$\\neg(p \\land q) \\equiv \\neg p \\land \\neg q$"])
        ]})
        bad_pages = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [problem("x", sources=[{"material_id": lecture["id"], "pages": "9"}])]})
        no_course = texts(await client.call_tool("create_practice_set", {"title": "General", "problems": [problem("What is $2+2$?")]}))
        after = api.get(f"/api/sheets/{set_id}").json()

    assert "Induktion" in made and "(DS820, tags induktion, beviser), 2 problems" in made and f"/w/{set_id}?e=" in made
    assert "problem 1 (exercise" in made and "Exam style" in made
    assert "Added 1 problems" in more and "problem 3" in more
    assert f"set {set_id}: “Induktion” · DS820 · tags induktion, beviser · 0/3 done" in listing and "by you (the tutor)" in listing
    assert "No practice sets for DS827" in empty
    assert (sheet["tags"], sheet["made_by"]) == (["induktion", "beviser"], "tutor")
    assert [(e["label"], e["rung"]) for e in sheet["exercises"]] == [("1", "exam"), ("2", "own"), ("3", "own")]
    assert sheet["exercises"][0]["prompt_md"] == "Vis at $n^2+n$ er lige for alle $n \\in \\mathbb{N}$.\n"
    assert sheet["exercises"][1]["prompt_md"] == "Vis at\n\n$$\n\\sum_{k=1}^n k = \\frac{n(n+1)}{2}\n$$\n"
    assert refused.is_error and "isn't a practice set" in texts(refused)
    assert nothing.is_error
    assert no_sources.is_error and "cite the course pages" in texts(no_sources)
    assert no_solution.is_error and "give the solution" in texts(no_solution)
    assert wrong.is_error and "truth table disagrees" in texts(wrong)
    assert bad_pages.is_error and "don't exist" in texts(bad_pages)
    assert len(after["exercises"]) == 3  # refused calls added nothing, not even their good problems
    assert "Unsourced" not in listing and "1 problems" in no_course


@pytest.mark.anyio
async def test_practice_help_is_revealed_piece_by_piece_and_checked(api):
    lecture = add_pdf(api, "DS820", "lecture", "Lecture 4", ["Kvantorer"])
    async with Client(mcp_server.server) as client:
        made = texts(await client.call_tool("create_practice_set", {
            "title": "Kvantorer", "course": "DS820",
            "problems": [problem("Negate $\\forall x\\, P(x)$.", rung="own", hints=["Flip the quantifier.", "Then negate $P$."],
                                 steps=["$\\neg\\forall x\\,P(x) \\equiv \\exists x\\,\\neg P(x)$ by De Morgan for quantifiers."],
                                 answer="$\\exists x\\,\\neg P(x)$", sources=[{"material_id": lecture["id"], "pages": "1"}])],
        }))
        ex = int(made.split("(exercise ")[1].split(")")[0])

        fresh = api.get(f"/api/exercises/{ex}/help").json()
        hint = api.post(f"/api/exercises/{ex}/help/reveal", json={"what": "hint"}).json()
        api.post(f"/api/exercises/{ex}/help/reveal", json={"what": "hint"})
        hints = api.post(f"/api/exercises/{ex}/help/reveal", json={"what": "hint"}).json()  # no third hint
        answer = api.post(f"/api/exercises/{ex}/help/reveal", json={"what": "answer"}).json()

        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": api.get("/api/practice-sets").json()[0]["id"]}))
        work = texts(await client.call_tool("get_my_work", {"exercise_id": ex}))
        no_note = await client.call_tool("record_practice_check", {"exercise_id": ex, "verdict": "failed", "note": " "})
        await client.call_tool("record_practice_check", {"exercise_id": ex, "verdict": "failed", "note": "Step 1 skips the inner negation."})
        failed = api.get(f"/api/exercises/{ex}/help").json()
        blocked = api.post(f"/api/exercises/{ex}/help/reveal", json={"what": "step"})
        revised = texts(await client.call_tool("revise_practice_problem", {"exercise_id": ex, "changes": {"hints": ["Flip it."]}}))
        after = api.get(f"/api/exercises/{ex}/help").json()
        await client.call_tool("record_practice_check", {"exercise_id": ex, "verdict": "checked", "note": "Solved it myself; matches Lecture 4 p. 1."})
        checked = api.get(f"/api/exercises/{ex}/help").json()
        not_tutors = await client.call_tool("record_practice_check", {"exercise_id": api.post("/api/practice-sets", json={"title": "Mine"}).json()["exercises"][0]["id"], "verdict": "checked", "note": "x"})

    assert (fresh["rung_label"], fresh["hints"], fresh["steps"], fresh["answer_md"]) == ("Like the sheet", [], [], None)
    assert (fresh["hints_total"], fresh["steps_total"], fresh["has_answer"], fresh["check_status"]) == (2, 1, True, "unchecked")
    assert fresh["sources"][0]["title"] == "Lecture 4"
    assert hint["hints"] == ["Flip the quantifier.\n"]
    assert len(hints["hints"]) == 2 and hints["steps"] == []
    assert answer["answer_md"] == "$\\exists x\\,\\neg P(x)$\n"
    assert "Like the sheet" in sheet and "waiting for a check" in sheet and "Hint 2: Then negate" in sheet and "seen 2/2 hints, 0/1 steps, and the answer" in sheet
    assert "tutor-made practice problem" in work and "Answer:" in work
    assert no_note.is_error
    assert failed["check_status"] == "failed" and failed["hints"] == [] and failed["answer_md"] is None
    assert blocked.status_code == 409
    assert "waiting for a check again" in revised
    assert after["check_status"] == "unchecked" and after["hints"] == ["Flip it.\n"] and after["hints_total"] == 1
    assert checked["check_status"] == "checked" and checked["check_note"].startswith("Solved it")
    assert not_tutors.is_error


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


@pytest.mark.anyio
async def test_the_tutor_sees_your_screenshot_of_a_book_exercise(api):
    from PIL import Image as PILImage
    import io
    rosen = add_book(api, "DS820", "Textbook: Rosen", ["1.5 Nested Quantifiers", "Exercises\n1. Translate."],
                     [[1, "1.5 Nested Quantifiers", 1]])
    m = add_pdf(api, "DS820", "sheet", "Sheet 5", ["Section 1.5: Exercise 40"])
    s = api.post(f"/api/sheets/{m['sheet_id']}/exercises", json={"spec": "1.5.40"}).json()
    api.patch(f"/api/sheets/{s['id']}", json={"book_id": rosen["id"]})
    ex = s["exercises"][0]["id"]
    buf = io.BytesIO()
    PILImage.new("RGB", (300, 80), "white").save(buf, "PNG")
    assert api.post(f"/api/exercises/{ex}/book-screenshots", files={"file": ("b.png", buf.getvalue(), "image/png")}).status_code == 201
    async with Client(mcp_server.server) as client:
        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": s["id"]}))
        r = await client.call_tool("get_my_work", {"exercise_id": ex})
    assert "added a screenshot of it from the book" in sheet
    assert "The exercise as printed in the book: 1 screenshot(s)" in texts(r) and len(images(r)) == 1


@pytest.mark.anyio
async def test_answer_boxes_are_checked_at_once_without_giving_the_answer_away(api):
    lecture = add_pdf(api, "DS820", "lecture", "Lecture 5", ["Negation"])
    src = [{"material_id": lecture["id"], "pages": "1"}]
    boxes = [
        {"label": "(b)", "kind": "formula", "prompt": "Negate A", "negation_inward": True,
         "answer": r"\exists x \in \mathbb{Z}^+ : \forall y \in \mathbb{Z}^+ : x + y \neq 2"},
        {"label": "(c)", "kind": "number", "answer": "7/2"},
        {"label": "(d)", "kind": "formula", "answer": r"1 - \frac{1}{3^n}"},
    ]
    async with Client(mcp_server.server) as client:
        made = texts(await client.call_tool("create_practice_set", {"title": "Boxes", "course": "DS820", "problems": [
            problem(r"$A: \forall x \in \mathbb{Z}^+ : \exists y \in \mathbb{Z}^+ : x + y = 2$", sources=src, answer_boxes=boxes)
        ]}))
        ex = int(made.split("(exercise ")[1].split(")")[0])
        set_id = int(made.split("practice set ")[1].split(":")[0])
        bad_formula = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [
            problem("x", sources=src, answer_boxes=[{"label": "(a)", "kind": "formula", "answer": r"\forall x : (P(x)"}])]})
        no_true_false = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [
            problem("x", sources=src, answer_boxes=[{"label": "(a)", "kind": "truth", "answer": "false"}])]})

        shown = api.get(f"/api/exercises/{ex}/help").json()
        check = lambda i, v: api.post(f"/api/exercises/{ex}/help/boxes/{i}", json={"value": v}).json()
        not_inward = check(0, r"\neg\forall x\in\mathbb{Z}^{+}:\exists y\in\mathbb{Z}^{+}:x+y=2")
        wrong_formula = check(0, r"\exists x\in\mathbb{Z}^{+}:\forall y\in\mathbb{Z}^{+}:x+y=2")
        unreadable = check(0, r"\exists x : (")
        right_formula = check(0, r"\exists x\in\mathbb{Z}^{+}:\forall y\in\mathbb{Z}^{+}:x+y\ne2")
        wrong_number, number = check(1, "3"), check(1, r"\frac{7}{2}")
        algebra = check(2, r"\frac{3^{n}-1}{3^{n}}")  # algebra is right however it's written
        other_letter, with_equals = check(2, r"1-\frac{1}{3^{k}}"), check(2, r"s=1-\frac{1}{3^{n}}")
        missing = api.post(f"/api/exercises/{ex}/help/boxes/9", json={"value": "x"})
        sheet = texts(await client.call_tool("get_sheet", {"sheet_id": set_id}))

    assert [b["kind"] for b in shown["boxes"]] == ["formula", "number", "formula"]
    assert "answer" not in str(shown["boxes"]).replace("negation_inward", "")  # the right answers stay on the server
    assert bad_formula.is_error and "can't read the formula" in texts(bad_formula)
    assert no_true_false.is_error  # only answers you build: formulas and numbers
    assert not_inward["result"] == "inward" and "move it all the way in" in not_inward["message"]
    assert wrong_formula["result"] == "wrong"
    assert unreadable["result"] == "unreadable"
    assert right_formula["result"] == "right" and right_formula["help"]["boxes"][0]["tries"] == 3  # the unreadable one didn't count
    assert (wrong_number["result"], number["result"]) == ("wrong", "right")
    assert algebra["result"] == "right" and "works out to the same" in algebra["message"]
    assert other_letter["result"] == "wrong" and "written with n" in other_letter["message"]
    assert with_equals["result"] == "unreadable" and "leave out" in with_equals["message"]
    assert missing.status_code == 404
    assert "Answer box (b) [formula] Negate A (no ¬ in front of a quantifier or bracket)" in sheet
    assert "user's latest: 7/2" not in sheet and "after 2 tries" in sheet


@pytest.mark.anyio
async def test_a_sheets_topics_come_from_its_exercises_sections(api):
    sheet = add_pdf(api, "DS820", "sheet", "Exercise sheet 3", ["Opgaver"])
    async with Client(mcp_server.server) as client:
        await client.call_tool("add_exercises", {"sheet_id": sheet["sheet_id"], "spec": "1.5.9ab, 1.5.19, 1.7.1, 2.1.3, C2"})
        await client.call_tool("create_topic", {"course": "DS820", "title": "Nested quantifiers", "summary": "∀∃", "sections": ["1.5"]})
        await client.call_tool("create_topic", {"course": "DS820", "title": "Proof methods", "summary": "Proofs", "sections": ["1.7", "1.8"]})
        out = texts(await client.call_tool("sheet_topics", {"sheet_id": sheet["sheet_id"]}))
        prompt = await client.get_prompt("practice_sheet", {"course": "DS820", "sheet": "3"})
        test = api.post("/api/sheets", json={
            "course_id": next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == "DS820"),
            "kind": "test", "title": "Test 2", "due_at": f"{TODAY.isoformat()}T12:00:00", "ai_policy": "no_ai",
        }).json()
        refused = texts(await client.call_tool("sheet_topics", {"sheet_id": test["id"]}))

    nested, proofs = out.index("“Nested quantifiers”"), out.index("“Proof methods”")
    assert nested < out.index("1.5.9ab") < out.index("1.5.19") < proofs < out.index("1.7.1")
    assert "no notes topic yet (section 2.1)" in out and "2.1.3" in out
    assert "no notes topic yet (not a textbook exercise)" in out and "C2" in out
    text = prompt.messages[0].content.text
    assert "sheet_topics" in text and "one practice set per topic" in text and "Sheet 3: <topic>" in text and "answer box" in text
    assert "NO AI" in refused


@pytest.mark.anyio
async def test_practice_built_around_videos_and_aimed_at_sheet_exercises(api, monkeypatch):
    from studybuddy import videos
    from studybuddy.models import Course, Video
    calls = []

    def fake_fetch(youtube_id):
        calls.append(youtube_id)
        return [[0, "in this video we discuss nested quantifiers"], [200, "for all x there exists a y such that x plus y equals 0"]]

    monkeypatch.setattr(videos, "fetch_transcript", fake_fetch)
    with mcp_server.session_factory() as db:
        ds820 = db.scalar(select(Course).where(Course.code == "DS820"))
        ds827 = db.scalar(select(Course).where(Course.code == "DS827"))
        videos.import_series(db, ds820, "Discrete Math I", [
            ("Jth7m3j8uGA", "Discrete Math - 1.5.1 Nested Quantifiers and Negations"),
            ("8ws-MMeDOSE", "Discrete Math - 1.5.2 Translating with Nested Quantifiers"),
            ("01b3KjgPhfI", "Discrete Math - 1.7.1 Direct Proof"),
        ])
        videos.import_series(db, ds827, "Linear algebra", [("abc", "Vectors")])
        db.commit()
        nested, other_course = db.scalar(select(Video.id).where(Video.youtube_id == "Jth7m3j8uGA")), db.scalar(select(Video.id).where(Video.youtube_id == "abc"))

    lecture = add_pdf(api, "DS820", "lecture", "Lecture 3", ["Kvantorer"])
    src = [{"material_id": lecture["id"], "pages": "1"}]
    sheet = add_pdf(api, "DS820", "sheet", "Exercise sheet 3", ["Opgaver"])
    async with Client(mcp_server.server) as client:
        await client.call_tool("add_exercises", {"sheet_id": sheet["sheet_id"], "spec": "1.5.19, 1.5.27"})
        target = api.get(f"/api/sheets/{sheet['sheet_id']}").json()["exercises"][0]["id"]
        found = texts(await client.call_tool("find_videos", {"course": "DS820", "sections": ["1.5"]}))
        transcript = texts(await client.call_tool("video_transcript", {"video_id": nested}))
        await client.call_tool("video_transcript", {"video_id": nested})  # kept: fetched once
        made = texts(await client.call_tool("create_practice_set", {"title": "Sheet 3: Nested quantifiers", "course": "DS820", "videos": [nested], "problems": [
            problem("Is $\\forall x\\, \\exists y\\, (x + y = 0)$ true over $\\{1, 2\\}$?", rung="video", video_id=nested, video_at=200, sources=src),
            problem("Translate…", sources=src, prepares_for=[target]),
        ]}))
        set_id = int(made.split("practice set ")[1].split(":")[0])
        first = int(made.split("(exercise ")[1].split(")")[0])
        no_video = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [problem("x", rung="video", sources=src)]})
        foreign = await client.call_tool("set_watch_first", {"sheet_id": set_id, "video_ids": [other_course]})
        no_asking = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [{"text": "x", "rung": "own", "answer": "1", "sources": src}]})
        test = api.post("/api/sheets", json={"course_id": next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == "DS820"),
                                              "kind": "test", "title": "Test 2", "due_at": f"{TODAY.isoformat()}T12:00:00", "ai_policy": "hints_only"}).json()
        graded = await client.call_tool("add_practice_problems", {"sheet_id": set_id, "problems": [problem("x", sources=src, prepares_for=[test["exercises"][0]["id"]])]})
        sheet_text = texts(await client.call_tool("get_sheet", {"sheet_id": set_id}))

    help1 = api.get(f"/api/exercises/{first}/help").json()
    help2 = api.get(f"/api/exercises/{first + 1}/help").json()
    watch = api.get(f"/api/practice-sets/{set_id}/videos").json()
    assert "1.5.1 Nested Quantifiers" in found and "1.5.2 Translating" in found and "Direct Proof" not in found
    assert "[3:20] for all x there exists a y" in transcript and calls == ["Jth7m3j8uGA"]
    assert (help1["rung_label"], help1["video"]["youtube_id"], help1["video"]["at_label"]) == ("Like the video", "Jth7m3j8uGA", "3:20")
    assert help1["asking_md"] == "Find the number.\n"
    assert help2["prepares_for"][0]["label"] == "1.5.19" and help2["prepares_for"][0]["sheet_title"] == "Exercise sheet 3"
    assert [v["youtube_id"] for v in watch] == ["Jth7m3j8uGA"]
    assert no_video.is_error and "follows a video" in texts(no_video)
    assert foreign.is_error and "isn't one of this course's videos" in texts(foreign)
    assert no_asking.is_error
    assert graded.is_error and "graded work" in texts(graded)
    assert "Watch first: video" in sheet_text and "Follows video" in sheet_text and "at 3:20" in sheet_text and "Prepares for: 1.5.19" in sheet_text
    assert "What is this asking: Find the number." in sheet_text


@pytest.mark.anyio
async def test_notes_get_videos_per_topic_and_per_concept(api, monkeypatch):
    """A topic shows the videos on its sections and those picked for it; a concept points to the
    second a video shows it, checked by a second chat; a lecture links to its topics' videos."""
    from studybuddy import jobs, videos
    from studybuddy.models import Course, Video

    monkeypatch.setattr(videos, "fetch_transcript", lambda _id: [[0, "today nested quantifiers"], [95, "the order of quantifiers matters"]])
    with mcp_server.session_factory() as db:
        ds820 = db.scalar(select(Course).where(Course.code == "DS820"))
        ds827 = db.scalar(select(Course).where(Course.code == "DS827"))
        videos.import_series(db, ds820, "Discrete Math I", [
            ("Jth7m3j8uGA", "Discrete Math - 1.5.1 Nested Quantifiers and Negations"),
            ("01b3KjgPhfI", "Discrete Math - 1.7.1 Direct Proof"),
            ("xyz", "Quantifier puzzles", None),
        ])
        videos.import_series(db, ds827, "MAT188", [("mat", "Lecture 3", "1.2")])
        db.commit()
        ids = {v.youtube_id: v.id for v in db.scalars(select(Video))}
        assert db.get(Video, ids["mat"]).section == "1.2" and db.get(Video, ids["xyz"]).section is None

    lecture = add_pdf(api, "DS820", "lecture", "Lecture 3", ["Kvantorer"])
    src = [{"material_id": lecture["id"], "pages": "1"}]
    async with Client(mcp_server.server) as client:
        made = texts(await client.call_tool("create_topic", {"course": "DS820", "title": "Nested quantifiers", "summary": "s", "sections": ["1.5"]}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        added = texts(await client.call_tool("add_notes", {"topic_id": topic_id, "from_lecture": lecture["id"], "blocks": [
            {"kind": "concept", "heading": "Order matters", "body": "Swapping changes meaning.", "sources": src},
            {"kind": "cheat", "heading": "Negation", "rule": "a", "section": "Laws", "body": "b", "sources": src},
        ]}))
        concept, row = [int(i) for i in added.split("(ids ")[1].split(")")[0].split(", ")]
        unread = await client.call_tool("set_note_video", {"block_id": concept, "video_id": ids["Jth7m3j8uGA"], "at": 95})
        await client.call_tool("video_transcript", {"video_id": ids["Jth7m3j8uGA"]})
        past_end = await client.call_tool("set_note_video", {"block_id": concept, "video_id": ids["Jth7m3j8uGA"], "at": 900})
        on_row = await client.call_tool("set_note_video", {"block_id": row, "video_id": ids["Jth7m3j8uGA"], "at": 95})
        foreign = await client.call_tool("set_topic_videos", {"topic_id": topic_id, "video_ids": [ids["mat"]]})
        set_ok = texts(await client.call_tool("set_note_video", {"block_id": concept, "video_id": ids["Jth7m3j8uGA"], "at": 95}))
        picked = texts(await client.call_tool("set_topic_videos", {"topic_id": topic_id, "video_ids": [ids["xyz"]]}))
        overview = texts(await client.call_tool("notes_overview", {"course": "DS820"}))
        topic_text = texts(await client.call_tool("get_topic", {"topic_id": topic_id}))
        with mcp_server.session_factory() as db:
            assert jobs.waiting_check(db) == 3  # two blocks and one video moment
        no_note = await client.call_tool("record_video_check", {"block_id": concept, "verdict": "checked", "note": " "})
        await client.call_tool("record_video_check", {"block_id": concept, "verdict": "checked", "note": "1:35 explains why the order matters"})

    t = api.get(f"/api/topics/{topic_id}").json()
    notes_page = api.get(f"/api/courses/{t['course_id']}/notes").json()
    assert unread.is_error and "Read the transcript first" in texts(unread)
    assert past_end.is_error and "past the end" in texts(past_end)
    assert on_row.is_error and "Only concepts" in texts(on_row)
    assert foreign.is_error and "isn't one of DS820's videos" in texts(foreign)
    assert no_note.is_error
    assert "at 1:35; waiting for a check" in set_ok and "shows 2 videos now (1 picked for it)" in picked
    assert "1 concepts with a video" in overview and "1 video moments waiting for a check" in overview
    assert "Videos it shows: video" in topic_text and "(picked for it)" in topic_text and "Video: video" in topic_text and "at 1:35 · WAITING FOR A CHECK" in topic_text
    assert [v["youtube_id"] for v in t["videos"]] == ["Jth7m3j8uGA", "xyz"] and t["video_count"] == 2
    block = next(b for b in t["note_blocks"] if b["id"] == concept)
    assert (block["video"]["youtube_id"], block["video"]["at_label"], block["video"]["checked"]) == ("Jth7m3j8uGA", "1:35", True)
    assert next(b for b in t["note_blocks"] if b["id"] == row)["video"] is None
    entry = next(e for e in notes_page["lectures"] if e["material_id"] == lecture["id"])
    assert entry["videos"] == [{"topic_id": topic_id, "title": "Nested quantifiers", "videos": 2}]
    library = api.get("/api/semesters/test-sem/lecture-videos").json()
    assert library == [{"material_id": lecture["id"], "count": 2, "topics": [
        {"topic_id": topic_id, "title": "Nested quantifiers", "videos": [v for v in t["videos"]]}]}]

    async with Client(mcp_server.server) as client:  # a failed moment isn't shown; None removes it
        await client.call_tool("record_video_check", {"block_id": concept, "verdict": "failed", "note": "shown at 0:00 instead"})
        assert api.get(f"/api/topics/{topic_id}").json()["note_blocks"][0]["video"] is None
        await client.call_tool("set_note_video", {"block_id": concept, "video_id": None})
        assert "Video:" not in texts(await client.call_tool("get_topic", {"topic_id": topic_id}))


@pytest.mark.anyio
async def test_exercises_get_video_moments_picked_then_checked(api, monkeypatch):
    """Claude picks worked examples and concepts per exercise from the transcripts of the videos on
    its section; a second Claude checks each; the Help tab shows them, never a failed one; HINTS
    ONLY gets no worked examples and NO AI nothing."""
    from studybuddy import jobs, videos
    from studybuddy.models import Course, Exercise, Sheet, Video

    monkeypatch.setattr(videos, "fetch_transcript", lambda _id: [[0, "nested quantifiers"], [250, "example: everybody loves somebody"]])
    with mcp_server.session_factory() as db:
        ds820 = db.scalar(select(Course).where(Course.code == "DS820"))
        videos.import_series(db, ds820, "Discrete Math I", [
            ("Jth7m3j8uGA", "Discrete Math - 1.5.1 Nested Quantifiers and Negations"),
            ("01b3KjgPhfI", "Discrete Math - 1.7.1 Direct Proof"),
        ])
        db.commit()
        nested, proof = (db.scalar(select(Video.id).where(Video.youtube_id == y)) for y in ("Jth7m3j8uGA", "01b3KjgPhfI"))
    m = add_pdf(api, "DS820", "sheet", "Sheet 3", ["1.5.9 Everybody loves somebody"])
    ex = {e["label"]: e["id"] for e in api.post(f"/api/sheets/{m['sheet_id']}/exercises", json={"spec": "1.5.9ab, C1"}).json()["exercises"]}
    with mcp_server.session_factory() as db:
        assert jobs.waiting_exercise_videos(db) == 2 and jobs.waiting_video_check(db) == 0

    example = {"video_id": nested, "at": 245, "kind": "example", "shows": "translates 'everybody loves somebody'"}
    concept = {"video_id": nested, "at": 0, "kind": "concept", "shows": "what ∀x∃y means"}
    async with Client(mcp_server.server) as client:
        listed = texts(await client.call_tool("exercises_needing_videos", {"course": "DS820"}))
        unread = await client.call_tool("set_exercise_videos", {"exercise_id": ex["1.5.9ab"], "moments": [example]})
        await client.call_tool("video_transcript", {"video_id": nested})
        late = await client.call_tool("set_exercise_videos", {"exercise_id": ex["1.5.9ab"], "moments": [{**example, "at": 900}]})
        saved = texts(await client.call_tool("set_exercise_videos", {"exercise_id": ex["1.5.9ab"], "moments": [example, concept]}))
        none = texts(await client.call_tool("set_exercise_videos", {"exercise_id": ex["C1"], "moments": []}))
        with mcp_server.session_factory() as db:
            assert jobs.waiting_exercise_videos(db) == 0 and jobs.waiting_video_check(db) == 1
        to_check = texts(await client.call_tool("exercise_videos_to_check", {"course": "DS820"}))
        await client.call_tool("record_exercise_video_check", {"exercise_id": ex["1.5.9ab"], "moment": 1, "verdict": "checked", "note": "4:05 works it"})
        await client.call_tool("record_exercise_video_check", {"exercise_id": ex["1.5.9ab"], "moment": 2, "verdict": "failed", "note": "0:00 is the intro"})
        missing = await client.call_tool("record_exercise_video_check", {"exercise_id": ex["1.5.9ab"], "moment": 3, "verdict": "checked", "note": "x"})
        again = texts(await client.call_tool("exercises_needing_videos", {"course": "DS820"}))

    assert "Sheet" in listed and "“1.5.9ab” (section 1.5" in listed and f"video {nested} “Discrete Math - 1.5.1" in listed and f"video {proof} " not in listed.split("“C1”")[0]
    assert "“C1” (no textbook section" in listed and "look in find_videos" in listed
    assert unread.is_error and "Read the transcript first" in texts(unread)
    assert late.is_error and "past the end" in texts(late)
    assert missing.is_error
    assert "2 moment(s) now" in saved and "no video fits" in none
    assert "1. [example]" in to_check and "at 4:05" in to_check and "C1" not in to_check
    assert "FAILED its check: 0:00 is the intro" in again  # the failed moment goes back to be replaced

    shown = api.get(f"/api/exercises/{ex['1.5.9ab']}/notes").json()["exercise_moments"]
    assert [(m["kind"], m["at_label"], m["checked"]) for m in shown] == [("example", "4:05", True)]

    with mcp_server.session_factory() as db:  # re-picking the checked moment unchanged keeps its check
        e = db.get(Exercise, ex["1.5.9ab"])
        from studybuddy import exercise_videos as ev
        ev.set_moments(db, e, [ev.MomentIn(**example)])
        assert e.videos[0]["check"] == "checked"
        sheet = db.get(Sheet, m["sheet_id"])
        sheet.kind, sheet.ai_policy = "test", "hints_only"
        db.commit()
    assert api.get(f"/api/exercises/{ex['1.5.9ab']}/notes").json()["exercise_moments"] == []  # no worked examples on HINTS ONLY
    async with Client(mcp_server.server) as client:
        hint = await client.call_tool("set_exercise_videos", {"exercise_id": ex["1.5.9ab"], "moments": [example]})
    assert hint.is_error and "HINTS ONLY" in texts(hint)
    with mcp_server.session_factory() as db:
        db.get(Sheet, m["sheet_id"]).ai_policy = "no_ai"
        db.commit()
        assert jobs.waiting_exercise_videos(db) == 0
    no_ai = api.get(f"/api/exercises/{ex['1.5.9ab']}/notes").json()
    assert no_ai["match"] == "hidden" and no_ai["exercise_moments"] == [] and [v["id"] for v in no_ai["videos"]] == [nested]


def test_transcripts_download_in_the_background_one_at_a_time(api, monkeypatch):
    """One download a minute; while YouTube blocks, nothing is asked for an hour (also not by the
    tutor); a video without captions isn't asked for again."""
    from datetime import UTC, datetime, timedelta

    from studybuddy import videos
    from studybuddy.models import Course, Video

    asked, blocking = [], [False]

    def fake_fetch(youtube_id):
        asked.append(youtube_id)
        if blocking[0]:
            raise videos.Blocked("blocked")
        return [] if youtube_id == "nocaps" else [[0, "hello"]]

    monkeypatch.setattr(videos, "fetch_transcript", fake_fetch)
    t0 = datetime(2026, 10, 20, 12, tzinfo=UTC)
    with mcp_server.session_factory() as db:
        ds827 = db.scalar(select(Course).where(Course.code == "DS827"))
        videos.import_series(db, ds827, "S", [("a", "A", "1.1"), ("b", "B", "1.1"), ("nocaps", "C", "1.1")])
        db.commit()
        assert videos.fetch_next(db, t0) == "fetched"
        assert videos.fetch_next(db, t0 + timedelta(seconds=30)) == "waiting"
        assert videos.fetch_next(db, t0 + timedelta(seconds=61)) == "fetched"
        blocking[0] = True
        assert videos.fetch_next(db, t0 + timedelta(seconds=122)) == "blocked"
        assert videos.fetch_next(db, t0 + timedelta(minutes=30)) == "waiting"
        assert videos.blocked_until(db, t0 + timedelta(minutes=30)) is not None
        blocking[0] = False
        assert videos.fetch_next(db, t0 + timedelta(minutes=63)) == "fetched"
        assert videos.fetch_next(db, t0 + timedelta(minutes=65)) == "done"
        assert asked == ["nocaps", "b", "a", "a"]
        assert db.scalar(select(Video).where(Video.youtube_id == "nocaps")).transcript == []
        assert videos.progress(db, ds827.id) == (3, 3)
        nocaps = db.scalar(select(Video.id).where(Video.youtube_id == "nocaps"))
        later = db.scalar(select(Video).where(Video.youtube_id == "b"))
        later.transcript = None
        videos._state(db).value = {"next_at": None, "blocked_until": (datetime.now(UTC) + timedelta(hours=1)).isoformat()}
        db.commit()
        later_id = later.id

    blocked = mcp_server.server  # the tutor isn't let through to YouTube while it blocks
    import asyncio

    async def calls():
        async with Client(blocked) as client:
            return (
                await client.call_tool("video_transcript", {"video_id": later_id}),
                await client.call_tool("video_transcript", {"video_id": nocaps}),
                texts(await client.call_tool("find_videos", {"course": "DS827"})),
            )

    waiting, empty, found = asyncio.run(calls())
    assert waiting.is_error and "blocking transcript downloads until" in texts(waiting) and asked.count("b") == 1
    assert empty.is_error and "no captions" in texts(empty)
    assert "transcript not downloaded yet" in found and "no captions" in found and "2 of 3 transcripts saved" in found
    notes = api.get(f"/api/courses/{ds827.id}/notes").json()
    assert notes["transcripts"]["saved"] == 2 and notes["transcripts"]["total"] == 3 and notes["transcripts"]["blocked_until"]


def test_inbox_tools_import_and_skip(api, tmp_path, monkeypatch):
    """Claude adds a new PDF from the inbox folder (or leaves one out), like the Inbox's review."""
    from studybuddy.models import InboxIgnored, Material

    inbox_dir = tmp_path / "Downloads"
    inbox_dir.mkdir()
    monkeypatch.setattr(settings, "inbox_dir", str(inbox_dir))
    for name, text in [("DS820 Exercise sheet 10.pdf", "DS820 Exercise Sheet 10 Section 5.1 Exercise 3"), ("letter.pdf", "Dear member")]:
        doc = pymupdf.open()
        doc.new_page().insert_text((72, 72), text)
        doc.save(inbox_dir / name)

    listing = mcp_server.list_inbox()
    assert "Exercise sheet 10" in listing and "letter.pdf" in listing
    ids = {line.split("“")[1].split("”")[0]: line.split("pdf ")[1].split(":")[0] for line in listing.splitlines() if line.startswith("- pdf ")}

    assert "Exercise Sheet 10" in mcp_server.read_inbox_pdf(ids["DS820 Exercise sheet 10.pdf"])[1]
    added = mcp_server.import_inbox_pdf(ids["DS820 Exercise sheet 10.pdf"], "DS820", WEEK1, "sheet", "Exercise sheet 10")
    assert "Added “Exercise sheet 10” to DS820" in added and "split it with add_exercises" in added
    assert "Left out “letter.pdf”" in mcp_server.skip_inbox_pdf(ids["letter.pdf"], "a letter, not course material")
    with mcp_server.session_factory() as db:
        assert db.query(Material).filter_by(title="Exercise sheet 10").one().sheet is not None
        assert db.query(InboxIgnored).filter_by(filename="letter.pdf").count() == 1
    assert mcp_server.list_inbox() == "The inbox is empty: nothing new in Downloads."
