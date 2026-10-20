import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from studybuddy.db import Base, get_session, make_engine
from studybuddy.main import app


@pytest.fixture
def client(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'test.db'}")
    Base.metadata.create_all(engine)
    with sessionmaker(engine, expire_on_commit=False)() as db:
        app.dependency_overrides[get_session] = lambda: db
        yield TestClient(app)
    app.dependency_overrides.clear()


def texts(client):
    return [t["text"] for t in client.get("/api/todos").json()]


def test_new_todos_go_at_the_end(client):
    for text in ("Read chapter 3", "  Email TA  ", "Print sheet"):
        assert client.post("/api/todos", json={"text": text}).status_code == 201
    assert texts(client) == ["Read chapter 3", "Email TA", "Print sheet"]


def test_a_blank_todo_is_refused(client):
    assert client.post("/api/todos", json={"text": "   "}).status_code == 422


def test_edit_tick_and_delete(client):
    todo = client.post("/api/todos", json={"text": "Read"}).json()
    assert client.patch(f"/api/todos/{todo['id']}", json={"text": "Read ch. 4"}).json() == {"id": todo["id"], "text": "Read ch. 4", "done": False}
    assert client.patch(f"/api/todos/{todo['id']}", json={"done": True}).json()["done"] is True
    assert client.delete(f"/api/todos/{todo['id']}").status_code == 204
    assert client.get("/api/todos").json() == []
    assert client.patch(f"/api/todos/{todo['id']}", json={"done": False}).status_code == 404


def test_reorder_puts_them_in_the_order_given(client):
    ids = [client.post("/api/todos", json={"text": t}).json()["id"] for t in "abc"]
    assert [t["text"] for t in client.put("/api/todos/order", json={"ids": [ids[2], ids[0], ids[1]]}).json()] == ["c", "a", "b"]
    client.post("/api/todos", json={"text": "d"})
    assert texts(client) == ["c", "a", "b", "d"]


def test_reorder_with_a_stale_list_is_refused(client):
    ids = [client.post("/api/todos", json={"text": t}).json()["id"] for t in "ab"]
    assert client.put("/api/todos/order", json={"ids": [ids[1]]}).status_code == 409
    assert texts(client) == ["a", "b"]
