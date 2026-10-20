"""Videos to watch before practising: a YouTube series that follows the course's textbook, such as
"Discrete Math I" (titles like "Discrete Math - 1.5.1 Nested Quantifiers and Negations", numbered
by Rosen's sections). The tutor finds them by section and reads their transcripts, so practice
problems can follow what a video actually shows (with the time it shows it).

Import a series once from a JSON list of [youtube_id, title] in playlist order:
    python -m studybuddy.videos DS820 "Discrete Math I" videos.json
For a series whose titles don't name the section, add it as a third item: [youtube_id, title, "1.2"]
(or null for a video on no one section).

Transcripts are downloaded in the background, one about every minute (start_fetching): YouTube
blocks an address that asks for many at once, which a tutor reading a course's videos in a row
did. While it blocks, nothing is asked for an hour. A video without English captions keeps an
empty transcript, so it isn't asked for again.
"""

import json
import logging
import re
import sys
import threading
import time
from datetime import UTC, datetime, timedelta

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from studybuddy.models import AppState, Course, Video

log = logging.getLogger(__name__)
FETCH_GAP = timedelta(seconds=60)  # between two downloads
BLOCK_PAUSE = timedelta(hours=1)  # after YouTube said it's blocking
ERROR_PAUSE = timedelta(minutes=10)  # after another failure (no network, …)

_SECTION = re.compile(r"\b(\d{1,2})\.(\d{1,2})\.\d{1,2}\b")
CHUNK_SECONDS = 20  # transcript lines are merged into pieces of about this long


class VideoError(ValueError):
    """Something about a video went wrong; the message says what, in words meant for the tutor."""


def section_of(title: str) -> str | None:
    """ "Discrete Math - 1.5.1 Nested Quantifiers" → "1.5" """
    m = _SECTION.search(title)
    return f"{m.group(1)}.{m.group(2)}" if m else None


def import_series(db: Session, course: Course, series: str, entries: list[tuple]) -> int:
    """Add or update a series' videos (in playlist order): (youtube_id, title) or (youtube_id,
    title, section); returns how many were new."""
    known = {v.youtube_id: v for v in db.scalars(select(Video).where(Video.course_id == course.id))}
    new = 0
    for number, (youtube_id, title, *section) in enumerate(entries, 1):
        video = known.get(youtube_id)
        if video is None:
            video = Video(course_id=course.id, youtube_id=youtube_id, transcript=None)
            db.add(video)
            new += 1
        video.series, video.number, video.title = series, number, title.strip()
        video.section = section[0] if section else section_of(title)
    return new


def course_videos(db: Session, course_id: int) -> list[Video]:
    return list(db.scalars(select(Video).where(Video.course_id == course_id).order_by(Video.series, Video.number)))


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


class Blocked(VideoError):
    """YouTube is refusing this address for now (too many requests)."""


# The video has no English captions to get: kept as an empty transcript.
_NO_CAPTIONS = {"TranscriptsDisabled", "NoTranscriptFound", "VideoUnavailable", "VideoUnplayable", "AgeRestricted", "InvalidVideoId"}
_BLOCKED = {"IpBlocked", "RequestBlocked"}


def fetch_transcript(youtube_id: str) -> list[list]:
    """From YouTube (English captions, the uploader's or automatic); [] when it has none."""
    from youtube_transcript_api import YouTubeTranscriptApi

    try:
        return _chunks(YouTubeTranscriptApi().fetch(youtube_id, languages=["en"]))
    except Exception as e:  # no network, YouTube changed: say so rather than guess
        name = type(e).__name__
        if name in _NO_CAPTIONS:
            return []
        if name in _BLOCKED:
            raise Blocked("YouTube is blocking transcript downloads for now (too many in a row).") from None
        raise VideoError(f"Couldn't get the transcript from YouTube ({name}).") from None


# --- Background downloads -------------------------------------------------------------------
# Shared through the database, so the dev server and the background app don't both ask:
# app_state "transcripts" = {"next_at": ISO time of the next download, "blocked_until": ISO or None}.


def _now() -> datetime:
    return datetime.now(UTC)


def _state(db: Session) -> AppState:
    state = db.get(AppState, "transcripts")
    if state is None:
        state = AppState(key="transcripts", value={"next_at": None, "blocked_until": None})
        db.add(state)
    return state


def _when(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def blocked_until(db: Session, now: datetime | None = None) -> datetime | None:
    until = _when(_state(db).value.get("blocked_until"))
    return until if until and until > (now or _now()) else None


def _pause(db: Session, now: datetime, blocked: bool) -> None:
    until = now + (BLOCK_PAUSE if blocked else ERROR_PAUSE)
    _state(db).value = {"next_at": until.isoformat(), "blocked_until": until.isoformat() if blocked else None}


def fetch_next(db: Session, now: datetime | None = None) -> str:
    """Download the next missing transcript if it's time (commits). Returns what happened:
    "waiting", "done" (none missing), "fetched", "blocked" or "error"."""
    now = now or _now()
    state = _state(db)
    next_at = _when(state.value.get("next_at"))
    if next_at and next_at > now:
        return "waiting"
    # A missing transcript is SQL NULL or JSON null, depending on how the row was written.
    video = db.scalar(select(Video).where(text("video.transcript IS NULL OR video.transcript = 'null'")).order_by(Video.id.desc()))
    if video is None:
        return "done"
    state.value = {"next_at": (now + FETCH_GAP).isoformat(), "blocked_until": None}
    db.commit()  # claim the slot before asking
    try:
        video.transcript = fetch_transcript(video.youtube_id)
        result = "fetched"
    except Blocked:
        _pause(db, now, blocked=True)
        result = "blocked"
    except VideoError as e:
        log.warning("transcript of %s: %s", video.youtube_id, e)
        _pause(db, now, blocked=False)
        result = "error"
    db.commit()
    return result


def start_fetching(session_factory, every_seconds: int = 15) -> None:
    """Keep downloading missing transcripts, for as long as this process runs."""

    def loop() -> None:
        while True:
            try:
                with session_factory() as db:
                    fetch_next(db)
            except Exception:
                log.exception("downloading transcripts")
            time.sleep(every_seconds)

    threading.Thread(target=loop, name="transcripts", daemon=True).start()


def saved(video: Video) -> bool:
    return video.transcript is not None


def progress(db: Session, course_id: int) -> tuple[int, int]:
    """(saved, all) transcripts of a course's videos."""
    found = course_videos(db, course_id)
    return sum(saved(v) for v in found), len(found)


def transcript(db: Session, video: Video) -> list[list]:
    """The video's transcript: saved, else fetched now and kept (the caller commits). Not asked
    for while YouTube is blocking; [] when the video has no captions."""
    if video.transcript is None:
        if until := blocked_until(db):
            raise Blocked(f"YouTube is blocking transcript downloads until about {until.astimezone():%H:%M}; StudyBuddy tries again by itself then.")
        try:
            video.transcript = fetch_transcript(video.youtube_id)
        except Blocked:
            _pause(db, _now(), blocked=True)
            db.commit()
            raise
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
