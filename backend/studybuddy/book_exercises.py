"""Exercises that live in the textbook, shown cut out of the book.

Many sheets only point at the book ("Section 1.1: Exercise 13 a, c, e, g"). Such a sheet records
which book (Sheet.book_id), and its exercise labels are read as book references:

    "1.1.13aceg"      section 1.1, exercise 13, parts a, c, e, g      (Rosen, Nicholson: TOC sections)
    "1.5.52*"         marked difficult
    "2.1.11 (v8:7)"   2.1.11 in the course's edition, 7 in the user's copy: look up 2.1.7
    "3.24"            exercise 3.24                                   (OpenIntro: numbered by chapter)
    "4.2 (sheet: 4.6)" the sheet's number was a typo; the book's is 4.2

Labels that aren't book references ("C2", "Rep. test", "R lab") get nothing. Where an exercise is
(page and the area to cut out) is looked up once and kept on the exercise (Exercise.book_ref);
the images are rendered when asked for.

Where the exercise can't be found or cut out (or the cut-out is wrong), you can add your own
screenshots of it (ProblemImage with book=True). They're shown instead of the cut-out, and kept
when the label changes.
"""

import hashlib
import re

import pymupdf
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy import books, storage
from studybuddy.common import get_or_404
from studybuddy.db import get_session
from studybuddy.images import NotAnImage, normalize_photo
from studybuddy.models import Exercise, Material, ProblemImage, Sheet
from studybuddy.pdf import read_pdf_info
from studybuddy.schemas import BookExerciseOut, ProblemImageOut

router = APIRouter()

MAX_OWN = 4  # screenshots of one exercise: enough for one that runs over a page or two
VERSION = 7  # bump when the lookup changes, so stored locations are redone

_SECTIONED = re.compile(
    r"^(?P<section>\d+\.\d+)\.(?P<n>\d+)\s*(?P<parts>[a-z]*)\s*(?P<star>\*)?\s*(?:\(v\d+:(?P<own>\d+)\))?$", re.I
)
_NUMBERED = re.compile(r"^(?P<chapter>\d+)\.(?P<n>\d+)\s*(?P<parts>[a-z]*)\s*(?:\(sheet:\s*(?P<sheet>[^)]*)\))?$", re.I)
# Where a section's exercises end in Rosen-style books.
_SECTION_END = r"^(?:Key Terms|Review Questions|Supplementary Exercises|Computer Projects|Writing Projects)\b"


def _item(section: str, n: int) -> str:
    """A line starting exercise n: "13.", "∗13." (difficult), or "Exercise 1.1.13" (Nicholson)."""
    return rf"^\s*[∗*]{{0,2}}\s*{n}\.\s|^\s*Exercise\s+{re.escape(section)}\.{n}\b"


def find(book: Material, label: str) -> dict:
    """Look `label` up in `book`. {"applies": False} if the label isn't a book reference."""
    with pymupdf.open(storage.absolute(book.file_path)) as doc:
        if books.has_sections(doc):
            return _find_sectioned(doc, book, label)
        return _find_numbered(doc, book, label)


def _find_sectioned(doc: pymupdf.Document, book: Material, label: str) -> dict:
    m = _SECTIONED.match(label.strip())
    if not m:
        return {"applies": False}
    section, n = m["section"], int(m["own"] or m["n"])
    number = f"{section}.{n}"
    result = {"applies": True, "number": number, "parts": m["parts"].lower(), "starred": bool(m["star"])}
    if m["own"]:
        result["note"] = f"{section}.{m['n']} in the course's edition is {number} in your copy."
    sec = books.find_section(doc, section)
    if sec is None:
        return result | {"found": False, "message": f"Section {section} isn't in {book.title}."}
    ex = books.find_exercise(doc, section, n)
    if ex is None:
        return result | {"found": False, "page": sec.first_page, "message": f"Couldn't find {number} in {book.title}."}
    next_section = re.escape(sec.next_title.split()[0]) if sec.next_title else None
    # The next section's heading may be its number alone on a line ("1.6", then the title).
    stop = "|".join(filter(None, [_item(section, n + 1), _SECTION_END, next_section and rf"^\s*{next_section}(?:\s|$)"]))
    heading_page = books.exercises_start(doc, sec)
    clips = books.clip_exercise(
        doc, ex.pages[0], re.compile(_item(section, n)), re.compile(stop),
        after=books._EXERCISES_HEADING if ex.pages[0] == heading_page else None,
    )
    return result | {
        "found": True, "page": ex.pages[0], "starred": result["starred"] or ex.starred,
        "clips": [[c.page, *c.rect] for c in clips],
    }


def _find_numbered(doc: pymupdf.Document, book: Material, label: str) -> dict:
    m = _NUMBERED.match(label.strip())
    if not m:
        return {"applies": False}
    chapter, n = m["chapter"], int(m["n"])
    number = f"{chapter}.{n}"
    result = {"applies": True, "number": number, "parts": m["parts"].lower(), "starred": False}
    if m["sheet"]:
        result["note"] = f"The sheet says {m['sheet'].strip()}; in the book it's {number}."
    ex = books.find_numbered_exercise(doc, number)
    if ex is None:
        return result | {"found": False, "message": f"Couldn't find {number} in {book.title}."}
    # Ends at the next exercise or a heading ("3.4", "Chapter exercises"). Both are bold, unlike a
    # number in a table ("0.25").
    stop = re.compile(rf"^\s*{chapter}\.{n + 1}\b|^\s*Chapter exercises\b")
    clips = books.clip_exercise(
        doc, ex.pages[0], re.compile(rf"^\s*{re.escape(number)}\b"), stop,
        stop_bold=re.compile(r"^\s*\d+\.\d+\b"), two_columns=False,
    )
    return result | {"found": True, "page": ex.pages[0], "title": ex.title, "clips": [[c.page, *c.rect] for c in clips]}


def locate(exercise: Exercise) -> dict:
    """Where the exercise is in its sheet's book, looked up once and kept on the exercise. The
    caller commits."""
    book = exercise.sheet.book
    if book is None:
        return {"applies": False}
    key = f"{VERSION}:{book.id}:{exercise.label}"
    if not exercise.book_ref or exercise.book_ref.get("key") != key:
        exercise.book_ref = find(book, exercise.label) | {"key": key, "material_id": book.id}
    return exercise.book_ref


def guess_book(db: Session, sheet: Sheet) -> Material | None:
    """The course textbook a sheet's exercises come from, if its labels are found in a book and
    the sheet's own text points there ("Section 1.1: …" or the exercise's title), so a sheet that
    merely numbers its exercises "1.1.1" isn't linked to an unrelated book."""
    if sheet.material is None or not sheet.exercises:
        return None
    readings = db.scalars(
        select(Material).where(Material.course_id == sheet.course_id, Material.kind == "reading")
        .order_by(Material.page_count.desc())
    ).all()
    text = read_pdf_info(storage.absolute(sheet.material.file_path), text_pages=6, max_chars=20000).text.lower()
    for book in readings:
        for exercise in sheet.exercises[:6]:
            ref = find(book, exercise.label)
            if not ref.get("found"):
                continue
            m = _SECTIONED.match(exercise.label.strip())
            if m and re.search(rf"\b(section|afsnit)\s+{re.escape(m['section'])}\b", text):
                return book
            if ref.get("title") and ref["title"].lower()[:14] in text:
                return book
    return None


def to_out(exercise: Exercise, ref: dict) -> BookExerciseOut:
    if not ref.get("applies"):
        return BookExerciseOut(applies=False)
    version = hashlib.sha1(ref["key"].encode()).hexdigest()[:8]  # new images when the label changes
    book = exercise.sheet.book
    return BookExerciseOut(
        applies=True,
        found=ref.get("found", False),
        material_id=ref["material_id"],
        book_title=book.title if book else "",
        number=ref["number"],
        parts=ref.get("parts", ""),
        starred=ref.get("starred", False),
        title=ref.get("title"),
        note=ref.get("note"),
        message=ref.get("message"),
        page=ref.get("page"),
        images=[f"/api/exercises/{exercise.id}/book/{i}.png?v={version}" for i in range(len(ref.get("clips", [])))],
        own_images=[_image_out(i) for i in exercise.book_screenshots],
    )


def _image_out(image: ProblemImage) -> ProblemImageOut:
    return ProblemImageOut(id=image.id, url=f"/api/problem-images/{image.id}", width=image.width, height=image.height)


@router.get("/exercises/{exercise_id}/book", response_model=BookExerciseOut)
def exercise_in_book(exercise_id: int, db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    ref = locate(exercise)
    db.commit()
    return to_out(exercise, ref)


@router.get("/exercises/{exercise_id}/book/{index}.png")
def exercise_image(exercise_id: int, index: int, db: Session = Depends(get_session)):
    exercise = get_or_404(db, Exercise, exercise_id)
    ref = locate(exercise)
    db.commit()
    clips = ref.get("clips", [])
    if not 0 <= index < len(clips):
        raise HTTPException(404, "No such piece of this exercise.")
    page, *rect = clips[index]
    book = get_or_404(db, Material, ref["material_id"])
    with pymupdf.open(storage.absolute(book.file_path)) as doc:
        png = doc[page - 1].get_pixmap(matrix=pymupdf.Matrix(2.5, 2.5), clip=pymupdf.Rect(rect)).tobytes("png")
    # The URL changes with the label (?v=…), so the browser may keep it.
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=604800"})


@router.post("/exercises/{exercise_id}/book-screenshots", response_model=BookExerciseOut, status_code=201)
def add_book_screenshot(exercise_id: int, file: Annotated[UploadFile, File()], db: Session = Depends(get_session)):
    """Your own screenshot of the exercise in the book, shown instead of the cut-out."""
    exercise = get_or_404(db, Exercise, exercise_id)
    ref = locate(exercise)
    if not ref.get("applies"):
        raise HTTPException(400, "This exercise isn't from the book.")
    if len(exercise.book_screenshots) >= MAX_OWN:
        raise HTTPException(400, f"That's {MAX_OWN} screenshots already: remove one first.")
    try:
        jpeg, width, height = normalize_photo(file.file)
    except NotAnImage as e:
        raise HTTPException(400, str(e))
    relpath = storage.save_answer_photo(exercise.id, jpeg, folder="problems")
    exercise.problem_images.append(ProblemImage(file_path=relpath, width=width, height=height, book=True))
    try:
        db.commit()
    except Exception:
        storage.delete_answer_photo(relpath)
        raise
    return to_out(exercise, ref)


@router.delete("/book-screenshots/{image_id}", response_model=BookExerciseOut)
def remove_book_screenshot(image_id: int, db: Session = Depends(get_session)):
    image = get_or_404(db, ProblemImage, image_id)
    if not image.book:
        raise HTTPException(404, f"Unknown book screenshot {image_id}")
    exercise = get_or_404(db, Exercise, image.exercise_id)
    relpath = image.file_path
    exercise.problem_images.remove(image)
    db.commit()
    storage.delete_answer_photo(relpath)
    return to_out(exercise, locate(exercise))
