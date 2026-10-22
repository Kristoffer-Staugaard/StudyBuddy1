"""Claude inside the app: the backend runs Claude Code (the `claude` command) without a window, with
StudyBuddy's MCP server attached, and streams its answer to the app's Claude panel.

Claude Code signs in with your Claude plan (Pro), so this costs nothing extra: it counts towards the
same usage limits as Claude Desktop. It gets only StudyBuddy's tools (no files, no shell, no web),
and the tutor rules come with them (the MCP server's instructions), hints-only and no-AI included.

Each message is one `claude -p` run; `--resume` with the session id from the first answer continues
the same chat. Chats are saved (claude_chat, claude_message) so the panel can reopen them; if Claude
Code has cleaned up an old session, the saved messages start a new one.

Photos (handwritten work, a screenshot) can go with a message: uploaded first (normalised to JPEG
like answer photos, kept in data/chat-photos/ and in the backups), then sent to Claude Code as
images (--input-format stream-json).
"""

import asyncio
import base64
import json
import os
import re
import shutil
import sys
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Literal

from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy import claude_settings
from studybuddy.config import REPO_ROOT, settings
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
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


PHOTO_ID = r"^[0-9a-f]{32}$"
MAX_PHOTOS = 4


def photos_dir() -> Path:
    return settings.data_dir / "chat-photos"


def photo_path(photo_id: str) -> Path:
    if not re.fullmatch(PHOTO_ID, photo_id):
        raise HTTPException(404, "No such photo")
    return photos_dir() / f"{photo_id}.jpg"


def collect_orphan_photos(db: Session) -> int:
    """Run at startup: remove chat photos no message refers to (uploaded but never sent, or their
    chat was deleted), once they're a day old."""
    folder = photos_dir()
    if not folder.is_dir():
        return 0
    used = {i for images in db.scalars(select(ClaudeMessage.images)) for i in images or []}
    cutoff = datetime.now().timestamp() - 24 * 3600
    removed = 0
    for f in folder.glob("*.jpg"):
        if f.stem not in used and f.stat().st_mtime < cutoff:
            f.unlink(missing_ok=True)
            removed += 1
    return removed


def command(binary: str, session_id: str | None, context: str, with_photos: bool = False) -> list[str]:
    cmd = [
        binary, "-p",
        "--output-format", "stream-json", "--verbose", "--include-partial-messages",
        "--mcp-config", _mcp_config(), "--strict-mcp-config",
        "--tools", "",  # none of Claude Code's own tools (files, shell, web)
        "--allowedTools", "mcp__studybuddy",  # every StudyBuddy tool, without asking
        "--append-system-prompt", PANEL_PROMPT + (f"\n\nThe user is looking at: {context}" if context else ""),
        *claude_settings.flags(claude_settings.load().chat),  # the model and effort chosen for the chat
    ]
    if with_photos:
        cmd += ["--input-format", "stream-json"]  # the message as JSON, so photos can go with it
    if session_id:
        cmd += ["--resume", session_id]
    return cmd


def stdin_message(text: str, photo_ids: list[str]) -> bytes:
    """What Claude Code reads: plain text, or (with photos) one stream-json user message."""
    if not photo_ids:
        return text.encode()
    content: list[dict] = [
        {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": base64.b64encode(photo_path(i).read_bytes()).decode()}}
        for i in photo_ids
    ]
    content.append({"type": "text", "text": text or "(see the photo)"})
    return (json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n").encode()


class ChatIn(BaseModel):
    message: str
    images: list[Annotated[str, Field(pattern=PHOTO_ID)]] = Field(default=[], max_length=MAX_PHOTOS)  # uploaded photos' ids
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
    moved_to: str | None  # sent from somewhere new: where (its label, without the ids)
    tools: list[str]
    images: list[str]
    model: str | None
    error: str | None


class PhotoOut(BaseModel):
    id: str
    width: int
    height: int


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
        state["model"] = claude_settings.label(line.get("model"), claude_settings.load().chat.effort)
        out = [_event(type="model", model=state["model"])]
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


async def _claude(binary: str, message: str, session_id: str | None, context: str, state: dict, photos: list[str] | None = None) -> AsyncIterator[str]:
    """Run one `claude -p` and yield the panel's events."""
    workdir = settings.data_dir / "claude"  # an empty folder: no project files or notes for Claude to pick up
    workdir.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        *command(binary, session_id, context, with_photos=bool(photos)),
        cwd=workdir, env=_env(),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024,  # tool results with page images make long lines
    )
    assert proc.stdin and proc.stdout and proc.stderr
    proc.stdin.write(stdin_message(message, photos or []))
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


def place(context: str) -> str:
    """A context's label for people: "DS820 Exercise sheet 3, exercise 1.5.9ab · sheet id 16" → the part before the ids."""
    return context.split(" · ")[0]


def moved_note(context: str) -> str:
    """Put before a message sent from somewhere new in the chat. The system prompt says where the user is
    too, but a long conversation about the last exercise outweighs that one changed line."""
    return f"(I've moved on. Now looking at: {context})\n\n"


def _transcript(chat: ClaudeChat) -> str:
    """The saved chat as text, for a fresh session when Claude Code's own copy is gone."""
    lines = [
        f"{'Me' if m.role == 'user' else 'You'}: {moved_note(m.moved_to) if m.moved_to else ''}{m.text}{' [with a photo]' if m.images else ''}"
        for m in chat.messages[:-1]
        if m.text or m.images
    ]
    return "Our chat so far (your earlier session has expired):\n\n" + "\n\n".join(lines) + "\n\nNow: "


async def run_chat(body: ChatIn, db: Session) -> AsyncIterator[str]:
    binary = claude_path()
    if binary is None:
        yield _event(type="error", message="Claude Code isn't installed: the `claude` command wasn't found.")
        return
    chat = db.get(ClaudeChat, body.chat_id) if body.chat_id else None
    if chat is None:
        title = (body.label or " ".join(body.message.split()) or "Photo")[:80]
        chat = ClaudeChat(key=body.key[:64], title=title, context_label=body.context[:300])
        db.add(chat)
    context = body.context[:300]
    # Somewhere else than the chat's last message (a page with no context of its own doesn't count).
    moved = bool(chat.messages) and bool(context) and context != (chat.last_context or chat.context_label)
    if context:
        chat.last_context = context
    photos = [i for i in body.images if photo_path(i).exists()]
    chat.messages.append(ClaudeMessage(role="user", text=body.message, label=body.label, images=photos, moved_to=context if moved else None))
    chat.updated_at = datetime.now(UTC)
    db.commit()
    yield _event(type="chat", id=chat.id)
    if moved:
        yield _event(type="moved", place=place(context))
    message = (moved_note(context) if moved else "") + body.message

    state: dict = {}
    try:
        async for event in _claude(binary, message, chat.session_id, body.context, state, photos):
            yield event
        if state.get("resume_failed"):
            state = {}
            async for event in _claude(binary, _transcript(chat) + message, None, body.context, state, photos):
                yield event
        if state.get("done") and not state.get("error"):
            yield _event(type="done")
    finally:
        # Saved however it ended, a stopped answer too (what had arrived by then).
        if state.get("session"):
            chat.session_id = state["session"]
        error = state.get("error") or (None if state.get("done") else "Stopped.")
        chat.messages.append(ClaudeMessage(role="assistant", text=state.get("text", ""), tools=state.get("tools", []), model=state.get("model"), error=error))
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
    items = [MessageOut(role=m.role, text=m.text, label=m.label, moved_to=place(m.moved_to) if m.moved_to else None, tools=m.tools, images=m.images or [], model=m.model, error=m.error) for m in c.messages]
    return ChatDetail(**_summary(c), items=items)


@router.delete("/claude/chats/{chat_id}", status_code=204)
def delete_chat(chat_id: int, db: Session = Depends(get_session)):
    c = db.get(ClaudeChat, chat_id)
    if c is not None:
        photos = [i for m in c.messages for i in m.images or []]
        db.delete(c)
        db.commit()
        for i in photos:
            photo_path(i).unlink(missing_ok=True)


@router.post("/claude/photos", response_model=PhotoOut, status_code=201)
def add_photo(file: Annotated[UploadFile, File()]):
    """A photo to send with the next message (any common format, iPhone HEIC too; stored as JPEG)."""
    try:
        jpeg, width, height = normalize_photo(file.file)
    except NotAnImage as e:
        raise HTTPException(400, str(e))
    photo_id = uuid.uuid4().hex
    photos_dir().mkdir(parents=True, exist_ok=True)
    photo_path(photo_id).write_bytes(jpeg)
    return PhotoOut(id=photo_id, width=width, height=height)


@router.get("/claude/photos/{photo_id}")
def get_photo(photo_id: str):
    path = photo_path(photo_id)
    if not path.exists():
        raise HTTPException(404, "No such photo")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/claude/status", response_model=ClaudeStatus)
async def status():
    binary = claude_path()
    if binary is None:
        return ClaudeStatus(installed=False, version=None)
    proc = await asyncio.create_subprocess_exec(binary, "--version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=_env())
    out, _ = await proc.communicate()
    return ClaudeStatus(installed=True, version=out.decode().strip() or None)
