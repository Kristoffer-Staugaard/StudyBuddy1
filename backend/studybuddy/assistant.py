"""The "Ask Claude" page: what you can do with StudyBuddy in Claude Desktop.

Read straight from the MCP server (mcp_server.py), so a new prompt or tool shows up here by itself.
What this module adds is the human side: which goal each prompt serves, what it changes in the app,
and examples of things to just ask. A prompt not listed below lands in "More".
"""

import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from mcp_types import ToolAnnotations
from pydantic import BaseModel

from studybuddy.mcp_server import server

router = APIRouter()

Group = Literal["unstuck", "check", "practice", "notes", "more"]

# prompt name → (goal, what it changes in the app)
PROMPTS: dict[str, tuple[Group, str]] = {
    "study_session": ("unstuck", "Only reads"),
    "help_with_exercise": ("unstuck", "Only reads (offers to mark the exercise when you're done)"),
    "check_my_work": ("check", "Only reads"),
    "check_practice": ("check", "Marks practice problems checked or failed"),
    "practice_topic": ("practice", "Adds a practice set (waiting for a check)"),
    "practice_sheet": ("practice", "Adds practice sets, one per topic (waiting for a check)"),
    "make_notes": ("notes", "Adds notes and cheat-sheet rows (waiting for a check)"),
    "check_notes": ("notes", "Marks notes checked or failed"),
}

# Things to just type in a chat, no prompt needed. Each names the tools it relies on: an example
# whose tool is gone disappears.
EXAMPLES: list[tuple[str, list[str]]] = [
    ("What am I behind on, and what's due this week?", ["overview"]),
    ("Which DS820 sheets are still open?", ["list_sheets"]),
    ("Where do the slides explain conditional probability?", ["search_material"]),
    ("Show me exercise 2.1.11 in the book.", ["find_in_book"]),
    ("Mark DS820 2.1.11 as done with hints.", ["update_exercise"]),
    ("Add exercises 3.1–3.5 to DS803 sheet 4.", ["add_exercises"]),
    ("Find a video on nested quantifiers.", ["find_videos"]),
    ("Run this Python and tell me why it fails: …", ["run_python"]),
    ("Which of my notes are still waiting for a check?", ["notes_overview"]),
]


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


class ToolOut(BaseModel):
    name: str
    summary: str  # the first sentence of its description
    effect: Literal["reads", "adds", "changes"]


class AssistantGuide(BaseModel):
    prompts: list[PromptOut]
    examples: list[str]
    tools: list[ToolOut]


class RenderIn(BaseModel):
    arguments: dict[str, str] = {}


class RenderOut(BaseModel):
    text: str


def _effect(a: ToolAnnotations | None) -> Literal["reads", "adds", "changes"]:
    if a is None or a.read_only_hint:
        return "reads"
    return "changes" if a.idempotent_hint else "adds"


def _first_sentence(text: str) -> str:
    text = " ".join(text.split())
    end = re.search(r"(?<!e\.g)\.\s", text)
    return text if end is None else text[: end.start() + 1]


def _example(description: str, arg: str) -> str:
    """ 'e.g. course "DS820"' or 'practice_set: only that set, … e.g. "25"' → the quoted example."""
    m = re.search(rf'\b{arg}\s+"([^"]+)"', description) or re.search(rf'\b{arg}:[^"]*"([^"]+)"', description)
    return m.group(1) if m else ""


def _describe(description: str) -> str:
    first = description.strip().split("\n")[0]
    first = re.sub(r",?\s*e\.g\..*$", ".", first).replace("..", ".")
    return re.sub(r"\s*\(use a new chat\)", "", first).strip()


@router.get("/assistant", response_model=AssistantGuide)
async def guide():
    prompts = [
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
    tools = await server.list_tools()
    names = {t.name for t in tools}
    return AssistantGuide(
        prompts=prompts,
        examples=[text for text, needs in EXAMPLES if all(n in names for n in needs)],
        tools=[ToolOut(name=t.name, summary=_first_sentence(t.description or ""), effect=_effect(t.annotations)) for t in tools],
    )


@router.post("/assistant/prompts/{name}", response_model=RenderOut)
async def render_prompt(name: str, body: RenderIn):
    """The message a prompt sends, filled in, to paste into any Claude chat."""
    known = {p.name: p for p in await server.list_prompts()}
    if name not in known:
        raise HTTPException(404, f"No prompt called {name}")
    missing = [a.name for a in known[name].arguments or [] if a.required and not body.arguments.get(a.name, "").strip()]
    if missing:
        raise HTTPException(422, f"Fill in: {', '.join(missing)}")
    result = await server.get_prompt(name, {k: v.strip() for k, v in body.arguments.items()})
    return RenderOut(text="\n\n".join(m.content.text for m in result.messages if m.content.type == "text"))
