"""API request/response shapes (Pydantic). These are what the frontend sends and receives as JSON."""

from datetime import UTC, date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from studybuddy.models import MaterialKind
from studybuddy.weeks import Phase, WeekKind


class WeekOut(BaseModel):
    start: date
    iso_year: int
    iso_week: int
    teaching_no: int | None
    kind: WeekKind


class CourseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    code: str
    name: str
    ects: float
    language: str
    color: str
    editors: list[str]
    exam_format: str
    aliases: list[str]


Editor = Literal["math", "python", "r"]
_COURSE_CODE = r"^[A-Z0-9]{2,16}$"  # "DS820"
_COLOR = r"^#[0-9a-fA-F]{6}$"


class CourseIn(BaseModel):
    """A course as you enter it: in the app or in a semester TOML file (same rules for both)."""

    model_config = ConfigDict(extra="forbid")  # catch typos in field names

    code: Annotated[str, Field(pattern=_COURSE_CODE)]
    name: Annotated[str, Field(min_length=1, max_length=128)]
    ects: Annotated[float, Field(gt=0, le=60)]
    language: Annotated[str, Field(min_length=1, max_length=16)] = "en"
    color: Annotated[str, Field(pattern=_COLOR)] = "#6366f1"
    editors: list[Editor] = []
    exam_format: Annotated[str, Field(max_length=256)] = ""
    aliases: list[str] = []

    @field_validator("code", mode="before")
    @classmethod
    def _upper_code(cls, v):
        return v.strip().upper() if isinstance(v, str) else v

    @field_validator("name", "exam_format", mode="before")
    @classmethod
    def _strip(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("aliases")
    @classmethod
    def _tidy_aliases(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(a.strip() for a in v if a.strip()))


class CoursePatch(BaseModel):
    """Change some fields of a course. The code stays: it's how itslearning's classes find it."""

    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, Field(min_length=1, max_length=128)] | None = None
    ects: Annotated[float, Field(gt=0, le=60)] | None = None
    language: Annotated[str, Field(min_length=1, max_length=16)] | None = None
    color: Annotated[str, Field(pattern=_COLOR)] | None = None
    editors: list[Editor] | None = None
    exam_format: Annotated[str, Field(max_length=256)] | None = None
    aliases: list[str] | None = None

    @field_validator("name", "exam_format", mode="before")
    @classmethod
    def _strip(cls, v):
        return v.strip() if isinstance(v, str) else v

    @field_validator("aliases")
    @classmethod
    def _tidy_aliases(cls, v: list[str] | None) -> list[str] | None:
        return None if v is None else list(dict.fromkeys(a.strip() for a in v if a.strip()))


class SemesterIn(BaseModel):
    """A new semester. Only the name and first teaching week are needed; StudyBuddy estimates the
    rest (14 teaching weeks; exams to the end of January or June) until you know better."""

    model_config = ConfigDict(extra="forbid")

    slug: Annotated[str, Field(pattern=r"^[a-z0-9-]{1,32}$")] | None = None  # from the start date if left out
    name: Annotated[str, Field(min_length=1, max_length=64)]
    start_date: date
    teaching_end_date: date | None = None
    end_date: date | None = None
    break_weeks: list[date] = []
    courses: list[CourseIn] = []


class SemesterPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    start_date: date | None = None
    teaching_end_date: date | None = None
    end_date: date | None = None  # setting it clears "estimated"
    break_weeks: list[date] | None = None


class SuggestedCourse(BaseModel):
    code: str
    other_codes: list[str]  # the same class is often listed under sibling courses' codes too
    name: str  # "" when itslearning's title doesn't include it
    color: str
    classes: int  # how many classes it has in the calendar
    known: CourseOut | None = None  # the same code in an earlier semester (a retake, or a two-part course)


class SemesterSuggestion(BaseModel):
    """What itslearning's calendar says about a semester that isn't in StudyBuddy yet."""

    slug: str
    name: str
    term: str  # as itslearning writes it: "forår 27"
    start_date: date  # Monday of the first week with classes
    start_may_be_earlier: bool  # the calendar only reaches ~2 weeks back
    teaching_end_date: date  # the day of the last class
    end_date: date  # estimated: exams aren't in the calendar
    break_weeks: list[date]  # weeks without any class, between the first and the last
    courses: list[SuggestedCourse]


class CalendarCheckItem(BaseModel):
    """A way the semester disagrees with itslearning's calendar, with the change that fixes it."""

    id: str  # "teaching_end:2026-12-18", "break:2026-10-12", "not_break:…", "start:…"
    message: str
    change: SemesterPatch


class SemesterSummary(BaseModel):
    id: int
    slug: str
    name: str
    start_date: date
    teaching_end_date: date
    end_date: date
    end_date_estimated: bool
    phase: Phase
    is_current: bool


class SemesterDetail(SemesterSummary):
    today: date
    break_weeks: list[date]
    weeks: list[WeekOut]  # teaching, break and exam-period weeks
    current_week: WeekOut | None
    teaching_weeks_total: int
    courses: list[CourseOut]


# --- Materials ---------------------------------------------------------------------------


class MaterialOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    course_id: int
    sheet_id: int | None  # set for exercise sheets and assignments
    week_start: date
    kind: MaterialKind
    title: str
    original_filename: str
    page_count: int
    size_bytes: int
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def _assume_utc(cls, v: datetime) -> datetime:
        # SQLite drops the timezone; we always store UTC.
        return v if v.tzinfo else v.replace(tzinfo=UTC)


class MaterialCreate(BaseModel):
    upload_id: str = Field(pattern=r"^[0-9a-f]{64}$")  # strict: it becomes part of a file path
    filename: str = Field(min_length=1, max_length=256)
    course_id: int
    week_start: date
    kind: MaterialKind
    title: str = Field(min_length=1, max_length=256)


class MaterialUpdate(BaseModel):
    course_id: int | None = None
    week_start: date | None = None
    kind: MaterialKind | None = None
    title: str | None = Field(default=None, min_length=1, max_length=256)


class Guess(BaseModel):
    """Suggested placement for an uploaded file. Each *_reason explains the guess to the user."""

    course_id: int | None
    course_reason: str | None
    week_start: date | None
    week_reason: str | None
    kind: MaterialKind
    kind_reason: str
    title: str


class DuplicateOut(BaseModel):
    material_id: int
    semester_slug: str
    course_code: str
    title: str
    week_start: date


class UploadAnalysis(BaseModel):
    upload_id: str  # sha256 of the file; pass it to POST /api/materials to keep the file
    filename: str
    size_bytes: int
    page_count: int
    duplicates: list[DuplicateOut]
    guess: Guess


# --- Sheets, exercises and progress ------------------------------------------------------

from studybuddy.models import AiPolicy, CheckStatus, Confidence, Effort, Rung, SheetKind, Status  # noqa: E402
from studybuddy.progress import State  # noqa: E402


class ExerciseOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: str
    effort: Effort
    optional: bool
    status: Status
    confidence: Confidence | None
    prompt_md: str  # the problem's text, for exercises not on a PDF (practice sets)
    rung: Rung | None = None  # a tutor-made practice problem's step on the ladder


class SheetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    course_id: int | None  # None: a practice set not about one course
    material_id: int | None
    week_start: date
    title: str
    kind: SheetKind
    status: Status
    confidence: Confidence | None
    due_at: datetime | None
    opens_at: datetime | None  # tests: when it opens
    weight_pct: float | None
    ai_policy: AiPolicy
    book_id: int | None  # the textbook its exercises come from
    score: float | None  # graded work, once marked: score of score_max
    score_max: float | None
    tags: list[str]  # practice sets
    made_by: Literal["me", "tutor"]  # practice sets
    exercises: list[ExerciseOut]


class SheetCreate(BaseModel):
    """A sheet without a PDF: a hand-in, an itslearning test, or "book exercises 2.1–2.5"."""

    course_id: int
    title: str = Field(min_length=1, max_length=256)
    kind: SheetKind = "exercise"
    week_start: date | None = None  # required for exercise sheets; graded ones use the due date's week
    due_at: datetime | None = None
    opens_at: datetime | None = None  # tests only; null clears it
    weight_pct: float | None = Field(default=None, ge=0, le=100)
    ai_policy: AiPolicy | None = None


class SheetUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=256)
    week_start: date | None = None
    kind: SheetKind | None = None
    status: Status | None = None
    confidence: Confidence | None = None
    due_at: datetime | None = None
    opens_at: datetime | None = None  # tests only; null clears it
    weight_pct: float | None = Field(default=None, ge=0, le=100)
    ai_policy: AiPolicy | None = None
    book_id: int | None = None  # a reading of the same course; null: exercises are on the sheet
    score: float | None = Field(default=None, ge=0)  # null clears it
    score_max: float | None = Field(default=None, gt=0)


class SheetComplete(BaseModel):
    status: Literal["done", "not_started"]
    confidence: Confidence | None = None


class ExerciseSpecIn(BaseModel):
    spec: str = Field(max_length=4000)


class ParsedExerciseOut(BaseModel):
    label: str
    optional: bool
    effort: Effort


class ExerciseUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=32)
    effort: Effort | None = None
    optional: bool | None = None
    status: Status | None = None
    confidence: Confidence | None = None
    prompt_md: str | None = Field(default=None, max_length=200_000)


Tags = Annotated[list[str], Field(max_length=12)]  # cleaned up by practice.clean_tags


class PracticeSetCreate(BaseModel):
    title: str = Field(min_length=1, max_length=256)
    course_id: int | None = None
    tags: Tags = []


class PracticeSetUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=256)
    course_id: int | None = None  # sent as null: no course
    tags: Tags | None = None


class AnswerBoxOut(BaseModel):
    """A box you enter a part's answer into; the right answer never leaves the server."""

    label: str
    kind: Literal["truth", "formula", "number", "choice"]
    prompt: str
    options: list[str]
    negation_inward: bool
    value: str | None  # your latest entry
    result: Literal["right", "wrong", "inward"] | None
    tries: int


class VideoOut(BaseModel):
    id: int
    youtube_id: str
    title: str
    series: str
    section: str | None


class ProblemVideoOut(VideoOut):
    at: int  # seconds
    at_label: str  # "3:20"


class PreparesForOut(BaseModel):
    """A sheet exercise a practice problem gets you ready for."""

    exercise_id: int
    label: str
    sheet_id: int
    sheet_title: str
    status: Status
    confidence: Confidence | None


class ProblemHelpOut(BaseModel):
    """A practice problem's help, as far as you've revealed it."""

    rung: Rung
    rung_label: str  # "Worked example"
    topic_id: int | None
    topic_title: str | None
    sources: list["NoteSourceOut"]
    check_status: CheckStatus
    check_note: str
    hints_total: int
    steps_total: int
    has_answer: bool
    hints: list[str]  # the ones shown so far
    steps: list[str]
    answer_md: str | None  # None until shown
    asking_md: str  # "What is this asking?" (not a spoiler: shown on request)
    video: ProblemVideoOut | None  # the part of a video it follows
    prepares_for: list[PreparesForOut]
    boxes: list[AnswerBoxOut]


class BoxCheckIn(BaseModel):
    value: str = Field(max_length=2000)  # "true", a formula in LaTeX, a number, an option


class BoxCheckOut(BaseModel):
    result: Literal["right", "wrong", "inward", "unreadable"]
    message: str
    help: ProblemHelpOut


class RevealIn(BaseModel):
    what: Literal["hint", "step", "answer"]


class PracticeSetOut(SheetOut):
    course_code: str | None
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def _assume_utc(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=UTC)


class ProblemImageOut(BaseModel):
    id: int
    url: str
    width: int
    height: int


class CourseProgressOut(BaseModel):
    course_id: int
    tests_overdue: int = 0  # past their deadline and not done: these make the course "behind"
    state: State
    expected_effort: float
    done_effort: float
    behind_effort: float
    weeks_behind: float | None
    sheets_behind: int
    current_total: float
    current_done: float
    unsplit_sheets: int


class DeadlineOut(BaseModel):
    sheet_id: int
    course_id: int
    material_id: int | None
    title: str
    due_at: datetime
    opens_at: datetime | None
    weight_pct: float | None
    status: Status
    ai_policy: AiPolicy
    exercises_total: int
    exercises_done: int
    score: float | None
    score_max: float | None


class ProgressOut(BaseModel):
    today: date
    current_week_start: date
    overall_state: State
    overall_weeks_behind: float | None
    courses: list[CourseProgressOut]
    deadlines: list[DeadlineOut]  # hand-ins
    tests: list[DeadlineOut]  # itslearning tests, by deadline


# --- Answers -------------------------------------------------------------------------------


class RecentExercise(BaseModel):
    """An exercise you worked on, for "Continue where you left off"."""

    exercise_id: int
    label: str
    status: Status
    sheet_id: int
    sheet_title: str
    course_id: int | None  # None: a practice set without a course
    worked_at: datetime  # when its answer was last saved (UTC)


class ContinueOut(RecentExercise):
    """The exercise you worked on last, and where to pick up on its sheet."""

    next_id: int | None  # the exercise to continue with: this one if not done, else the next open one
    next_label: str | None
    still_open: list[str]  # other open exercises on the sheet before it, e.g. one you skipped past
    done: int  # on the sheet (optional and skipped ones don't count)
    total: int


class RecentWorkOut(BaseModel):
    last: ContinueOut | None
    started: list[RecentExercise]  # other exercises in progress, most recent first


class PhotoOut(BaseModel):
    id: int
    url: str
    width: int
    height: int
    created_at: datetime


class AnswerOut(BaseModel):
    exercise_id: int
    exercise_status: Status
    notes_md: str
    code: str
    code_language: str
    code_output: str
    updated_at: datetime | None
    photos: list[PhotoOut]
    revision_count: int


class AnswerUpdate(BaseModel):
    notes_md: str | None = Field(default=None, max_length=200_000)
    code: str | None = Field(default=None, max_length=200_000)
    code_language: Literal["python", "r"] | None = None
    code_output: str | None = Field(default=None, max_length=200_000)


class AnswerSummary(BaseModel):
    """Which exercises on a sheet have any work, for the dots on the exercise chips."""

    exercise_id: int
    notes: bool
    code: bool
    photos: int


class RevisionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    notes_md: str
    code: str
    created_at: datetime


class SearchHit(BaseModel):
    material_id: int
    course_id: int
    title: str
    kind: MaterialKind
    week_start: date
    page: int
    snippet: str  # matched words wrapped in **…**


# --- Inbox -------------------------------------------------------------------------------


class InboxPdfOut(BaseModel):
    sha256: str
    name: str
    course_id: int | None  # guessed


class InboxItemOut(BaseModel):
    id: int
    name: str
    kind: Literal["pdf", "zip"]
    sha256: str
    size_bytes: int
    modified_at: datetime
    course_ids: list[int]  # guessed courses of the new PDFs, most common first; [] = none found
    new: list[InboxPdfOut]  # PDFs not in the library and not skipped before
    known: int  # PDFs in it that are already in the library or were skipped
    error: str | None  # why it can't be added (unreadable, too large)


class InboxOut(BaseModel):
    folder: str | None  # None: the inbox is switched off
    error: str | None  # the folder can't be read
    items: list[InboxItemOut]


class InboxSkip(BaseModel):
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    filename: str = Field(max_length=256)


class InboxIgnoreIn(BaseModel):
    pdfs: list[InboxSkip] = Field(max_length=2000)


# --- Timetable (itslearning calendar) ----------------------------------------------------

from studybuddy.models import SessionKind  # noqa: E402


class SessionLink(BaseModel):
    """Material that goes with a class: slides for a lecture, the exercise sheet for an exercise class."""

    type: Literal["material", "sheet"]  # opens in the PDF viewer / in the workspace
    id: int
    title: str
    named: bool  # the session's topic names it ("Chapter 5", "Exercise Set 2"); else it's from the same week


class ClassSessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    course_id: int
    kind: SessionKind
    team: str | None
    starts_at: datetime
    ends_at: datetime
    room: str
    teacher: str
    topic: str
    cancelled: bool
    links: list[SessionLink] = []

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _assume_utc(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=UTC)


class TimetableStatus(BaseModel):
    configured: bool  # is there a calendar link in .env?
    synced_at: datetime | None  # last successful fetch
    error: str | None  # why the last fetch failed

    @field_validator("synced_at")
    @classmethod
    def _assume_utc(cls, v: datetime | None) -> datetime | None:
        return v if v is None or v.tzinfo else v.replace(tzinfo=UTC)


class TimetableOut(TimetableStatus):
    week_start: date
    sessions: list[ClassSessionOut]


# --- Textbook exercises ----------------------------------------------------------------------


class BookExerciseOut(BaseModel):
    applies: bool  # false: not a book exercise (no textbook on the sheet, or a label like "C2")
    found: bool = False
    material_id: int | None = None  # the book
    book_title: str = ""
    number: str = ""  # where it is in the user's copy: "2.1.7"
    parts: str = ""  # "aceg"; "" = the whole exercise
    starred: bool = False  # marked difficult in the book
    title: str | None = None  # OpenIntro exercises have one ("Socks in a drawer")
    note: str | None = None  # edition or typo note
    message: str | None = None  # why it wasn't found
    page: int | None = None  # to open the book at
    images: list[str] = []  # the exercise cut out of the page, in reading order
    # Your own screenshots of it, shown instead of the cut-out when there are any.
    own_images: list[ProblemImageOut] = []


class LibraryVisitOut(BaseModel):
    """Material added after `new_since` (when your previous visit ended) is new. None on your very
    first visit: then nothing is marked new."""

    new_since: datetime | None

    @field_validator("new_since")
    @classmethod
    def _assume_utc(cls, v: datetime | None) -> datetime | None:
        return v if v is None or v.tzinfo else v.replace(tzinfo=UTC)


# --- Notes -----------------------------------------------------------------------------------


class NoteSourceOut(BaseModel):
    material_id: int
    pages: str  # "2-3,5"
    first_page: int  # where a link opens
    title: str  # "Lecture 2"
    kind: MaterialKind


class NoteBlockOut(BaseModel):
    id: int
    kind: Literal["concept", "cheat"]
    heading: str
    body_md: str  # concept: the note; cheat row: what it lets you do
    rule_md: str  # cheat row: the rule (LaTeX, or Python code: rule_lang)
    rule_lang: Literal["latex", "python"]  # python in a programming course whose notes come from its sheets
    section: str  # cheat row: its group
    sources: list[NoteSourceOut]
    exercise_ids: list[int]
    made_by: Literal["tutor", "me"]
    from_lecture: str | None  # "Lecture 3": the lecture whose notes run added it
    check_status: Literal["unchecked", "checked", "failed"]
    check_note: str
    truth_table: Literal["ok", "wrong"] | None
    truth_table_note: str
    approved: bool
    edited_by_user: bool
    video: "NoteVideoOut | None"  # concept: the part of a video that shows it


class NoteVideoOut(VideoOut):
    at: int  # seconds
    at_label: str  # "3:20"
    checked: bool  # a second tutor chat watched (read) that part and confirmed it


class ExerciseMomentOut(VideoOut):
    """A moment of a video picked for an exercise: a worked example like it, or an idea it needs."""

    at: int  # seconds
    at_label: str  # "3:20"
    kind: Literal["example", "concept"]
    shows: str  # what the video shows from there, in one line
    checked: bool  # a second tutor session read that part and confirmed it


class NoteExerciseOut(BaseModel):
    id: int
    label: str
    sheet_id: int
    status: Status
    confidence: Confidence | None
    optional: bool


class NoteLectureRef(BaseModel):
    material_id: int
    title: str
    week_start: date


class TopicSummaryOut(BaseModel):
    id: int
    title: str
    summary: str
    sections: list[str]
    lectures: list[NoteLectureRef]  # the lectures its notes come from, in order
    blocks: int
    waiting: int  # the tutor's blocks waiting for a check
    failed: int  # … that failed one
    to_approve: int  # … checked, not approved by you yet
    exercises_done: int
    exercises_total: int  # not counting optional or skipped ones
    video_count: int  # videos on its sections, and those picked for it


class LectureVideosOut(BaseModel):
    """A topic a lecture added to, and how many videos it has."""

    topic_id: int
    title: str
    videos: int


class LectureTopicVideosOut(BaseModel):
    topic_id: int
    title: str
    videos: list[VideoOut]


class LectureVideosDetailOut(BaseModel):
    """A lecture's videos (Library): those of the topics it added notes to."""

    material_id: int
    count: int  # different videos, over all its topics
    topics: list[LectureTopicVideosOut]


class LectureEntryOut(BaseModel):
    material_id: int
    title: str
    week_start: date
    done: bool  # the tutor has made notes from it
    summary: str
    added_to: list[str]  # topics it added to
    new_topics: list[str]  # … of which it started these
    videos: list[LectureVideosOut]  # … the ones of those with videos


class TranscriptsOut(BaseModel):
    """The course's video transcripts downloaded so far (in the background, one a minute)."""

    saved: int  # also videos found to have no captions
    total: int
    blocked_until: datetime | None  # YouTube is refusing until about then; downloads wait

    @field_validator("blocked_until")
    @classmethod
    def _assume_utc(cls, v: datetime | None) -> datetime | None:
        return v.replace(tzinfo=UTC) if v and v.tzinfo is None else v


class CourseNotesOut(BaseModel):
    course_id: int
    from_sheets: bool  # a programming course without lectures: notes come from its exercise sheets
    topics: list[TopicSummaryOut]
    lectures: list[LectureEntryOut]  # newest first, until this week (its sheets, if from_sheets)
    waiting: int  # blocks waiting for a check, all topics
    transcripts: TranscriptsOut


class TopicOut(TopicSummaryOut):
    course_id: int
    from_sheets: bool  # a programming course: cheat-sheet rules are Python code
    edited_by_user: bool
    exercises: list[NoteExerciseOut]
    note_blocks: list[NoteBlockOut]
    videos: list[VideoOut]  # to watch for the topic, in series order


class TopicUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    summary: str | None = Field(default=None, max_length=2000)


class NoteBlockIn(BaseModel):
    """Your own note (or cheat-sheet row) in a topic."""

    kind: Literal["concept", "cheat"] = "concept"
    heading: str = Field(min_length=1, max_length=300)
    body_md: str = Field(default="", max_length=6000)
    rule_md: str = Field(default="", max_length=2000)
    section: str = Field(default="", max_length=200)


class NoteBlockUpdate(BaseModel):
    heading: str | None = Field(default=None, min_length=1, max_length=300)
    body_md: str | None = Field(default=None, max_length=6000)
    rule_md: str | None = Field(default=None, max_length=2000)
    section: str | None = Field(default=None, max_length=200)


class CheatSheetTopicOut(BaseModel):
    """One topic's cheat-sheet rows, for a course's whole cheat sheet."""

    topic_id: int
    title: str
    rows: list[NoteBlockOut]


class TopicNotesOut(BaseModel):
    id: int
    title: str
    sections: list[str]
    note_blocks: list[NoteBlockOut]


class ExerciseNotesOut(BaseModel):
    """The notes beside an exercise: the topics on its textbook section, else from its week."""

    match: Literal["section", "week", "none", "hidden"]
    section: str | None  # the section that matched ("1.3"), or the exercise's own
    topics: list[TopicNotesOut]
    course_has_notes: bool
    # The videos on its section and on its topics, in series order (also for graded work: it's a lookup).
    videos: list[VideoOut] = []
    exercise_moments: list["ExerciseMomentOut"] = []  # picked for this exercise by the tutor


class NoteSearchHit(BaseModel):
    topic_id: int
    topic_title: str
    block: NoteBlockOut

