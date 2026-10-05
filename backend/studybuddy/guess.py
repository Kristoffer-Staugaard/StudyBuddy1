"""Guess where an uploaded PDF belongs (course, week, kind, title) from its filename, the folders
it sat in inside a zip, its first pages and its metadata.

Pure functions, no database. Every guess carries a short reason that the review table shows,
so a wrong guess is easy to spot and fix before the file is added.
"""

import re
from dataclasses import dataclass
from datetime import date
from pathlib import PurePath

from studybuddy.weeks import Week, week_containing


@dataclass(frozen=True)
class CourseRef:
    id: int
    code: str
    name: str = ""
    aliases: tuple[str, ...] = ()


@dataclass(frozen=True)
class PdfFacts:
    filename: str
    text: str  # text of the first page(s); empty for scans and handwritten notes
    landscape: bool  # slides are landscape, exercise sheets are portrait
    pdf_title: str | None  # from the PDF's metadata (Beamer and Word usually set it)
    folder: str = ""  # where it sat inside a dropped zip, e.g. "DS820_export/Uge 37"
    page_count: int = 1
    created: date | None = None  # creation date from the PDF's metadata


@dataclass(frozen=True)
class Placement:
    course_id: int | None
    course_reason: str | None
    week_start: date | None
    week_reason: str | None
    kind: str
    kind_reason: str
    title: str


# (normalised words, where they came from), most specific first
Names = list[tuple[str, str]]


def guess_placement(
    pdf: PdfFacts,
    courses: list[CourseRef],
    weeks: list[Week],
    today: date,
    context_course_id: int | None = None,
) -> Placement:
    # The filename, then its folders from the deepest up to the zip's own name
    # ("DS820_export/Uge 37/slides.pdf" -> slides, uge 37, ds 820 export).
    names: Names = [(filename_words(pdf.filename), "filename")] + [
        (words(folder), "folder name") for folder in reversed(pdf.folder.split("/")) if folder.strip()
    ]
    course_id, course_reason = guess_course(names, pdf.text, courses, context_course_id)
    kind, kind_reason = guess_kind(names, pdf.text[:600], pdf.landscape, pdf.page_count)
    week, week_reason = guess_week(names, pdf, kind, weeks, today)
    return Placement(
        course_id=course_id,
        course_reason=course_reason,
        week_start=week.start if week else None,
        week_reason=week_reason,
        kind=kind,
        kind_reason=kind_reason,
        title=guess_title(pdf.filename, pdf.pdf_title),
    )


def filename_words(filename: str) -> str:
    """'DS820_Uge37-Opgaver.pdf' -> 'ds 820 uge 37 opgaver' (easy to match word by word)."""
    return words(PurePath(filename).stem)


def words(s: str) -> str:
    s = re.sub(r"[_\-+.]+", " ", s)
    s = re.sub(r"(?<=[^\W\d])(?=\d)|(?<=\d)(?=[^\W\d])", " ", s)  # split letters from digits
    return re.sub(r"\s+", " ", s).strip().lower()


# --- Course ------------------------------------------------------------------------------


def _name_pattern(name: str) -> re.Pattern[str]:
    # Codes like "DS820" also match "ds 820", "DS-820" and "ds_820"; phrases match across
    # line breaks and underscores ("Linear_Algebra", "Linear\nAlgebra").
    if m := re.fullmatch(r"([A-Za-z]+)\s*(\d+)", name.strip()):
        body = rf"{m[1]}[\s_-]?{m[2]}"
    else:
        body = r"[\s_-]+".join(re.escape(w) for w in name.split())
    return re.compile(rf"(?<![^\W\d]){body}(?!\w)", re.IGNORECASE)


def _course_patterns(course: CourseRef) -> list[tuple[str, re.Pattern[str]]]:
    labels = [course.code, course.name, *course.aliases]
    unique = list(dict.fromkeys(label for label in labels if label.strip()))
    return [(label, _name_pattern(label)) for label in unique]


def guess_course(
    names: Names, text: str, courses: list[CourseRef], context_course_id: int | None
) -> tuple[int | None, str | None]:
    patterns = [(c, _course_patterns(c)) for c in courses]

    def in_names(names: Names) -> tuple[int, str] | None:
        for name, where in names:
            for course, labelled in patterns:
                for label, pattern in labelled:
                    if pattern.search(name):
                        return course.id, f"“{label}” in the {where}"
        return None

    def in_text() -> tuple[int, str] | None:
        best: tuple[int, int, str] | None = None  # (matches, course id, most frequent label)
        for course, labelled in patterns:
            counts = [len(pattern.findall(text)) for _, pattern in labelled]
            total = sum(counts)
            if total and (best is None or total > best[0]):
                # Name the label found most often; on a tie the code/name beats an alias.
                top = max(range(len(counts)), key=lambda i: (counts[i], -i))
                best = (total, course.id, labelled[top][0])
        return (best[1], f"“{best[2]}” in the PDF") if best else None

    # Specific beats general: the file's own name and content come before the folders around
    # it (a zip named after one course can still contain another course's PDF).
    hit = in_names(names[:1]) or in_text() or in_names(names[1:])
    if hit:
        return hit
    if context_course_id is not None:
        return context_course_id, "the course you were viewing"
    return None, None


# --- Kind --------------------------------------------------------------------------------

# (kind, name pattern, first-page pattern). Order matters: "2025 exam solutions" is a past exam
# and "Solutions to exercise sheet 3" is a solution, not a sheet. Name patterns run on words().
_KINDS: list[tuple[str, str, str | None]] = [
    ("past_exam",
     r"\b(exams?|eksamen\w*|reeksamen\w*|re exam)\b",
     r"\b(reeksamen|eksamen|examination|re-exam)\b"),
    ("solution",
     r"\b(solutions?|løsning\w*|losning\w*|facit|answers?|svar)\b",
     r"\b(solutions?|løsning(er)?|facit)\b"),
    ("assignment",
     r"\b(assignments?|aflevering\w*|hand ?ins?|obligatorisk\w*|mandatory|hjemmeopgave\w*|portfolio)\b",
     r"\b(assignment|aflevering|hand[\s-]?in|obligatorisk|mandatory|hjemmeopgave)\b"),
    ("sheet",
     r"\b(exercises?|opgaver?|opgaveark|øvelse\w*|ovelse\w*|sheets?|ugesed+el|problems?|eksaminatorie\w*|tutorials?|worksheets?|lab|set)\b",
     r"\b(exercises?|opgaver?|øvelse\w*|ugesed+el|eksaminatorie\w*|problem set|tutorial)\b"),
    ("reading",
     r"\b(textbook|book|bog|reading|læsning|laesning|sections?|afsnit|kompendium)\b",
     None),
    ("lecture",
     r"\b(lectures?|forelæsning\w*|forelaesning\w*|slides?|lektion\w*|noter|notes|chapter|kapitel|handout)\b",
     r"\b(lecture|forelæsning|lektion)\b"),
]
_STRONG_TEXT_KINDS = {"past_exam", "solution", "assignment"}
_BOOK_PAGES = 100  # a long portrait PDF without other clues is most likely a book


def guess_kind(names: Names, head: str, landscape: bool, page_count: int = 1) -> tuple[str, str]:
    def in_names(names: Names) -> tuple[str, str] | None:
        for name, where in names:
            for kind, name_pattern, _ in _KINDS:
                if m := re.search(name_pattern, name):
                    return kind, f"“{m[0]}” in the {where}"
        return None

    if hit := in_names(names[:1]):
        return hit
    for kind, _, text_pattern in _KINDS:
        if kind in _STRONG_TEXT_KINDS and text_pattern and (m := re.search(text_pattern, head, re.IGNORECASE)):
            return kind, f"“{m[0]}” on the first page"
    # A 180-page portrait PDF is a book even when it sits in a folder called "Lecture".
    if page_count > _BOOK_PAGES and not landscape:
        return "reading", f"{page_count} pages, looks like a book"
    if hit := in_names(names[1:]):
        return hit
    if landscape:
        return "lecture", "slide-shaped pages"
    for kind, _, text_pattern in _KINDS:
        if text_pattern and (m := re.search(text_pattern, head, re.IGNORECASE)):
            return kind, f"“{m[0]}” on the first page"
    return "sheet", "portrait pages, no keywords"


# --- Week --------------------------------------------------------------------------------

_NAME_WEEK = re.compile(r"\b(uge|week|wk|w)\s?(\d{1,2})\b")
_TEXT_WEEK = re.compile(r"\b(uge|week)\s?(\d{1,2})\b", re.IGNORECASE)
_SHEET_NUMBER = re.compile(
    r"\b(?:sheets?|ark|opgaveark|ugesed+el|exercises?|opgaver?|øvelse\w*|problem set|set|sessions?|solutions?)\s?(?:nr\s?)?(\d{1,2})\b"
)
_SHEET_KINDS = {"sheet", "solution", "assignment"}

_MONTHS = {
    "januar": 1, "january": 1, "jan": 1, "februar": 2, "february": 2, "feb": 2,
    "marts": 3, "march": 3, "mar": 3, "april": 4, "apr": 4, "maj": 5, "may": 5,
    "juni": 6, "june": 6, "jun": 6, "juli": 7, "july": 7, "jul": 7, "august": 8, "aug": 8,
    "september": 9, "sept": 9, "sep": 9, "oktober": 10, "october": 10, "okt": 10, "oct": 10,
    "november": 11, "nov": 11, "december": 12, "dec": 12,
}
_MONTH = "|".join(sorted(_MONTHS, key=len, reverse=True))
_DATE_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("ymd", re.compile(r"\b(20\d\d)-(\d{1,2})-(\d{1,2})\b")),
    ("dmy", re.compile(r"\b(\d{1,2})[./-](\d{1,2})[./-](20\d\d)\b")),  # Danish day-first: 8/9-2026
    ("d_month", re.compile(rf"\b(\d{{1,2}})\.?\s+({_MONTH})\.?(?:,?\s+(20\d\d))?\b", re.IGNORECASE)),
    ("month_d", re.compile(rf"\b({_MONTH})\.?\s+(\d{{1,2}})(?:st|nd|rd|th)?(?:,?\s+(20\d\d))?\b", re.IGNORECASE)),
]


def _interpret_week_number(n: int, danish: bool, weeks: list[Week]) -> tuple[Week, str] | None:
    """'uge 37' is a calendar (ISO) week number; 'week 3' in English courses usually means the
    3rd teaching week. When only one reading fits this semester, use that one."""
    iso = next((w for w in weeks if w.iso_week == n), None)
    teaching = next((w for w in weeks if w.teaching_no == n), None)
    if iso is not None and iso.kind == "exam" and teaching is not None:
        iso = None  # "uge 2" in an autumn course means teaching week 2, not January
    readings = [(iso, "calendar week"), (teaching, "teaching week")]
    if not danish:
        readings.reverse()
    for week, label in readings:
        if week is not None:
            return week, label
    return None


def _dates_in(text: str, weeks: list[Week]) -> list[tuple[int, date]]:
    """All dates inside the semester found in text, as (position, date)."""
    years = sorted({w.start.year for w in weeks} | {w.start.year + 1 for w in weeks[-1:]})
    found: list[tuple[int, date]] = []
    for kind, pattern in _DATE_PATTERNS:
        for m in pattern.finditer(text):
            if kind == "ymd":
                parts = [(int(m[1]), int(m[2]), int(m[3]))]
            elif kind == "dmy":
                parts = [(int(m[3]), int(m[2]), int(m[1]))]
            elif kind == "d_month":
                month = _MONTHS[m[2].lower()]
                parts = [(int(y), month, int(m[1])) for y in ([m[3]] if m[3] else years)]
            else:
                month = _MONTHS[m[1].lower()]
                parts = [(int(y), month, int(m[2])) for y in ([m[3]] if m[3] else years)]
            for y, mo, d in parts:
                try:
                    candidate = date(y, mo, d)
                except ValueError:
                    continue
                if week_containing(weeks, candidate):
                    found.append((m.start(), candidate))
    return sorted(found)


def guess_week(
    names: Names, pdf: PdfFacts, kind: str, weeks: list[Week], today: date
) -> tuple[Week | None, str | None]:
    def week_in_names():
        for name, where in names:
            if (m := _NAME_WEEK.search(name)) and (hit := _interpret_week_number(int(m[2]), m[1] == "uge", weeks)):
                return hit[0], f"“{m[0]}” in the {where} ({hit[1]})"

    def week_in_text():
        # Only the top of the first page: "Discussion in Week 37" is a header, while "the course
        # ends around week 43" further down is not about this file.
        head = pdf.text[:600]
        if (m := _TEXT_WEEK.search(head)) and (hit := _interpret_week_number(int(m[2]), m[1].lower() == "uge", weeks)):
            return hit[0], f"“{m[0]}” in the PDF ({hit[1]})"

    def written_date():
        sources = [
            (PurePath(pdf.filename).stem.replace("_", " "), "filename"),
            (pdf.folder.replace("_", " "), "folder name"),
            (pdf.text, "PDF"),
        ]
        for source, where in sources:
            if dates := _dates_in(source, weeks):
                d = dates[0][1]
                return week_containing(weeks, d), f"date {d.day} {d:%b} in the {where}"

    def creation_date():
        # Lecturers usually make a PDF the week it's used. Old dates (material reused from
        # previous years) fall outside the semester and are ignored.
        if pdf.created and (week := week_containing(weeks, pdf.created)):
            return week, f"PDF created {pdf.created.day} {pdf.created:%b}"

    def sheet_number():
        if kind in _SHEET_KINDS:
            for name, where in names:
                if (m := _SHEET_NUMBER.search(name)) and (
                    week := next((w for w in weeks if w.teaching_no == int(m[1])), None)
                ):
                    return week, f"“{m[0]}” in the {where} → teaching week {m[1]}"

    def this_week():
        if week := week_containing(weeks, today):
            return week, "this week"

    # Sheets announce their week ("Opgaver til uge 38"); lectures are better dated by when
    # they were written, and their text often mentions other weeks.
    if kind in _SHEET_KINDS:
        order = [week_in_names, week_in_text, written_date, creation_date, sheet_number, this_week]
    else:
        order = [week_in_names, written_date, creation_date, week_in_text, this_week]
    for rule in order:
        if hit := rule():
            return hit
    return None, None


# --- Title -------------------------------------------------------------------------------

# Titles that name the tool that made the PDF rather than its content
_JUNK_TITLE = re.compile(
    r"^(untitled.*|document\s*\d*|presentation\s*\d*|slide\s*\d+|powerpoint presentation|title|xournal\+\+|slidev)$",
    re.IGNORECASE,
)


def guess_title(filename: str, pdf_title: str | None) -> str:
    if pdf_title:
        t = re.sub(r"^microsoft (word|powerpoint) - ", "", pdf_title.strip(), flags=re.IGNORECASE)
        t = re.sub(r"\.(docx?|pptx?|tex|dvi|pdf|xopp)$", "", t, flags=re.IGNORECASE).strip()
        t = re.sub(r"\s+\|\s+[^|]{1,30}$", "", t)  # "Exercise sheet W38 | Courses" (web page printouts)
        if len(t) >= 4 and not _JUNK_TITLE.match(t):
            return t[:256]
    stem = re.sub(r"_+", " ", PurePath(filename).stem)
    return re.sub(r"\s+", " ", stem).strip()[:256] or "Untitled"
