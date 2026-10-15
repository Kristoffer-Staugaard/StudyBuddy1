"""Claude inside the app: the backend runs Claude Code (the `claude` command) without a window, with
StudyBuddy's MCP server attached, and streams its answer to the app's Claude panel.

Claude Code signs in with your Claude plan (Pro), so this costs nothing extra: it counts towards the
same usage limits as Claude Desktop. It gets only StudyBuddy's tools (no files, no shell, no web),
and the tutor rules come with them (the MCP server's instructions), hints-only and no-AI included.

Each message is one `claude -p` run; `--resume` with the session id from the first answer continues
the same chat.
"""

import asyncio
import json
import os
import shutil
import sys
from collections.abc import AsyncIterator
from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from studybuddy.config import REPO_ROOT, settings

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
    session_id: str | None = None  # from an earlier answer: continue that chat
    context: str = ""  # what's on screen, e.g. "DS820 Exercise sheet 3, exercise 1.5.9ab (sheet id 16)"


class ClaudeStatus(BaseModel):
    installed: bool
    version: str | None


def _event(**data) -> str:
    return f"data: {json.dumps(data)}\n\n"


def translate(line: dict, state: dict) -> list[str]:
    """One line of Claude Code's stream-json output → the panel's events."""
    kind = line.get("type")
    if kind == "system" and line.get("subtype") == "init":
        out = [_event(type="session", id=line.get("session_id"))]
        servers = {s.get("name"): s.get("status") for s in line.get("mcp_servers", [])}
        if servers.get("studybuddy") != "connected":
            out.append(_event(type="warning", message=f"StudyBuddy's tools didn't start ({servers.get('studybuddy', 'missing')})."))
        return out
    if kind == "stream_event":
        ev = line.get("event", {})
        if ev.get("type") == "content_block_start":
            block = ev.get("content_block", {})
            if block.get("type") == "tool_use":
                return [_event(type="tool", name=block.get("name", "").removeprefix("mcp__studybuddy__"))]
            if block.get("type") == "text" and state.get("wrote"):
                return [_event(type="text", text="\n\n")]  # a new paragraph after a tool call
        if ev.get("type") == "content_block_delta" and ev.get("delta", {}).get("type") == "text_delta":
            state["wrote"] = True
            return [_event(type="text", text=ev["delta"]["text"])]
        return []
    if kind == "result":
        state["done"] = True
        if line.get("is_error"):
            return [_event(type="error", message=str(line.get("result") or line.get("subtype") or "Claude stopped."))]
        return [_event(type="done", session_id=line.get("session_id"))]
    return []


async def run_chat(body: ChatIn) -> AsyncIterator[str]:
    binary = claude_path()
    if binary is None:
        yield _event(type="error", message="Claude Code isn't installed: the `claude` command wasn't found.")
        return
    workdir = settings.data_dir / "claude"  # an empty folder: no project files or notes for Claude to pick up
    workdir.mkdir(parents=True, exist_ok=True)
    proc = await asyncio.create_subprocess_exec(
        *command(binary, body.session_id, body.context),
        cwd=workdir, env=_env(),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        limit=16 * 1024 * 1024,  # tool results with page images make long lines
    )
    assert proc.stdin and proc.stdout and proc.stderr
    proc.stdin.write(body.message.encode())
    await proc.stdin.drain()
    proc.stdin.close()
    state: dict = {}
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
            yield _event(type="error", message=err[-800:] or f"Claude Code stopped (exit code {proc.returncode}).")
    finally:
        if proc.returncode is None:  # the panel closed the connection: stop Claude too
            proc.kill()
            await proc.wait()


@router.post("/claude/chat")
async def chat(body: ChatIn):
    """Server-sent events: session, text (pieces of the answer), tool (Claude is using one),
    warning, then done or error."""
    return StreamingResponse(run_chat(body), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("/claude/status", response_model=ClaudeStatus)
async def status():
    binary = claude_path()
    if binary is None:
        return ClaudeStatus(installed=False, version=None)
    proc = await asyncio.create_subprocess_exec(binary, "--version", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL, env=_env())
    out, _ = await proc.communicate()
    return ClaudeStatus(installed=True, version=out.decode().strip() or None)
