import json
import stat

import pytest
from fastapi.testclient import TestClient

from studybuddy import claude_chat
from studybuddy.config import settings
from studybuddy.main import app

# A stand-in for `claude`: writes what it was given to a file, then answers like Claude Code's
# stream-json output (a tool call, then text).
FAKE = """#!/usr/bin/env python3
import json, os, sys
prompt = sys.stdin.read()
open(os.environ["FAKE_LOG"], "w").write(json.dumps({"argv": sys.argv[1:], "prompt": prompt, "cwd": os.getcwd(),
    "env": sorted(k for k in os.environ if k.startswith(("ANTHROPIC_", "CLAUDE")) and k != "CLAUDE_CONFIG_DIR")}))
if prompt == "fail":
    print("not logged in", file=sys.stderr); sys.exit(1)
def out(x): print(json.dumps(x), flush=True)
out({"type": "system", "subtype": "init", "session_id": "s-1", "mcp_servers": [{"name": "studybuddy", "status": "connected"}]})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "text"}}})
out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Let me look."}}})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": "mcp__studybuddy__get_sheet"}}})
out({"type": "assistant", "message": {"content": []}})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "text"}}})
out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hint: $x$"}}})
out({"type": "result", "subtype": "success", "is_error": False, "session_id": "s-1", "result": "..."})
"""


@pytest.fixture
def fake(tmp_path, monkeypatch):
    path = tmp_path / "claude"
    path.write_text(FAKE)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    log = tmp_path / "log.json"
    monkeypatch.setattr(settings, "claude_bin", str(path))
    monkeypatch.setattr(settings, "data_dir", tmp_path / "data")
    monkeypatch.setenv("FAKE_LOG", str(log))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-should-not-reach-claude")
    monkeypatch.setenv("CLAUDECODE", "1")
    return log


def events(r) -> list[dict]:
    return [json.loads(line.removeprefix("data: ")) for line in r.text.split("\n\n") if line.startswith("data: ")]


def test_chat_streams_claude_codes_answer(fake):
    r = TestClient(app).post("/api/claude/chat", json={"message": "help", "session_id": "s-0", "context": "DS820 sheet 3"})
    assert r.headers["content-type"].startswith("text/event-stream")
    assert events(r) == [
        {"type": "session", "id": "s-1"},
        {"type": "text", "text": "Let me look."},
        {"type": "tool", "name": "get_sheet"},
        {"type": "text", "text": "\n\n"},
        {"type": "text", "text": "Hint: $x$"},
        {"type": "done", "session_id": "s-1"},
    ]
    got = json.loads(fake.read_text())
    assert got["prompt"] == "help"
    assert got["env"] == []  # no API key, no "inside Claude Code" markers
    argv = got["argv"]
    assert argv[argv.index("--resume") + 1] == "s-0"
    assert argv[argv.index("--tools") + 1] == ""
    assert argv[argv.index("--allowedTools") + 1] == "mcp__studybuddy"
    assert "DS820 sheet 3" in argv[argv.index("--append-system-prompt") + 1]
    assert json.loads(argv[argv.index("--mcp-config") + 1])["mcpServers"]["studybuddy"]["args"] == ["-m", "studybuddy.mcp_server"]
    assert got["cwd"].endswith("/data/claude")


def test_chat_reports_claude_codes_error(fake):
    assert events(TestClient(app).post("/api/claude/chat", json={"message": "fail"})) == [{"type": "error", "message": "not logged in"}]


def test_missing_claude(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "claude_bin", str(tmp_path / "nope"))
    client = TestClient(app)
    assert client.get("/api/claude/status").json() == {"installed": False, "version": None}
    assert events(client.post("/api/claude/chat", json={"message": "hi"}))[0]["type"] == "error"


def test_tools_that_fail_to_start_are_reported():
    out = claude_chat.translate({"type": "system", "subtype": "init", "session_id": "s", "mcp_servers": [{"name": "studybuddy", "status": "failed"}]}, {})
    assert "didn't start (failed)" in out[1]
