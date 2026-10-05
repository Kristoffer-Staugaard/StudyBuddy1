"""Reading PDFs with PyMuPDF (imported as `pymupdf`)."""

import re
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import pymupdf


class PdfError(ValueError):
    """The file can't be used: not a PDF, encrypted, or empty. The message is user-facing."""


@dataclass(frozen=True)
class PdfInfo:
    page_count: int
    landscape: bool
    text: str  # text of the first pages, for guessing
    title: str | None  # metadata title, if any
    created: date | None = None  # metadata creation date, if any


def _pdf_date(value: str | None) -> date | None:
    """PDF dates look like "D:20260901143000+02'00'"."""
    m = re.match(r"(?:D:)?(\d{4})(\d{2})(\d{2})", value or "")
    try:
        return date(int(m[1]), int(m[2]), int(m[3])) if m else None
    except ValueError:
        return None


def read_pdf_info(source: Path | bytes, text_pages: int = 2, max_chars: int = 4000) -> PdfInfo:
    """`source` is a file, or a PDF's bytes (e.g. read from inside a zip)."""
    try:
        if isinstance(source, bytes):
            doc = pymupdf.open(stream=source, filetype="pdf")
        else:
            doc = pymupdf.open(source, filetype="pdf")
    except Exception as e:
        raise PdfError("Couldn't read this file as a PDF.") from e
    with doc:
        if doc.needs_pass:
            raise PdfError("This PDF is password-protected.")
        if doc.page_count == 0:
            raise PdfError("This PDF has no pages.")
        first = doc[0].rect  # reflects page rotation
        text = "\n".join(doc[i].get_text() for i in range(min(text_pages, doc.page_count)))
        meta = doc.metadata or {}
        return PdfInfo(
            page_count=doc.page_count,
            landscape=first.width > first.height,
            text=text[:max_chars],
            title=meta.get("title") or None,
            created=_pdf_date(meta.get("creationDate")),
        )
