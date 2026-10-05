"""Find sections and exercises in textbooks.

Books whose table of contents lists numbered sections (found via the TOC):
    Rosen:     "Exercises"          then "1. …", "∗7. …" (∗ = difficult)
    Nicholson: "Exercises for 1.1"  then "Exercise 1.1.7 …"
Books that number exercises by chapter (found by scanning the pages):
    OpenIntro: "3.22" on its own line, then a title ending in a period: "Exit poll. …"
"""

import re
from dataclasses import dataclass

import pymupdf

from studybuddy.pages import clean_text

_SECTION = re.compile(r"^(\d+\.\d+)\s+(.+)$")
_EXERCISES_HEADING = re.compile(r"^\s*Exercises(\s+for\s+[\d.]+)?\s*$", re.M)


@dataclass(frozen=True)
class Section:
    number: str  # "1.5"
    title: str  # "Nested Quantifiers"
    first_page: int  # 1-based PDF pages
    last_page: int  # the next TOC entry's page (sections often end mid-page)
    next_title: str | None = None  # the next TOC entry, where this section's text ends


@dataclass(frozen=True)
class BookExercise:
    label: str  # "1.5.52" or "3.22"
    pages: list[int]
    text: str
    starred: bool = False  # marked difficult in the book
    title: str | None = None  # OpenIntro-style exercises have one ("Exit poll")
    section: Section | None = None


def has_sections(doc: pymupdf.Document) -> bool:
    return any(_SECTION.match(title.strip()) for _, title, _ in doc.get_toc())


def find_section(doc: pymupdf.Document, number: str) -> Section | None:
    toc = [(title.strip(), page) for _, title, page in doc.get_toc() if page > 0]
    for i, (title, page) in enumerate(toc):
        m = _SECTION.match(title)
        if m and m[1] == number:
            last = toc[i + 1][1] if i + 1 < len(toc) else doc.page_count
            nxt = toc[i + 1][0] if i + 1 < len(toc) else None
            return Section(number, m[2], page, max(page, last), nxt)
    return None


def _item(section: str, n: int) -> re.Pattern[str]:
    # A line starting with "7." / "∗7." / "∗∗7.", or "Exercise 1.1.7"
    return re.compile(rf"(?m)^\s*(?P<star>[∗*]{{0,2}})\s*{n}\.\s|Exercise\s+{re.escape(section)}\.{n}\b")


def exercises_start(doc: pymupdf.Document, section: Section) -> int | None:
    for page in range(section.first_page, section.last_page + 1):
        if _EXERCISES_HEADING.search(doc[page - 1].get_text()):
            return page
    return None


def find_exercise(doc: pymupdf.Document, section_number: str, number: int) -> BookExercise | None:
    section = find_section(doc, section_number)
    if section is None:
        return None
    start = exercises_start(doc, section)
    if start is None:
        return None
    # Exercise text runs from "N." to "N+1." (possibly onto the next page).
    for page in range(start, section.last_page + 1):
        text = doc[page - 1].get_text()
        if page == start:
            text = text[_EXERCISES_HEADING.search(text).end():]
        m = _item(section_number, number).search(text)
        if not m:
            continue
        following = text[m.start():]
        on_first_page = len(following)
        nxt = _item(section_number, number + 1).search(following, 1)
        if nxt is None and page < doc.page_count:
            following += "\n" + doc[page].get_text()
            nxt = _item(section_number, number + 1).search(following, 1)
        # The last exercise of a section ends where the next section begins.
        ends = [nxt.start()] if nxt else []
        if section.next_title:
            heading = _SECTION.match(section.next_title)
            title = heading[2] if heading else section.next_title
            if (pos := following.find(title, 1)) > 0:
                ends.append(pos)
        end = min(ends, default=2500)
        body = following[:end]
        pages = [page] if end <= on_first_page else [page, page + 1]
        starred = bool(m.groupdict().get("star"))
        return BookExercise(f"{section_number}.{number}", pages, clean_text(body)[:2500], starred, section=section)
    return None


def _numbered(label: str) -> re.Pattern[str]:
    # The number alone on a line, then a short title ending in a period. Section headings and
    # table-of-contents lines ("5.2 Confidence intervals . . . 181") have no such title.
    return re.compile(rf"(?m)^\s*{re.escape(label)}\s*\n\s*([A-Z][^\n]{{0,80}}?[^\s.])\.\s")


def find_numbered_exercise(doc: pymupdf.Document, label: str) -> BookExercise | None:
    """An exercise numbered chapter.number ("3.22"), anywhere in the book."""
    chapter, _, n = label.partition(".")
    following_label = f"{chapter}.{int(n) + 1}" if n.isdigit() else None
    for i in range(doc.page_count):
        text = doc[i].get_text()
        m = _numbered(label).search(text)
        if not m:
            continue
        following = text[m.start():]
        on_first_page = len(following)
        nxt = _numbered(following_label).search(following, 1) if following_label else None
        if nxt is None and i + 1 < doc.page_count:
            following += "\n" + doc[i + 1].get_text()
            nxt = _numbered(following_label).search(following, 1) if following_label else None
        end = nxt.start() if nxt else min(len(following), 2500)
        pages = [i + 1] if end <= on_first_page else [i + 1, i + 2]
        return BookExercise(label, pages, clean_text(following[:end])[:2500], title=m[1].strip())
    return None
