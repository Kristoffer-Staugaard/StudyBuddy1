from fastapi.testclient import TestClient

from studybuddy.assistant import PROMPTS
from studybuddy.main import app

client = TestClient(app)


def test_guide_lists_every_prompt_and_tool_from_the_mcp_server():
    g = client.get("/api/assistant").json()
    names = {p["name"] for p in g["prompts"]}
    assert set(PROMPTS) <= names  # every curated prompt still exists
    help_ = next(p for p in g["prompts"] if p["name"] == "help_with_exercise")
    assert help_["group"] == "unstuck" and help_["title"] == "Help with an exercise"
    assert [a["name"] for a in help_["arguments"]] == ["course", "exercise"]
    tools = {t["name"]: t for t in g["tools"]}
    assert tools["overview"]["effect"] == "reads"
    assert tools["create_practice_set"]["effect"] == "adds"
    assert tools["update_exercise"]["effect"] == "changes"
    assert "What am I behind on, and what's due this week?" in g["examples"]


def test_render_fills_in_the_prompt():
    r = client.post("/api/assistant/prompts/help_with_exercise", json={"arguments": {"course": "DS820", "exercise": " 2.1.11 "}})
    assert r.status_code == 200
    assert r.json()["text"].startswith("I'm working on 2.1.11 in DS820.")


def test_render_refuses_missing_arguments_and_unknown_prompts():
    assert client.post("/api/assistant/prompts/help_with_exercise", json={"arguments": {"course": "DS820"}}).status_code == 422
    assert client.post("/api/assistant/prompts/nope", json={}).status_code == 404
