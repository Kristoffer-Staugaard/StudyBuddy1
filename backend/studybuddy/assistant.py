"""The StudyBuddy prompts for the Claude panel's Prompts menu, and filling one in to send.

Read straight from the MCP server (mcp_server.py), so a new prompt shows up by itself. What this
module adds is the human side: which goal each prompt serves and what it changes in the app. A
prompt not listed below lands in "More".
"""

import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from studybuddy.mcp_server import server

router = APIRouter()

Group = Literal["unstuck", "check", "practice", "notes", "more"]

# prompt name → (goal, what it changes in the app)
PROMPTS: dict[str, tuple[Group, str]] = {
    "study_session": ("unstuck", "Only reads"),
    "help_with_exercise": ("unstuck", "Only reads (offers to mark the exercise when you're done)"),
    "check_my_work": ("check", "Only reads"),
    "check_my_sheet": ("check", "Only reads (offers to mark the correct ones done)"),
    "check_practice": ("check", "Marks practice problems checked or failed"),
    "practice_topic": ("practice", "Adds a practice set (waiting for a check)"),
    "practice_sheet": ("practice", "Adds practice sets, one per topic (waiting for a check)"),
    "make_notes": ("notes", "Adds notes and cheat-sheet rows (waiting for a check)"),
    "check_notes": ("notes", "Marks notes checked or failed"),
    "add_videos": ("notes", "Adds videos to topics and concepts (waiting for a check)"),
}


class PromptArg(BaseModel):
    name: str
    required: bool
    example: str  # from the prompt's description: e.g. course "DS820"


class PromptOut(BaseModel):
    name: str
    title: str
    description: str  # without the examples, which go to the arguments
    new_chat: bool  # the prompt asks for a fresh chat (a second pair of eyes)
    group: Group
    changes: str
    arguments: list[PromptArg]


class RenderIn(BaseModel):
    arguments: dict[str, str] = {}


class RenderOut(BaseModel):
    text: str


def _example(description: str, arg: str) -> str:
    """ 'e.g. course "DS820"' or 'practice_set: only that set, … e.g. "25"' → the quoted example."""
    m = re.search(rf'\b{arg}\s+"([^"]+)"', description) or re.search(rf'\b{arg}:[^"]*"([^"]+)"', description)
    return m.group(1) if m else ""


def _describe(description: str) -> str:
    first = description.strip().split("\n")[0]
    first = re.sub(r",?\s*e\.g\..*$", ".", first).replace("..", ".")
    return re.sub(r"\s*\(use a new chat\)", "", first).strip()


@router.get("/assistant/prompts", response_model=list[PromptOut])
async def prompts():
    return [
        PromptOut(
            name=p.name,
            title=p.title or p.name,
            description=_describe(p.description or ""),
            new_chat="new chat" in (p.description or ""),
            group=PROMPTS.get(p.name, ("more", ""))[0],
            changes=PROMPTS.get(p.name, ("more", ""))[1],
            arguments=[
                PromptArg(name=a.name, required=bool(a.required), example=_example(p.description or "", a.name))
                for a in p.arguments or []
            ],
        )
        for p in await server.list_prompts()
    ]


@router.post("/assistant/prompts/{name}", response_model=RenderOut)
async def render_prompt(name: str, body: RenderIn):
    """The message a prompt sends, filled in (the same text Claude Desktop's + menu sends)."""
    known = {p.name: p for p in await server.list_prompts()}
    if name not in known:
        raise HTTPException(404, f"No prompt called {name}")
    missing = [a.name for a in known[name].arguments or [] if a.required and not body.arguments.get(a.name, "").strip()]
    if missing:
        raise HTTPException(422, f"Fill in: {', '.join(missing)}")
    result = await server.get_prompt(name, {k: v.strip() for k, v in body.arguments.items()})
    return RenderOut(text="\n\n".join(m.content.text for m in result.messages if m.content.type == "text"))
