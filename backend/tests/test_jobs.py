import asyncio
import json
import stat
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy import jobs
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.main import app
from studybuddy.models import ClaudeJob

# A stand-in for `claude`: a tool call, its result, Claude's words, then the report.
FAKE = """#!/usr/bin/env python3
import json, sys, time
prompt = sys.stdin.read()
def out(x): print(json.dumps(x), flush=True)
out({"type": "system", "subtype": "init", "session_id": "s"})
out({"type": "assistant", "message": {"content": [{"type": "text", "text": "Looking at the sheets."},
    {"type": "tool_use", "name": "mcp__studybuddy__add_exercises", "input": {"sheet_id": 9, "spec": "1-3"}}]}})
out({"type": "user", "message": {"content": [{"type": "tool_result", "content": [{"type": "text", "text": "“Sheet 9” now has 3 exercises: 1, 2, 3"}]}]}})
if "slow" in prompt:
    time.sleep(30)
if "limit" in prompt:  # what Claude Code says at the plan's session limit (seen 2026-10-16)
    out({"type": "result", "subtype": "success", "is_error": True, "result": "You've hit your session limit · resets 5:10am (Europe/Copenhagen)"})
    sys.exit(1)
out({"type": "result", "subtype": "success", "is_error": False, "result": "Split Sheet 9 into 3 exercises."})
"""


@pytest.fixture
def setup(tmp_path, monkeypatch):
    path = tmp_path / "claude"
    path.write_text(FAKE)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(settings, "claude_bin", str(path))
    monkeypatch.setattr(settings, "data_dir", tmp_path / "data")
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    factory = sessionmaker(engine, expire_on_commit=False)
    monkeypatch.setattr(jobs, "session_factory", factory)
    with factory() as db:
        app.dependency_overrides[get_session] = lambda: db
        yield factory
    app.dependency_overrides.clear()


def stage(prompt: str, waiting: int = 1) -> jobs.Stage:
    return jobs.Stage("Split new sheets", lambda: prompt, lambda db: waiting)


def test_a_job_logs_every_step_and_ends_with_claudes_report(setup, monkeypatch):
    monkeypatch.setitem(jobs.STAGES, "split", stage("split them"))
    with setup() as db:
        job = ClaudeJob(kind="split_sheets", steps=[])
        db.add(job)
        db.commit()
        job_id = job.id
    asyncio.run(jobs.run(job_id))
    j = TestClient(app).get(f"/api/jobs/{job_id}").json()
    assert j["status"] == "done" and j["title"] == "Split new sheets"
    assert j["summary"] == "Split Sheet 9 into 3 exercises."
    assert [(s["kind"], s["name"]) for s in j["steps"]] == [("text", ""), ("text", ""), ("tool", "add_exercises"), ("result", "")]
    assert j["steps"][0]["detail"] == "Working with Claude."  # the model Claude Code reported (the stand-in reports none)
    assert json.loads(j["steps"][2]["detail"]) == {"sheet_id": 9, "spec": "1-3"}
    assert j["steps"][3]["detail"] == "“Sheet 9” now has 3 exercises: 1, 2, 3"


def test_stages_run_in_order_skip_what_has_nothing_waiting_and_report_together(setup, monkeypatch):
    monkeypatch.setitem(jobs.STAGES, "notes", jobs.Stage("Write notes", lambda: "notes", lambda db: 3))
    monkeypatch.setitem(jobs.STAGES, "check", jobs.Stage("Check notes", lambda: "check", lambda db: 0))
    with setup() as db:
        job = ClaudeJob(kind="notes", steps=[])
        db.add(job)
        db.commit()
        job_id = job.id
    asyncio.run(jobs.run(job_id))
    j = TestClient(app).get(f"/api/jobs/{job_id}").json()
    assert j["status"] == "done"
    assert [(s["kind"], s["name"]) for s in j["steps"] if s["kind"] == "stage"] == [("stage", "Write notes"), ("stage", "Check notes")]
    assert j["steps"][-1]["detail"] == "Nothing waiting here: skipped."
    assert j["summary"] == "### Write notes\nSplit Sheet 9 into 3 exercises."


def test_a_repeating_stage_goes_on_in_fresh_sessions_while_it_gets_work_done(setup, monkeypatch):
    left = iter([5, 3, 3])  # before, after the 1st session (progress), after the 2nd (none): stop
    monkeypatch.setitem(jobs.STAGES, "exvideos", jobs.Stage("Find videos", lambda: "videos", lambda db: next(left), repeat=True))
    monkeypatch.setitem(jobs.STAGES, "excheck", jobs.Stage("Check videos", lambda: "check", lambda db: 0))
    with setup() as db:
        job = ClaudeJob(kind="exercise_videos", steps=[])
        db.add(job)
        db.commit()
        job_id = job.id
    asyncio.run(jobs.run(job_id))
    j = TestClient(app).get(f"/api/jobs/{job_id}").json()
    assert j["status"] == "done"
    assert sum(s["kind"] == "tool" for s in j["steps"]) == 2  # two sessions
    assert any(s["detail"] == "3 still waiting: going on in a fresh session." for s in j["steps"])
    assert j["summary"].startswith("### Find videos (1)\n") and "### Find videos\n" in j["summary"]


def test_one_job_at_a_time_and_stop(setup, monkeypatch):
    monkeypatch.setitem(jobs.STAGES, "split", stage("slow"))
    client = TestClient(app)  # (no `with`: that would run the app's startup against the real database)
    first = client.post("/api/jobs", json={"kind": "split_sheets"})
    assert first.status_code == 201
    assert client.post("/api/jobs", json={"kind": "split_sheets"}).status_code == 409
    stopped = client.post(f"/api/jobs/{first.json()['id']}/stop").json()
    assert stopped["status"] == "stopped" and stopped["error"] == "Stopped by you."


def test_a_job_cut_off_by_a_restart_is_marked(setup):
    with setup() as db:
        db.add(ClaudeJob(kind="split_sheets", steps=[]))
        db.commit()
        jobs.mark_interrupted(db)
        assert db.query(ClaudeJob).one().status == "stopped"


def test_unknown_kinds_are_refused(setup):
    assert TestClient(app).post("/api/jobs", json={"kind": "delete_everything"}).status_code == 422


CPH = ZoneInfo("Europe/Copenhagen")


@pytest.mark.parametrize("message, now, expected", [
    ("You've hit your session limit · resets 5:10am (Europe/Copenhagen)", datetime(2026, 10, 16, 1, 52), datetime(2026, 10, 16, 5, 10)),
    ("You've hit your session limit · resets 6pm (Europe/Copenhagen)", datetime(2026, 10, 20, 15, 50), datetime(2026, 10, 20, 18, 0)),
    ("You've hit your session limit · resets 5am (Europe/Copenhagen)", datetime(2026, 10, 20, 23, 0), datetime(2026, 10, 21, 5, 0)),
    ("You've hit your session limit · resets 12am", datetime(2026, 10, 20, 23, 0), datetime(2026, 10, 21, 0, 0)),
    ("You've hit your session limit · resets 12:30pm", datetime(2026, 10, 20, 9, 0), datetime(2026, 10, 20, 12, 30)),
    ("You've hit your weekly limit · resets Oct 24, 9am (Europe/Copenhagen)", datetime(2026, 10, 20, 9, 0), datetime(2026, 10, 24, 9, 0)),
    ("You've hit your session limit · resets 5pm (UTC)", datetime(2026, 10, 20, 9, 0), datetime(2026, 10, 20, 19, 0)),  # 17 UTC = 19 here
])
def test_reads_when_the_limit_resets(message, now, expected):
    assert jobs.is_session_limit(message)
    assert jobs.reset_time(message, now.replace(tzinfo=CPH)).astimezone(CPH).replace(tzinfo=None) == expected


def test_other_errors_are_not_the_limit():
    assert not jobs.is_session_limit("Claude Code stopped (exit code 1).")
    assert jobs.reset_time("You've hit your session limit", datetime(2026, 10, 20, tzinfo=CPH)) is None


def test_a_job_pauses_at_the_limit_and_continues_from_that_stage(setup, monkeypatch):
    limit = {"on": True}
    monkeypatch.setitem(jobs.STAGES, "import", jobs.Stage("Import new files", lambda: "import", lambda db: 1))
    monkeypatch.setitem(jobs.STAGES, "split", jobs.Stage("Split new sheets", lambda: "limit" if limit["on"] else "split", lambda db: 1))
    monkeypatch.setitem(jobs.STAGES, "notes", jobs.Stage("Write notes", lambda: "notes", lambda db: 0))
    monkeypatch.setitem(jobs.STAGES, "check", jobs.Stage("Check notes", lambda: "check", lambda db: 0))
    with setup() as db:
        job = ClaudeJob(kind="process", steps=[])
        db.add(job)
        db.commit()
        job_id = job.id
    asyncio.run(jobs.run(job_id))

    client = TestClient(app)
    j = client.get(f"/api/jobs/{job_id}").json()
    assert j["status"] == "paused" and j["finished_at"] is None
    assert j["error"].startswith("Split new sheets: You've hit your session limit")
    assert j["summary"] == "### Import new files\nSplit Sheet 9 into 3 exercises."  # the first stage's report is kept
    assert "continues by itself at 05:12" in j["steps"][-1]["detail"]
    resume_at = datetime.fromisoformat(j["resume_at"])
    assert resume_at.astimezone(CPH).strftime("%H:%M") == "05:12"
    assert client.post("/api/jobs", json={"kind": "split_sheets"}).status_code == 201  # a paused job doesn't block others
    client.post(f"/api/jobs/{client.get('/api/jobs').json()[0]['id']}/stop")

    limit["on"] = False

    async def at(now):
        with setup() as db:
            resumed = jobs.resume_due(db, now)
        await asyncio.gather(*(t for t in asyncio.all_tasks() if t is not asyncio.current_task()))
        return resumed

    assert asyncio.run(at(resume_at.replace(minute=resume_at.minute - 1))) is None  # not yet
    assert asyncio.run(at(resume_at)).id == job_id
    j = client.get(f"/api/jobs/{job_id}").json()
    assert j["status"] == "done" and j["error"] is None and j["resume_at"] is None
    stages = [s["name"] for s in j["steps"] if s["kind"] == "stage"]
    assert stages == ["Import new files", "Split new sheets", "Split new sheets", "Write notes", "Check notes",
                      "Find videos for exercises", "Check exercise videos"]  # import isn't redone
    assert "Continued by itself" in " ".join(s["detail"] for s in j["steps"])
    assert j["summary"] == "### Import new files\nSplit Sheet 9 into 3 exercises.\n\n### Split new sheets\nSplit Sheet 9 into 3 exercises."


def test_continue_now_and_stop_a_paused_job(setup, monkeypatch):
    monkeypatch.setitem(jobs.STAGES, "split", stage("slow"))
    with setup() as db:
        job = ClaudeJob(kind="split_sheets", steps=[], status="paused", paused_stage="split", resume_at=datetime(2030, 1, 1))
        db.add(job)
        db.add(ClaudeJob(kind="split_sheets", steps=[], status="done"))
        db.commit()
        paused_id = job.id
    client = TestClient(app)
    assert client.post(f"/api/jobs/{paused_id + 1}/continue").status_code == 409  # not paused
    continued = client.post(f"/api/jobs/{paused_id}/continue").json()
    assert continued["status"] == "running" and continued["steps"][-1]["detail"] == "Continued by you."
    stopped = client.post(f"/api/jobs/{paused_id}/stop").json()
    assert stopped["status"] == "stopped" and stopped["resume_at"] is None

    with setup() as db:
        db.get(ClaudeJob, paused_id).status = "paused"
        db.commit()
    assert client.post(f"/api/jobs/{paused_id}/stop").json()["status"] == "stopped"
