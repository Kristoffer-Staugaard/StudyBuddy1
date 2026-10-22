import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy.db import Base, get_session, make_engine
from studybuddy.main import app

LINE = {"points": [[10, 10], [80, 40]], "color": "#e6edf3", "width": 2, "shape": "line"}


@pytest.fixture
def client(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with sessionmaker(engine, expire_on_commit=False)() as db:
        app.dependency_overrides[get_session] = lambda: db
        yield TestClient(app)
    app.dependency_overrides.clear()


def test_save_keeps_everything_and_opens_again(client):
    body = {"name": "  Bayes sums  ", "notes_md": "P(A|B)", "code": "x <- 1", "code_language": "r", "drawing": [LINE]}
    saved = client.post("/api/scratches", json=body)
    assert saved.status_code == 201
    [listed] = client.get("/api/scratches").json()
    assert listed["id"] == saved.json()["id"]
    assert {k: listed[k] for k in body} == {**body, "name": "Bayes sums"}


def test_only_a_name_is_needed(client):
    saved = client.post("/api/scratches", json={"name": "Empty"}).json()
    assert (saved["notes_md"], saved["code"], saved["code_language"], saved["drawing"]) == ("", "", "python", [])


def test_a_blank_name_is_refused(client):
    assert client.post("/api/scratches", json={"name": "  "}).status_code == 422


def test_saving_over_a_copy_moves_it_to_the_top(client):
    first = client.post("/api/scratches", json={"name": "First", "notes_md": "old"}).json()
    client.post("/api/scratches", json={"name": "Second"})
    updated = client.put(f"/api/scratches/{first['id']}", json={"name": "First", "notes_md": "new"}).json()
    assert updated["notes_md"] == "new"
    assert updated["created_at"] == first["created_at"]
    assert [s["name"] for s in client.get("/api/scratches").json()] == ["First", "Second"]


def test_delete(client):
    saved = client.post("/api/scratches", json={"name": "Gone"}).json()
    assert client.delete(f"/api/scratches/{saved['id']}").status_code == 204
    assert client.get("/api/scratches").json() == []
    assert client.put(f"/api/scratches/{saved['id']}", json={"name": "x"}).status_code == 404
    assert client.delete(f"/api/scratches/{saved['id']}").status_code == 404
