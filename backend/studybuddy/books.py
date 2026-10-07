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


# OpenIntro's running header on odd pages: "3.2. CONDITIONAL PROBABILITY"
_RUNNING_HEADER = re.compile(r"^(\d+\.\d+)\.\s+[A-Z][A-Z0-9 ,'’:&()\-–]+$")


def section_at_page(doc: pymupdf.Document, page: int) -> str | None:
    """The numbered section a page (1-based) belongs to. From the TOC when it lists sections
    (Rosen, Nicholson); else from the latest running header like "3.2. CONDITIONAL PROBABILITY"
    at the top of a page at or before it (OpenIntro, whose TOC has chapters only)."""
    if has_sections(doc):
        current = None
        for _, title, p in doc.get_toc():
            m = _SECTION.match(title.strip())
            if m and 0 < p <= page:
                current = m[1]
        return current
    for p in range(min(page, doc.page_count), 0, -1):
        top = [line.strip() for line in doc[p - 1].get_text().splitlines()[:4] if line.strip()]
        for line in top:
            if m := _RUNNING_HEADER.match(line):
                return m[1]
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


# --- Cutting an exercise out of the page -------------------------------------------------
# PDF text loses the math ("∃!xP(x)" comes out garbled), so the app shows exercises as images:
# the area of the page from the line where the exercise starts to the line where the next one
# starts. Works line by line in reading order, so two-column pages (Rosen) and exercises that
# continue in the next column or on the next page come out as one or more pieces.


@dataclass(frozen=True)
class Clip:
    page: int  # 1-based
    rect: tuple[float, float, float, float]  # x0, y0, x1, y1 in PDF points


@dataclass(frozen=True)
class _Line:
    rect: pymupdf.Rect
    text: str
    col: int  # 0 left half (or full width), 1 right half
    bold: bool
    wide: bool  # spans both halves of the page


@dataclass(frozen=True)
class _Layout:
    lines: list[_Line]  # in reading order
    columns: dict[int, tuple[float, float]]  # x-range of each column's narrow lines
    text_width: tuple[float, float]  # x-range of all text on the page


def _page_layout(page: pymupdf.Page, two_columns: bool = True) -> _Layout:
    """The page's text lines in reading order. Books mix layouts on one page (Rosen: the section's
    text full width, then the exercises in two columns), so the page is read in bands: every
    full-width line starts a new band, and inside a band the left column comes before the right.
    Running heads and page numbers (top and bottom margin) are left out. `two_columns=False` for
    books that never set text in columns (OpenIntro): a figure beside the text stays with it."""
    width, height = page.rect.width, page.rect.height
    mid = width / 2
    lines: list[_Line] = []
    for block in page.get_text("dict")["blocks"]:
        for line in block.get("lines", []):
            spans = line["spans"]
            text = "".join(span["text"] for span in spans).strip()
            rect = pymupdf.Rect(line["bbox"])
            if not re.search(r"\w", text) or rect.y1 < height * 0.07 or rect.y0 > height * 0.95:
                continue  # empty, page decoration ("◄"), or running head / page number
            wide = not two_columns or (rect.x0 < mid - 10 and rect.x1 > mid + 10)
            bold = bool(spans[0]["flags"] & 16) or "bold" in spans[0]["font"].lower()
            lines.append(_Line(rect, text, int(not wide and rect.x0 >= mid - 10), bold, wide))
    ordered: list[_Line] = []
    band: list[_Line] = []
    for line in sorted(lines, key=lambda line: line.rect.y0):
        if line.wide:
            ordered += sorted(band, key=lambda b: (b.col, b.rect.y0))
            band = []
            ordered.append(line)
        else:
            band.append(line)
    ordered += sorted(band, key=lambda b: (b.col, b.rect.y0))
    columns: dict[int, tuple[float, float]] = {}
    for line in lines:
        if not line.wide:
            x0, x1 = columns.get(line.col, (line.rect.x0, line.rect.x1))
            columns[line.col] = (min(x0, line.rect.x0), max(x1, line.rect.x1))
    text_width = (min((ln.rect.x0 for ln in lines), default=0), max((ln.rect.x1 for ln in lines), default=width))
    return _Layout(ordered, columns, text_width)


def clip_exercise(
    doc: pymupdf.Document,
    page_no: int,
    start: re.Pattern[str],
    stop: re.Pattern[str],
    after: re.Pattern[str] | None = None,
    stop_bold: re.Pattern[str] | None = None,
    two_columns: bool = True,
    max_pages: int = 2,
) -> list[Clip]:
    """The pieces of the page(s) from the line matching `start` up to the line matching `stop`
    (or a bold line matching `stop_bold`: headings and exercise numbers, not numbers in a table).
    `after`: on the first page, only look for `start` below a line matching it (the "Exercises"
    heading, so a numbered list in the section's text isn't mistaken for the exercise)."""
    pieces: dict[tuple[int, int], list[_Line]] = {}  # (page, column) -> its lines
    layouts: dict[int, _Layout] = {}
    started, waiting = False, after is not None
    for page in range(page_no, min(page_no + max_pages, doc.page_count + 1)):
        layouts[page] = _page_layout(doc[page - 1], two_columns)
        for line in layouts[page].lines:
            if waiting:
                waiting = not after.search(line.text)
                continue
            if not started:
                started = bool(start.search(line.text))
                if not started:
                    continue
            elif stop.search(line.text) or (stop_bold is not None and line.bold and stop_bold.search(line.text)):
                # Lines on the stopping line's row belong to the next exercise, even if they were
                # read first ("Chips in a bag." sits a hair above its number "3.25").
                key = (page, line.col)
                if key in pieces:
                    pieces[key] = [p for p in pieces[key] if p.rect.y0 < line.rect.y0 - 2]
                return _clips(pieces, layouts)
            pieces.setdefault((page, line.col), []).append(line)
        if not started:
            return []
    return _clips(pieces, layouts)


def _clips(pieces: dict[tuple[int, int], list[_Line]], layouts: dict[int, _Layout]) -> list[Clip]:
    rects: list[tuple[int, pymupdf.Rect]] = []
    for (page, col), lines in sorted(pieces.items()):
        if not lines:
            continue
        layout = layouts[page]
        # A column's full width (a line's own box can be narrower than the text beside it); the
        # whole text width if the exercise has full-width lines.
        x0, x1 = layout.text_width if any(ln.wide for ln in lines) else layout.columns[col]
        y0, y1 = min(ln.rect.y0 for ln in lines), max(ln.rect.y1 for ln in lines)
        rects.append((page, pymupdf.Rect(x0 - 3, y0 - 2, x1 + 3, y1 + 3)))
    # A figure's labels beside full-width text form their own "column": already inside the
    # full-width piece, so drop them.
    kept = [(p, r) for p, r in rects if not any(q == p and o != r and o.contains(r) for q, o in rects)]
    return [Clip(p, tuple(r)) for p, r in kept]
