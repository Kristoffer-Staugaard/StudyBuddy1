"""Saved scratches: copies of the Scratch page the user chose to keep. The page itself lives in the
browser; saving sends all of it (notes, code, drawing), and opening one puts it back on the page."""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy.db import get_session
from studybuddy.models import SavedScratch

router = APIRouter()


class ScratchIn(BaseModel):
    name: str
    notes_md: str = ""
    code: str = ""
    code_language: Literal["python", "r"] = "python"
    drawing: list = []

    @field_validator("name")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("A saved scratch needs a name")
        return v.strip()[:200]


class ScratchOut(ScratchIn):
    id: int
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @field_validator("created_at", "updated_at")
    @classmethod
    def _assume_utc(cls, v: datetime) -> datetime:
        # SQLite drops the timezone; we always store UTC.
        return v if v.tzinfo else v.replace(tzinfo=UTC)


def _get(db: Session, scratch_id: int) -> SavedScratch:
    scratch = db.get(SavedScratch, scratch_id)
    if not scratch:
        raise HTTPException(404, "No such saved scratch")
    return scratch


@router.get("/scratches", response_model=list[ScratchOut])
def list_scratches(db: Session = Depends(get_session)):
    """Every saved scratch, the last changed first."""
    return list(db.scalars(select(SavedScratch).order_by(SavedScratch.updated_at.desc(), SavedScratch.id.desc())))


@router.post("/scratches", response_model=ScratchOut, status_code=201)
def save_scratch(body: ScratchIn, db: Session = Depends(get_session)):
    scratch = SavedScratch(**body.model_dump())
    db.add(scratch)
    db.commit()
    return scratch


@router.put("/scratches/{scratch_id}", response_model=ScratchOut)
def update_scratch(scratch_id: int, body: ScratchIn, db: Session = Depends(get_session)):
    """Save the page over an earlier copy (the one it was opened from or last saved as)."""
    scratch = _get(db, scratch_id)
    for field, value in body.model_dump().items():
        setattr(scratch, field, value)
    scratch.updated_at = datetime.now(UTC)
    db.commit()
    return scratch


@router.delete("/scratches/{scratch_id}", status_code=204)
def delete_scratch(scratch_id: int, db: Session = Depends(get_session)):
    db.delete(_get(db, scratch_id))
    db.commit()
