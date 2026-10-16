import asyncio
import json
import stat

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
