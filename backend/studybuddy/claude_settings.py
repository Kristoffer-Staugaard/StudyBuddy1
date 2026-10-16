"""Which Claude model, and how much effort, the app's Claude uses: one setting for the chat panel,
one for background jobs (checking notes deserves the most care; a quick chat answer, less).

Kept in data/claude-settings.json, so it holds for every window and for jobs that run while the app
is closed. "Default" (None) leaves the choice to Claude Code, as before there was a setting.
"""

import json
import re
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

from studybuddy.config import settings

router = APIRouter()

Model = Literal["opus", "sonnet", "haiku", "fable"]  # Claude Code's aliases: the latest of each
Effort = Literal["low", "medium", "high", "xhigh", "max"]


class Choice(BaseModel):
    model: Model | None = None
    effort: Effort | None = None


class ClaudeSettings(BaseModel):
    chat: Choice = Choice()
    jobs: Choice = Choice()


def _path():
    return settings.data_dir / "claude-settings.json"


def load() -> ClaudeSettings:
    try:
        return ClaudeSettings.model_validate(json.loads(_path().read_text()))
    except (OSError, ValueError):
        return ClaudeSettings()  # none saved yet (or unreadable): the defaults


def flags(choice: Choice) -> list[str]:
    """The `claude` options for a choice."""
    out = []
    if choice.model:
        out += ["--model", choice.model]
    if choice.effort:
        out += ["--effort", choice.effort]
    return out


def label(model_id: str | None, effort: str | None) -> str:
    """ "claude-opus-5-5", "high" → "Opus 5.5 · high effort"."""
    m = re.match(r"claude-([a-z]+)-(\d+)-(\d+)", model_id or "")
    name = f"{m.group(1).capitalize()} {m.group(2)}.{m.group(3)}" if m else (model_id or "Claude")
    return f"{name} · {effort} effort" if effort else name


@router.get("/claude/settings", response_model=ClaudeSettings)
def get_settings():
    return load()


@router.put("/claude/settings", response_model=ClaudeSettings)
def put_settings(body: ClaudeSettings):
    _path().parent.mkdir(parents=True, exist_ok=True)
    _path().write_text(body.model_dump_json(indent=2))
    return body
