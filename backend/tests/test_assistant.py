from fastapi.testclient import TestClient

from studybuddy.assistant import PROMPTS
from studybuddy.main import app

client = TestClient(app)


def test_prompts_come_from_the_mcp_server():
    prompts = client.get("/api/assistant/prompts").json()
    assert set(PROMPTS) <= {p["name"] for p in prompts}  # every curated prompt still exists
    help_ = next(p for p in prompts if p["name"] == "help_with_exercise")
    assert help_["group"] == "unstuck" and help_["title"] == "Help with an exercise"
    assert help_["description"] == "Get hints for an exercise."
    assert [(a["name"], a["example"]) for a in help_["arguments"]] == [("course", "DS820"), ("exercise", "sheet 3, 1.5.9ab")]
    check = next(p for p in prompts if p["name"] == "check_notes")
    assert check["new_chat"] and check["changes"] == "Marks notes checked or failed"


def test_render_fills_in_the_prompt():
    r = client.post("/api/assistant/prompts/help_with_exercise", json={"arguments": {"course": "DS820", "exercise": " 2.1.11 "}})
    assert r.status_code == 200
    assert r.json()["text"].startswith("I'm working on 2.1.11 in DS820.")


def test_render_refuses_missing_arguments_and_unknown_prompts():
    assert client.post("/api/assistant/prompts/help_with_exercise", json={"arguments": {"course": "DS820"}}).status_code == 422
    assert client.post("/api/assistant/prompts/nope", json={}).status_code == 404
