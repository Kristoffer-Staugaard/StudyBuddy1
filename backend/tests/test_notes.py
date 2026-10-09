"""Notes: the tutor writes topic notes from the course material (citing pages), a second chat
checks them, StudyBuddy checks the logic itself, and nothing the user wrote is ever changed."""

from datetime import timedelta

import pytest
from mcp import Client
from sqlalchemy import select

from studybuddy import mcp_server
from studybuddy.models import NoteBlock

from test_mcp_server import TODAY, add_pdf, anyio_backend, api, texts  # noqa: F401  (fixtures)

pytestmark = pytest.mark.anyio

DE_MORGAN = {
    "kind": "cheat", "heading": "De Morgan", "section": "Core laws",
    "rule": r"\neg(p \land q) \equiv \neg p \lor \neg q", "body": "Push a ¬ into a bracket: flip ∧ and ∨.",
}


async def call(client, tool, args):
    return await client.call_tool(tool, args)


async def test_a_lecture_becomes_topic_notes_with_their_sources(api):
    l2 = add_pdf(api, "DS820", "lecture", "Lecture 2", ["equivalences", "p => q is not-p or q", "more laws"])
    add_pdf(api, "DS820", "lecture", "Lecture 2 (with gaps to fill in)", ["equivalences", "", ""])
    l3 = add_pdf(api, "DS820", "lecture", "Lecture 3", ["quantifiers"])
    ahead = add_pdf(api, "DS820", "lecture", "Lecture 12", ["published early"])
    api.patch(f"/api/materials/{ahead['id']}", json={"week_start": (TODAY + timedelta(days=14 - TODAY.weekday())).isoformat()})
    async with Client(mcp_server.server) as tutor:
        overview = texts(await call(tutor, "notes_overview", {"course": "DS820"}))
        assert "No topics yet" in overview
        assert f"material {l2['id']} “Lecture 2”" in overview and f"material {l3['id']} “Lecture 3”" in overview
        assert "with gaps" not in overview  # the same lecture as "Lecture 2"
        assert "Lecture 12" not in overview  # not taught yet

        made = texts(await call(tutor, "create_topic", {
            "course": "DS820", "title": "Logical equivalences", "summary": "When two formulas always agree.", "sections": ["§1.3"],
        }))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        added = texts(await call(tutor, "add_notes", {"topic_id": topic_id, "from_lecture": l2["id"], "blocks": [
            {"kind": "concept", "heading": "The bridge", "body": "None of the core laws mention ⇒.\n\n$$p \\Rightarrow q \\equiv \\neg p \\lor q$$",
             "sources": [{"material_id": l2["id"], "pages": "2"}]},
            {**DE_MORGAN, "sources": [{"material_id": l2["id"], "pages": "1, 3"}]},
        ]}))
        assert "Added 2 blocks" in added and "truth table confirmed the logic in 2" in added

        topic = texts(await call(tutor, "get_topic", {"topic_id": topic_id}))
        assert "sections: 1.3" in topic and "WAITING FOR A CHECK · truth table: ok" in topic
        assert "Sources: Lecture 2 (material" in topic and "p. 1,3" in topic

        await call(tutor, "finish_lecture", {"material_id": l2["id"], "summary": "Logical equivalences."})
        overview = texts(await call(tutor, "notes_overview", {"course": "DS820"}))
        assert "“Lecture 2”" not in overview and "“Lecture 3”" in overview
        assert "“Logical equivalences” · §1.3 · 2 blocks, 2 waiting for a check" in overview


async def test_the_rules_are_enforced(api):
    l2 = add_pdf(api, "DS820", "lecture", "Lecture 2", ["a", "b"])
    other = add_pdf(api, "DS827", "lecture", "Slides 1.1", ["linear"])
    async with Client(mcp_server.server) as tutor:
        made = texts(await call(tutor, "create_topic", {"course": "DS820", "title": "Logic", "summary": "", "sections": ["1.3"]}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])

        async def refused(block):
            result = await call(tutor, "add_notes", {"topic_id": topic_id, "blocks": [block]})
            assert result.is_error
            return texts(result)

        assert "must cite the pages" in await refused({**DE_MORGAN, "sources": []})
        assert "don't exist: it has pages 1-2" in await refused({**DE_MORGAN, "sources": [{"material_id": l2["id"], "pages": "3"}]})
        assert "isn't part of DS820" in await refused({**DE_MORGAN, "sources": [{"material_id": other["id"], "pages": "1"}]})
        wrong = await refused({**DE_MORGAN, "rule": r"\neg(p \land q) \equiv \neg p \land \neg q", "sources": [{"material_id": l2["id"], "pages": "1"}]})
        assert "truth table disagrees" in wrong and "p = T, q = F" in wrong and "Nothing was saved" in wrong
        assert "needs its rule and a section" in await refused({**DE_MORGAN, "section": "", "sources": [{"material_id": l2["id"], "pages": "1"}]})
        dup = await call(tutor, "create_topic", {"course": "DS820", "title": "Logic", "summary": "", "sections": []})
        assert dup.is_error and "already has a topic" in texts(dup)
        assert "No blocks yet" in texts(await call(tutor, "get_topic", {"topic_id": topic_id}))  # nothing slipped in


async def test_checking_and_fixing(api):
    l2 = add_pdf(api, "DS820", "lecture", "Lecture 2", ["a", "b"])
    async with Client(mcp_server.server) as tutor:
        made = texts(await call(tutor, "create_topic", {"course": "DS820", "title": "Logic", "summary": "", "sections": []}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        added = texts(await call(tutor, "add_notes", {"topic_id": topic_id, "blocks": [
            {**DE_MORGAN, "sources": [{"material_id": l2["id"], "pages": "1"}]},
            {"kind": "concept", "heading": "Equivalence", "body": "Same truth value in every row.", "sources": [{"material_id": l2["id"], "pages": "2"}]},
        ]}))
        first, second = [int(i) for i in added.split("ids ")[1].split(")")[0].split(", ")]

        assert (await call(tutor, "record_check", {"block_id": first, "verdict": "checked", "note": " "})).is_error  # say what was checked
        await call(tutor, "record_check", {"block_id": first, "verdict": "checked", "note": "Re-read Lecture 2 p. 1."})
        await call(tutor, "record_check", {"block_id": second, "verdict": "failed", "note": "The definition is on p. 1, not p. 2."})
        topic = texts(await call(tutor, "get_topic", {"topic_id": topic_id}))
        assert "checked (Re-read Lecture 2 p. 1.)" in topic and "FAILED A CHECK" in topic
        assert "1 FAILED" in texts(await call(tutor, "notes_overview", {"course": "DS820"}))

        await call(tutor, "revise_note", {"block_id": second, "changes": {"sources": [{"material_id": l2["id"], "pages": "1"}]}})
        topic = texts(await call(tutor, "get_topic", {"topic_id": topic_id}))
        assert "FAILED" not in topic and topic.count("WAITING FOR A CHECK") == 1  # back in the queue


async def test_what_the_user_wrote_or_edited_is_never_changed(api):
    l2 = add_pdf(api, "DS820", "lecture", "Lecture 2", ["a"])
    async with Client(mcp_server.server) as tutor:
        made = texts(await call(tutor, "create_topic", {"course": "DS820", "title": "Logic", "summary": "", "sections": []}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        added = texts(await call(tutor, "add_notes", {"topic_id": topic_id, "blocks": [{**DE_MORGAN, "sources": [{"material_id": l2["id"], "pages": "1"}]}]}))
        block_id = int(added.split("ids ")[1].split(")")[0])
        with mcp_server.session_factory() as db:
            block = db.get(NoteBlock, block_id)
            block.edited_by_user = True
            db.add(NoteBlock(topic_id=topic_id, kind="concept", heading="Mine", body_md="My own note.", made_by="me", sort=2))
            db.commit()
            mine = db.scalar(select(NoteBlock).where(NoteBlock.made_by == "me")).id

        for target in (block_id, mine):
            result = await call(tutor, "revise_note", {"block_id": target, "changes": {"heading": "Changed"}})
            assert result.is_error and "never change it" in texts(result)
        assert (await call(tutor, "record_check", {"block_id": mine, "verdict": "checked", "note": "ok"})).is_error
        topic = texts(await call(tutor, "get_topic", {"topic_id": topic_id}))
        assert "EDITED BY THE USER" in topic and "WRITTEN BY THE USER" in topic and "Changed" not in topic


async def test_a_topic_knows_its_exercises_by_textbook_section(api):
    sheet = add_pdf(api, "DS820", "sheet", "Exercise sheet 2", ["exercises"])
    api.post(f"/api/sheets/{sheet['sheet_id']}/exercises", json={"spec": "1.3.6, 1.3.7ab, 1.4.5, C2, 1.31.2"})
    async with Client(mcp_server.server) as tutor:
        made = texts(await call(tutor, "create_topic", {"course": "DS820", "title": "Logic", "summary": "", "sections": ["1.3"]}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        topic = texts(await call(tutor, "get_topic", {"topic_id": topic_id}))
    line = next(l for l in topic.splitlines() if l.startswith("Exercises on it"))
    assert "1.3.6" in line and "1.3.7ab" in line
    assert "1.4.5" not in line and "C2" not in line and "1.31.2" not in line


async def test_the_prompts_ask_for_sources_and_a_separate_check(api):
    async with Client(mcp_server.server) as tutor:
        make = (await tutor.get_prompt("make_notes", {"course": "DS820"})).messages[0].content.text
        check = (await tutor.get_prompt("check_notes", {})).messages[0].content.text
    assert "cite the exact pages" in make and "NEW chat" in make and "Check new notes" in make
    assert "No 'Watch out'" in make
    assert "You didn't write them" in check and "re-read every page" in check and "record_check" in check


async def test_a_programming_course_without_lectures_takes_notes_from_its_sheets(api):
    from studybuddy.db import get_session
    from studybuddy.main import app
    from studybuddy.models import Course

    db = app.dependency_overrides[get_session]()  # the web app's session, so it sees the change too
    db.scalar(select(Course).where(Course.code == "DS827")).editors = ["python"]
    db.commit()
    sheet = add_pdf(api, "DS827", "sheet", "Exercise set 4: Lists", ["slicing xs[1:3]", "comprehensions"])
    async with Client(mcp_server.server) as tutor:
        overview = texts(await call(tutor, "notes_overview", {"course": "DS827"}))
        assert "Programming course without lectures" in overview
        assert f"Exercise sheets without notes yet (oldest first):\n  - material {sheet['id']}" in overview

        made = texts(await call(tutor, "create_topic", {"course": "DS827", "title": "Lists: slicing", "summary": "", "sections": []}))
        topic_id = int(made.split("topic ")[1].split(" ")[0])
        # Python, not LaTeX: no truth table, even where it looks like logic.
        added = texts(await call(tutor, "add_notes", {"topic_id": topic_id, "from_lecture": sheet["id"], "blocks": [
            {"kind": "cheat", "heading": "Take a part of a list", "section": "Slicing", "rule": "xs[start:stop:step]",
             "body": "Elements from `start` up to (not including) `stop`.", "sources": [{"material_id": sheet["id"], "pages": "1"}]},
            {"kind": "cheat", "heading": "Negate both", "section": "Booleans", "rule": "not (a and b) == (not a and not b)",
             "body": "Looks like logic, but it's code.", "sources": [{"material_id": sheet["id"], "pages": "2"}]},
        ]}))
        assert "Added 2 blocks" in added and "truth table" not in added

        done = texts(await call(tutor, "finish_lecture", {"material_id": sheet["id"], "summary": "Lists."}))
        assert "0 exercise sheets of DS827 still without notes" in done

    notes = api.get(f"/api/courses/{api.get('/api/topics/' + str(topic_id)).json()['course_id']}/notes").json()
    assert notes["from_sheets"] and notes["lectures"][0]["done"] and notes["lectures"][0]["added_to"] == ["Lists: slicing"]
    topic = api.get(f"/api/topics/{topic_id}").json()
    assert topic["from_sheets"] and topic["lectures"][0]["title"] == "Exercise set 4: Lists"
    assert {b["rule_lang"] for b in topic["note_blocks"]} == {"python"}


async def test_run_python_shows_output_errors_and_input():
    async with Client(mcp_server.server) as tutor:
        ran = texts(await call(tutor, "run_python", {"code": "print(type(9 ** 0.5), 7 // 2)\nprint(input() * 2)", "stdin": "ab\n"}))
        assert "exit code 0" in ran and "<class 'float'> 3" in ran and "abab" in ran
        failed = texts(await call(tutor, "run_python", {"code": "[0, 1][2]"}))
        assert "exit code 1" in failed and "IndexError: list index out of range" in failed
