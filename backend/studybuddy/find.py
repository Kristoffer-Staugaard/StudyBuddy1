"""Search everything at once, for the app's ⌘K box: pages of the course PDFs (the full-text index),
notes, exercises (labels, sheet names, practice problems' text) and Claude chats.

Every word must appear (in any order, any case) at the start of a word ("contra" finds
"contrapositive"), so results show up while you type; a number must be the whole number ("3"
doesn't find "37"). Results where the words appear together come first. Matches are marked
**like this** in the snippets.
"""

import re
from datetime import datetime

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.orm import Session, selectinload

from studybuddy import pages
from studybuddy.common import get_semester
from studybuddy.db import get_session
from studybuddy.models import ClaudeChat, Exercise, NoteBlock, Sheet, Topic

router = APIRouter()

LIMIT = 6


class FoundPage(BaseModel):
    material_id: int
    course_code: str
    title: str
    page: int
    snippet: str


class FoundNote(BaseModel):
    topic_id: int
    topic_title: str
    course_code: str
    block_id: int
    kind: str  # "concept" | "cheat"
    heading: str
    snippet: str


class FoundExercise(BaseModel):
    sheet_id: int
    exercise_id: int | None  # None: the sheet itself (its name matched)
    label: str
    sheet_title: str
    sheet_kind: str
    course_code: str | None
    status: str
    snippet: str  # from a practice problem's or test question's text, else ""


class FoundChat(BaseModel):
    id: int
    title: str
    updated_at: datetime
    snippet: str


class FindOut(BaseModel):
    pages: list[FoundPage]
    notes: list[FoundNote]
    exercises: list[FoundExercise]
    chats: list[FoundChat]


def _words(q: str) -> list[str]:
    return [w for w in re.split(r"\s+", q.strip().lower()) if w]


def _pattern(word: str) -> str:
    """At the start of a word; a number only as the whole number."""
    start = r"(?<![\w.])" if word[0].isdigit() else r"(?<!\w)"
    return start + re.escape(word) + (r"(?!\d)" if word[-1].isdigit() else "")


def _matches(words: list[str], text: str) -> bool:
    return all(re.search(_pattern(w), text, re.IGNORECASE) for w in words)


def _together(words: list[str], text: str) -> bool:
    return " ".join(words) in re.sub(r"\s+", " ", text.lower())


def _plain(text: str) -> str:
    """Without Markdown emphasis, whose ** would clash with the match marks."""
    return re.sub(r"\*+|__", "", re.sub(r"\s+", " ", text)).strip()


def _snippet(words: list[str], text: str, width: int = 70) -> str:
    """The part of `text` around the first match, with every match **marked**; "" if none."""
    flat = _plain(text)
    hits = [m.start() for w in words for m in [re.search(_pattern(w), flat, re.IGNORECASE)] if m]
    if not hits:
        return ""
    at = min(hits)
    start, end = max(0, at - width // 2), min(len(flat), at + width)
    part = ("… " if start else "") + flat[start:end] + (" …" if end < len(flat) else "")
    pattern = "|".join(_pattern(w) for w in sorted(words, key=len, reverse=True))
    return re.sub(f"({pattern})", r"**\1**", part, flags=re.IGNORECASE)


def _first_together[T](items: list[tuple[bool, T]], limit: int) -> list[T]:
    """Those whose words appear together first, keeping the order otherwise."""
    return [x for _, x in sorted(items, key=lambda p: not p[0])][:limit]


@router.get("/semesters/{slug}/find", response_model=FindOut)
def find(slug: str, q: str, course: str | None = None, db: Session = Depends(get_session)):
    words = _words(q)
    if not words or len(q.strip()) < 2:
        return FindOut(pages=[], notes=[], exercises=[], chats=[])
    sem = get_semester(db, slug)
    courses = [c for c in sem.courses if course is None or c.code.lower() == course.lower()]
    code = {c.id: c.code for c in courses}

    # Pages: the full-text index.
    materials = {m.id: m for c in courses for m in c.materials}
    found_pages = [
        FoundPage(material_id=h.material_id, course_code=code[materials[h.material_id].course_id], title=materials[h.material_id].title, page=h.page_no, snippet=h.snippet)
        for h in pages.search(db, q, list(materials), limit=LIMIT)
    ]

    # Notes: topic title, heading, text, rule and section.
    notes_found = []
    blocks = db.execute(select(NoteBlock, Topic).join(Topic).where(Topic.course_id.in_(code)).order_by(Topic.course_id, Topic.sort, NoteBlock.sort)).all()
    for b, t in blocks:
        text = " ".join([t.title, b.heading, b.section or "", b.body_md or "", b.rule_md or ""])
        if _matches(words, text):
            notes_found.append((_together(words, f"{t.title} {b.heading}"), FoundNote(
                topic_id=t.id, topic_title=t.title, course_code=code[t.course_id], block_id=b.id, kind=b.kind, heading=b.heading,
                snippet=_snippet(words, " ".join([b.body_md or "", b.rule_md or ""])),
            )))
    found_notes = _first_together(notes_found, LIMIT)

    # Exercises: the semester's sheets, plus practice sets without a course (unless one course is picked).
    in_scope = Sheet.course_id.in_(code) if course else or_(Sheet.course_id.in_(code), Sheet.course_id.is_(None))
    # A sheet whose name matches is one result; an exercise by its label (with the sheet's name)
    # or by a problem's own text: not a word from each.
    exercises_found = []
    sheets_found: set[int] = set()
    rows = db.execute(select(Exercise, Sheet).join(Sheet).where(in_scope).order_by(Sheet.week_start, Sheet.id, Exercise.sort)).all()
    for e, s in rows:
        if _matches(words, s.title):
            if s.id not in sheets_found:
                sheets_found.add(s.id)
                exercises_found.append((_together(words, s.title), FoundExercise(
                    sheet_id=s.id, exercise_id=None, label="", sheet_title=s.title, sheet_kind=s.kind,
                    course_code=code.get(s.course_id) if s.course_id else None, status=s.status, snippet="",
                )))
            continue
        name = f"{s.title} {e.label}"
        by_name = _matches(words, name)
        if by_name or _matches(words, e.prompt_md):
            exercises_found.append((by_name and _together(words, name), FoundExercise(
                sheet_id=s.id, exercise_id=e.id, label=e.label, sheet_title=s.title, sheet_kind=s.kind,
                course_code=code.get(s.course_id) if s.course_id else None, status=e.status,
                snippet="" if by_name else _snippet(words, e.prompt_md),
            )))
    found_exercises = _first_together(exercises_found, LIMIT + 2)

    # Claude chats: title and every message (all of them; chats aren't per semester).
    found_chats = []
    for c in db.scalars(select(ClaudeChat).options(selectinload(ClaudeChat.messages)).order_by(ClaudeChat.updated_at.desc())):
        texts = " ".join(m.text for m in c.messages)
        if _matches(words, f"{c.title} {texts}"):
            found_chats.append(FoundChat(id=c.id, title=c.title, updated_at=c.updated_at, snippet="" if _matches(words, c.title) else _snippet(words, texts)))
            if len(found_chats) == LIMIT - 1:
                break

    return FindOut(pages=found_pages, notes=found_notes, exercises=found_exercises, chats=found_chats)
