"""The moments of the course's videos picked for one exercise, shown in its Help tab under Videos:
worked examples (a video solving a problem like it) and concepts (a video explaining an idea it
needs), each from the second where that starts.

A background job picks them: one Claude reads the exercise and the transcripts of the videos on its
section and topics; a second Claude, which didn't pick them, re-reads each moment and checks it.
Moments that fail are hidden, and the next pick replaces them. Graded work marked NO AI gets none;
HINTS ONLY gets no worked examples (a video solving the same kind of problem would be the answer).

Stored on the exercise as a list of {video, at, kind, shows, check, note}; None until picked.
"""

from typing import Literal

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy import videos
from studybuddy.models import GRADED_KINDS, Course, Exercise, Sheet, Video
from studybuddy.schemas import ExerciseMomentOut

MAX_MOMENTS = 5
KINDS = ("exercise", "graded", "test")  # sheets whose exercises get videos (not practice sets)


class ExerciseVideoError(ValueError):
    """A rule was broken; the message says which, in words meant for the tutor."""


class MomentIn(BaseModel):
    video_id: int
    at: int  # seconds
    kind: Literal["example", "concept"]
    shows: str  # what the video shows from there, in one line


def allowed(exercise: Exercise) -> bool:
    sheet = exercise.sheet
    return sheet.kind in KINDS and not (sheet.kind in GRADED_KINDS and sheet.ai_policy == "no_ai")


def hints_only(exercise: Exercise) -> bool:
    return exercise.sheet.kind in GRADED_KINDS and exercise.sheet.ai_policy == "hints_only"


def candidates(db: Session, courses: list[Course]) -> list[Exercise]:
    """The exercises that can get videos: on the courses' sheets, in courses that have videos. The
    newest sheets first: those are the ones being worked on."""
    with_videos = [c.id for c in courses if db.scalar(select(Video.id).where(Video.course_id == c.id).limit(1))]
    if not with_videos:
        return []
    found = db.scalars(
        select(Exercise).join(Sheet).where(Sheet.course_id.in_(with_videos), Sheet.kind.in_(KINDS))
        .order_by(Sheet.week_start.desc(), Sheet.id, Exercise.sort)
    ).all()
    return [e for e in found if allowed(e)]


def needs_pick(e: Exercise) -> bool:
    """Not looked at yet, or a moment failed its check (the pick replaces it)."""
    return e.videos is None or any(m.get("check") == "failed" for m in e.videos)


def needs_check(e: Exercise) -> bool:
    return any(m.get("check") == "unchecked" for m in e.videos or [])


def set_moments(db: Session, exercise: Exercise, moments: list[MomentIn]) -> None:
    """Replace the exercise's moments ([]: no video fits it). They wait for a check; moments that
    were already checked and are picked again unchanged keep their check."""
    if not allowed(exercise):
        raise ExerciseVideoError(f"Exercise {exercise.label} is graded work with NO AI help (or a practice problem): no videos.")
    if len(moments) > MAX_MOMENTS:
        raise ExerciseVideoError(f"At most {MAX_MOMENTS} moments: pick the ones that help most.")
    if hints_only(exercise) and any(m.kind == "example" for m in moments):
        raise ExerciseVideoError(f"Exercise {exercise.label} is HINTS ONLY: only concept moments, no worked examples.")
    before = {(m["video"], m["at"]): m for m in exercise.videos or [] if m.get("check") == "checked"}
    out = []
    for m in moments:
        video = db.get(Video, m.video_id)
        if video is None or video.course_id != exercise.sheet.course_id:
            raise ExerciseVideoError(f"Video {m.video_id} isn't one of this course's videos (find_videos).")
        if video.transcript is None:
            raise ExerciseVideoError(f"Read the transcript first (video_transcript {video.id}), so the moment is one the video really shows.")
        if not video.transcript:
            raise ExerciseVideoError(f"“{video.title}” has no transcript (no captions), so no moment in it can be checked.")
        end = video.transcript[-1][0]
        if m.at < 0 or m.at > end + 60:
            raise ExerciseVideoError(f"{videos.clock(m.at)} is past the end of “{video.title}” (the transcript ends at {videos.clock(end)}).")
        if not m.shows.strip():
            raise ExerciseVideoError("Say in one line what the video shows from there.")
        kept = before.get((video.id, m.at))
        same = kept and kept["kind"] == m.kind
        out.append({"video": video.id, "at": m.at, "kind": m.kind, "shows": m.shows.strip(),
                    "check": "checked" if same else "unchecked", "note": kept["note"] if same else ""})
    exercise.videos = out


def record_check(exercise: Exercise, moment: int, verdict: Literal["checked", "failed"], note: str) -> None:
    """The second Claude's verdict on moment number `moment` (1-based, as listed)."""
    moments = exercise.videos or []
    if not 1 <= moment <= len(moments):
        raise ExerciseVideoError(f"Exercise {exercise.label} has {len(moments)} moment(s); there's no number {moment}.")
    if not note.strip():
        raise ExerciseVideoError("Say what you checked (what the video shows from that second) or, if it failed, what's wrong.")
    updated = list(moments)
    updated[moment - 1] = {**moments[moment - 1], "check": verdict, "note": note.strip()}
    exercise.videos = updated  # a new list, so the JSON column is saved


def moments_out(db: Session, exercise: Exercise) -> list[ExerciseMomentOut]:
    """The moments to show: not for NO AI work, never one that failed its check."""
    if not allowed(exercise):
        return []
    out = []
    for m in exercise.videos or []:
        video = db.get(Video, m["video"])
        if video is None or m.get("check") == "failed" or (m["kind"] == "example" and hints_only(exercise)):
            continue
        out.append(ExerciseMomentOut(
            id=video.id, youtube_id=video.youtube_id, title=video.title, series=video.series, section=video.section,
            at=m["at"], at_label=videos.clock(m["at"]), kind=m["kind"], shows=m["shows"], checked=m.get("check") == "checked",
        ))
    return out
