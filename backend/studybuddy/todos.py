"""The to do list on the Overview: the user's own to dos, one list for everything, in the order
they drag them into. Reordering sends the whole new order at once, and positions become 0, 1, 2…"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from studybuddy.db import get_session
from studybuddy.models import Todo

router = APIRouter()


class TodoOut(BaseModel):
    id: int
    text: str
    done: bool

    model_config = {"from_attributes": True}


class TodoIn(BaseModel):
    text: str

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("A to do needs some text")
        return v.strip()


class TodoPatch(BaseModel):
    text: str | None = None
    done: bool | None = None

    @field_validator("text")
    @classmethod
    def not_blank(cls, v: str | None) -> str | None:
        return TodoIn.not_blank(v) if v is not None else None


class Order(BaseModel):
    ids: list[int]  # every to do, first to last


def _all(db: Session) -> list[Todo]:
    return list(db.scalars(select(Todo).order_by(Todo.position, Todo.id)))


def _get(db: Session, todo_id: int) -> Todo:
    todo = db.get(Todo, todo_id)
    if not todo:
        raise HTTPException(404, "No such to do")
    return todo


@router.get("/todos", response_model=list[TodoOut])
def list_todos(db: Session = Depends(get_session)):
    return _all(db)


@router.post("/todos", response_model=TodoOut, status_code=201)
def create_todo(body: TodoIn, db: Session = Depends(get_session)):
    last = db.scalar(select(func.max(Todo.position)))
    todo = Todo(text=body.text, position=(last + 1) if last is not None else 0)
    db.add(todo)
    db.commit()
    return todo


@router.patch("/todos/{todo_id}", response_model=TodoOut)
def update_todo(todo_id: int, body: TodoPatch, db: Session = Depends(get_session)):
    todo = _get(db, todo_id)
    if body.text is not None:
        todo.text = body.text
    if body.done is not None:
        todo.done = body.done
    db.commit()
    return todo


@router.delete("/todos/{todo_id}", status_code=204)
def delete_todo(todo_id: int, db: Session = Depends(get_session)):
    db.delete(_get(db, todo_id))
    db.commit()


@router.put("/todos/order", response_model=list[TodoOut])
def reorder_todos(body: Order, db: Session = Depends(get_session)):
    todos = {t.id: t for t in _all(db)}
    if sorted(body.ids) != sorted(todos):
        raise HTTPException(409, "The list changed: reload and try again")
    for position, todo_id in enumerate(body.ids):
        todos[todo_id].position = position
    db.commit()
    return _all(db)
