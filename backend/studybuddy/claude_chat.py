"""Claude inside the app: the backend runs Claude Code (the `claude` command) without a window, with
StudyBuddy's MCP server attached, and streams its answer to the app's Claude panel.

Claude Code signs in with your Claude plan (Pro), so this costs nothing extra: it counts towards the
same usage limits as Claude Desktop. It gets only StudyBuddy's tools (no files, no shell, no web),
and the tutor rules come with them (the MCP server's instructions), hints-only and no-AI included.

Each message is one `claude -p` run; `--resume` with the session id from the first answer continues
the same chat. Chats are saved (claude_chat, claude_message) so the panel can reopen them; if Claude
Code has cleaned up an old session, the saved messages start a new one.
"""

import asyncio
import json
import os
import shutil
import sys
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.config import REPO_ROOT, settings
from studybuddy.db import get_session
from studybuddy.models import ClaudeChat, ClaudeMessage

router = APIRouter()

# Where `claude` usually ends up; the web app's PATH (started from a Dock app) often lacks them.
CANDIDATES = [
    Path.home() / ".local" / "bin" / "claude",  # the native installer
    Path.home() / ".claude" / "local" / "claude",
    Path("/opt/homebrew/bin/claude"),
    Path("/usr/local/bin/claude"),
]

PANEL_PROMPT = """\
You are the tutor in StudyBuddy's Claude panel, a chat beside the app the user is studying in. \
Keep answers short and easy to scan; the panel is narrow. Write maths in LaTeX between $…$ or $$…$$. \
Links from the StudyBuddy tools open in the app: include them where they help.\
"""


def claude_path() -> str | None:
    if settings.claude_bin:
        return settings.claude_bin if Path(settings.claude_bin).exists() else None
    found = shutil.which("claude")
    if found:
        return found
    return next((str(p) for p in CANDIDATES if p.exists()), None)


def _env() -> dict[str, str]:
    """This process's environment, minus anything that would make Claude Code bill an API key or
    think it runs inside another Claude Code session (true when Claude started the dev server)."""
    return {
        k: v
        for k, v in os.environ.items()
        if not (k.startswith(("ANTHROPIC_", "CLAUDE")) and k != "CLAUDE_CONFIG_DIR")
    }


def _mcp_config() -> str:
    server = {"command": sys.executable, "args": ["-m", "studybuddy.mcp_server"], "cwd": str(REPO_ROOT / "backend")}
    return json.dumps({"mcpServers": {"studybuddy": server}})


def command(binary: str, session_id: str | None, context: str) -> list[str]:
    cmd = [
        binary, "-p",
        "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--mcp-config", _mcp_config(), "--strict-mcp-config",
        "--tools", "",  # none of Claude Code's own tools (files, shell, web)
        "--allowedTools", "mcp__studybuddy",  # every StudyBuddy tool, without asking
        "--append-system-prompt", PANEL_PROMPT + (f"\n\nThe user is looking at: {context}" if context else ""),
    ]
    if session_id:
        cmd += ["--resume", session_id]
    return cmd


class ChatIn(BaseModel):
    message: str
    chat_id: int | None = None  # continue this saved chat; none: start a new one
    context: str = ""  # what's on screen, e.g. "DS820 Exercise sheet 3, exercise 1.5.9ab · sheet id 16"
    key: str = ""  # where a new chat belongs, e.g. "exercise:20"
    label: str | None = None  # a prompt's short name, shown instead of its text


class ClaudeStatus(BaseModel):
    installed: bool
    version: str | None


class ChatSummary(BaseModel):
    id: int
    key: str
    title: str
    context_label: str
    updated_at: datetime
    messages: int

    @field_validator("updated_at")
    @classmethod
    def _assume_utc(cls, v: datetime) -> datetime:
        return v if v.tzinfo else v.replace(tzinfo=UTC)  # SQLite drops the timezone; it's stored in UTC


class MessageOut(BaseModel):
    role: Literal["user", "assistant"]
    text: str
    label: str | None
    tools: list[str]
    error: str | None


class ChatDetail(ChatSummary):
    items: list[MessageOut]


def _event(**data) -> str:
    return f"data: {json.dumps(data)}\n\n"


def translate(line: dict, state: dict) -> list[str]:
    """One line of Claude Code's stream-json output → the panel's events. Also collects the answer
    in `state` (text, tools, session, error) for saving."""
    kind = line.get("type")
    if kind == "system" and line.get("subtype") == "init":
        state["session"] = line.get("session_id")
        out = []
        servers = {s.get("name"): s.get("status") for s in line.get("mcp_servers", [])}
        if servers.get("studybuddy") != "connected":
            out.append(_event(type="warning", message=f"StudyBuddy's tools didn't start ({servers.get('studybuddy', 'missing')})."))
        return out
    if kind == "stream_event":
        ev = line.get("event", {})
        if ev.get("type") == "content_block_start":
            block = ev.get("content_block", {})
            if block.get("type") == "tool_use":
                name = block.get("name", "").removeprefix("mcp__studybuddy__")
                state.setdefault("tools", []).append(name)
                return [_event(type="tool", name=name)]
            if block.get("type") == "text" and state.get("text"):
                state["text"] += "\n\n"
                return [_event(type="text", text="\n\n")]  # a new paragraph after a tool call
        if ev.get("type") == "content_block_delta" and ev.get("delta", {}).get("type") == "text_delta":
            state["text"] = state.get("text", "") + ev["delta"]["text"]
            return [_event(type="text", text=ev["delta"]["text"])]
        return []
    if kind == "result":
        state["done"] = True
        if line.get("is_error"):
            state["error"] = str(line.get("result") or line.get("subtype") or "Claude stopped.")
            return [_event(type="error", message=state["error"])]
        return []
    return []


async def _claude(binary: str, message: str, session_id: str | None, context: str, state: dict) -> AsyncIterator[str]:
    """Run one `claude -p` and yield the panel's events."""
    workdir = settings.data_dir / "claude"  # an empty folder: no project files or notes for Claude to pick up
    workdir.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        *command(binary, session_id, context),
        cwd=workdir, env=_env(),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024,  # tool results with page images make long lines
    )
    assert proc.stdin and proc.stdout and proc.stderr
    proc.stdin.write(message.encode())
    await proc.stdin.drain()
    proc.stdin.close()
    try:
        async for raw in proc.stdout:
            try:
                line = json.loads(raw)
            except json.JSONDecodeError:
                continue
            for event in translate(line, state):
                yield event
        await proc.wait()
        if not state.get("done"):
            err = (await proc.stderr.read()).decode(errors="replace").strip()
            if session_id and "No conversation found" in err and not state.get("text"):
                state["resume_failed"] = True  # Claude Code cleaned up the old session: the caller starts over
                return
            state["error"] = err[-800:] or f"Claude Code stopped (exit code {proc.returncode})."
            yield _event(type="error", message=state["error"])
    finally:
        if proc.returncode is None:  # the panel closed the connection: stop Claude too
            proc.kill()
            await proc.wait()


def _transcript(chat: ClaudeChat) -> str:
    """The saved chat as text, for a fresh session when Claude Code's own copy is gone."""
    lines = [f"{'Me' if m.role == 'user' else 'You'}: {m.text}" for m in chat.messages[:-1] if m.text]
    return "Our chat so far (your earlier session has expired):\n\n" + "\n\n".join(lines) + "\n\nNow: "


async def run_chat(body: ChatIn, db: Session) -> AsyncIterator[str]:
    binary = claude_path()
    if binary is None:
        yield _event(type="error", message="Claude Code isn't installed: the `claude` command wasn't found.")
        return
    chat = db.get(ClaudeChat, body.chat_id) if body.chat_id else None
    if chat is None:
        title = (body.label or " ".join(body.message.split()))[:80]
        chat = ClaudeChat(key=body.key[:64], title=title, context_label=body.context[:300])
        db.add(chat)
    chat.messages.append(ClaudeMessage(role="user", text=body.message, label=body.label))
    chat.updated_at = datetime.now(UTC)
    db.commit()
    yield _event(type="chat", id=chat.id)

    state: dict = {}
    try:
        async for event in _claude(binary, body.message, chat.session_id, body.context, state):
            yield event
        if state.get("resume_failed"):
            state = {}
            async for event in _claude(binary, _transcript(chat) + body.message, None, body.context, state):
                yield event
        if state.get("done") and not state.get("error"):
            yield _event(type="done")
    finally:
        # Saved however it ended, a stopped answer too (what had arrived by then).
        if state.get("session"):
            chat.session_id = state["session"]
        error = state.get("error") or (None if state.get("done") else "Stopped.")
        chat.messages.append(ClaudeMessage(role="assistant", text=state.get("text", ""), tools=state.get("tools", []), error=error))
        chat.updated_at = datetime.now(UTC)
        db.commit()


@router.post("/claude/chat")
async def chat(body: ChatIn, db: Session = Depends(get_session)):
    """Server-sent events: chat (its id), text (pieces of the answer), tool (Claude is using one),
    warning, then done or error. The chat and its messages are saved as they go."""
    return StreamingResponse(run_chat(body, db), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


def _summary(c: ClaudeChat) -> dict:
    return dict(id=c.id, key=c.key, title=c.title, context_label=c.context_label, updated_at=c.updated_at, messages=len(c.messages))


@router.get("/claude/chats", response_model=list[ChatSummary])
def list_chats(key: str | None = None, limit: int = 30, db: Session = Depends(get_session)):
    """Saved chats, latest first; with key, only those started there."""
    q = select(ClaudeChat).order_by(ClaudeChat.updated_at.desc()).limit(limit)
    if key is not None:
        q = q.where(ClaudeChat.key == key)
    return [_summary(c) for c in db.scalars(q)]


@router.get("/claude/chats/{chat_id}", response_model=ChatDetail)
def get_chat(chat_id: int, db: Session = Depends(get_session)):
    c = db.get(ClaudeChat, chat_id)
    if c is None:
        raise HTTPException(404, "No such chat")
    items = [MessageOut(role=m.role, text=m.text, label=m.label, tools=m.tools, error=m.error) for m in c.messages]
    return ChatDetail(**_summary(c), items=items)


@router.delete("/claude/chats/{chat_id}", status_code=204)
def delete_chat(chat_id: int, db: Session = Depends(get_session)):
    c = db.get(ClaudeChat, chat_id)
    if c is not None:
        db.delete(c)
        db.commit()


@router.get("/claude/status", response_model=ClaudeStatus)
async def status():
    binary = claude_path()
    if binary is None:
        return ClaudeStatus(installed=False, version=None)
    proc = await asyncio.create_subprocess_exec(binary, "--version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=_env())
    out, _ = await proc.communicate()
    return ClaudeStatus(installed=True, version=out.decode().strip() or None)
