"""Notes: each course's topics, with concept notes and cheat-sheet rows. The tutor writes them
from the course material through the MCP server (Claude Desktop); you can add your own.

Nothing false may end up in them, so the rules are enforced here rather than left to the prompt:
- every block the tutor writes cites the pages it comes from, and those pages must exist;
- a second tutor chat re-reads the pages and records a check; until then a block is "unchecked";
- any propositional-logic claim (≡, ≢) is verified by truth table, and a tutor block that fails
  is refused;
- a programming course without lectures takes its notes from its exercise sheets, and its
  cheat-sheet rules are Python code (from_sheets);
- the tutor only adds: it can never change a block you wrote or edited;
- a concept can point to the part of a video that shows it, picked from the transcript and
  checked the same way (the text stays yours: only the link is the tutor's).
"""

import re
from datetime import UTC, date, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

import pymupdf

from studybuddy import book_exercises, books, exercise_videos, storage, truth_table, videos
from studybuddy.common import get_or_404, get_semester
from studybuddy.db import get_session
from studybuddy.models import GRADED_KINDS, Course, Exercise, LectureNotes, Material, NoteBlock, Sheet, Topic, Video
from studybuddy.schemas import (
    CheatSheetTopicOut,
    CourseNotesOut,
    ExerciseNotesOut,
    LectureEntryOut,
    LectureTopicVideosOut,
    LectureVideosDetailOut,
    LectureVideosOut,
    NoteBlockIn,
    NoteBlockOut,
    NoteBlockUpdate,
    NoteExerciseOut,
    NoteLectureRef,
    NoteSearchHit,
    NoteSourceOut,
    NoteVideoOut,
    TopicNotesOut,
    TopicOut,
    TopicSummaryOut,
    TopicUpdate,
    TranscriptsOut,
    VideoOut,
)
from studybuddy.weeks import monday_of

router = APIRouter()


class NoteError(ValueError):
    """A rule was broken; the message says which, in words meant for the tutor."""


class SourceIn(BaseModel):
    material_id: int
    pages: str = Field(min_length=1, max_length=40, description='Pages, e.g. "3", "2-4" or "2,5"')


class NoteIn(BaseModel):
    """A block the tutor adds to a topic."""

    kind: Literal["concept", "cheat"] = Field(description='"concept" (a note) or "cheat" (a cheat-sheet row)')
    heading: str = Field(min_length=1, max_length=300, description="A concept's heading, or a row's name (\"De Morgan\")")
    body: str = Field(default="", max_length=6000, description="Concept: the note in Markdown with $…$ maths. Row: what it lets you do")
    rule: str = Field(default="", max_length=2000, description="Row only: the rule in LaTeX, e.g. \\neg(p \\land q) \\equiv \\neg p \\lor \\neg q")
    section: str = Field(default="", max_length=200, description='Row only: its group on the cheat sheet, e.g. "Core laws" or "Does not hold"')
    sources: list[SourceIn] = Field(description="The exact pages of the course material it comes from (at least one)")
    exercise_ids: list[int] = Field(default=[], description="Exercises that practise exactly this (optional)")


class NoteChanges(BaseModel):
    """What the tutor changes in one of its own blocks (after a failed check)."""

    heading: str | None = Field(default=None, min_length=1, max_length=300)
    body: str | None = Field(default=None, max_length=6000)
    rule: str | None = Field(default=None, max_length=2000)
    section: str | None = Field(default=None, max_length=200)
    sources: list[SourceIn] | None = None


def _now() -> datetime:
    return datetime.now(UTC)


# --- Sources ------------------------------------------------------------------------------


def page_list(spec: str, page_count: int) -> list[int]:
    """ "2-4,7" → [2, 3, 4, 7]. Strict: a page that doesn't exist is an error, not skipped."""
    pages: set[int] = set()
    for part in spec.replace(" ", "").split(","):
        if not part:
            continue
        a, _, b = part.partition("-")
        if not a.isdigit() or (b and not b.isdigit()):
            raise NoteError(f'Can\'t read the pages "{spec}": use e.g. "3", "2-4" or "2,5".')
        start, end = int(a), int(b or a)
        if start < 1 or end > page_count or start > end:
            raise NoteError(f'Pages "{spec}" don\'t exist: it has pages 1-{page_count}.')
        pages.update(range(start, end + 1))
    if not pages:
        raise NoteError("Name the pages it comes from.")
    return sorted(pages)


def _compact(pages: list[int]) -> str:
    """[2, 3, 4, 7] → "2-4,7" """
    runs: list[list[int]] = []
    for p in pages:
        if runs and p == runs[-1][1] + 1:
            runs[-1][1] = p
        else:
            runs.append([p, p])
    return ",".join(str(a) if a == b else f"{a}-{b}" for a, b in runs)


def checked_sources(db: Session, course: Course, sources: list[SourceIn]) -> list[dict]:
    if not sources:
        raise NoteError("Every block must cite the pages of the course material it comes from (sources).")
    out = []
    for s in sources:
        m = db.get(Material, s.material_id)
        if m is None or m.course_id != course.id:
            raise NoteError(f"Material {s.material_id} isn't part of {course.code}'s material.")
        out.append({"material_id": m.id, "pages": _compact(page_list(s.pages, m.page_count))})
    return out


def describe_sources(db: Session, sources: list[dict]) -> str:
    """ "Lecture 2 (material 3) p. 2-3; Rosen … (material 71) p. 52" """
    parts = []
    for s in sources:
        m = db.get(Material, s["material_id"])
        title = m.title if m else "(deleted material)"
        parts.append(f"{title} (material {s['material_id']}) p. {s['pages']}")
    return "; ".join(parts)


# --- Programming courses ------------------------------------------------------------------


def from_sheets(db: Session, course: Course) -> bool:
    """A programming course with no lectures (DS830): its notes come from the concepts its exercise
    sheets practise, and its cheat-sheet rules are Python code rather than LaTeX."""
    if "python" not in (course.editors or []):
        return False
    lectures = db.scalar(select(func.count()).select_from(Material).where(Material.course_id == course.id, Material.kind == "lecture"))
    return lectures == 0


def notes_kind(db: Session, course: Course) -> str:
    """The kind of material a course's notes are made from: "lecture", or "sheet" (from_sheets)."""
    return "sheet" if from_sheets(db, course) else "lecture"


# --- Truth tables -------------------------------------------------------------------------


def apply_truth_table(block: NoteBlock, code: bool = False) -> truth_table.Verdict:
    """Check the block's logic: a row's rule, or the $…$ maths in a concept note. Code notes
    (code=True) have no logic to check: their examples are run instead."""
    if code:
        verdict = truth_table.Verdict(status=None, checked=[], problems=[])
    elif block.kind == "cheat":
        verdict = truth_table.check_text(block.rule_md)
    else:
        verdict = truth_table.check_text(block.body_md, math_only=True)
    block.truth_table = verdict.status
    block.truth_table_note = "; ".join(verdict.problems) if verdict.problems else "; ".join(verdict.checked)
    return verdict


def _refuse_wrong(block: NoteBlock, verdict: truth_table.Verdict) -> None:
    if verdict.status == "wrong":
        raise NoteError(
            f"“{block.heading}”: StudyBuddy's truth table disagrees: {'; '.join(verdict.problems)}. "
            "Nothing was saved. Re-read the source, fix it, and add it again."
        )


# --- Topics and blocks ----------------------------------------------------------------------


def create_topic(db: Session, course: Course, title: str, summary: str, sections: list[str]) -> Topic:
    title = title.strip()
    if not title:
        raise NoteError("Give the topic a title.")
    if db.scalar(select(Topic).where(Topic.course_id == course.id, Topic.title == title)):
        raise NoteError(f"{course.code} already has a topic “{title}”: add to it instead.")
    sort = (db.scalar(select(func.max(Topic.sort)).where(Topic.course_id == course.id)) or 0) + 1
    topic = Topic(course=course, title=title, summary=summary.strip(), sections=_sections(sections), sort=sort)
    db.add(topic)
    return topic


def _sections(sections: list[str]) -> list[str]:
    out = []
    for s in sections:
        s = s.strip().lstrip("§").strip()
        if not re.fullmatch(r"\d+(\.\d+)*", s):
            raise NoteError(f'"{s}" isn\'t a textbook section number like "1.3".')
        if s not in out:
            out.append(s)
    return out


def update_topic(topic: Topic, title: str | None, summary: str | None, sections: list[str] | None) -> None:
    if (title is not None or summary is not None) and topic.edited_by_user:
        raise NoteError("The user changed this topic's title or summary: leave them as they are.")
    if title is not None and title.strip():
        topic.title = title.strip()
    if summary is not None:
        topic.summary = summary.strip()
    if sections is not None:
        topic.sections = _sections(sections)


def _check_exercises(db: Session, course: Course, ids: list[int]) -> list[int]:
    for i in ids:
        e = db.get(Exercise, i)
        if e is None or e.sheet.course_id != course.id:
            raise NoteError(f"Exercise {i} isn't one of {course.code}'s exercises.")
    return list(dict.fromkeys(ids))


def _validate(note: NoteIn | NoteBlock) -> None:
    kind = note.kind
    body = note.body if isinstance(note, NoteIn) else note.body_md
    rule = note.rule if isinstance(note, NoteIn) else note.rule_md
    if kind == "concept" and not body.strip():
        raise NoteError(f"“{note.heading}”: a concept needs its note (body).")
    if kind == "cheat" and (not rule.strip() or not note.section.strip()):
        raise NoteError(f"“{note.heading}”: a cheat-sheet row needs its rule and a section.")


def add_notes(db: Session, topic: Topic, notes: list[NoteIn], from_material: Material | None) -> list[NoteBlock]:
    """Add the tutor's blocks to the end of a topic. All or nothing: one bad block refuses all."""
    course = topic.course
    if from_material is not None and from_material.course_id != course.id:
        raise NoteError(f"Material {from_material.id} isn't one of {course.code}'s lectures.")
    sort = max((b.sort for b in topic.blocks), default=0)
    code = from_sheets(db, course)
    blocks = []
    for note in notes:
        _validate(note)
        sort += 1
        block = NoteBlock(
            kind=note.kind, heading=note.heading.strip(), body_md=note.body.strip(), rule_md=note.rule.strip(),
            section=note.section.strip(), sources=checked_sources(db, course, note.sources),
            exercise_ids=_check_exercises(db, course, note.exercise_ids), made_by="tutor",
            from_material=from_material, sort=sort,
        )
        _refuse_wrong(block, apply_truth_table(block, code))
        blocks.append(block)
    topic.blocks.extend(blocks)
    return blocks


def tutor_may_change(block: NoteBlock) -> bool:
    return block.made_by == "tutor" and not block.edited_by_user


def revise_note(db: Session, block: NoteBlock, changes: NoteChanges) -> None:
    """The tutor fixes one of its own blocks (after a failed check). It's unchecked again."""
    if not tutor_may_change(block):
        raise NoteError("The user wrote or edited this block: never change it. Add a new block if something is missing.")
    if changes.heading is not None:
        block.heading = changes.heading.strip()
    if changes.body is not None:
        block.body_md = changes.body.strip()
    if changes.rule is not None:
        block.rule_md = changes.rule.strip()
    if changes.section is not None:
        block.section = changes.section.strip()
    if changes.sources is not None:
        block.sources = checked_sources(db, block.topic.course, changes.sources)
    _validate(block)
    _refuse_wrong(block, apply_truth_table(block, from_sheets(db, block.topic.course)))
    block.check_status, block.check_note, block.checked_at = "unchecked", "", None
    block.approved_at = None
    block.updated_at = _now()


def record_check(block: NoteBlock, verdict: Literal["checked", "failed"], note: str) -> None:
    if block.made_by != "tutor":
        raise NoteError("Only the tutor's blocks are checked this way.")
    if not note.strip():
        raise NoteError("Say what you checked (the pages you re-read) or, if it failed, exactly what's wrong.")
    if verdict == "checked" and block.truth_table == "wrong":
        raise NoteError("StudyBuddy's truth table disagrees with this block, so it can't pass.")
    block.check_status, block.check_note, block.checked_at = verdict, note.strip(), _now()


# --- Videos -----------------------------------------------------------------------------------


def topic_videos(topic: Topic, course_videos: list[Video]) -> list[Video]:
    """The course's videos on the topic's textbook sections, and those picked for it, in series order."""
    picked = set(topic.videos)
    return [v for v in course_videos if v.id in picked or (topic.sections and videos.in_sections(v, topic.sections))]


def _course_video(db: Session, course: Course, video_id: int) -> Video:
    video = db.get(Video, video_id)
    if video is None or video.course_id != course.id:
        raise NoteError(f"Video {video_id} isn't one of {course.code}'s videos (find_videos).")
    return video


def set_topic_videos(db: Session, topic: Topic, video_ids: list[int]) -> None:
    """The videos a topic shows besides those on its sections (replaces the earlier pick)."""
    for i in video_ids:
        _course_video(db, topic.course, i)
    topic.videos = list(dict.fromkeys(video_ids))


def set_block_video(db: Session, block: NoteBlock, video_id: int | None, at: int = 0) -> None:
    """Point a concept to the second of a video where it's shown (None: no video). It waits for a
    check. Only the link is set: the block's text, also the user's, stays as it is."""
    if video_id is None:
        block.video = None
        return
    if block.kind != "concept":
        raise NoteError("Only concepts get a video; cheat-sheet rows stay short.")
    video = _course_video(db, block.topic.course, video_id)
    if video.transcript is None:
        raise NoteError(f"Read the transcript first (video_transcript {video.id}), so the moment is one the video really shows.")
    if not video.transcript:
        raise NoteError(f"“{video.title}” has no transcript (no captions), so no moment in it can be checked.")
    end = video.transcript[-1][0] if video.transcript else 0
    if at < 0 or at > end + 60:
        raise NoteError(f"{videos.clock(at)} is past the end of “{video.title}” (the transcript ends at {videos.clock(end)}).")
    block.video = {"video": video.id, "at": at, "check": "unchecked", "note": ""}


def record_video_check(block: NoteBlock, verdict: Literal["checked", "failed"], note: str) -> None:
    if block.video is None:
        raise NoteError("This block has no video to check.")
    if not note.strip():
        raise NoteError("Say what you checked (what the video shows from that second) or, if it failed, what's wrong.")
    block.video = {**block.video, "check": verdict, "note": note.strip()}


def video_out(video: Video) -> VideoOut:
    return VideoOut(id=video.id, youtube_id=video.youtube_id, title=video.title, series=video.series, section=video.section)


def _block_video(db: Session, b: NoteBlock) -> NoteVideoOut | None:
    """The part of a video a concept points to; left out once it failed a check."""
    video = db.get(Video, b.video["video"]) if b.video else None
    if video is None or b.video.get("check") == "failed":
        return None
    at = b.video.get("at") or 0
    return NoteVideoOut(**video_out(video).model_dump(), at=at, at_label=videos.clock(at), checked=b.video.get("check") == "checked")


# --- Lectures and exercises ------------------------------------------------------------------

_GAPS = re.compile(r"\s*\(with gaps to fill in\)\s*$", re.I)


def lectures_without_notes(db: Session, course: Course, today: date) -> list[Material]:
    """The course's lectures until this week that the tutor hasn't made notes from, oldest first
    (slides published ahead aren't missing yet). A "with gaps to fill in" copy of a lecture that's
    also there in full is the same lecture: only the full one counts. For a course whose notes
    come from its exercise sheets (from_sheets), its sheets instead."""
    lectures = db.scalars(
        select(Material)
        .where(Material.course_id == course.id, Material.kind == notes_kind(db, course), Material.week_start <= monday_of(today))
        .order_by(Material.week_start, Material.title)
    ).all()
    done = set(db.scalars(select(LectureNotes.material_id)))
    full_titles = {m.title for m in lectures if not _GAPS.search(m.title)}
    return [
        m for m in lectures
        if m.id not in done and not (_GAPS.search(m.title) and _GAPS.sub("", m.title) in full_titles)
    ]


def finish_lecture(db: Session, material: Material, summary: str) -> None:
    kind = notes_kind(db, material.course)
    if material.kind != kind:
        raise NoteError(f"“{material.title}” isn't one of the {kind}s {material.course.code}'s notes are made from.")
    row = db.get(LectureNotes, material.id) or LectureNotes(material_id=material.id)
    row.summary, row.done_at = summary.strip(), _now()
    db.add(row)


def exercise_section(exercise: Exercise) -> str | None:
    """The textbook section an exercise is from. In its label when the label has it ("1.3.7ab" is
    in 1.3, Rosen and Nicholson); for books that number exercises by chapter ("3.24", OpenIntro),
    the section of the page it's on, looked up once and kept with its place in the book (the
    caller commits). None for labels that aren't book exercises ("C2")."""
    parts = exercise.label.split()[0].split(".") if exercise.label.strip() else []
    if len(parts) >= 3 and parts[0].isdigit() and parts[1].isdigit():
        return f"{parts[0]}.{parts[1]}"
    if len(parts) != 2 or not parts[0].isdigit():
        return None
    chapter = parts[0]
    if exercise.sheet.book is None:
        return chapter
    ref = book_exercises.locate(exercise)
    if not ref.get("found"):
        return chapter
    if "section" not in ref:
        with pymupdf.open(storage.absolute(exercise.sheet.book.file_path)) as doc:
            section = books.section_at_page(doc, ref["page"])
        exercise.book_ref = {**ref, "section": section if section and section.split(".")[0] == chapter else chapter}
    return exercise.book_ref["section"]


def in_sections(section: str | None, sections: list[str]) -> bool:
    """Section "3.2" is in a topic on ["3.2"] or on all of chapter ["3"]."""
    return section is not None and any(section == s or section.startswith(s + ".") for s in sections)


def course_exercises(db: Session, course_id: int) -> list[tuple[Exercise, str | None]]:
    """The course's exercises on its sheets and hand-ins, each with its textbook section."""
    exercises = db.scalars(
        select(Exercise).join(Sheet).where(Sheet.course_id == course_id, Sheet.kind.in_(("exercise", "graded")))
        .order_by(Sheet.week_start, Sheet.id, Exercise.sort)
    ).all()
    return [(e, exercise_section(e)) for e in exercises]


def topic_exercises(db: Session, topic: Topic, exercises: list[tuple[Exercise, str | None]] | None = None) -> list[Exercise]:
    """The course's exercises on the topic's textbook sections, plus any its blocks name. Pass
    `exercises` (course_exercises) when doing this for many topics."""
    named = {i for b in topic.blocks for i in b.exercise_ids}
    exercises = exercises if exercises is not None else course_exercises(db, topic.course_id)
    return [e for e, section in exercises if e.id in named or in_sections(section, topic.sections)]


def sheet_topics(db: Session, sheet: Sheet) -> list[tuple[Topic | None, str | None, bool, list[Exercise]]]:
    """What a sheet practises, as (notes topic, section, guessed, its exercises on the sheet), in
    the sheet's order. An exercise belongs to the topics on its textbook section (or naming it);
    failing that, the topics made from its week's lectures are a guess (guessed=True); one with
    neither is grouped by its section with no topic. The caller commits the sections looked up."""
    topics = db.scalars(select(Topic).options(selectinload(Topic.blocks)).where(Topic.course_id == sheet.course_id).order_by(Topic.sort)).all()
    by_week = [t for t in topics if any(b.from_material and b.from_material.week_start == sheet.week_start for b in t.blocks)]
    groups: dict[tuple, tuple[Topic | None, str | None, bool, list[Exercise]]] = {}
    for e in sheet.exercises:
        section = exercise_section(e)
        found = [t for t in topics if any(e.id in b.exercise_ids for b in t.blocks) or in_sections(section, t.sections)]
        guessed = not found and bool(by_week)
        for t in found or by_week or [None]:
            key = ("topic", t.id, guessed) if t else ("section", section)
            groups.setdefault(key, (t, section if t is None else None, guessed, []))[3].append(e)
    return list(groups.values())


# --- The web app: reading notes, approving, your own notes --------------------------------------


def _tutor_open(block: NoteBlock) -> bool:
    """The tutor's own text, which the checks and your approval are about."""
    return block.made_by == "tutor" and not block.edited_by_user


def _lectures_of(db: Session, topic: Topic) -> list[Material]:
    ids = {b.from_material_id for b in topic.blocks if b.from_material_id}
    for b in topic.blocks:
        ids.update(s["material_id"] for s in b.sources)
    found = [db.get(Material, i) for i in ids]
    kind = notes_kind(db, topic.course)
    return sorted((m for m in found if m is not None and m.kind == kind), key=lambda m: (m.week_start, m.title))


def _summary(db: Session, topic: Topic, exercises: list[Exercise], course_videos: list[Video]) -> dict:
    tutor = [b for b in topic.blocks if _tutor_open(b)]
    counted = [e for e in exercises if not e.optional and e.status != "skipped"]
    return {
        "id": topic.id, "title": topic.title, "summary": topic.summary, "sections": topic.sections,
        "lectures": [NoteLectureRef(material_id=m.id, title=m.title, week_start=m.week_start) for m in _lectures_of(db, topic)],
        "blocks": len(topic.blocks),
        "waiting": sum(b.check_status == "unchecked" for b in tutor),
        "failed": sum(b.check_status == "failed" for b in tutor),
        "to_approve": sum(b.check_status == "checked" and b.approved_at is None for b in tutor),
        "exercises_done": sum(e.status == "done" for e in counted),
        "exercises_total": len(counted),
        "video_count": len(topic_videos(topic, course_videos)),
    }


def source_out(db: Session, source: dict) -> NoteSourceOut | None:
    m = db.get(Material, source["material_id"])
    if m is None:
        return None
    first = int(re.split(r"[-,]", source["pages"])[0])
    return NoteSourceOut(material_id=m.id, pages=source["pages"], first_page=first, title=m.title, kind=m.kind)


def block_out(db: Session, b: NoteBlock) -> NoteBlockOut:
    return NoteBlockOut(
        id=b.id, kind=b.kind, heading=b.heading, body_md=b.body_md, rule_md=b.rule_md,
        rule_lang="python" if from_sheets(db, b.topic.course) else "latex", section=b.section,
        sources=[out for s in b.sources if (out := source_out(db, s))], exercise_ids=b.exercise_ids, made_by=b.made_by,
        from_lecture=b.from_material.title if b.from_material else None, check_status=b.check_status,
        check_note=b.check_note, truth_table=b.truth_table, truth_table_note=b.truth_table_note,
        approved=b.approved_at is not None or not _tutor_open(b), edited_by_user=b.edited_by_user,
        video=_block_video(db, b),
    )


def _topic(db: Session, topic_id: int) -> Topic:
    topic = db.scalar(select(Topic).options(selectinload(Topic.blocks)).where(Topic.id == topic_id))
    if topic is None:
        raise HTTPException(404, f"Unknown topic {topic_id}")
    return topic


def _block(db: Session, block_id: int) -> NoteBlock:
    return get_or_404(db, NoteBlock, block_id)


@router.get("/courses/{course_id}/notes", response_model=CourseNotesOut)
def course_notes(course_id: int, today: date | None = None, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, course_id)
    topics = db.scalars(
        select(Topic).options(selectinload(Topic.blocks)).where(Topic.course_id == course.id).order_by(Topic.sort)
    ).all()
    exercises = course_exercises(db, course.id)
    course_videos = videos.course_videos(db, course.id)
    summaries = [TopicSummaryOut(**_summary(db, t, topic_exercises(db, t, exercises), course_videos)) for t in topics]
    video_counts = {s.id: s.video_count for s in summaries}
    db.commit()  # keep the sections looked up in the book

    # The lecture list: what each lecture added (and which topics it started), newest first.
    first_lecture = {t.id: min(t.blocks, key=lambda b: (b.created_at, b.sort)).from_material_id for t in topics if t.blocks}
    done = {row.material_id: row for row in db.scalars(select(LectureNotes))}
    waiting_ids = {m.id for m in lectures_without_notes(db, course, today or date.today())}
    lectures = db.scalars(
        select(Material).where(Material.course_id == course.id, Material.kind == notes_kind(db, course)).order_by(Material.week_start.desc(), Material.title.desc())
    ).all()
    entries = []
    for m in lectures:
        if m.id not in done and m.id not in waiting_ids:
            continue  # not taught yet, or the gaps copy of a lecture that's there in full
        touched = [t for t in topics if any(b.from_material_id == m.id for b in t.blocks)]
        entries.append(LectureEntryOut(
            material_id=m.id, title=m.title, week_start=m.week_start, done=m.id in done,
            summary=done[m.id].summary if m.id in done else "",
            added_to=[t.title for t in touched], new_topics=[t.title for t in touched if first_lecture.get(t.id) == m.id],
            videos=[LectureVideosOut(topic_id=t.id, title=t.title, videos=video_counts[t.id]) for t in touched if video_counts[t.id]],
        ))
    saved, total = videos.progress(db, course.id)
    until = videos.blocked_until(db)
    return CourseNotesOut(
        course_id=course.id, from_sheets=from_sheets(db, course), topics=summaries, lectures=entries,
        waiting=sum(t.waiting for t in summaries),
        transcripts=TranscriptsOut(saved=saved, total=total, blocked_until=until),
    )


@router.get("/semesters/{slug}/lecture-videos", response_model=list[LectureVideosDetailOut])
def lecture_videos(slug: str, db: Session = Depends(get_session)):
    """For the Library: each lecture's videos, those of the topics it added notes to (lectures
    without notes, or whose topics have no videos, are left out)."""
    sem = get_semester(db, slug)
    out = []
    for course in sem.courses:
        course_videos = videos.course_videos(db, course.id)
        if not course_videos:
            continue
        topics = db.scalars(select(Topic).options(selectinload(Topic.blocks)).where(Topic.course_id == course.id).order_by(Topic.sort)).all()
        shown = {t.id: topic_videos(t, course_videos) for t in topics}
        lectures = sorted({b.from_material_id for t in topics for b in t.blocks if b.from_material_id})
        for material_id in lectures:
            touched = [t for t in topics if shown[t.id] and any(b.from_material_id == material_id for b in t.blocks)]
            if touched:
                out.append(LectureVideosDetailOut(
                    material_id=material_id, count=len({v.id for t in touched for v in shown[t.id]}),
                    topics=[LectureTopicVideosOut(topic_id=t.id, title=t.title, videos=[video_out(v) for v in shown[t.id]]) for t in touched],
                ))
    return out


@router.get("/courses/{course_id}/cheat-sheet", response_model=list[CheatSheetTopicOut])
def course_cheat_sheet(course_id: int, db: Session = Depends(get_session)):
    """Every topic's cheat-sheet rows, in course order (topics without rows left out)."""
    course = get_or_404(db, Course, course_id)
    topics = db.scalars(
        select(Topic).options(selectinload(Topic.blocks)).where(Topic.course_id == course.id).order_by(Topic.sort)
    ).all()
    return [
        CheatSheetTopicOut(topic_id=t.id, title=t.title, rows=[block_out(db, b) for b in t.blocks if b.kind == "cheat"])
        for t in topics
        if any(b.kind == "cheat" for b in t.blocks)
    ]


@router.get("/exercises/{exercise_id}/notes", response_model=ExerciseNotesOut)
def exercise_notes(exercise_id: int, db: Session = Depends(get_session)):
    """The topics an exercise is about, for the Notes tab beside it: those on its textbook
    section (or naming it), else those made from its week's lectures. None for graded work the
    tutor may not help with: the notes are written by the tutor."""
    exercise = get_or_404(db, Exercise, exercise_id)
    sheet = exercise.sheet
    own_section = exercise_section(exercise)
    db.commit()  # keep the section looked up in the book
    if sheet.course_id is None:
        return ExerciseNotesOut(match="none", section=own_section, topics=[], course_has_notes=False)
    course_videos = videos.course_videos(db, sheet.course_id)

    def shown_videos(ts: list[Topic]) -> list[VideoOut]:
        return [video_out(v) for v in exercise_course_videos(exercise, own_section, ts, course_videos)]

    if sheet.kind in GRADED_KINDS and sheet.ai_policy == "no_ai":
        return ExerciseNotesOut(match="hidden", section=own_section, topics=[], course_has_notes=False, videos=shown_videos([]))
    topics = db.scalars(
        select(Topic).options(selectinload(Topic.blocks)).where(Topic.course_id == sheet.course_id).order_by(Topic.sort)
    ).all()
    match, matched = match_topics(exercise, own_section, topics)
    return ExerciseNotesOut(
        match=match, section=own_section, course_has_notes=bool(topics), videos=shown_videos(matched),
        topics=[TopicNotesOut(id=t.id, title=t.title, sections=t.sections, note_blocks=[block_out(db, b) for b in t.blocks]) for t in matched],
        exercise_moments=exercise_videos.moments_out(db, exercise),
    )


def match_topics(exercise: Exercise, section: str | None, topics: list[Topic]) -> tuple[Literal["section", "week", "none"], list[Topic]]:
    """The topics an exercise is about: those on its textbook section (or naming it), else those
    made from its week's lectures."""
    by_section = [t for t in topics if any(exercise.id in b.exercise_ids for b in t.blocks) or in_sections(section, t.sections)]
    if by_section:
        return "section", by_section
    by_week = [t for t in topics if any(b.from_material and b.from_material.week_start == exercise.sheet.week_start for b in t.blocks)]
    if by_week:
        return "week", by_week
    return "none", []


def exercise_course_videos(exercise: Exercise, section: str | None, topics: list[Topic], course_videos: list[Video]) -> list[Video]:
    """The course's videos on the exercise's section and on its topics, in series order."""
    picked = {v.id for t in topics for v in topic_videos(t, course_videos)}
    sections = [section] if section else []
    return [v for v in course_videos if v.id in picked or videos.in_sections(v, sections)]


@router.get("/courses/{course_id}/notes/search", response_model=list[NoteSearchHit])
def search_notes(course_id: int, q: str, db: Session = Depends(get_session)):
    """Blocks of a course's notes whose heading, text, rule or section mention `q` (at most 30)."""
    course = get_or_404(db, Course, course_id)
    needle = q.strip().lower()
    if len(needle) < 2:
        return []
    like = f"%{needle}%"
    rows = db.execute(
        select(NoteBlock, Topic)
        .join(Topic)
        .where(Topic.course_id == course.id)
        .where(
            func.lower(NoteBlock.heading).like(like) | func.lower(NoteBlock.body_md).like(like)
            | func.lower(NoteBlock.rule_md).like(like) | func.lower(NoteBlock.section).like(like) | func.lower(Topic.title).like(like)
        )
        .order_by(Topic.sort, NoteBlock.sort)
        .limit(30)
    ).all()
    return [NoteSearchHit(topic_id=t.id, topic_title=t.title, block=block_out(db, b)) for b, t in rows]


@router.get("/topics/{topic_id}", response_model=TopicOut)
def get_topic(topic_id: int, db: Session = Depends(get_session)):
    topic = _topic(db, topic_id)
    exercises = topic_exercises(db, topic)
    db.commit()  # keep the sections looked up in the book
    course_videos = videos.course_videos(db, topic.course_id)
    return TopicOut(
        **_summary(db, topic, exercises, course_videos), course_id=topic.course_id,
        videos=[video_out(v) for v in topic_videos(topic, course_videos)], from_sheets=from_sheets(db, topic.course),
        edited_by_user=topic.edited_by_user,
        exercises=[NoteExerciseOut(id=e.id, label=e.label, sheet_id=e.sheet_id, status=e.status, confidence=e.confidence, optional=e.optional) for e in exercises],
        note_blocks=[block_out(db, b) for b in topic.blocks],
    )


@router.patch("/topics/{topic_id}", response_model=TopicOut)
def edit_topic(topic_id: int, body: TopicUpdate, db: Session = Depends(get_session)):
    topic = _topic(db, topic_id)
    if body.title and body.title.strip() != topic.title:
        if db.scalar(select(Topic).where(Topic.course_id == topic.course_id, Topic.title == body.title.strip())):
            raise HTTPException(409, f"There's already a topic “{body.title.strip()}”.")
        topic.title = body.title.strip()
    if body.summary is not None:
        topic.summary = body.summary.strip()
    topic.edited_by_user = True
    db.commit()
    return get_topic(topic.id, db)


@router.delete("/topics/{topic_id}", status_code=204)
def delete_topic(topic_id: int, db: Session = Depends(get_session)):
    db.delete(_topic(db, topic_id))
    db.commit()
    return Response(status_code=204)


@router.post("/topics/{topic_id}/blocks", response_model=NoteBlockOut, status_code=201)
def add_own_block(topic_id: int, body: NoteBlockIn, db: Session = Depends(get_session)):
    """Your own note: no sources needed, approved from the start (StudyBuddy still checks its logic)."""
    topic = _topic(db, topic_id)
    block = NoteBlock(
        kind=body.kind, heading=body.heading.strip(), body_md=body.body_md.strip(), rule_md=body.rule_md.strip(),
        section=body.section.strip(), made_by="me", approved_at=_now(),
        sort=max((b.sort for b in topic.blocks), default=0) + 1,
    )
    try:
        _validate(block)
    except NoteError as e:
        raise HTTPException(422, str(e)) from None
    apply_truth_table(block, from_sheets(db, topic.course))
    topic.blocks.append(block)
    db.commit()
    return block_out(db, block)


@router.patch("/note-blocks/{block_id}", response_model=NoteBlockOut)
def edit_block(block_id: int, body: NoteBlockUpdate, db: Session = Depends(get_session)):
    """Your edit makes the text yours: the tutor never changes it again, and it counts as approved."""
    block = _block(db, block_id)
    for field_name, column in (("heading", "heading"), ("body_md", "body_md"), ("rule_md", "rule_md"), ("section", "section")):
        value = getattr(body, field_name)
        if value is not None:
            setattr(block, column, value.strip())
    if block.made_by == "tutor":
        block.edited_by_user = True
    block.approved_at = block.approved_at or _now()
    block.updated_at = _now()
    apply_truth_table(block, from_sheets(db, block.topic.course))
    db.commit()
    return block_out(db, block)


@router.post("/note-blocks/{block_id}/approve", response_model=NoteBlockOut)
def approve_block(block_id: int, db: Session = Depends(get_session)):
    block = _block(db, block_id)
    if _tutor_open(block) and block.check_status == "unchecked":
        raise HTTPException(409, "It hasn't been checked yet: run Check new notes in Claude Desktop first.")
    if _tutor_open(block) and block.check_status == "failed":
        raise HTTPException(409, "It failed its check, so it can't be approved until it's fixed.")
    if block.truth_table == "wrong":
        raise HTTPException(409, "StudyBuddy's truth table disagrees with it.")
    block.approved_at = block.approved_at or _now()
    db.commit()
    return block_out(db, block)


@router.post("/topics/{topic_id}/approve-checked", response_model=TopicOut)
def approve_checked(topic_id: int, db: Session = Depends(get_session)):
    """Approve every checked block of a topic you haven't approved yet, once you've read them.
    Blocks waiting for a check, or that failed one, stay as they are."""
    topic = _topic(db, topic_id)
    now = _now()
    for b in topic.blocks:
        if _tutor_open(b) and b.check_status == "checked" and b.truth_table != "wrong" and b.approved_at is None:
            b.approved_at = now
    db.commit()
    return get_topic(topic.id, db)


@router.delete("/note-blocks/{block_id}/approve", response_model=NoteBlockOut)
def unapprove_block(block_id: int, db: Session = Depends(get_session)):
    block = _block(db, block_id)
    if _tutor_open(block):
        block.approved_at = None
        db.commit()
    return block_out(db, block)


@router.delete("/note-blocks/{block_id}", status_code=204)
def delete_block(block_id: int, db: Session = Depends(get_session)):
    block = _block(db, block_id)
    block.topic.blocks.remove(block)  # deletes it (delete-orphan) and keeps the topic's list current
    db.commit()
    return Response(status_code=204)

