"""The Notes pages' API: a course's topics and lecture list, a topic with its blocks, approving
(only after a check), your own notes and edits (which make the text yours)."""

import pytest
from mcp import Client

from studybuddy import mcp_server
from test_mcp_server import add_pdf, anyio_backend, api, texts  # noqa: F401  (fixtures)

pytestmark = pytest.mark.anyio


def course_id(api, code="DS820"):
    return next(c["id"] for c in api.get("/api/semesters/test-sem").json()["courses"] if c["code"] == code)


async def setup_topic(api):
    """Lecture 2 → topic "Logical equivalences" with a checked row, a failed concept and an unchecked row."""
    l2 = add_pdf(api, "DS820", "lecture", "Lecture 2", ["laws", "more laws"])
    add_pdf(api, "DS820", "lecture", "Lecture 3", ["quantifiers"])
    sheet = add_pdf(api, "DS820", "sheet", "Exercise sheet 2", ["exercises"])
    api.post(f"/api/sheets/{sheet['sheet_id']}/exercises", json={"spec": "1.3.6, 1.3.7, (1.3.8), 1.4.5"})
    src = [{"material_id": l2["id"], "pages": "2"}]
    async with Client(mcp_server.server) as tutor:
        made = texts(await tutor.call_tool("create_topic", {"course": "DS820", "title": "Logical equivalences", "summary": "When formulas agree.", "sections": ["1.3"]}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        added = texts(await tutor.call_tool("add_notes", {"topic_id": topic_id, "from_lecture": l2["id"], "blocks": [
            {"kind": "cheat", "heading": "De Morgan", "section": "Core laws", "rule": r"\neg(p \land q) \equiv \neg p \lor \neg q", "body": "Push ¬ in.", "sources": src},
            {"kind": "concept", "heading": "Equivalence", "body": "Same value in every row.", "sources": src},
            {"kind": "cheat", "heading": "Contrapositive", "section": "Implication", "rule": r"p \to q \equiv \neg q \to \neg p", "body": "Swap and negate.", "sources": src},
        ]}))
        ids = [int(i) for i in added.split("ids ")[1].split(")")[0].split(", ")]
        await tutor.call_tool("record_check", {"block_id": ids[0], "verdict": "checked", "note": "Re-read Lecture 2 p. 2."})
        await tutor.call_tool("record_check", {"block_id": ids[1], "verdict": "failed", "note": "Not on p. 2."})
        await tutor.call_tool("finish_lecture", {"material_id": l2["id"], "summary": "Logical equivalences."})
    return topic_id, ids, l2


async def test_a_course_lists_its_topics_and_lectures(api):
    topic_id, ids, l2 = await setup_topic(api)
    notes = api.get(f"/api/courses/{course_id(api)}/notes").json()
    [topic] = notes["topics"]
    assert (topic["title"], topic["sections"], topic["blocks"]) == ("Logical equivalences", ["1.3"], 3)
    assert (topic["waiting"], topic["failed"], topic["to_approve"]) == (1, 1, 1)
    assert (topic["exercises_done"], topic["exercises_total"]) == (0, 2)  # 1.3.6 and 1.3.7; (1.3.8) is optional
    assert [l["title"] for l in topic["lectures"]] == ["Lecture 2"]
    assert notes["waiting"] == 1
    lectures = {l["title"]: l for l in notes["lectures"]}
    assert lectures["Lecture 2"]["done"] and lectures["Lecture 2"]["new_topics"] == ["Logical equivalences"]
    assert not lectures["Lecture 3"]["done"]


async def test_a_topic_with_its_blocks_sources_and_exercises(api):
    topic_id, ids, l2 = await setup_topic(api)
    t = api.get(f"/api/topics/{topic_id}").json()
    assert [e["label"] for e in t["exercises"]] == ["1.3.6", "1.3.7", "1.3.8"]
    first = t["note_blocks"][0]
    assert first["sources"] == [{"material_id": l2["id"], "pages": "2", "first_page": 2, "title": "Lecture 2", "kind": "lecture"}]
    assert (first["check_status"], first["truth_table"], first["approved"], first["from_lecture"]) == ("checked", "ok", False, "Lecture 2")


async def test_only_checked_blocks_can_be_approved(api):
    topic_id, ids, _ = await setup_topic(api)
    assert api.post(f"/api/note-blocks/{ids[1]}/approve").status_code == 409  # failed its check
    assert "hasn't been checked" in api.post(f"/api/note-blocks/{ids[2]}/approve").json()["detail"]
    assert api.post(f"/api/note-blocks/{ids[0]}/approve").json()["approved"] is True
    assert api.get(f"/api/topics/{topic_id}").json()["to_approve"] == 0
    assert api.delete(f"/api/note-blocks/{ids[0]}/approve").json()["approved"] is False


async def test_your_own_notes_and_edits(api):
    topic_id, ids, _ = await setup_topic(api)
    mine = api.post(f"/api/topics/{topic_id}/blocks", json={"heading": "⇒ is not associative", "body_md": "Mine.\n\n$(p \\to q) \\to r \\not\\equiv p \\to (q \\to r)$"}).json()
    assert (mine["made_by"], mine["approved"], mine["truth_table"]) == ("me", True, "ok")
    wrong = api.post(f"/api/topics/{topic_id}/blocks", json={"kind": "cheat", "heading": "Oops", "section": "Mine", "rule_md": r"p \to q \equiv q \to p"}).json()
    assert wrong["truth_table"] == "wrong" and wrong["truth_table_note"].startswith("p ⇒ q ≡ q ⇒ p: with p = T, q = F")  # saved, but flagged
    assert api.post(f"/api/topics/{topic_id}/blocks", json={"heading": "Empty"}).status_code == 422

    edited = api.patch(f"/api/note-blocks/{ids[1]}", json={"body_md": "My own wording."}).json()
    assert (edited["edited_by_user"], edited["approved"]) == (True, True)
    async with Client(mcp_server.server) as tutor:
        refused = await tutor.call_tool("revise_note", {"block_id": ids[1], "changes": {"body": "Back to mine."}})
        assert refused.is_error
        api.patch(f"/api/topics/{topic_id}", json={"summary": "My summary."})
        assert (await tutor.call_tool("update_topic", {"topic_id": topic_id, "summary": "Tutor's."})).is_error
    t = api.get(f"/api/topics/{topic_id}").json()
    assert t["summary"] == "My summary." and t["failed"] == 0  # your edit replaced the failed text

    assert api.delete(f"/api/note-blocks/{mine['id']}").status_code == 204
    assert api.delete(f"/api/topics/{topic_id}").status_code == 204
    assert api.get(f"/api/courses/{course_id(api)}/notes").json()["topics"] == []


async def test_a_course_cheat_sheet_has_every_topics_rows(api):
    topic_id, ids, _ = await setup_topic(api)
    api.post(f"/api/topics/{topic_id}/blocks", json={"kind": "cheat", "heading": "Mine", "section": "Proved myself", "rule_md": r"p \lor p \equiv p"})
    sheet = api.get(f"/api/courses/{course_id(api)}/cheat-sheet").json()
    [topic] = sheet
    assert topic["title"] == "Logical equivalences"
    assert [r["heading"] for r in topic["rows"]] == ["De Morgan", "Contrapositive", "Mine"]  # rows only, in order
    assert [r["section"] for r in topic["rows"]] == ["Core laws", "Implication", "Proved myself"]


async def test_the_notes_beside_an_exercise(api):
    topic_id, ids, l2 = await setup_topic(api)
    sheet = api.get(f"/api/courses/{course_id(api)}/sheets").json()[0]
    by_label = {e["label"]: e["id"] for e in sheet["exercises"]}
    notes = api.get(f"/api/exercises/{by_label['1.3.6']}/notes").json()
    assert (notes["match"], notes["section"]) == ("section", "1.3")
    assert [t["title"] for t in notes["topics"]] == ["Logical equivalences"] and len(notes["topics"][0]["note_blocks"]) == 3
    week = api.get(f"/api/exercises/{by_label['1.4.5']}/notes").json()  # no topic on 1.4, but Lecture 2 is the same week
    assert (week["match"], week["section"], [t["title"] for t in week["topics"]]) == ("week", "1.4", ["Logical equivalences"])

    api.patch(f"/api/sheets/{sheet['id']}", json={"kind": "graded", "due_at": "2030-01-01T12:00:00", "ai_policy": "no_ai"})
    hidden = api.get(f"/api/exercises/{by_label['1.3.6']}/notes").json()
    assert (hidden["match"], hidden["topics"]) == ("hidden", [])  # the notes are the tutor's: no AI means none


async def test_searching_a_courses_notes(api):
    topic_id, ids, _ = await setup_topic(api)
    hits = api.get(f"/api/courses/{course_id(api)}/notes/search", params={"q": "swap"}).json()
    assert [(h["topic_title"], h["block"]["heading"]) for h in hits] == [("Logical equivalences", "Contrapositive")]
    assert [h["block"]["heading"] for h in api.get(f"/api/courses/{course_id(api)}/notes/search", params={"q": "core laws"}).json()] == ["De Morgan"]
    assert len(api.get(f"/api/courses/{course_id(api)}/notes/search", params={"q": "equivalences"}).json()) == 3  # the topic's title
    assert api.get(f"/api/courses/{course_id(api)}/notes/search", params={"q": "e"}).json() == []  # too short


async def test_approving_all_checked_blocks_of_a_topic(api):
    topic_id, ids, _ = await setup_topic(api)  # one checked, one failed, one waiting
    t = api.post(f"/api/topics/{topic_id}/approve-checked").json()
    assert t["to_approve"] == 0 and (t["failed"], t["waiting"]) == (1, 1)
    assert [b["approved"] for b in t["note_blocks"]] == [True, False, False]


def test_exercises_numbered_by_chapter_find_their_section_in_the_book(tmp_path, monkeypatch):
    """OpenIntro numbers exercises by chapter (3.24): the section is the page's running header."""
    import pymupdf

    from studybuddy import book_exercises, notes
    from studybuddy.config import settings
    from studybuddy.models import Exercise, Material, Sheet

    monkeypatch.setattr(settings, "data_dir", tmp_path)

    doc = pymupdf.open()
    for header, body in [("3.1. DEFINING PROBABILITY", "3.1 First"), ("3", "3.2 Second"), ("3.2. CONDITIONAL PROBABILITY", "Exercises")]:
        page = doc.new_page()
        page.insert_text((72, 60), header)
        page.insert_text((72, 120), body)
    doc.save(tmp_path / "book.pdf")
    sheet = Sheet(book=Material(file_path="book.pdf"))  # relative to the data folder
    monkeypatch.setattr(book_exercises, "locate", lambda e: e.book_ref)  # where it is in the book: given below

    def section(label, page):
        return notes.exercise_section(Exercise(label=label, sheet=sheet, book_ref={"found": True, "page": page}))

    assert section("3.1", 1) == "3.1"
    assert section("3.2", 2) == "3.1"  # a page without a header: the section before it
    assert section("3.3", 3) == "3.2"
    assert section("1.3.7ab", 1) == "1.3" and section("C2", 1) is None  # in the label / not a book exercise
    assert notes.in_sections("3.2", ["3"]) and notes.in_sections("3.2", ["3.2"]) and not notes.in_sections("3.2", ["3.1"])
