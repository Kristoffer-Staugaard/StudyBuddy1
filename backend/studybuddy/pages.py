"""Full-text search over every page of every PDF, using SQLite's built-in FTS5 index.

Each page's text is stored in the `page_text` virtual table (created by migration 0006).
Pages without text (handwritten notes, scans) are still indexed, empty, so `needs_image`
can tell the tutor to look at them as pictures instead.
"""

import re
import unicodedata
from dataclasses import dataclass

import pymupdf
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from studybuddy import storage
from studybuddy.models import Material

# Expand ligatures ("ﬁ" -> "fi") and join words hyphenated across lines.
_FLAGS = pymupdf.TEXT_PRESERVE_WHITESPACE | pymupdf.TEXT_MEDIABOX_CLIP | pymupdf.TEXT_DEHYPHENATE
_UMLAUT = {"a": "ä", "o": "ö", "u": "ü", "A": "Ä", "O": "Ö", "U": "Ü", "e": "ë", "i": "ï"}
MIN_TEXT_CHARS = 40  # below this a page is treated as handwriting/scan


def clean_text(raw: str) -> str:
    # NFKC turns math-italic letters (𝑁𝑜) and ligatures into plain text; LaTeX PDFs often
    # write ä as "¨a", which we put back together.
    s = unicodedata.normalize("NFKC", raw)
    s = re.sub(r"¨\s?([aouAOUei])", lambda m: _UMLAUT[m[1]], s)
    return re.sub(r"[ \t]+", " ", s).strip()


def extract_pages(path) -> list[str]:
    with pymupdf.open(path) as doc:
        return [clean_text(page.get_text("text", flags=_FLAGS)) for page in doc]


def index_material(db: Session, material: Material) -> int:
    """(Re)index one PDF. Returns the number of pages."""
    remove_material(db, material.id)
    pages = extract_pages(storage.absolute(material.file_path))
    db.execute(
        text("INSERT INTO page_text (text, material_id, page_no) VALUES (:text, :mid, :page)"),
        [{"text": t, "mid": material.id, "page": i + 1} for i, t in enumerate(pages)],
    )
    return len(pages)


def remove_material(db: Session, material_id: int) -> None:
    db.execute(text("DELETE FROM page_text WHERE material_id = :mid"), {"mid": material_id})


def ensure_index(db: Session) -> int:
    """Index any PDFs that aren't indexed yet (e.g. uploaded before search existed)."""
    indexed = {row[0] for row in db.execute(text("SELECT DISTINCT material_id FROM page_text"))}
    missing = [m for m in db.scalars(select(Material)) if m.id not in indexed]
    for m in missing:
        index_material(db, m)
    db.commit()
    return len(missing)


def page_texts(db: Session, material_id: int, pages: list[int]) -> dict[int, str]:
    rows = db.execute(
        text("SELECT page_no, text FROM page_text WHERE material_id = :mid"), {"mid": material_id}
    ).all()
    wanted = set(pages)
    return {int(p): t for p, t in rows if int(p) in wanted}


def needs_image(page_text: str) -> bool:
    return len(page_text.strip()) < MIN_TEXT_CHARS


@dataclass(frozen=True)
class Hit:
    material_id: int
    page_no: int
    snippet: str


def _fts_query(query: str, any_word: bool) -> str | None:
    words = re.findall(r"\w+", unicodedata.normalize("NFKC", query))
    if not words:
        return None
    # Quote each word so FTS5 syntax characters in the query can't break it; prefix-match the
    # last word so "contra" finds "contraposition".
    terms = [f'"{w}"' for w in words[:-1]] + [f'"{words[-1]}"*']
    return (" OR " if any_word else " ").join(terms)


def search(db: Session, query: str, material_ids: list[int] | None = None, limit: int = 20) -> list[Hit]:
    """Pages matching all words (falling back to any word), best matches first."""
    for any_word in (False, True):
        fts = _fts_query(query, any_word)
        if fts is None:
            return []
        sql = (
            "SELECT material_id, page_no, snippet(page_text, 0, '**', '**', ' … ', 14) "
            "FROM page_text WHERE page_text MATCH :q"
        )
        params: dict = {"q": fts, "limit": limit}
        if material_ids is not None:
            if not material_ids:
                return []
            sql += f" AND material_id IN ({','.join(str(int(i)) for i in material_ids)})"
        sql += " ORDER BY bm25(page_text) LIMIT :limit"
        rows = db.execute(text(sql), params).all()
        if rows:
            return [Hit(int(m), int(p), re.sub(r"\s+", " ", s)) for m, p, s in rows]
    return []
