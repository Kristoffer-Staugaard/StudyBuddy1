import json
import stat

import pytest
from fastapi.testclient import TestClient

from sqlalchemy.orm import sessionmaker

from studybuddy import claude_chat
from studybuddy.config import settings
from studybuddy.db import Base, get_session, make_engine
from studybuddy.main import app
from studybuddy.models import ClaudeChat

# A stand-in for `claude`: writes what it was given to a file, then answers like Claude Code's
# stream-json output (a tool call, then text).
FAKE = """#!/usr/bin/env python3
import json, os, sys
prompt = sys.stdin.read()
if "--resume" in sys.argv and sys.argv[sys.argv.index("--resume") + 1] == "gone":
    print("No conversation found with session ID: gone", file=sys.stderr); sys.exit(1)
open(os.environ["FAKE_LOG"], "w").write(json.dumps({"argv": sys.argv[1:], "prompt": prompt, "cwd": os.getcwd(),
    "env": sorted(k for k in os.environ if k.startswith(("ANTHROPIC_", "CLAUDE")) and k != "CLAUDE_CONFIG_DIR")}))
if prompt == "fail":
    print("not logged in", file=sys.stderr); sys.exit(1)
def out(x): print(json.dumps(x), flush=True)
out({"type": "system", "subtype": "init", "session_id": "s-1", "model": "claude-opus-5-5", "mcp_servers": [{"name": "studybuddy", "status": "connected"}]})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "text"}}})
out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Let me look."}}})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "tool_use", "name": "mcp__studybuddy__get_sheet"}}})
out({"type": "assistant", "message": {"content": []}})
out({"type": "stream_event", "event": {"type": "content_block_start", "content_block": {"type": "text"}}})
out({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hint: $x$"}}})
out({"type": "result", "subtype": "success", "is_error": False, "session_id": "s-1", "result": "..."})
"""


@pytest.fixture
def db(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with sessionmaker(engine, expire_on_commit=False)() as session:
        app.dependency_overrides[get_session] = lambda: session
        yield session
    app.dependency_overrides.clear()


@pytest.fixture
def fake(tmp_path, monkeypatch, db):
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


def test_chat_streams_claude_codes_answer_and_saves_it(fake, db):
    client = TestClient(app)
    r = client.post("/api/claude/chat", json={"message": "help", "context": "DS820 sheet 3", "key": "exercise:20", "label": "Help with 1"})
    assert r.headers["content-type"].startswith("text/event-stream")
    assert events(r) == [
        {"type": "chat", "id": 1},
        {"type": "model", "model": "Opus 5.5"},
        {"type": "text", "text": "Let me look."},
        {"type": "tool", "name": "get_sheet"},
        {"type": "text", "text": "\n\n"},
        {"type": "text", "text": "Hint: $x$"},
        {"type": "done"},
    ]
    got = json.loads(fake.read_text())
    assert got["prompt"] == "help"
    assert got["env"] == []  # no API key, no "inside Claude Code" markers
    argv = got["argv"]
    assert "--resume" not in argv  # a new chat
    assert argv[argv.index("--tools") + 1] == ""
    assert argv[argv.index("--allowedTools") + 1] == "mcp__studybuddy"
    assert "DS820 sheet 3" in argv[argv.index("--append-system-prompt") + 1]
    assert json.loads(argv[argv.index("--mcp-config") + 1])["mcpServers"]["studybuddy"]["args"] == ["-m", "studybuddy.mcp_server"]
    assert got["cwd"].endswith("/data/claude")

    chat = client.get("/api/claude/chats/1").json()
    assert (chat["key"], chat["title"], chat["context_label"]) == ("exercise:20", "Help with 1", "DS820 sheet 3")
    assert chat["items"] == [
        {"role": "user", "text": "help", "label": "Help with 1", "moved_to": None, "tools": [], "images": [], "model": None, "error": None},
        {"role": "assistant", "text": "Let me look.\n\nHint: $x$", "label": None, "moved_to": None, "tools": ["get_sheet"], "images": [], "model": "Opus 5.5", "error": None},
    ]
    assert db.get(ClaudeChat, 1).session_id == "s-1"

    # The next message continues the same chat and Claude Code session.
    events(client.post("/api/claude/chat", json={"message": "more", "chat_id": 1}))
    argv = json.loads(fake.read_text())["argv"]
    assert argv[argv.index("--resume") + 1] == "s-1"
    assert [c["messages"] for c in client.get("/api/claude/chats?key=exercise:20").json()] == [4]
    assert client.get("/api/claude/chats?key=topic:1").json() == []

    assert client.delete("/api/claude/chats/1").status_code == 204
    assert client.get("/api/claude/chats").json() == []


def test_an_expired_session_starts_over_with_the_saved_messages(fake, db):
    client = TestClient(app)
    events(client.post("/api/claude/chat", json={"message": "first"}))
    db.get(ClaudeChat, 1).session_id = "gone"  # Claude Code cleaned it up
    db.commit()
    assert events(client.post("/api/claude/chat", json={"message": "second", "chat_id": 1}))[-1] == {"type": "done"}
    got = json.loads(fake.read_text())
    assert "--resume" not in got["argv"]
    assert "Me: first" in got["prompt"] and "You: Let me look." in got["prompt"] and got["prompt"].endswith("Now: second")
    assert db.get(ClaudeChat, 1).session_id == "s-1"


def test_moving_on_to_another_exercise_in_the_same_chat_tells_claude(fake, db):
    client = TestClient(app)
    events(client.post("/api/claude/chat", json={"message": "hint?", "context": "DS820 sheet 3, exercise 1 · exercise id 20"}))
    # Same place, or a page without a context of its own: nothing to say.
    assert {"type": "moved", "place": "DS820 sheet 3, exercise 1"} not in events(client.post("/api/claude/chat", json={"message": "and?", "chat_id": 1, "context": "DS820 sheet 3, exercise 1 · exercise id 20"}))
    events(client.post("/api/claude/chat", json={"message": "so?", "chat_id": 1}))
    assert json.loads(fake.read_text())["prompt"] == "so?"

    got = events(client.post("/api/claude/chat", json={"message": "hint?", "chat_id": 1, "context": "DS820 sheet 3, exercise 2 · exercise id 21"}))
    assert got[:2] == [{"type": "chat", "id": 1}, {"type": "moved", "place": "DS820 sheet 3, exercise 2"}]
    assert json.loads(fake.read_text())["prompt"] == "(I've moved on. Now looking at: DS820 sheet 3, exercise 2 · exercise id 21)\n\nhint?"
    events(client.post("/api/claude/chat", json={"message": "thanks", "chat_id": 1, "context": "DS820 sheet 3, exercise 2 · exercise id 21"}))
    assert json.loads(fake.read_text())["prompt"] == "thanks"  # told once

    items = client.get("/api/claude/chats/1").json()["items"]
    assert [m["moved_to"] for m in items if m["role"] == "user"] == [None, None, None, "DS820 sheet 3, exercise 2", None]
    assert client.get("/api/claude/chats/1").json()["context_label"] == "DS820 sheet 3, exercise 1 · exercise id 20"  # where it started

    # Claude Code's copy gone: the replay keeps the note where it was.
    db.get(ClaudeChat, 1).session_id = "gone"
    db.commit()
    events(client.post("/api/claude/chat", json={"message": "last", "chat_id": 1, "context": "DS820 sheet 3, exercise 2 · exercise id 21"}))
    assert "Me: (I've moved on. Now looking at: DS820 sheet 3, exercise 2 · exercise id 21)\n\nhint?" in json.loads(fake.read_text())["prompt"]


def test_chat_reports_claude_codes_error(fake, db):
    assert events(TestClient(app).post("/api/claude/chat", json={"message": "fail"}))[1:] == [{"type": "error", "message": "not logged in"}]
    assert TestClient(app).get("/api/claude/chats/1").json()["items"][1]["error"] == "not logged in"


def test_the_chosen_model_and_effort_go_to_claude_code_and_show(fake, db):
    client = TestClient(app)
    assert client.get("/api/claude/settings").json() == {"chat": {"model": None, "effort": None}, "jobs": {"model": None, "effort": None}}
    events(client.post("/api/claude/chat", json={"message": "hi"}))
    assert "--model" not in json.loads(fake.read_text())["argv"]  # default: Claude Code decides

    client.put("/api/claude/settings", json={"chat": {"model": "sonnet", "effort": "high"}, "jobs": {"model": "opus", "effort": "max"}})
    out = events(client.post("/api/claude/chat", json={"message": "hi"}))
    argv = json.loads(fake.read_text())["argv"]
    assert argv[argv.index("--model") + 1] == "sonnet" and argv[argv.index("--effort") + 1] == "high"
    assert {"type": "model", "model": "Opus 5.5 · high effort"} in out  # what Claude Code reported, with the effort asked for
    assert client.put("/api/claude/settings", json={"chat": {"model": "gpt-5"}}).status_code == 422


def test_missing_claude(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "claude_bin", str(tmp_path / "nope"))
    client = TestClient(app)
    assert client.get("/api/claude/status").json() == {"installed": False, "version": None}
    assert events(client.post("/api/claude/chat", json={"message": "hi"}))[0]["type"] == "error"


def test_tools_that_fail_to_start_are_reported():
    out = claude_chat.translate({"type": "system", "subtype": "init", "session_id": "s", "mcp_servers": [{"name": "studybuddy", "status": "failed"}]}, {})
    assert any("didn't start (failed)" in e for e in out)


def test_a_photo_goes_to_claude_with_the_message_and_goes_when_the_chat_does(fake, db, tmp_path):
    import io

    from PIL import Image

    client = TestClient(app)
    png = io.BytesIO()
    Image.new("RGB", (40, 20), "white").save(png, "PNG")
    up = client.post("/api/claude/photos", files={"file": ("work.png", png.getvalue(), "image/png")})
    assert up.status_code == 201
    photo = up.json()["id"]
    assert client.get(f"/api/claude/photos/{photo}").headers["content-type"] == "image/jpeg"

    events(client.post("/api/claude/chat", json={"message": "is this right?", "images": [photo]}))
    got = json.loads(fake.read_text())
    assert got["argv"][got["argv"].index("--input-format") + 1] == "stream-json"
    content = json.loads(got["prompt"])["message"]["content"]
    assert [c["type"] for c in content] == ["image", "text"]
    assert content[0]["source"]["media_type"] == "image/jpeg" and content[1]["text"] == "is this right?"
    assert client.get("/api/claude/chats/1").json()["items"][0]["images"] == [photo]

    client.delete("/api/claude/chats/1")
    assert client.get(f"/api/claude/photos/{photo}").status_code == 404


def test_photos_are_checked():
    client = TestClient(app)
    assert client.post("/api/claude/photos", files={"file": ("x.txt", b"not an image", "text/plain")}).status_code == 400
    assert client.get("/api/claude/photos/../../etc").status_code == 404
    assert client.post("/api/claude/chat", json={"message": "x", "images": ["nope"]}).status_code == 422
