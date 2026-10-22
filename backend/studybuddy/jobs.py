"""Claude's work in the background: jobs like "split my new sheets" that Claude (Claude Code on
your plan, as in the chat panel) does on its own while you study, with an activity log of every
step: which StudyBuddy tool it used, with what, and what came back.

One job at a time. A job is one or more stages, each its own `claude -p` session with the stage's
prompt (so the notes are checked by a Claude that didn't write them); a stage with nothing waiting
is skipped. Each step is saved as it happens, so the app can show the log live. If StudyBuddy restarts mid-job, the job is marked as
stopped at the next start.

When Claude hits your plan's session limit ("You've hit your session limit · resets 5:10am
(Europe/Copenhagen)"), the job is paused, not failed: it continues by itself a couple of minutes
after the reset, from the stage that stopped. That's safe because a stage only does what is still
waiting, and everything Claude did before the limit was saved as it went.
"""

import asyncio
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from studybuddy import claude_chat, claude_settings, exercise_videos, inbox, mcp_server, notes
from studybuddy.config import settings
from studybuddy.db import SessionLocal, get_session
from studybuddy.models import GRADED_KINDS, ClaudeJob, NoteBlock, Semester, Sheet, Topic
from studybuddy.weeks import pick_current

router = APIRouter()
session_factory = SessionLocal  # tests swap this for a test database

JOB_PROMPT = """\
You're doing a background job in StudyBuddy. The user isn't watching and can't answer questions: \
do only what the job asks, never mark anyone's progress, never help with exercises or solve them. \
When you're unsure about something, leave it and say so in your report. End with a short report \
for the user: what you did (with names they'll recognise, like the sheet's title), and anything \
that needs them. Plain sentences or a short Markdown list; no preamble.\
"""

_SPLIT_STEPS = (
    "For each course with sheets to split, first look at one of its sheets that is already split "
    "(list_sheets with which \"all\", then get_sheet): label exactly the same way. That means the same "
    "kind of labels (textbook references like \"1.1.13aceg\" = section 1.1, exercise 13, parts a, c, e, g; "
    "\"1a-c\" per problem; \"2.1.1\" for set.section.exercise), in-class tasks as \"C1\", \"C2\", and "
    "exercises the sheet calls optional or \"if there is time\" in parentheses. For each sheet: read it "
    "(read_pages; handwritten or scanned pages come back as images, read them carefully), then add_exercises "
    "with all its exercises in order, in the course's style. Skip graded items marked NO AI and mention them "
    "in the report. If a sheet's exercises are from a textbook and get_sheet doesn't show a textbook linked "
    "afterwards, link it with set_sheet_textbook."
)

SPLIT_PROMPT = (
        "Split my exercise sheets that aren't split into exercises yet. Work like this:\n"
        "1. Call unsplit_sheets. If there's nothing to do, say so and stop.\n"
        f"2. {_SPLIT_STEPS}\n"
        "Report per sheet how many exercises you added, and anything you weren't sure about."
)

IMPORT_PROMPT = (
        "Add the new course PDFs from my Inbox (my Downloads folder) to StudyBuddy, then split any new exercise "
        "sheets. Work like this:\n"
        "1. Call list_inbox. If it's empty, say so and stop.\n"
        "2. For each course with new PDFs, first call list_material for it: see how its material is titled and in "
        "which week each kind sits. Exercise sets often sit in the week they're discussed in class, which can be "
        "later than the date on them; lectures in the week they're given. Follow that pattern: a new \"Set 4\" "
        "goes one week after \"Set 3\", \"Lecture 10\" after \"Lecture 9\".\n"
        "3. For each new PDF, start from the app's guess, but read its first page (read_inbox_pdf) whenever the "
        "guess's course, week or kind could be wrong, or its title isn't in the course's style. Then "
        "import_inbox_pdf with the course, the week, the kind (lecture: slides or lecture notes; sheet: an "
        "exercise sheet; solution; assignment: a graded hand-in; past_exam; reading: textbook or article; other) "
        "and a title in the style of the course's other material.\n"
        "4. A file that clearly isn't course material (a letter, an invoice, a ticket): skip_inbox_pdf with the "
        "reason. If you can't tell which course or week a file belongs to, leave it in the Inbox and say why.\n"
        "5. Then split the new exercise sheets: call unsplit_sheets, and " + _SPLIT_STEPS[0].lower() + _SPLIT_STEPS[1:] + "\n"
        "Report what you added (course, week, kind, title), what you left out and why, what you left for me "
        "and why, and how you split each new sheet."
)

NOTES_SUFFIX = (
    "\n(This runs as a background job: a separate check runs by itself after you, in a fresh session, so don't "
    "ask me to start one.)"
)


def _semester(db: Session) -> Semester | None:
    return pick_current(db.scalars(select(Semester)).all(), date.today())


def waiting_split(db: Session) -> int:
    sem = _semester(db)
    if sem is None:
        return 0
    sheets = db.scalars(select(Sheet).where(Sheet.course_id.in_([c.id for c in sem.courses]), Sheet.kind.in_(("exercise", "graded")), Sheet.material_id.is_not(None))).all()
    return sum(1 for s in sheets if not s.exercises and not (s.kind in GRADED_KINDS and s.ai_policy == "no_ai"))


def waiting_import(db: Session) -> int:
    sem = _semester(db)
    if sem is None or inbox.inbox_folder() is None or inbox.scan(db) is not None:
        return 0
    return sum(len(item.new) for item in inbox.items(db, sem))


def waiting_lectures(db: Session) -> int:
    """Lectures (or, for DS830, sheets) until this week without notes."""
    sem = _semester(db)
    return sum(len(notes.lectures_without_notes(db, c, date.today())) for c in sem.courses) if sem else 0


def waiting_fixes(db: Session) -> int:
    """Notes that failed their check (the notes stage fixes those first)."""
    sem = _semester(db)
    if sem is None:
        return 0
    return db.scalar(select(func.count()).select_from(NoteBlock).join(Topic).where(
        Topic.course_id.in_([c.id for c in sem.courses]), NoteBlock.made_by == "tutor", NoteBlock.check_status == "failed")) or 0


def waiting_notes(db: Session) -> int:
    return waiting_lectures(db) + waiting_fixes(db)


def waiting_check(db: Session) -> int:
    """Notes, and concepts' video moments, waiting for a check."""
    sem = _semester(db)
    if sem is None:
        return 0
    courses = Topic.course_id.in_([c.id for c in sem.courses])
    notes_waiting = db.scalar(select(func.count()).select_from(NoteBlock).join(Topic).where(
        courses, NoteBlock.made_by == "tutor", NoteBlock.check_status == "unchecked")) or 0
    moments = db.scalars(select(NoteBlock.video).join(Topic).where(courses, NoteBlock.video.is_not(None))).all()
    return notes_waiting + sum(v.get("check") == "unchecked" for v in moments if v)


def _exercises(db: Session) -> list:
    sem = _semester(db)
    return exercise_videos.candidates(db, list(sem.courses)) if sem else []


def waiting_exercise_videos(db: Session) -> int:
    """Exercises not looked at for videos yet, or with a moment that failed its check."""
    return sum(exercise_videos.needs_pick(e) for e in _exercises(db))


def waiting_video_check(db: Session) -> int:
    """Exercises whose video moments wait for a check."""
    return sum(exercise_videos.needs_check(e) for e in _exercises(db))


@dataclass(frozen=True)
class Stage:
    label: str
    prompt: Callable[[], str]
    waiting: Callable[[Session], int]  # nothing waiting: the stage is skipped
    # Do it again in a fresh session while work is left and the last one got some done: for work too
    # big for one session (each session takes a few sheets).
    repeat: bool = False


MAX_REPEATS = 30


STAGES: dict[str, Stage] = {
    "import": Stage("Import new files", lambda: IMPORT_PROMPT, waiting_import),
    "split": Stage("Split new sheets", lambda: SPLIT_PROMPT, waiting_split),
    "notes": Stage("Write notes for new lectures", lambda: mcp_server.make_notes() + NOTES_SUFFIX, waiting_notes),
    # Its own session: the check is done by a Claude that didn't write the notes.
    "check": Stage("Check new notes", lambda: mcp_server.check_notes(), waiting_check),
    "exvideos": Stage("Find videos for exercises", lambda: mcp_server.add_exercise_videos() + NOTES_SUFFIX, waiting_exercise_videos, repeat=True),
    # Its own session again: the moments are checked by a Claude that didn't pick them.
    "excheck": Stage("Check exercise videos", lambda: mcp_server.check_exercise_videos(), waiting_video_check, repeat=True),
}

# job → (title, its stages in order; each one is a fresh Claude Code session)
JOBS: dict[str, tuple[str, list[str]]] = {
    "split_sheets": ("Split new sheets", ["split"]),
    "import_inbox": ("Import new files", ["import"]),  # it splits the sheets it adds
    "notes": ("Notes for new lectures", ["notes", "check"]),
    "exercise_videos": ("Videos for exercises", ["exvideos", "excheck"]),
    "process": ("Process new material", ["import", "split", "notes", "check", "exvideos", "excheck"]),
}


# --- The session limit -----------------------------------------------------------------------

_LIMIT = re.compile(r"\b(?:hit|reached)\s+your\s+(?:\w+\s+)?limit\b", re.I)
_RESETS = re.compile(
    r"resets\s+(?:(?P<month>[A-Z][a-z]{2})[a-z]*\s+(?P<day>\d{1,2}),?\s+(?:at\s+)?)?"
    r"(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?\s*(?P<ampm>am|pm)\s*(?:\((?P<tz>[^)]+)\))?",
    re.I,
)
_MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"]
RESUME_AFTER_RESET = timedelta(minutes=2)  # a little slack: the reset isn't to the second
RETRY_UNREADABLE = timedelta(hours=1)  # a limit message without a time we can read


def is_session_limit(report: str) -> bool:
    return bool(_LIMIT.search(report))


def reset_time(report: str, now: datetime) -> datetime | None:
    """When the limit resets, from Claude Code's message, as aware local time: the next 5:10 am
    after `now` ("resets 5:10am"), or that day ("resets Oct 24, 9am"). None if there's no time."""
    m = _RESETS.search(report)
    if m is None:
        return None
    try:
        tz = ZoneInfo(m["tz"].strip()) if m["tz"] else ZoneInfo(settings.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        tz = ZoneInfo(settings.timezone)
    hour = int(m["hour"]) % 12 + (12 if m["ampm"].lower() == "pm" else 0)
    minute = int(m["minute"] or 0)
    local_now = now.astimezone(tz)
    if m["month"]:
        month = _MONTHS.index(m["month"][:3].lower()) + 1
        when = datetime(local_now.year, month, int(m["day"]), hour, minute, tzinfo=tz)
        return when if when > local_now - timedelta(days=180) else when.replace(year=local_now.year + 1)
    when = local_now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    return when if when > local_now else when + timedelta(days=1)


def _utc_naive(dt: datetime) -> datetime:
    return dt.astimezone(UTC).replace(tzinfo=None)  # how SQLite keeps times here


class JobStep(BaseModel):
    at: datetime
    kind: Literal["stage", "tool", "result", "text"]  # stage: a new part of the job begins (name: its label)
    name: str = ""
    detail: str = ""


class JobOut(BaseModel):
    id: int
    kind: str
    title: str
    status: str
    steps: list[JobStep]
    summary: str
    error: str | None
    started_at: datetime
    finished_at: datetime | None
    resume_at: datetime | None  # paused: when it continues by itself
    paused_stage_label: str | None  # paused: the stage it continues from ("Check new notes")

    @field_validator("started_at", "finished_at", "resume_at")
    @classmethod
    def _assume_utc(cls, v: datetime | None) -> datetime | None:
        return v if v is None or v.tzinfo else v.replace(tzinfo=UTC)  # SQLite drops the timezone


class JobIn(BaseModel):
    kind: Literal["split_sheets", "import_inbox", "notes", "exercise_videos", "process"]


class Waiting(BaseModel):
    split_sheets: int  # sheets with a PDF and no exercises
    import_inbox: int  # new PDFs in the Inbox
    lectures: int  # lectures without notes
    fixes: int  # notes that failed their check
    check: int  # notes waiting for a check
    exercise_videos: int  # exercises waiting for video moments
    video_check: int  # exercises whose video moments wait for a check


_running: dict[int, asyncio.subprocess.Process | None] = {}  # job id → its Claude Code process


def out(job: ClaudeJob) -> JobOut:
    return JobOut(
        id=job.id, kind=job.kind, title=JOBS.get(job.kind, (job.kind,))[0], status=job.status,
        steps=[JobStep(**s) for s in job.steps or []], summary=job.summary, error=job.error,
        started_at=job.started_at, finished_at=job.finished_at, resume_at=job.resume_at,
        paused_stage_label=STAGES[job.paused_stage].label if job.paused_stage in STAGES else None,
    )


def _short(value, limit: int) -> str:
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def steps_from(line: dict) -> list[dict]:
    """One line of Claude Code's stream-json output → steps for the activity log."""
    now = datetime.now(UTC).isoformat()
    steps = []
    content = (line.get("message") or {}).get("content")
    if not isinstance(content, list):
        return steps
    for block in content:
        kind = block.get("type")
        if line.get("type") == "assistant" and kind == "tool_use":
            name = block.get("name", "").removeprefix("mcp__studybuddy__")
            steps.append({"at": now, "kind": "tool", "name": name, "detail": _short(block.get("input", {}), 300)})
        elif line.get("type") == "assistant" and kind == "text" and block.get("text", "").strip():
            steps.append({"at": now, "kind": "text", "detail": _short(block["text"], 600)})
        elif line.get("type") == "user" and kind == "tool_result":
            parts = block.get("content")
            text = parts if isinstance(parts, str) else " ".join(p.get("text", "") for p in parts or [] if p.get("type") == "text")
            if not text and parts:
                text = "(pages as images)"
            try:  # tools answer {"result": "…"}: just the text
                wrapped = json.loads(text)
                if isinstance(wrapped, dict) and set(wrapped) == {"result"}:
                    text = str(wrapped["result"])
            except ValueError:
                pass
            steps.append({"at": now, "kind": "result", "detail": _short(text, 400)})
    return steps


async def _claude(job_id: int, prompt: str, add_steps: Callable[[list[dict]], None]) -> tuple[bool, str]:
    """One Claude Code session: (finished well, its report or what went wrong)."""
    choice = claude_settings.load().jobs
    binary = claude_chat.claude_path()
    if binary is None:
        return False, "Claude Code isn't installed: the `claude` command wasn't found."
    workdir = settings.data_dir / "claude"
    workdir.mkdir(parents=True, exist_ok=True)
    cmd = [
        binary, "-p", "--output-format", "stream-json", "--verbose",
        "--mcp-config", claude_chat._mcp_config(), "--strict-mcp-config",
        "--tools", "", "--allowedTools", "mcp__studybuddy",
        "--append-system-prompt", JOB_PROMPT,
        *claude_settings.flags(choice),  # the model and effort chosen for jobs
    ]
    proc = await asyncio.create_subprocess_exec(
        *cmd, cwd=workdir, env=claude_chat._env(),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024,
    )
    _running[job_id] = proc
    assert proc.stdin and proc.stdout and proc.stderr
    proc.stdin.write(prompt.encode())
    await proc.stdin.drain()
    proc.stdin.close()
    result: dict = {}
    async for raw in proc.stdout:
        try:
            line = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if line.get("type") == "result":
            result = line
        elif line.get("type") == "system" and line.get("subtype") == "init":
            add_steps([{"at": datetime.now(UTC).isoformat(), "kind": "text", "detail": f"Working with {claude_settings.label(line.get('model'), choice.effort)}."}])
        elif new := steps_from(line):
            add_steps(new)
    await proc.wait()
    if result and not result.get("is_error"):
        return True, str(result.get("result") or "")
    err = (await proc.stderr.read()).decode(errors="replace").strip()
    return False, str(result.get("result") or err[-800:] or f"Claude Code stopped (exit code {proc.returncode}).")


async def run(job_id: int, from_stage: str | None = None) -> None:
    """Do the job, stage by stage (each a fresh Claude Code session), every step saved as it comes.
    `from_stage`: continue a paused job there; the report so far is kept above the new one."""
    with session_factory() as db:
        job = db.get(ClaudeJob, job_id)
        assert job is not None
        _title, all_stages = JOBS[job.kind]
        stages = all_stages[all_stages.index(from_stage):] if from_stage in all_stages else all_stages
        before = job.summary if from_stage else ""

        def save(**changes):
            for k, v in changes.items():
                setattr(job, k, v)
            db.commit()

        def add_steps(new: list[dict]) -> None:
            save(steps=[*job.steps, *new])

        def combined(reports: list[tuple[str, str]]) -> str:
            now = reports[0][1] if len(all_stages) == 1 and reports else "\n\n".join(f"### {label}\n{text}" for label, text in reports)
            return "\n\n".join(part for part in (before, now) if part)

        reports: list[tuple[str, str]] = []
        try:
            for key in stages:
                db.refresh(job)
                if job.status == "stopped":
                    return
                stage = STAGES[key]
                now = datetime.now(UTC).isoformat()
                if len(stages) > 1:
                    add_steps([{"at": now, "kind": "stage", "name": stage.label}])
                left = stage.waiting(db)
                if left == 0:
                    add_steps([{"at": now, "kind": "text", "detail": "Nothing waiting here: skipped."}])
                    continue
                rounds = 0
                while True:
                    ok, report = await _claude(job_id, stage.prompt(), add_steps)
                    db.refresh(job)
                    if job.status == "stopped":
                        return
                    rounds += 1
                    if not ok or not stage.repeat or rounds >= MAX_REPEATS:
                        break
                    prev, left = left, stage.waiting(db)
                    if left == 0 or left >= prev:
                        break
                    reports.append((f"{stage.label} ({rounds})", report))
                    add_steps([{"at": datetime.now(UTC).isoformat(), "kind": "text", "detail": f"{left} still waiting: going on in a fresh session."}])
                if not ok and is_session_limit(report):
                    now_utc = datetime.now(UTC)
                    reset = reset_time(report, now_utc)
                    resume = reset + RESUME_AFTER_RESET if reset else now_utc + RETRY_UNREADABLE
                    when = resume.astimezone(ZoneInfo(settings.timezone))
                    add_steps([{"at": now_utc.isoformat(), "kind": "text", "detail": f"Paused at your Claude plan's session limit; continues by itself at {when:%H:%M}."}])
                    save(status="paused", error=f"{stage.label}: {report}", summary=combined(reports),
                         resume_at=_utc_naive(resume), paused_stage=key, finished_at=None)
                    return
                if not ok:
                    save(status="failed", error=f"{stage.label}: {report}", summary=combined(reports), finished_at=datetime.now(UTC))
                    return
                reports.append((stage.label, report))
            summary = combined(reports) if reports else "Nothing was waiting: no new files, sheets or notes to deal with."
            save(status="done", summary=summary, finished_at=datetime.now(UTC))
        except Exception as e:  # never leave a job "running"
            save(status="failed", error=f"{type(e).__name__}: {e}", summary=combined(reports), finished_at=datetime.now(UTC))
        finally:
            _running.pop(job_id, None)


def mark_interrupted(db: Session) -> None:
    """At startup: a job still "running" was cut off by a restart."""
    for job in db.scalars(select(ClaudeJob).where(ClaudeJob.status == "running")):
        job.status = "stopped"
        job.error = "Interrupted: StudyBuddy restarted while Claude was working."
        job.finished_at = datetime.now(UTC)
    db.commit()


def resume(db: Session, job: ClaudeJob, how: str) -> None:
    """Continue a paused job from the stage that stopped (in the background)."""
    stage = job.paused_stage
    job.status, job.error, job.resume_at, job.paused_stage, job.finished_at = "running", None, None, None, None
    job.steps = [*job.steps, {"at": datetime.now(UTC).isoformat(), "kind": "text", "detail": how}]
    db.commit()
    _running[job.id] = None
    asyncio.create_task(run(job.id, stage))


def resume_due(db: Session, now: datetime | None = None) -> ClaudeJob | None:
    """The paused job whose time has come, if nothing else is running: it continues. One at a time."""
    if db.scalar(select(ClaudeJob).where(ClaudeJob.status == "running")):
        return None
    now = now or datetime.now(UTC)
    job = db.scalar(
        select(ClaudeJob).where(ClaudeJob.status == "paused", ClaudeJob.resume_at <= _utc_naive(now))
        .order_by(ClaudeJob.resume_at).limit(1)
    )
    if job is not None:
        resume(db, job, "Continued by itself after the session limit reset.")
    return job


async def _auto_continue(every_seconds: int) -> None:
    while True:
        try:
            with session_factory() as db:
                resume_due(db)
        except Exception:
            pass  # try again next time; never let the loop die
        await asyncio.sleep(every_seconds)


def start_auto_continue(every_seconds: int = 60) -> None:
    """In the app's event loop (it runs the jobs): check every minute for paused jobs to continue.
    Paused jobs survive a restart: they're in the database, and this picks them up again."""
    asyncio.get_running_loop().create_task(_auto_continue(every_seconds))


@router.post("/jobs", response_model=JobOut, status_code=201)
async def start(body: JobIn, db: Session = Depends(get_session)):
    if db.scalar(select(ClaudeJob).where(ClaudeJob.status == "running")):
        raise HTTPException(409, "Claude is already working on something: wait for it, or stop it first.")
    job = ClaudeJob(kind=body.kind, steps=[])
    db.add(job)
    db.commit()
    _running[job.id] = None
    asyncio.create_task(run(job.id))
    return out(job)


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(limit: int = 20, db: Session = Depends(get_session)):
    return [out(j) for j in db.scalars(select(ClaudeJob).order_by(ClaudeJob.id.desc()).limit(limit))]


@router.get("/jobs/waiting", response_model=Waiting)
def waiting(db: Session = Depends(get_session)):
    """How much work is waiting for each job, for the buttons."""
    return Waiting(split_sheets=waiting_split(db), import_inbox=waiting_import(db), lectures=waiting_lectures(db), fixes=waiting_fixes(db), check=waiting_check(db),
                   exercise_videos=waiting_exercise_videos(db), video_check=waiting_video_check(db))


@router.get("/jobs/{job_id}", response_model=JobOut)
def get_job(job_id: int, db: Session = Depends(get_session)):
    job = db.get(ClaudeJob, job_id)
    if job is None:
        raise HTTPException(404, "No such job")
    return out(job)


@router.post("/jobs/{job_id}/continue", response_model=JobOut)
async def continue_now(job_id: int, db: Session = Depends(get_session)):
    """Continue a paused job now, without waiting for its time (the limit may have reset already)."""
    job = db.get(ClaudeJob, job_id)
    if job is None:
        raise HTTPException(404, "No such job")
    if job.status != "paused":
        raise HTTPException(409, "This job isn't paused.")
    if db.scalar(select(ClaudeJob).where(ClaudeJob.status == "running")):
        raise HTTPException(409, "Claude is already working on something: wait for it, or stop it first.")
    resume(db, job, "Continued by you.")
    return out(job)


@router.post("/jobs/{job_id}/stop", response_model=JobOut)
async def stop(job_id: int, db: Session = Depends(get_session)):
    job = db.get(ClaudeJob, job_id)
    if job is None:
        raise HTTPException(404, "No such job")
    if job.status in ("running", "paused"):
        job.status = "stopped"
        job.error = "Stopped by you."
        job.finished_at = datetime.now(UTC)
        job.resume_at = job.paused_stage = None
        db.commit()
        proc = _running.get(job_id)
        if proc and proc.returncode is None:
            proc.kill()
    return out(job)
