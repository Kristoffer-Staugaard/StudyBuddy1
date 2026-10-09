"""Videos to watch before practising: a YouTube series that follows the course's textbook, such as
"Discrete Math I" (titles like "Discrete Math - 1.5.1 Nested Quantifiers and Negations", numbered
by Rosen's sections). The tutor finds them by section and reads their transcripts, so practice
problems can follow what a video actually shows (with the time it shows it).

Import a series once from a JSON list of [youtube_id, title] in playlist order:
    python -m studybuddy.videos DS820 "Discrete Math I" videos.json
"""

import json
import re
import sys

from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.models import Course, Video

_SECTION = re.compile(r"\b(\d{1,2})\.(\d{1,2})\.\d{1,2}\b")
CHUNK_SECONDS = 20  # transcript lines are merged into pieces of about this long


class VideoError(ValueError):
    """Something about a video went wrong; the message says what, in words meant for the tutor."""


def section_of(title: str) -> str | None:
    """ "Discrete Math - 1.5.1 Nested Quantifiers" → "1.5" """
    m = _SECTION.search(title)
    return f"{m.group(1)}.{m.group(2)}" if m else None


def import_series(db: Session, course: Course, series: str, entries: list[tuple[str, str]]) -> int:
    """Add or update a series' videos (in playlist order); returns how many were new."""
    known = {v.youtube_id: v for v in db.scalars(select(Video).where(Video.course_id == course.id))}
    new = 0
    for number, (youtube_id, title) in enumerate(entries, 1):
        video = known.get(youtube_id)
        if video is None:
            video = Video(course_id=course.id, youtube_id=youtube_id, transcript=None)
            db.add(video)
            new += 1
        video.series, video.number, video.title, video.section = series, number, title.strip(), section_of(title)
    return new


def in_sections(video: Video, sections: list[str]) -> bool:
    return video.section is not None and any(video.section == s or video.section.startswith(s + ".") for s in sections)


def _chunks(snippets) -> list[list]:
    """Transcript lines merged into pieces of about CHUNK_SECONDS: [[start seconds, text], ...]."""
    out: list[list] = []
    for s in snippets:
        text = " ".join(s.text.split())
        if not text:
            continue
        if out and s.start - out[-1][0] < CHUNK_SECONDS:
            out[-1][1] += " " + text
        else:
            out.append([int(s.start), text])
    return out


def fetch_transcript(youtube_id: str) -> list[list]:
    """From YouTube (English captions, the uploader's or automatic)."""
    from youtube_transcript_api import YouTubeTranscriptApi

    try:
        return _chunks(YouTubeTranscriptApi().fetch(youtube_id, languages=["en"]))
    except Exception as e:  # no captions, no network, YouTube changed: say so rather than guess
        raise VideoError(f"Couldn't get the transcript from YouTube ({type(e).__name__}).") from None


def transcript(db: Session, video: Video) -> list[list]:
    """The video's transcript, fetched the first time and kept (the caller commits)."""
    if video.transcript is None:
        video.transcript = fetch_transcript(video.youtube_id)
    return video.transcript


def clock(seconds: int) -> str:
    return f"{seconds // 60}:{seconds % 60:02d}"


def main(argv: list[str]) -> None:
    from studybuddy.db import SessionLocal

    if len(argv) != 3:
        sys.exit(__doc__)
    code, series, path = argv
    with open(path) as f:
        entries = [tuple(e) for e in json.load(f)]
    with SessionLocal() as db:
        courses = db.scalars(select(Course).where(Course.code == code).order_by(Course.id.desc())).all()
        if not courses:
            sys.exit(f"No course {code}")
        new = import_series(db, courses[0], series, entries)
        db.commit()
        print(f"{series}: {len(entries)} videos for {code} ({new} new)")


if __name__ == "__main__":
    main(sys.argv[1:])
