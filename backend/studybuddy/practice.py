"""Practice sets: your own problems, outside the teachers' sheets.

A practice set is a sheet of kind "practice" (so the workspace, answers, photos and history work
as for any sheet), whose exercises carry the problem's text (`prompt_md`) instead of being on a
PDF. Its course is optional, and it never counts towards progress or "behind".

The tutor's problems climb a ladder (understand → worked example → gaps → on your own → exam
style) and come with hidden help (ProblemHelp): hints, the solution in steps and the answer, which
you reveal one at a time. Like notes, the help must cite the course pages it builds on, may not
fail StudyBuddy's truth table, and is checked by a second tutor chat.
"""

import re
from datetime import UTC, date, datetime
from fractions import Fraction
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload
from typing import Annotated

from studybuddy import algebra_check, formula_check, notes, storage, truth_table, videos
from studybuddy.common import get_or_404
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
from studybuddy.models import GRADED_KINDS, Course, Exercise, ProblemHelp, ProblemImage, Sheet, Topic, Video
from studybuddy.schemas import (
    PracticeSetCreate,
    PracticeSetOut,
    PracticeSetUpdate,
    AnswerBoxOut,
    BoxCheckIn,
    BoxCheckOut,
    PreparesForOut,
    ProblemHelpOut,
    ProblemVideoOut,
    ProblemImageOut,
    RevealIn,
    SheetOut,
    VideoOut,
)
from studybuddy.weeks import monday_of

router = APIRouter()


def _out(sheet: Sheet) -> PracticeSetOut:
    return PracticeSetOut.model_validate(
        {**SheetOut.model_validate(sheet).model_dump(), "course_code": sheet.course.code if sheet.course else None, "created_at": sheet.created_at}
    )


def _practice_set(db: Session, sheet_id: int) -> Sheet:
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None or sheet.kind != "practice":
        raise HTTPException(404, f"Unknown practice set {sheet_id}")
    return sheet


def _next_label(sheet: Sheet) -> str:
    numbers = [int(e.label) for e in sheet.exercises if e.label.isdigit()]
    return str(max(numbers, default=0) + 1)


def clean_tags(tags: list[str]) -> list[str]:
    """"#Induction", " proofs ", "Strong induction" → ["induction", "proofs", "strong-induction"]:
    lower case, no "#", dashes for spaces, no repeats, in the order given."""
    cleaned = []
    for tag in tags:
        tag = re.sub(r"\s+", "-", tag.strip().lstrip("#").strip().lower())[:32]
        if tag and tag not in cleaned:
            cleaned.append(tag)
    return cleaned


def make_practice_set(
    db: Session,
    title: str,
    course: Course | None,
    problems: list[str] | None = None,
    tags: list[str] | None = None,
    made_by: str = "me",
    commit: bool = True,
) -> Sheet:
    """A new practice set with these problems' texts (None: one empty problem, ready to fill in)."""
    sheet = Sheet(
        kind="practice",
        course=course,
        title=title.strip(),
        week_start=monday_of(date.today()),  # when you made it; practice isn't planned by week
        ai_policy="full",
        tags=clean_tags(tags or []),
        made_by=made_by,
    )
    db.add(sheet)
    add_problems(sheet, [""] if problems is None else problems)
    if commit:
        db.commit()
    return sheet


def add_problems(sheet: Sheet, problems: list[str]) -> list[Exercise]:
    """Append problems to a practice set or test, numbered after the last one (not committed)."""
    added = []
    for text in problems:
        sort = max((e.sort for e in sheet.exercises), default=0) + 1
        added.append(Exercise(label=_next_label(sheet), sort=sort, prompt_md=text))
        sheet.exercises.append(added[-1])
    return added


# Problem texts from the tutor: the editor reads equations as $…$ (in a sentence) and $$…$$ (a
# paragraph of its own), so turn LaTeX's \(…\) and \[…\] into those and give $$…$$ its own
# paragraph. Code (``` blocks and `inline`) is left alone.
_CODE = re.compile(r"(```[\s\S]*?```|`[^`\n]*`)")
_DISPLAY = re.compile(r"\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*")
_INLINE = re.compile(r"\\\((.+?)\\\)")


def editor_markdown(text: str) -> str:
    pieces = _CODE.split(text.replace("\r\n", "\n"))
    for i in range(0, len(pieces), 2):  # the even pieces are outside code
        piece = _DISPLAY.sub(lambda m: f"\n\n$$\n{(m.group(1) or m.group(2)).strip()}\n$$\n\n", pieces[i])
        pieces[i] = _INLINE.sub(lambda m: f"${m.group(1).strip()}$", piece)
    return re.sub(r"\n{3,}", "\n\n", "".join(pieces)).strip() + "\n"


# --- The tutor's problems, with hidden help ---------------------------------------------------

RUNGS: dict[str, str] = {
    "video": "Like the video",
    "own": "Like the sheet",
    "exam": "Exam style",
    # From the first version (older problems only).
    "understand": "Understand",
    "example": "Worked example",
    "gaps": "Fill the gaps",
}
NewRung = Literal["video", "own", "exam"]


class PracticeError(ValueError):
    """A rule was broken; the message says which, in words meant for the tutor."""


class AnswerBoxIn(BaseModel):
    """A part of the problem with a definite answer, which StudyBuddy checks the moment the user
    enters theirs. The reasoning stays in their written answer (you check that when asked)."""

    label: str = Field(min_length=1, max_length=40, description='Which part, e.g. "(a)" or "Box 4"')
    kind: Literal["formula", "number"] = Field(
        description='"formula": something the user builds. A logic formula (with ∀ ∃ ¬ ∧ ∨ ⇒ ⇔) is judged by meaning '
        '(same inner statements, any equivalent form). Algebra without those, an expression like n(2n+1) or a '
        'statement like 2k+2 < 3^{k+1}, is judged by value: any way of writing it that works out the same is right '
        '(for a statement, each side). Algebra may use + - * / ^, \\frac, \\sqrt, n!, \\binom and '
        '\\sum_{i=1}^{n}, but no "…"; "number": an exact number like 7/2. (No true/false or multiple choice: the user found '
        'them too easy to learn from; ask for the formula or number that shows it instead.)'
    )
    prompt: str = Field(default="", max_length=300, description='What to enter, e.g. "The negation of (a)"')
    answer: str = Field(
        min_length=1, max_length=2000,
        description="A formula in LaTeX (write the inner statements as the problem does), or a number",
    )
    options: list[str] = Field(default=[], max_length=6, description="Not used")
    negation_inward: bool = Field(default=False, description="formula only: true when the problem says no ¬ may stand in front of a quantifier or bracket")


TRUE_WORDS, FALSE_WORDS = {"true", "t", "sand", "1", "yes"}, {"false", "f", "falsk", "0", "no"}


def _truth(value: str) -> bool | None:
    v = value.strip().lower()
    return True if v in TRUE_WORDS else False if v in FALSE_WORDS else None


def _number(value: str) -> Fraction:
    text = re.sub(r"\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", r"(\1)/(\2)", value)
    text = text.replace("$", "").replace("−", "-").replace(",", ".").replace(" ", "")
    if m := re.fullmatch(r"\(?(-?[\d.]+)\)?/\(?(-?[\d.]+)\)?", text):
        return Fraction(m.group(1)) / Fraction(m.group(2))
    try:
        return Fraction(text)
    except (ValueError, ZeroDivisionError):
        raise formula_check.Unreadable(f"“{value}” isn't a number") from None


def _checked_boxes(label: str, boxes: list[AnswerBoxIn]) -> list[dict]:
    """New boxes are formulas or numbers; checking still handles older truth and choice boxes."""
    if len(boxes) > 12:
        raise PracticeError(f"Problem {label}: at most 12 answer boxes.")
    out = []
    for b in boxes:
        where = f"Problem {label}, box {b.label}"
        if b.kind == "number":
            try:
                _number(b.answer)
            except formula_check.Unreadable as e:
                raise PracticeError(f"{where}: {e}.") from None
        elif not algebra_check.looks_like_algebra(b.answer):
            try:
                formula = formula_check.parse(b.answer)
            except formula_check.Unreadable as e:
                raise PracticeError(f"{where}: StudyBuddy can't read the formula: {e}.") from None
            if b.negation_inward and formula.negated_compound:
                raise PracticeError(f"{where}: the answer itself still has a ¬ in front of a quantifier or bracket.")
        out.append({
            "label": b.label.strip(), "kind": b.kind, "prompt": b.prompt.strip(), "answer": b.answer.strip(),
            "options": [], "negation_inward": b.negation_inward and b.kind == "formula",
        })
    return out


def check_box(help: ProblemHelp, index: int, value: str) -> tuple[str, str]:
    """Your entry in one box → (result, message). An entry that can't be read isn't counted."""
    box = help.answer_boxes[index]
    kind, answer = box["kind"], box["answer"]
    extra = ""
    if not value.strip():
        return "unreadable", "Enter something first."
    try:
        if kind == "truth":
            if (mine := _truth(value)) is None:
                return "unreadable", "Choose true or false."
            result = "right" if mine == answer else "wrong"
        elif kind == "number":
            result = "right" if _number(value) == _number(answer) else "wrong"
        elif kind == "choice":
            result = "right" if value.strip() == answer else "wrong"
        elif algebra_check.looks_like_algebra(answer):
            kind = "algebra"
            mine_a, answer_a = algebra_check.parse(value), algebra_check.parse(answer)
            result = "right" if algebra_check.same(mine_a, answer_a) else "wrong"
            wanted = algebra_check.letters(answer_a)
            if result == "wrong" and wanted and algebra_check.letters(mine_a) != wanted:
                extra = f" The answer is written with {' and '.join(sorted(wanted))}."
        else:
            mine_f = formula_check.parse(value)
            if not formula_check.same_meaning(mine_f, formula_check.parse(answer)):
                result = "wrong"
            elif box["negation_inward"] and mine_f.negated_compound:
                result = "inward"
            else:
                result = "right"
    except formula_check.Unreadable as e:
        return "unreadable", f"StudyBuddy can't read that: {e}."
    results = list(help.box_results) + [None] * (len(help.answer_boxes) - len(help.box_results))
    tries = (results[index] or {}).get("tries", 0) + 1
    results[index] = {"value": value, "result": result, "tries": tries}
    help.box_results = results
    return result, (BOX_MESSAGES[(kind, result)] if (kind, result) in BOX_MESSAGES else BOX_MESSAGES[result]) + extra


BOX_MESSAGES = {
    "right": "Right.",
    ("formula", "right"): "Right: it means the same as the answer.",
    "wrong": "Not quite. Have another look, or take a hint.",
    ("formula", "wrong"): "Not quite: it doesn't mean the same as the answer. Check each quantifier and what the ¬ applies to.",
    ("algebra", "right"): "Right: it works out to the same as the answer.",
    ("algebra", "wrong"): "Not quite: it doesn't work out to the same as the answer. Have another look, or take a hint.",
    "inward": "It means the same, but a ¬ still stands in front of a quantifier or a bracket: move it all the way in.",
}


class ProblemIn(BaseModel):
    """A practice problem from the tutor, with the help the user can reveal one piece at a time."""

    text: str = Field(min_length=1, max_length=20_000, description="The problem as the user sees it: Markdown with $…$ maths")
    rung: NewRung = Field(
        description='Its step on the ladder: "video" (like an example the video works through; give video_id and '
        'video_at), "own" (like the sheet exercises; give prepares_for), "exam" (like an exam question)'
    )
    asking: str = Field(
        min_length=1, max_length=4000,
        description="'What is this asking?': the question in plain everyday words, what each symbol or name stands for "
        "here, and what a finished answer looks like (its shape: one formula per part, yes/no plus a reason, a proof "
        "with these parts). Never how to solve it or any part of the answer. Markdown with $…$ maths.",
    )
    video_id: int | None = Field(default=None, description="The video (find_videos) whose example it follows")
    video_at: int | None = Field(default=None, ge=0, description="Seconds into the video where that example starts (from video_transcript)")
    prepares_for: list[int] = Field(
        default=[], max_length=8, description="Exercise ids on the course's sheets it gets the user ready for (get_sheet, sheet_topics)"
    )
    hints: list[str] = Field(default=[], max_length=5, description="Hints, mildest first; each nudges without giving the answer")
    steps: list[str] = Field(default=[], max_length=15, description="The full solution, one step per item, each saying why it's allowed")
    answer: str = Field(default="", max_length=4000, description="The final answer, short")
    sources: list[notes.SourceIn] = Field(default=[], description="The course pages it builds on (required in a set with a course)")
    topic_id: int | None = Field(default=None, description="The course's notes topic it practises (notes_overview), if any")
    answer_boxes: list[AnswerBoxIn] = Field(
        default=[], max_length=12,
        description="One box per part whose answer is a formula or a number, checked at once in the app",
    )


class HelpChanges(BaseModel):
    """What the tutor changes in a problem it wrote (after a failed check)."""

    text: str | None = Field(default=None, min_length=1, max_length=20_000)
    rung: NewRung | None = None
    asking: str | None = Field(default=None, min_length=1, max_length=4000)
    video_id: int | None = None
    video_at: int | None = Field(default=None, ge=0)
    prepares_for: list[int] | None = Field(default=None, max_length=8)
    hints: list[str] | None = Field(default=None, max_length=5)
    steps: list[str] | None = Field(default=None, max_length=15)
    answer: str | None = Field(default=None, max_length=4000)
    sources: list[notes.SourceIn] | None = None
    topic_id: int | None = None
    answer_boxes: list[AnswerBoxIn] | None = Field(default=None, max_length=12)


def _pieces(texts: list[str]) -> list[str]:
    out = [editor_markdown(t) for t in texts if t.strip()]
    if any(len(t) > 4000 for t in out):
        raise PracticeError("Keep each hint and step under 4,000 characters.")
    return out


def _apply(db: Session, sheet: Sheet, label: str, exercise: Exercise, help: ProblemHelp, changes: HelpChanges | ProblemIn) -> None:
    """Fill in the problem and its help from the tutor's text, enforcing the rules."""
    fields = changes.model_fields_set if isinstance(changes, HelpChanges) else set(ProblemIn.model_fields)
    if "text" in fields and changes.text is not None:
        exercise.prompt_md = editor_markdown(changes.text)
    if "rung" in fields and changes.rung is not None:
        help.rung = changes.rung
    if "hints" in fields and changes.hints is not None:
        help.hints = _pieces(changes.hints)
    if "steps" in fields and changes.steps is not None:
        help.steps = _pieces(changes.steps)
    if "answer" in fields and changes.answer is not None:
        help.answer_md = editor_markdown(changes.answer) if changes.answer.strip() else ""
    if "sources" in fields and changes.sources is not None:
        if sheet.course and changes.sources:
            try:
                help.sources = notes.checked_sources(db, sheet.course, changes.sources)
            except notes.NoteError as e:
                raise PracticeError(f"Problem {label}: {e}") from None
        else:
            help.sources = []  # none given, or no course to point into (refused below if it has one)
    if "topic_id" in fields:
        topic = db.get(Topic, changes.topic_id) if changes.topic_id is not None else None
        if changes.topic_id is not None and (topic is None or sheet.course is None or topic.course_id != sheet.course.id):
            raise PracticeError(f"Problem {label}: topic {changes.topic_id} isn't one of this course's notes topics.")
        help.topic = topic
    if "asking" in fields and changes.asking is not None:
        help.asking_md = editor_markdown(changes.asking)
    if "video_id" in fields or "video_at" in fields:
        video_id = changes.video_id if "video_id" in fields else (help.video or {}).get("video")
        at = changes.video_at if "video_at" in fields else (help.video or {}).get("at")
        if video_id is None:
            help.video = None
        else:
            video = db.get(Video, video_id)
            if video is None or sheet.course is None or video.course_id != sheet.course.id:
                raise PracticeError(f"Problem {label}: video {video_id} isn't one of this course's videos (find_videos).")
            help.video = {"video": video.id, "at": at or 0}
    if "prepares_for" in fields and changes.prepares_for is not None:
        help.prepares_for = _sheet_exercises(db, sheet, label, changes.prepares_for)
    if "answer_boxes" in fields and changes.answer_boxes is not None:
        boxes = _checked_boxes(label, changes.answer_boxes)
        if boxes != help.answer_boxes:
            help.answer_boxes, help.box_results = boxes, [None] * len(boxes)
    if not exercise.prompt_md.strip():
        raise PracticeError(f"Problem {label} has no text.")
    if not help.steps and not help.answer_md:
        raise PracticeError(f"Problem {label}: give the solution (steps) or at least the answer, so the user can check themselves.")
    if sheet.course and not help.sources:
        raise PracticeError(f"Problem {label}: cite the course pages it builds on (sources).")
    if help.rung == "video" and not help.video:
        raise PracticeError(f"Problem {label}: a 'video' problem follows a video: give video_id and video_at.")
    if help.rung in ("video", "own", "exam") and not help.asking_md.strip():
        raise PracticeError(f"Problem {label}: give 'What is this asking?' (asking).")
    verdict = truth_table.check_text("\n\n".join([*help.hints, *help.steps, help.answer_md]), math_only=True)
    if verdict.status == "wrong":
        raise PracticeError(
            f"Problem {label}: StudyBuddy's truth table disagrees: {'; '.join(verdict.problems)}. Nothing was saved. Fix it and try again."
        )
    help.truth_table = verdict.status
    help.truth_table_note = "; ".join(verdict.checked)
    # Anything new must be checked again.
    help.check_status, help.check_note, help.checked_at = "unchecked", "", None
    help.hints_shown = min(help.hints_shown or 0, len(help.hints))
    help.steps_shown = min(help.steps_shown or 0, len(help.steps))


def _sheet_exercises(db: Session, sheet: Sheet, label: str, ids: list[int]) -> list[int]:
    """Exercises on the same course's own sheets (not tests or no-AI work), in the order given."""
    out = []
    for i in ids:
        e = db.get(Exercise, i)
        s = e.sheet if e else None
        if s is not None and s.kind in GRADED_KINDS and s.ai_policy != "full":
            raise PracticeError(f"Problem {label}: exercise {i} is graded work; practice may not prepare for it directly.")
        if s is None or sheet.course is None or s.course_id != sheet.course.id or s.kind not in ("exercise", "graded"):
            raise PracticeError(f"Problem {label}: exercise {i} isn't on one of {sheet.course.code if sheet.course else 'the course'}'s sheets.")
        if i not in out:
            out.append(i)
    return out


def set_videos(db: Session, sheet: Sheet, video_ids: list[int]) -> None:
    """The videos to watch before a practice set, in order."""
    if len(video_ids) > 8:
        raise PracticeError("At most 8 videos to watch first.")
    for i in video_ids:
        v = db.get(Video, i)
        if v is None or sheet.course is None or v.course_id != sheet.course.id:
            raise PracticeError(f"Video {i} isn't one of this course's videos (find_videos).")
    sheet.videos = list(dict.fromkeys(video_ids))


def video_out(db: Session, video: Video, at: int | None = None) -> VideoOut:
    return VideoOut(id=video.id, youtube_id=video.youtube_id, title=video.title, series=video.series, section=video.section)


def add_tutor_problems(db: Session, sheet: Sheet, problems: list[ProblemIn]) -> list[Exercise]:
    """Append the tutor's problems with their help, all or nothing (not committed)."""
    if not problems:
        raise PracticeError("Give at least one problem.")
    if len(problems) > 30:
        raise PracticeError("At most 30 problems per call.")
    first = int(_next_label(sheet))
    built = []
    for i, p in enumerate(problems):
        exercise, help = Exercise(label=str(first + i), sort=0, prompt_md=""), ProblemHelp(rung=p.rung)
        _apply(db, sheet, exercise.label, exercise, help, p)  # raises before anything is added
        exercise.help = help
        built.append(exercise)
    for exercise in built:
        exercise.sort = max((e.sort for e in sheet.exercises), default=0) + 1
        sheet.exercises.append(exercise)
    return built


def revise_problem(db: Session, exercise: Exercise, changes: HelpChanges) -> None:
    if exercise.sheet.kind != "practice" or exercise.help is None:
        raise PracticeError(f"Exercise {exercise.id} isn't a practice problem you wrote.")
    if not changes.model_fields_set:
        raise PracticeError("Say what to change.")
    _apply(db, exercise.sheet, exercise.label, exercise, exercise.help, changes)


def record_check(help: ProblemHelp, verdict: Literal["checked", "failed"], note: str) -> None:
    if not note.strip():
        raise PracticeError("Say what you checked (that you solved it yourself, the pages you re-read) or exactly what's wrong.")
    help.check_status, help.check_note, help.checked_at = verdict, note.strip(), datetime.now(UTC)


def help_out(db: Session, help: ProblemHelp) -> ProblemHelpOut:
    """Only what you've revealed: the rest stays on the server, so nothing can spoil it."""
    failed = help.check_status == "failed"
    return ProblemHelpOut(
        rung=help.rung,
        rung_label=RUNGS[help.rung],
        topic_id=help.topic_id,
        topic_title=help.topic.title if help.topic else None,
        sources=[out for s in help.sources if (out := notes.source_out(db, s))],
        check_status=help.check_status,
        check_note=help.check_note,
        hints_total=len(help.hints),
        steps_total=len(help.steps),
        has_answer=bool(help.answer_md),
        hints=[] if failed else help.hints[: help.hints_shown],
        steps=[] if failed else help.steps[: help.steps_shown],
        answer_md=help.answer_md if help.answer_shown and not failed else None,
        asking_md=help.asking_md,
        video=_problem_video(db, help),
        prepares_for=[out for i in help.prepares_for if (out := _prepares_out(db, i))],
        boxes=[] if failed else [
            AnswerBoxOut(
                label=b["label"], kind=b["kind"], prompt=b["prompt"], options=b["options"], negation_inward=b["negation_inward"],
                value=(r or {}).get("value"), result=(r or {}).get("result"), tries=(r or {}).get("tries", 0),
            )
            for b, r in zip(help.answer_boxes, list(help.box_results) + [None] * len(help.answer_boxes))
        ],
    )


def _problem_video(db: Session, help: ProblemHelp) -> ProblemVideoOut | None:
    video = db.get(Video, help.video["video"]) if help.video else None
    if video is None:
        return None
    at = help.video.get("at") or 0
    return ProblemVideoOut(**video_out(db, video).model_dump(), at=at, at_label=videos.clock(at))


def _prepares_out(db: Session, exercise_id: int) -> PreparesForOut | None:
    e = db.get(Exercise, exercise_id)
    if e is None:
        return None
    return PreparesForOut(exercise_id=e.id, label=e.label, sheet_id=e.sheet_id, sheet_title=e.sheet.title, status=e.status, confidence=e.confidence)


@router.get("/practice-sets/{sheet_id}/videos", response_model=list[VideoOut])
def practice_set_videos(sheet_id: int, db: Session = Depends(get_session)):
    """The videos to watch before the set, in order."""
    sheet = _practice_set(db, sheet_id)
    return [video_out(db, v) for i in sheet.videos if (v := db.get(Video, i))]


def _help(db: Session, exercise_id: int) -> ProblemHelp:
    help = db.get(ProblemHelp, exercise_id)
    if help is None:
        raise HTTPException(404, f"Exercise {exercise_id} has no help")
    return help


@router.get("/exercises/{exercise_id}/help", response_model=ProblemHelpOut)
def get_help(exercise_id: int, db: Session = Depends(get_session)):
    return help_out(db, _help(db, exercise_id))


@router.post("/exercises/{exercise_id}/help/reveal", response_model=ProblemHelpOut)
def reveal(exercise_id: int, body: RevealIn, db: Session = Depends(get_session)):
    """Show the next hint or step, or the answer."""
    help = _help(db, exercise_id)
    if help.check_status == "failed":
        raise HTTPException(409, "This help failed its check; it's hidden until the tutor fixes it.")
    if body.what == "hint":
        help.hints_shown = min(help.hints_shown + 1, len(help.hints))
    elif body.what == "step":
        help.steps_shown = min(help.steps_shown + 1, len(help.steps))
    else:
        help.answer_shown = bool(help.answer_md)
    db.commit()
    return help_out(db, help)


@router.post("/exercises/{exercise_id}/help/boxes/{index}", response_model=BoxCheckOut)
def check_answer_box(exercise_id: int, index: int, body: BoxCheckIn, db: Session = Depends(get_session)):
    """Check your entry in one answer box at once (never shows the right answer)."""
    help = _help(db, exercise_id)
    if help.check_status == "failed":
        raise HTTPException(409, "This help failed its check; it's hidden until the tutor fixes it.")
    if not 0 <= index < len(help.answer_boxes):
        raise HTTPException(404, f"No answer box {index}")
    result, message = check_box(help, index, body.value)
    db.commit()
    return BoxCheckOut(result=result, message=message, help=help_out(db, help))


@router.get("/practice-sets", response_model=list[PracticeSetOut])
def list_practice_sets(db: Session = Depends(get_session)):
    """All of them, newest first: practice isn't tied to a semester."""
    sets = db.scalars(
        select(Sheet)
        .options(selectinload(Sheet.exercises), selectinload(Sheet.course))
        .where(Sheet.kind == "practice")
        .order_by(Sheet.created_at.desc(), Sheet.id.desc())
    ).all()
    return [_out(s) for s in sets]


@router.post("/practice-sets", response_model=PracticeSetOut, status_code=201)
def create_practice_set(body: PracticeSetCreate, db: Session = Depends(get_session)):
    course = get_or_404(db, Course, body.course_id) if body.course_id is not None else None
    return _out(make_practice_set(db, body.title, course, tags=body.tags))


@router.patch("/practice-sets/{sheet_id}", response_model=PracticeSetOut)
def update_practice_set(sheet_id: int, body: PracticeSetUpdate, db: Session = Depends(get_session)):
    sheet = _practice_set(db, sheet_id)
    if body.title:
        sheet.title = body.title.strip()
    if "course_id" in body.model_fields_set:
        sheet.course = get_or_404(db, Course, body.course_id) if body.course_id is not None else None
    if body.tags is not None:
        sheet.tags = clean_tags(body.tags)
    db.commit()
    return _out(sheet)


@router.post("/sheets/{sheet_id}/problems", response_model=SheetOut, status_code=201)
def add_problem(sheet_id: int, db: Session = Depends(get_session)):
    """A new, empty problem (practice set) or question (test) at the end, numbered after the last."""
    sheet = db.scalar(select(Sheet).options(selectinload(Sheet.exercises)).where(Sheet.id == sheet_id))
    if sheet is None or sheet.kind not in ("practice", "test"):
        raise HTTPException(404, f"Unknown practice set or test {sheet_id}")
    add_problems(sheet, [""])
    db.commit()
    return sheet


# --- Screenshots in a problem's text ----------------------------------------------------------


@router.post("/exercises/{exercise_id}/problem-images", response_model=ProblemImageOut, status_code=201)
def add_problem_image(exercise_id: int, file: Annotated[UploadFile, File()], db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    try:
        jpeg, width, height = normalize_photo(file.file)
    except NotAnImage as e:
        raise HTTPException(400, str(e))
    relpath = storage.save_answer_photo(exercise.id, jpeg, folder="problems")
    image = ProblemImage(file_path=relpath, width=width, height=height)
    exercise.problem_images.append(image)
    try:
        db.commit()
    except Exception:
        storage.delete_answer_photo(relpath)
        raise
    return ProblemImageOut(id=image.id, url=f"/api/problem-images/{image.id}", width=width, height=height)


@router.get("/problem-images/{image_id}")
def get_problem_image(image_id: int, db: Session = Depends(get_session)):
    image = get_or_404(db, ProblemImage, image_id)
    return FileResponse(storage.absolute(image.file_path), media_type="image/jpeg")


def collect_orphan_images(db: Session) -> int:
    """Run at startup: remove image files whose problem no longer exists."""
    known = set(db.scalars(select(ProblemImage.file_path)).all())
    return storage.clean_orphan_photos(known, folder="problems")
