"""Database tables. Every course belongs to a semester; later tables hang off course."""

from datetime import UTC, date, datetime
from typing import Literal

from sqlalchemy import DDL, JSON, ForeignKey, String, Text, UniqueConstraint, event, false
from sqlalchemy.orm import Mapped, mapped_column, relationship

from studybuddy.db import Base
from studybuddy.weeks import Week, semester_weeks

MaterialKind = Literal["lecture", "sheet", "solution", "assignment", "past_exam", "reading", "other"]
SheetKind = Literal["exercise", "graded", "practice", "test"]
Status = Literal["not_started", "in_progress", "done", "skipped"]
Confidence = Literal["solo", "hints", "solution"]  # how a "done" was achieved
Effort = Literal["S", "M", "L"]
AiPolicy = Literal["full", "hints_only", "no_ai"]

# Graded work: a hand-in ("graded", usually a PDF) or a test on itslearning ("test", no PDF; the
# questions are typed or pasted in like practice problems). Both have a deadline and an AI rule.
GRADED_KINDS: tuple[str, ...] = ("graded", "test")

# Materials of these kinds get a trackable sheet automatically.
SHEET_KIND_FOR_MATERIAL: dict[str, SheetKind] = {"sheet": "exercise", "assignment": "graded"}


class Semester(Base):
    __tablename__ = "semester"

    id: Mapped[int] = mapped_column(primary_key=True)
    slug: Mapped[str] = mapped_column(String(32), unique=True)  # "2026-autumn"
    name: Mapped[str] = mapped_column(String(64))  # "Autumn 2026"
    start_date: Mapped[date]  # Monday of the first teaching week
    teaching_end_date: Mapped[date]  # last teaching day
    end_date: Mapped[date]  # end of the exam period
    # True while end_date is StudyBuddy's guess (itslearning's calendar has no exams)
    end_date_estimated: Mapped[bool] = mapped_column(default=False)
    # Mondays of weeks without teaching, stored as ISO strings ("2026-10-12")
    break_weeks: Mapped[list[str]] = mapped_column(JSON, default=list)

    courses: Mapped[list["Course"]] = relationship(
        back_populates="semester", cascade="all, delete-orphan", order_by="Course.code"
    )

    def weeks(self) -> list[Week]:
        breaks = [date.fromisoformat(d) for d in self.break_weeks]
        return semester_weeks(self.start_date, self.teaching_end_date, self.end_date, breaks)


class Course(Base):
    __tablename__ = "course"
    __table_args__ = (UniqueConstraint("semester_id", "code"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    semester_id: Mapped[int] = mapped_column(ForeignKey("semester.id", ondelete="CASCADE"))
    code: Mapped[str] = mapped_column(String(16))  # "DS820"
    name: Mapped[str] = mapped_column(String(128))
    ects: Mapped[float]
    language: Mapped[str] = mapped_column(String(16), default="en")  # "da", "en", "da/en"
    color: Mapped[str] = mapped_column(String(16), default="#6366f1")
    editors: Mapped[list[str]] = mapped_column(JSON, default=list)  # "math" | "python" | "r"
    exam_format: Mapped[str] = mapped_column(String(256), default="")
    # Other names that identify the course in PDFs: Danish name, sibling course codes,
    # textbook, ... Used when guessing the course of an upload.
    aliases: Mapped[list[str]] = mapped_column(JSON, default=list)
    # When an unfinished sheet counts as behind. Only "end_of_week" for now.
    behind_rule: Mapped[str] = mapped_column(String(32), default="end_of_week")

    semester: Mapped[Semester] = relationship(back_populates="courses")
    materials: Mapped[list["Material"]] = relationship(back_populates="course", cascade="all, delete-orphan")


class Material(Base):
    """An uploaded PDF. The file lives at data/<file_path>; the row holds where it belongs."""

    __tablename__ = "material"
    # The same PDF may be reused when a course runs again, but not twice in one course.
    __table_args__ = (UniqueConstraint("course_id", "sha256"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("course.id", ondelete="CASCADE"), index=True)
    week_start: Mapped[date] = mapped_column(index=True)  # Monday of the week it belongs to
    kind: Mapped[str] = mapped_column(String(16))  # see MaterialKind
    title: Mapped[str] = mapped_column(String(256))
    original_filename: Mapped[str] = mapped_column(String(256))
    file_path: Mapped[str] = mapped_column(String(512))  # relative to the data dir
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    size_bytes: Mapped[int]
    page_count: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    course: Mapped[Course] = relationship(back_populates="materials")
    sheet: Mapped["Sheet | None"] = relationship(
        back_populates="material", cascade="all, delete-orphan", foreign_keys="Sheet.material_id"
    )

    @property
    def sheet_id(self) -> int | None:
        return self.sheet.id if self.sheet else None


class Sheet(Base):
    """Something to work through: an exercise sheet, or a graded item with a deadline (hand-in,
    quiz, e-test). Usually backed by a PDF in the library, but it doesn't have to be (a quiz, or
    "book exercises 2.1–2.5").

    A practice set (kind "practice") is your own: problems you wrote or pasted in (or the tutor
    added), each with its problem text on the exercise. Its course is optional, and it never
    counts towards progress. A test (kind "test") is an itslearning test: graded, with a deadline,
    its questions written in like practice problems; once overdue and not done, its course is
    behind. Both live on their own pages, not on the course page.

    A sheet without exercises counts as a single exercise, tracked by its own `status`. Once split
    into exercises, those are tracked instead. For graded sheets `status` = done means handed in.
    """

    __tablename__ = "sheet"

    id: Mapped[int] = mapped_column(primary_key=True)
    # None only for a practice set that isn't about one course.
    course_id: Mapped[int | None] = mapped_column(ForeignKey("course.id", ondelete="CASCADE"), index=True)
    material_id: Mapped[int | None] = mapped_column(ForeignKey("material.id", ondelete="CASCADE"), unique=True)
    # Course, week and title mirror the material when there is one (kept in sync on edit).
    week_start: Mapped[date]
    title: Mapped[str] = mapped_column(String(256))
    kind: Mapped[str] = mapped_column(String(16), default="exercise")  # SheetKind
    status: Mapped[str] = mapped_column(String(16), default="not_started")  # Status
    confidence: Mapped[str | None] = mapped_column(String(16))  # Confidence
    due_at: Mapped[datetime | None]  # graded only; local time
    opens_at: Mapped[datetime | None]  # tests: when it opens on itslearning (optional); local time
    weight_pct: Mapped[float | None]  # share of the course grade, graded only
    ai_policy: Mapped[str] = mapped_column(String(16), default="full")  # AiPolicy, used by the tutor
    # The textbook its exercises come from ("1.1.13aceg" = Rosen §1.1 exercise 13), shown in the
    # workspace cut out of the book. None: the exercises are on the sheet itself.
    book_id: Mapped[int | None] = mapped_column(ForeignKey("material.id", ondelete="SET NULL"))
    # Graded work: your result once it's marked ("8 of 10").
    score: Mapped[float | None]
    score_max: Mapped[float | None]
    # Practice sets: topic tags ("induction", lower case, no "#") and who made it: "me", or
    # "tutor" when Claude Desktop created it.
    tags: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]")
    made_by: Mapped[str] = mapped_column(String(16), default="me", server_default="me")
    # Practice sets: the videos to watch first (Video ids, in order).
    videos: Mapped[list[int]] = mapped_column(JSON, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    course: Mapped[Course | None] = relationship()
    material: Mapped[Material | None] = relationship(back_populates="sheet", foreign_keys=[material_id])
    book: Mapped[Material | None] = relationship(foreign_keys=[book_id])
    exercises: Mapped[list["Exercise"]] = relationship(
        back_populates="sheet", cascade="all, delete-orphan", order_by="Exercise.sort"
    )


class Exercise(Base):
    __tablename__ = "exercise"

    id: Mapped[int] = mapped_column(primary_key=True)
    sheet_id: Mapped[int] = mapped_column(ForeignKey("sheet.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(32))  # "3", "7b", "2.14"
    sort: Mapped[int]
    effort: Mapped[str] = mapped_column(String(1), default="M")  # Effort
    optional: Mapped[bool] = mapped_column(default=False)  # doesn't count towards "behind"
    status: Mapped[str] = mapped_column(String(16), default="not_started")  # Status
    confidence: Mapped[str | None] = mapped_column(String(16))  # Confidence
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
    # Where it is in the sheet's textbook, once looked up (see studybuddy.book_exercises).
    book_ref: Mapped[dict | None] = mapped_column(JSON)
    # The problem itself, for exercises not on a PDF (practice sets, tests): Markdown like the notes,
    # with equations, code blocks and pasted screenshots (ProblemImage).
    prompt_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    # The moments of the course's videos picked for it (see studybuddy.exercise_videos): None until
    # the tutor has looked, [] when none fits.
    videos: Mapped[list | None] = mapped_column(JSON)

    sheet: Mapped[Sheet] = relationship(back_populates="exercises")
    answer: Mapped["Answer | None"] = relationship(back_populates="exercise", cascade="all, delete-orphan")
    photos: Mapped[list["AnswerPhoto"]] = relationship(
        back_populates="exercise", cascade="all, delete-orphan", order_by="AnswerPhoto.created_at"
    )
    problem_images: Mapped[list["ProblemImage"]] = relationship(cascade="all, delete-orphan")
    # A tutor-made practice problem's hidden help (hints, solution steps, answer); see ProblemHelp.
    help: Mapped["ProblemHelp | None"] = relationship(cascade="all, delete-orphan", lazy="selectin")

    @property
    def rung(self) -> str | None:
        return self.help.rung if self.help else None

    @property
    def book_screenshots(self) -> list["ProblemImage"]:
        """Your own screenshots of the exercise in the book, in order (see ProblemImage.book)."""
        # By id, the order they were added in (created_at can't be compared: saved ones come back
        # from SQLite without a timezone, a just-added one still has one).
        return sorted((i for i in self.problem_images if i.book), key=lambda i: i.id)


class StatusEvent(Base):
    """History of status changes, for pace and burndown charts later."""

    __tablename__ = "status_event"

    id: Mapped[int] = mapped_column(primary_key=True)
    sheet_id: Mapped[int] = mapped_column(ForeignKey("sheet.id", ondelete="CASCADE"), index=True)
    exercise_id: Mapped[int | None] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"))
    from_status: Mapped[str] = mapped_column(String(16))
    to_status: Mapped[str] = mapped_column(String(16))
    at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


class Answer(Base):
    """Your work on one exercise: typed notes (Markdown + LaTeX) and code. Autosaved while you
    type; photos of handwritten work are separate rows (AnswerPhoto)."""

    __tablename__ = "answer"

    id: Mapped[int] = mapped_column(primary_key=True)
    exercise_id: Mapped[int] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"), unique=True)
    notes_md: Mapped[str] = mapped_column(Text, default="")
    code: Mapped[str] = mapped_column(Text, default="")
    code_language: Mapped[str] = mapped_column(String(16), default="python")
    code_output: Mapped[str] = mapped_column(Text, default="")  # last run, so the tutor can see it
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    exercise: Mapped[Exercise] = relationship(back_populates="answer")


class AnswerRevision(Base):
    """Snapshots of an answer (at most one per 10 minutes of editing, plus one when marked done),
    so earlier versions can be restored."""

    __tablename__ = "answer_revision"

    id: Mapped[int] = mapped_column(primary_key=True)
    exercise_id: Mapped[int] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"), index=True)
    notes_md: Mapped[str] = mapped_column(Text, default="")
    code: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


class AnswerPhoto(Base):
    """A photo or screenshot of your work. Stored as JPEG at data/<file_path>."""

    __tablename__ = "answer_photo"

    id: Mapped[int] = mapped_column(primary_key=True)
    exercise_id: Mapped[int] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"), index=True)
    file_path: Mapped[str] = mapped_column(String(512))
    width: Mapped[int]
    height: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    exercise: Mapped[Exercise] = relationship(back_populates="photos")


class ProblemImage(Base):
    """A screenshot or photo pasted into a problem's text, which shows it as
    ![](/api/problem-images/<id>), or (book=True) your own screenshot of a book exercise, shown
    instead of the cut-out (see studybuddy.book_exercises). Stored as JPEG at data/<file_path>."""

    __tablename__ = "problem_image"

    id: Mapped[int] = mapped_column(primary_key=True)
    exercise_id: Mapped[int] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"), index=True)
    file_path: Mapped[str] = mapped_column(String(512))
    width: Mapped[int]
    height: Mapped[int]
    book: Mapped[bool] = mapped_column(default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


# The ladder a practice set climbs: problems like the video's examples, then like the sheet's
# exercises, then like the exam. (understand, example and gaps are from the first version: older
# problems keep them, new ones don't use them; the user found them unhelpful.)
Rung = Literal["video", "own", "exam", "understand", "example", "gaps"]


class ProblemHelp(Base):
    """What the tutor wrote along with a practice problem, kept hidden until you ask: hints, the
    solution in steps, and the final answer. You reveal them one at a time (hints_shown,
    steps_shown, answer_shown remember how far you went).

    Like notes, nothing false may reach you: the help cites the course pages the problem builds
    on (`sources`, required when the set has a course), StudyBuddy checks any propositional-logic
    claim in it by truth table (a wrong one is refused), and a second tutor chat checks it
    (check_status). Help that failed its check is not shown until the tutor has fixed it."""

    __tablename__ = "problem_help"

    exercise_id: Mapped[int] = mapped_column(ForeignKey("exercise.id", ondelete="CASCADE"), primary_key=True)
    rung: Mapped[str] = mapped_column(String(16))  # Rung
    topic_id: Mapped[int | None] = mapped_column(ForeignKey("topic.id", ondelete="SET NULL"))  # its notes
    hints: Mapped[list[str]] = mapped_column(JSON, default=list)  # Markdown, mildest first
    steps: Mapped[list[str]] = mapped_column(JSON, default=list)  # the solution, one step each
    answer_md: Mapped[str] = mapped_column(Text, default="")  # the final answer, short
    sources: Mapped[list[dict]] = mapped_column(JSON, default=list)  # [{"material_id": 3, "pages": "2-3"}]
    check_status: Mapped[str] = mapped_column(String(16), default="unchecked")  # CheckStatus
    check_note: Mapped[str] = mapped_column(Text, default="")
    checked_at: Mapped[datetime | None]
    truth_table: Mapped[str | None] = mapped_column(String(8))  # "ok"; None: nothing to check
    truth_table_note: Mapped[str] = mapped_column(Text, default="")
    # Parts with a definite answer that StudyBuddy checks the moment you enter yours:
    # [{"label": "(a)", "kind": "truth"|"formula"|"number"|"choice", "prompt": "…", "answer": …,
    #   "options": [...] (choice), "negation_inward": bool (formula: no ¬ in front of ∀/∃/brackets)}]
    answer_boxes: Mapped[list[dict]] = mapped_column(JSON, default=list)
    # Your latest entry in each box, by position: [{"value": …, "result": "right"|"wrong"|"inward", "tries": 2}]
    box_results: Mapped[list[dict | None]] = mapped_column(JSON, default=list)
    # "What is this asking?": the problem in plain words, what each symbol stands for and what a
    # finished answer looks like, never how to solve it.
    asking_md: Mapped[str] = mapped_column(Text, default="", server_default="")
    # The part of a video it follows: {"video": Video id, "at": seconds}.
    video: Mapped[dict | None] = mapped_column(JSON)
    prepares_for: Mapped[list[int]] = mapped_column(JSON, default=list, server_default="[]")  # sheet exercise ids
    hints_shown: Mapped[int] = mapped_column(default=0)
    steps_shown: Mapped[int] = mapped_column(default=0)
    answer_shown: Mapped[bool] = mapped_column(default=False)

    topic: Mapped["Topic | None"] = relationship()


class Video(Base):
    """A video from a series that follows the course's textbook (e.g. "Discrete Math I", numbered
    by Rosen's sections), to watch before a practice set. The transcript is fetched once, when the
    tutor first reads it: [[seconds, text], ...]."""

    __tablename__ = "video"
    __table_args__ = (UniqueConstraint("course_id", "youtube_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("course.id", ondelete="CASCADE"), index=True)
    youtube_id: Mapped[str] = mapped_column(String(32))
    series: Mapped[str] = mapped_column(String(200))
    number: Mapped[int]  # its place in the series
    title: Mapped[str] = mapped_column(String(300))
    section: Mapped[str | None] = mapped_column(String(16))  # the textbook section, "1.5"
    transcript: Mapped[list | None] = mapped_column(JSON)

    course: Mapped[Course] = relationship()


SessionKind = Literal["lecture", "exercise_class", "lab", "other"]


class ClassSession(Base):
    """A scheduled class from the itslearning calendar: lecture, exercise class or lab. Kept after
    it drops out of the feed (which only reaches about two weeks back), so past topics stay."""

    __tablename__ = "class_session"

    id: Mapped[int] = mapped_column(primary_key=True)
    uid: Mapped[str] = mapped_column(String(256), unique=True)  # the calendar event's permanent id
    course_id: Mapped[int] = mapped_column(ForeignKey("course.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))  # SessionKind
    team: Mapped[str | None] = mapped_column(String(16))  # "h1e"; None for lectures
    starts_at: Mapped[datetime] = mapped_column(index=True)  # UTC
    ends_at: Mapped[datetime]  # UTC
    room: Mapped[str] = mapped_column(String(128), default="")
    teacher: Mapped[str] = mapped_column(String(128), default="")
    topic: Mapped[str] = mapped_column(Text, default="")  # what the teacher wrote, often empty
    cancelled: Mapped[bool] = mapped_column(default=False)

    course: Mapped[Course] = relationship()


NoteKind = Literal["concept", "cheat"]
CheckStatus = Literal["unchecked", "checked", "failed"]


class Topic(Base):
    """A topic of a course in Notes ("Logical equivalences"): concept notes and cheat-sheet rows,
    written by the tutor from the course material (and checked against it) or by you.

    `sections` are the textbook sections it covers ("1.3"): exercises labelled 1.3.x belong to it.
    Topics are listed in `sort` order, the order they came up in the course."""

    __tablename__ = "topic"
    __table_args__ = (UniqueConstraint("course_id", "title"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("course.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    summary: Mapped[str] = mapped_column(Text, default="")  # 1–3 sentences at the top of the topic
    sections: Mapped[list[str]] = mapped_column(JSON, default=list)
    # Videos it shows besides those on its sections (Video ids): for a series without textbook
    # sections, or a topic without any.
    videos: Mapped[list[int]] = mapped_column(JSON, default=list, server_default="[]")
    sort: Mapped[int] = mapped_column(default=0)
    edited_by_user: Mapped[bool] = mapped_column(default=False)  # title/summary changed by you: the tutor leaves them
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    course: Mapped[Course] = relationship()
    blocks: Mapped[list["NoteBlock"]] = relationship(
        back_populates="topic", cascade="all, delete-orphan", order_by="NoteBlock.sort"
    )


class NoteBlock(Base):
    """One piece of a topic: a concept (heading + Markdown note with $…$ maths) or a cheat-sheet
    row (name · rule · what it lets you do, grouped by `section`; "Does not hold" rows state ≢).

    The tutor's blocks must cite the pages they come from (`sources`); a second tutor chat re-reads
    those pages and records the check. StudyBuddy itself checks any propositional-logic claim by
    truth table. A block you edited, or wrote, is never changed by the tutor."""

    __tablename__ = "note_block"

    id: Mapped[int] = mapped_column(primary_key=True)
    topic_id: Mapped[int] = mapped_column(ForeignKey("topic.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))  # NoteKind
    heading: Mapped[str] = mapped_column(String(300))  # a concept's heading; a row's name ("De Morgan")
    body_md: Mapped[str] = mapped_column(Text, default="")  # concept: the note; row: what it lets you do
    rule_md: Mapped[str] = mapped_column(Text, default="")  # row: the rule, in LaTeX
    section: Mapped[str] = mapped_column(String(200), default="")  # row: its group on the cheat sheet
    # [{"material_id": 3, "pages": "2-3"}]: where in the course material it comes from.
    sources: Mapped[list[dict]] = mapped_column(JSON, default=list)
    exercise_ids: Mapped[list[int]] = mapped_column(JSON, default=list)  # exercises that practise exactly this
    # The part of a video that shows this, chosen from its transcript and checked like the text:
    # {"video": Video id, "at": seconds, "check": "unchecked" | "checked" | "failed", "note": "…"}.
    video: Mapped[dict | None] = mapped_column(JSON)
    made_by: Mapped[str] = mapped_column(String(16), default="tutor")  # "tutor" | "me"
    # The lecture whose notes run added it ("New · added from Lecture 3").
    from_material_id: Mapped[int | None] = mapped_column(ForeignKey("material.id", ondelete="SET NULL"))
    check_status: Mapped[str] = mapped_column(String(16), default="unchecked")  # CheckStatus
    check_note: Mapped[str] = mapped_column(Text, default="")  # what was checked, or what's wrong
    checked_at: Mapped[datetime | None]
    truth_table: Mapped[str | None] = mapped_column(String(8))  # "ok" | "wrong"; None: nothing to check
    truth_table_note: Mapped[str] = mapped_column(Text, default="")
    approved_at: Mapped[datetime | None]  # you've read it and it looks right
    edited_by_user: Mapped[bool] = mapped_column(default=False)
    sort: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    topic: Mapped[Topic] = relationship(back_populates="blocks")
    from_material: Mapped[Material | None] = relationship()


class LectureNotes(Base):
    """A lecture the tutor has made notes from, with a line on what it covered (the Notes page's
    lecture list). Lectures without a row are "without notes yet"."""

    __tablename__ = "lecture_notes"

    material_id: Mapped[int] = mapped_column(ForeignKey("material.id", ondelete="CASCADE"), primary_key=True)
    summary: Mapped[str] = mapped_column(Text, default="")
    done_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


class FeedSync(Base):
    """When an outside feed (the itslearning calendar) was last fetched, and whether it worked."""

    __tablename__ = "feed_sync"

    name: Mapped[str] = mapped_column(String(32), primary_key=True)  # "itslearning"
    tried_at: Mapped[datetime]  # UTC
    synced_at: Mapped[datetime | None]  # last time it worked, UTC
    error: Mapped[str | None] = mapped_column(String(512))  # user-facing; never contains the link


class InboxFile(Base):
    """A PDF or zip found in the inbox folder (Downloads), and the PDFs in it. A cache of the
    folder: a row is re-read when its file changes and deleted when the file is gone."""

    __tablename__ = "inbox_file"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(512), unique=True)  # filename in the inbox folder
    size_bytes: Mapped[int]
    mtime_ns: Mapped[int]  # with size_bytes: tells whether the file changed since it was read
    sha256: Mapped[str] = mapped_column(String(64))
    # One entry per readable PDF (a zip can hold many): {"sha256", "name", "folder", "facts"},
    # where facts are what the guesser needs (see studybuddy.inbox).
    pdfs: Mapped[list[dict]] = mapped_column(JSON, default=list)
    error: Mapped[str | None] = mapped_column(String(256))  # why it can't be added


class AppState(Base):
    """Small bits of state that belong to no course, as JSON by name. "library_visit":
    {"new_since": when your previous visit to the Library ended, "last": when you last opened it}
    (ISO, UTC), for the "new since your last visit" badges."""

    __tablename__ = "app_state"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[dict] = mapped_column(JSON)


class InboxIgnored(Base):
    """PDFs the user has seen and chose not to add: dismissed in the inbox, or unticked in the
    upload review. They never count as new again."""

    __tablename__ = "inbox_ignored"

    sha256: Mapped[str] = mapped_column(String(64), primary_key=True)
    filename: Mapped[str] = mapped_column(String(256))
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


# The full-text page index isn't a model (FTS5 virtual table, see studybuddy.pages). Migration
# 0006 creates it in the real database; this creates it wherever tables are created from the
# models directly (tests).
event.listen(
    Base.metadata,
    "after_create",
    DDL(
        "CREATE VIRTUAL TABLE IF NOT EXISTS page_text USING fts5("
        "text, material_id UNINDEXED, page_no UNINDEXED, tokenize = 'unicode61 remove_diacritics 2')"
    ),
)


class ClaudeChat(Base):
    """A chat in the app's Claude panel. Started somewhere ("exercise:20", "topic:16", "" for no
    particular screen), so the panel can offer it again there. Claude Code keeps the conversation
    itself under session_id (continued with --resume); the messages here are what the panel shows."""

    __tablename__ = "claude_chat"

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(64), default="", index=True)
    title: Mapped[str] = mapped_column(String(200))
    context_label: Mapped[str] = mapped_column(String(300), default="")  # what was on screen
    last_context: Mapped[str | None] = mapped_column(String(300))  # where the latest message was sent from (None: context_label)
    session_id: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    messages: Mapped[list["ClaudeMessage"]] = relationship(
        back_populates="chat", cascade="all, delete-orphan", order_by="ClaudeMessage.id"
    )


class ClaudeMessage(Base):
    __tablename__ = "claude_message"

    id: Mapped[int] = mapped_column(primary_key=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("claude_chat.id", ondelete="CASCADE"), index=True)
    role: Mapped[Literal["user", "assistant"]] = mapped_column(String(16))
    text: Mapped[str] = mapped_column(Text, default="")
    label: Mapped[str | None] = mapped_column(String(200))  # a prompt's short name, shown instead of its text
    moved_to: Mapped[str | None] = mapped_column(String(300))  # sent from somewhere new in the chat: that place's context
    tools: Mapped[list] = mapped_column(JSON, default=list)  # StudyBuddy tools used for this answer
    images: Mapped[list] = mapped_column(JSON, default=list)  # photos sent with it: ids in data/chat-photos/
    model: Mapped[str | None] = mapped_column(String(64))  # who answered, e.g. "Opus 5.5 · high effort"
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))

    chat: Mapped[ClaudeChat] = relationship(back_populates="messages")


class ClaudeJob(Base):
    """A piece of work Claude does in the background ("split new sheets"), with every step it took:
    the activity log. steps: [{"at": iso time, "kind": "tool" | "result" | "text", "name": tool,
    "detail": what went in or came back}]."""

    __tablename__ = "claude_job"

    id: Mapped[int] = mapped_column(primary_key=True)
    kind: Mapped[str] = mapped_column(String(32))
    # paused: stopped at Claude's session limit; it continues by itself at resume_at (UTC), from paused_stage
    status: Mapped[Literal["running", "paused", "done", "failed", "stopped"]] = mapped_column(String(16), default="running")
    steps: Mapped[list] = mapped_column(JSON, default=list)
    summary: Mapped[str] = mapped_column(Text, default="")  # Claude's report at the end
    error: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
    finished_at: Mapped[datetime | None]
    resume_at: Mapped[datetime | None]
    paused_stage: Mapped[str | None] = mapped_column(String(16))


class Todo(Base):
    """A to do on the Overview, written by the user: one list for every semester, in their order."""

    __tablename__ = "todo"

    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(default=0)  # 0 first; the order the user dragged them into
    done: Mapped[bool] = mapped_column(default=False)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))


class SavedScratch(Base):
    """A copy of the Scratch page the user chose to keep, under a name of their own. drawing: the
    Draw tab's marks, exactly as the page keeps them, so it opens again for drawing on."""

    __tablename__ = "saved_scratch"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(200))
    notes_md: Mapped[str] = mapped_column(Text, default="")
    code: Mapped[str] = mapped_column(Text, default="")
    code_language: Mapped[Literal["python", "r"]] = mapped_column(String(8), default="python")
    drawing: Mapped[list] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
    updated_at: Mapped[datetime] = mapped_column(default=lambda: datetime.now(UTC))
