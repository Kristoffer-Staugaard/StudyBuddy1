"""StudyBuddy as an MCP server, so Claude Desktop can be the tutor (using your Claude plan,
no API key).

Claude Desktop starts this as a subprocess and talks to it over stdin/stdout:

    python -m studybuddy.mcp_server

It reads the same database and files as the web app (the web app doesn't need to be running,
except to open the links it hands out). Nothing may be printed to stdout: that's the protocol.
"""

import re
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import date
from typing import Literal
from zoneinfo import ZoneInfo

import pymupdf
from fastapi import HTTPException
from mcp.server.mcpserver import Image, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import ToolAnnotations
from sqlalchemy import select
from sqlalchemy.orm import Session

from studybuddy import backups, book_exercises, books, inbox, notes, pages, practice, sheets, storage, timetable
from studybuddy import run_python as python_runner
from studybuddy.config import settings
from studybuddy.db import SessionLocal
from studybuddy.models import GRADED_KINDS, Course, Exercise, Material, NoteBlock, ProblemImage, Semester, Sheet, Topic
from studybuddy.schemas import ExerciseSpecIn, ExerciseUpdate
from studybuddy.weeks import pick_current, week_containing

INSTRUCTIONS = """\
You are the user's study tutor for their university courses. Through StudyBuddy you can see their \
course PDFs (lecture slides, exercise sheets, readings, past exams), which exercises they have \
done, and their own answers (notes, code, photos of handwritten work).

How to tutor:
- Look things up instead of guessing. Before helping with an exercise, read it (get_sheet, then \
read_pages) and the lecture pages it builds on (search_material, or the week's lectures). When an \
idea comes from the material, say where ("Lecture 4, p. 3") and include the link.
- Start with a hint or a guiding question, not the answer. Escalate step by step (nudge, then the \
key idea, then an outline). Give a full solution only when the user explicitly asks for one.
- When checking an attempt (get_my_work), be a strict but kind examiner: solve it yourself first, \
compare step by step, point out the first real error precisely, and don't call something correct \
unless it is. Don't just agree.
- Answer in the language the user writes in. Use the course's own terms (Danish ones for courses \
taught in Danish). Write math in LaTeX.
- Pages that are handwritten or scanned come back as images: read them carefully.
- Many exercises are from the course textbook; their labels read section.exercise plus parts \
("1.5.9ab" = section 1.5, exercise 9, parts a and b). Open them with find_in_book. A label like \
"2.1.11 (v8:7)" means the user's copy is a different edition: there it's exercise 7 of section 2.1.

Graded work (hand-ins, tests, quizzes) is marked in tool results and always wins over the rules above:
- "HINTS ONLY": explain the underlying concepts and give hints. Never give a solution, or a \
step-by-step that amounts to one, even if the user asks.
- "NO AI": don't help with that item at all; say that it's off limits.

Keep their progress in sync: when they say they've finished an exercise, offer to mark it with \
update_exercise (done on their own, with hints, or after seeing the solution).

Practice sets are the user's own problems (the app's Practice page), outside the teachers' sheets; \
they never count towards progress, and full help is fine. When the user wants practice on a topic, \
look at how the course teaches it (search_material, lectures), then create_practice_set with \
problems in the course's language and notation, easy to hard, without solutions; give them the \
link. They solve them in the app; check their answers with get_my_work when they ask. \
list_practice_sets finds earlier sets, add_practice_problems adds more. Tests (the app's Tests \
page, official itslearning tests) are graded work: never make practice that answers a test's \
questions.

Notes (the app's Notes page) are each course's topics, with concept notes and cheat-sheet rows, \
made from the course material: the prompt "Make notes for new lectures" writes them and "Check new \
notes" checks them, in a separate chat. They must never contain anything false: say only what the \
material says, cite the exact pages, and never change what the user wrote or edited (the tools \
refuse it). StudyBuddy checks propositional logic itself by truth table and refuses notes that fail. \
A programming course without lectures (notes_overview says so) takes its notes from the concepts \
its exercise sheets practise, written in general form, with cheat-sheet rules as Python code; \
run every code example with run_python before writing or passing it.\
"""

server = MCPServer("StudyBuddy", instructions=INSTRUCTIONS)

READ_ONLY = ToolAnnotations(readOnlyHint=True, openWorldHint=False)
CREATES = ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False)
WRITES = ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=False)

LANGUAGES = {"da": "Danish", "en": "English"}
MAX_TEXT_PAGES = 12
MAX_IMAGES = 4

session_factory = SessionLocal  # tests swap this for a test database


@contextmanager
def _db() -> Iterator[Session]:
    with session_factory() as db:
        yield db


# --- Lookups -------------------------------------------------------------------------------


def _semester(db: Session) -> Semester:
    sem = pick_current(list(db.scalars(select(Semester))), date.today())
    if sem is None:
        raise ToolError("StudyBuddy has no semesters yet.")
    return sem


def _course(db: Session, name: str) -> Course:
    sem = _semester(db)
    wanted = name.strip().lower()
    for c in sem.courses:
        labels = [c.code, c.name, *c.aliases]
        if any(wanted == label.lower() for label in labels) or wanted in c.name.lower():
            return c
    codes = ", ".join(f"{c.code} ({c.name})" for c in sem.courses)
    raise ToolError(f"No course matches '{name}'. Courses this semester: {codes}")


def _get[T](db: Session, model: type[T], id: int) -> T:
    obj = db.get(model, id)
    if obj is None:
        raise ToolError(f"There's no {model.__name__.lower()} with id {id}.")
    return obj


def _link(path: str) -> str:
    return settings.app_url.rstrip("/") + path


def _week(sem: Semester, start: date) -> str:
    w = week_containing(sem.weeks(), start)
    if w is None:
        return start.isoformat()
    what = f"teaching week {w.teaching_no}" if w.kind == "teaching" else ("break" if w.kind == "break" else "exam period")
    return f"week {w.iso_week} ({what})"


def _workspace(db: Session, sheet: Sheet, exercise: Exercise | None = None) -> str:
    """Link to the sheet in the app (a practice set without a course opens in the current semester)."""
    slug = sheet.course.semester.slug if sheet.course else _semester(db).slug
    return _link(f"/s/{slug}/w/{sheet.id}" + (f"?e={exercise.id}" if exercise else ""))


def _policy(sheet: Sheet | None) -> str | None:
    if sheet is None or sheet.kind not in GRADED_KINDS:
        return None
    if sheet.ai_policy == "no_ai":
        return f"⚠ GRADED WORK, NO AI: “{sheet.title}” is graded and AI help isn't allowed. Don't help with it."
    if sheet.ai_policy == "hints_only":
        return (
            f"⚠ GRADED WORK, HINTS ONLY: “{sheet.title}” is graded. Explain concepts and give hints; "
            "never a solution or a step-by-step that amounts to one, even if asked."
        )
    return f"Graded work: “{sheet.title}” (the user allows full help)."


def _status(status: str, confidence: str | None) -> str:
    if status == "done":
        return {"solo": "done on their own", "hints": "done with hints", "solution": "done after seeing the solution"}.get(
            confidence or "", "done"
        )
    return status.replace("_", " ")


def _parse_pages(spec: str, page_count: int) -> list[int]:
    result: list[int] = []
    for part in spec.replace(" ", "").split(","):
        if not part:
            continue
        a, _, b = part.partition("-")
        try:
            start, end = int(a), int(b or a)
        except ValueError:
            raise ToolError(f"Can't read the page range '{spec}'. Use e.g. '1-3' or '2,5'.")
        result.extend(range(max(1, start), min(page_count, end) + 1))
    return sorted(set(result))


def _render(material: Material, page_no: int, max_side: int = 1300) -> bytes:
    with pymupdf.open(storage.absolute(material.file_path)) as doc:
        page = doc[page_no - 1]
        zoom = max_side / max(page.rect.width, page.rect.height)
        return page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom)).tobytes("jpeg", jpg_quality=78)


def _http(fn, *args):
    """Reuse the web API's functions; turn their HTTP errors into tool errors."""
    try:
        return fn(*args)
    except HTTPException as e:
        raise ToolError(str(e.detail))


# --- Tools ---------------------------------------------------------------------------------


@server.tool(annotations=READ_ONLY)
def overview() -> str:
    """Start here: this week, how far behind the user is per course, and upcoming deadlines."""
    with _db() as db:
        sem = _semester(db)
        today = date.today()
        p = sheets.semester_progress(sem.slug, today, db)
        week = week_containing(sem.weeks(), today)
        lines = [f"StudyBuddy · {sem.name} · {today:%A %-d %B %Y}"]
        if week:
            lines.append(f"Now: {_week(sem, week.start)}")
        if p.overall_weeks_behind is not None:
            lines.append(f"Overall: ≈{p.overall_weeks_behind} weeks behind (ECTS-weighted)")
        lines.append("")
        for cp in p.courses:
            c = next(c for c in sem.courses if c.id == cp.course_id)
            if cp.state == "no_sheets":
                state = "no exercise sheets yet"
            elif cp.state == "behind":
                n, t = cp.sheets_behind, cp.tests_overdue
                parts = [f"≈{cp.weeks_behind} weeks behind, {n} sheet{'' if n == 1 else 's'} to catch up"] if n else []
                parts += [f"{t} test{'' if t == 1 else 's'} past the deadline and not done"] if t else []
                state = "behind: " + "; ".join(parts)
            else:
                state = cp.state.replace("_", " ")
            this_week = f", this week's sheets {round(100 * cp.current_done / cp.current_total)}% done" if cp.current_total else ""
            language = " / ".join(LANGUAGES.get(code, code) for code in c.language.split("/"))
            lines.append(f"- {c.code} {c.name} ({c.ects:g} ECTS, taught in {language}): {state}{this_week}")
        open_tests = [d for d in p.tests if d.status not in ("done", "skipped")]
        if open_tests:
            lines += ["", "Tests on itslearning, not done yet:"]
            for d in open_tests[:8]:
                c = next(c for c in sem.courses if c.id == d.course_id)
                policy = {"no_ai": "NO AI", "hints_only": "hints only", "full": "full help"}[d.ai_policy]
                late = " — PAST THE DEADLINE" if d.due_at.date() < today else ""
                covers = f" · covers: {d.covers}" if d.covers else ""
                lines.append(f"- {d.due_at:%a %-d %b %H:%M}: {c.code} {d.title} (sheet {d.sheet_id}, AI: {policy}){late}{covers}")
        open_deadlines = [d for d in p.deadlines if d.status != "done" and d.due_at.date() >= today]
        if open_deadlines:
            lines += ["", "Upcoming deadlines:"]
            for d in open_deadlines[:8]:
                c = next(c for c in sem.courses if c.id == d.course_id)
                sheet = db.get(Sheet, d.sheet_id)
                policy = {"no_ai": "NO AI", "hints_only": "hints only", "full": "full help"}[sheet.ai_policy]
                lines.append(f"- {d.due_at:%a %-d %b %H:%M}: {c.code} {d.title} (sheet {d.sheet_id}, AI: {policy})")
        timetable.sync(db)  # at most once an hour; does nothing without a calendar link
        classes = timetable.with_links(db, timetable.upcoming(db, sem, days=7))
        if classes:
            tz = ZoneInfo(settings.timezone)
            lines += ["", "Classes in the next 7 days (itslearning timetable):"]
            for s in classes[:14]:
                c = next(c for c in sem.courses if c.id == s.course_id)
                what = {"lecture": "lecture", "exercise_class": "exercise class", "lab": "lab"}.get(s.kind, "class")
                line = f"- {s.starts_at.astimezone(tz):%a %-d %b %H:%M} {c.code} {what}, {s.room}"
                if s.cancelled:
                    line += ": CANCELLED"
                elif s.topic:
                    line += ": " + " ".join(s.topic.split())[:160]
                if s.links:
                    line += " [" + ", ".join(f"{link.type} {link.id}" for link in s.links[:3]) + "]"
                lines.append(line)
        # As of the web app's last look at Downloads. Downloads with no recognised course are left
        # out: they may well be private files that aren't course material.
        waiting = [i for i in inbox.items(db, sem, today) if i.course_ids]
        if waiting:
            lines += ["", "New downloads in the Inbox, not added yet (the user adds them in the app via Inbox):"]
            for i in waiting[:6]:
                codes = ", ".join(c.code for c in sem.courses if c.id in i.course_ids)
                n = len(i.new)
                lines.append(f"- {i.name}: {n} new PDF{'' if n == 1 else 's'} ({codes})")
        lines += ["", f"App: {_link('/s/' + sem.slug)}"]
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def list_sheets(course: str, which: Literal["open", "all"] = "open") -> str:
    """Exercise sheets and graded items of a course (code like "DS820" or the course name),
    with ids and how much is done. "open" leaves out finished ones."""
    with _db() as db:
        c = _course(db, course)
        rows = db.scalars(
            select(Sheet).where(Sheet.course_id == c.id, Sheet.kind != "practice").order_by(Sheet.week_start, Sheet.id)
        ).all()
        lines = [f"{c.code} {c.name}: sheets"]
        for s in rows:
            counted = [e for e in s.exercises if not e.optional and e.status != "skipped"]
            done = sum(e.status == "done" for e in counted)
            finished = s.status == "done" if (s.kind in GRADED_KINDS or not s.exercises) else done >= len(counted)
            if which == "open" and finished:
                continue
            progress = f"{done}/{len(counted)} exercises done" if s.exercises else ("done" if s.status == "done" else "not split into exercises")
            graded = f", {'TEST' if s.kind == 'test' else 'GRADED'} due {s.due_at:%-d %b %H:%M}" if s.kind in GRADED_KINDS and s.due_at else ""
            lines.append(f"- sheet {s.id}: “{s.title}”, {_week(c.semester, s.week_start)}, {progress}{graded}")
        if len(lines) == 1:
            lines.append("(nothing open)" if which == "open" else "(no sheets)")
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def get_sheet(sheet_id: int) -> str:
    """One sheet: its exercises (with ids and status), its PDF, and the same week's lectures and
    readings. Read the exercise text itself with read_pages on the sheet's PDF."""
    with _db() as db:
        s = _get(db, Sheet, sheet_id)
        c = s.course
        if s.kind == "practice":
            tags = f" · tags: {', '.join(s.tags)}" if s.tags else ""
            lines = [f"Practice set {s.id}: “{s.title}” · {f'{c.code} {c.name}' if c else 'no course'}{tags} (the user's own problems)"]
            for e in s.exercises:
                lines.append(f"- problem {e.label} (exercise {e.id}): {_status(e.status, e.confidence)}")
                if e.prompt_md.strip():
                    lines.append(f"  Problem text:\n{e.prompt_md}")
            lines.append(f"Workspace: {_workspace(db, s)}")
            return "\n".join(lines)
        lines = [f"Sheet {s.id}: “{s.title}” · {c.code} {c.name} · {_week(c.semester, s.week_start)}"]
        if policy := _policy(s):
            lines.append(policy)
        if s.covers:
            lines.append(f"What it covers (the user's note): {s.covers}")
        if s.score is not None:
            lines.append(f"Score: {s.score:g}" + (f" of {s.score_max:g}" if s.score_max else ""))
        if s.material:
            lines.append(f"PDF: material {s.material.id}, {s.material.page_count} pages · {_link(f'/s/{c.semester.slug}/m/{s.material.id}')}")
        else:
            lines.append("No PDF for this sheet.")
        if s.exercises:
            lines.append("Exercises (labels like 1.1.13aceg = textbook section 1.1, exercise 13, parts a, c, e, g):")
            if s.book:
                lines.append(f"They're from the textbook “{s.book.title}” (material {s.book.id}); pages below.")
            for e in s.exercises:
                extra = " (optional)" if e.optional else ""
                ref = book_exercises.locate(e) if s.book else {}
                if ref.get("found"):
                    extra += f" · book {ref['number']}, p. {ref['page']}"
                lines.append(f"- {e.label} (exercise {e.id}): {_status(e.status, e.confidence)}{extra}")
                if e.prompt_md.strip() and s.ai_policy != "no_ai":
                    lines.append(f"  Question text (written or pasted in by the user):\n{e.prompt_md}")
            db.commit()  # keep the looked-up book locations
        else:
            lines.append(f"Not split into exercises (status: {_status(s.status, s.confidence)}).")
        nearby = [
            m for m in c.materials
            if m.week_start == s.week_start and m.kind in ("lecture", "reading", "solution") and m.id != s.material_id
        ]
        if nearby:
            lines.append("Same week's material:")
            lines += [f"- material {m.id}: {m.kind} “{m.title}” ({m.page_count} pages)" for m in nearby]
        lines.append(f"Workspace: {_link(f'/s/{c.semester.slug}/w/{s.id}')}")
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def list_material(
    course: str, kind: Literal["lecture", "sheet", "solution", "assignment", "past_exam", "reading", "other"] | None = None
) -> str:
    """All PDFs of a course with ids, newest week first. kind: lecture, sheet, solution,
    assignment, past_exam, reading or other."""
    with _db() as db:
        c = _course(db, course)
        rows = sorted(c.materials, key=lambda m: (m.week_start, m.id), reverse=True)
        rows = [m for m in rows if kind is None or m.kind == kind]
        lines = [f"{c.code} {c.name}: {len(rows)} PDFs"]
        lines += [f"- material {m.id}: {m.kind} “{m.title}”, {_week(c.semester, m.week_start)}, {m.page_count} pages" for m in rows]
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def search_material(query: str, course: str | None = None) -> str:
    """Find pages in the course PDFs that mention the query (all words; falls back to any).
    Handwritten pages have no text and can't be found this way: look at the week's lectures."""
    with _db() as db:
        sem = _semester(db)
        courses = [_course(db, course)] if course else sem.courses
        materials = {m.id: m for c in courses for m in c.materials}
        pages.ensure_index(db)
        hits = pages.search(db, query, list(materials), limit=60)
        if not hits:
            return f"No pages mention “{query}”."
        # Group by PDF (slide decks repeat content across slides), best match first.
        grouped: dict[int, list[pages.Hit]] = {}
        for h in hits:
            grouped.setdefault(h.material_id, []).append(h)
        lines = [f"PDFs mentioning “{query}” (best match first):"]
        for material_id, group in list(grouped.items())[:10]:
            m = materials[material_id]
            best = group[0]
            more = ", ".join(str(h.page_no) for h in group[1:8])
            lines.append(
                f"- material {m.id}: {m.course.code} {m.kind} “{m.title}”, {_week(sem, m.week_start)}\n"
                f"  p. {best.page_no}: {best.snippet} · {_link(f'/s/{sem.slug}/m/{m.id}#page={best.page_no}')}"
                + (f"\n  also p. {more}" if more else "")
            )
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def find_in_book(course: str, section: str, exercise: int | None = None) -> str:
    """Look up an exercise or section in the course's textbook PDF.
    - Books with numbered sections (Rosen, Nicholson): section "1.5", exercise 9. If a label says
      "(v8:N)", pass N: that's the number in the user's (8th) edition. Without an exercise you get
      the section's pages.
    - Books that number exercises by chapter (OpenIntro: "3.22 Exit poll"): section "3.22", or
      section "3" with exercise 22.
    The result includes the exercise's title where the book has one: check it matches the sheet."""
    with _db() as db:
        c = _course(db, course)
        section = section.strip()
        readings = sorted((m for m in c.materials if m.kind == "reading"), key=lambda m: m.page_count, reverse=True)
        for m in readings:
            link = lambda page, m=m: _link(f"/s/{c.semester.slug}/m/{m.id}#page={page}")  # noqa: E731
            with pymupdf.open(storage.absolute(m.file_path)) as doc:
                edition = (doc.metadata or {}).get("title") or m.title
                header = f"{m.title} (material {m.id}; PDF title: {edition})"
                if books.has_sections(doc) and (sec := books.find_section(doc, section)):
                    lines = [header, f"Section {sec.number} {sec.title}: pages {sec.first_page}-{sec.last_page} · {link(sec.first_page)}"]
                    if (start := books.exercises_start(doc, sec)) is not None:
                        lines.append(f"Exercises for {sec.number} start on page {start} · {link(start)}")
                    if exercise is not None:
                        ex = books.find_exercise(doc, sec.number, exercise)
                        lines += _exercise_lines(ex, link) if ex else [
                            f"Couldn't find exercise {exercise} of section {sec.number}; read the exercise pages above."
                        ]
                    return "\n".join(lines)
                label = f"{section}.{exercise}" if exercise is not None else section
                if re.fullmatch(r"\d+\.\d+", label) and (ex := books.find_numbered_exercise(doc, label)):
                    return "\n".join([header, *_exercise_lines(ex, link)])
        raise ToolError(
            f"Couldn't find {section}{'' if exercise is None else f' exercise {exercise}'} in a {c.code} textbook. "
            "Try search_material with the exercise's title, or list_material(course, 'reading')."
        )


def _exercise_lines(ex: books.BookExercise, link) -> list[str]:
    star = " (marked difficult in the book)" if ex.starred else ""
    title = f" “{ex.title}”" if ex.title else ""
    return [
        f"Exercise {ex.label}{title}{star}, page {'-'.join(map(str, ex.pages))} · {link(ex.pages[0])}:",
        ex.text,
        "(Formulas can be garbled in extracted text; use read_pages with as_images=True to see the page.)",
    ]


@server.tool(annotations=READ_ONLY)
def read_pages(material_id: int, pages_spec: str = "1-3", as_images: bool = False) -> list[str | Image]:
    """Read pages of a PDF, e.g. pages_spec "1-3" or "2,5". Returns the text; pages without
    text (handwriting, scans) come back as images. Set as_images for formulas, diagrams or
    tables whose text extraction looks garbled. At most 12 pages (4 as images) per call."""
    with _db() as db:
        m = _get(db, Material, material_id)
        if m.sheet is not None and m.sheet.ai_policy == "no_ai" and m.sheet.kind in GRADED_KINDS:
            return [_policy(m.sheet) or ""]
        wanted = _parse_pages(pages_spec, m.page_count)[:MAX_TEXT_PAGES]
        if not wanted:
            raise ToolError(f"“{m.title}” has pages 1-{m.page_count}.")
        texts = pages.page_texts(db, m.id, wanted)
        if len(texts) < len(wanted):  # not indexed yet
            pages.index_material(db, m)
            db.commit()
            texts = pages.page_texts(db, m.id, wanted)

        header = f"Material {m.id}: {m.course.code} {m.kind} “{m.title}”, {_week(m.course.semester, m.week_start)}, {m.page_count} pages"
        out: list[str | Image] = [header]
        if policy := _policy(m.sheet):
            out.append(policy)
        images = 0
        for n in wanted:
            link = _link(f"/s/{m.course.semester.slug}/m/{m.id}#page={n}")
            page_text = texts.get(n, "")
            if as_images or pages.needs_image(page_text):
                if images < MAX_IMAGES:
                    out.append(f"--- Page {n} (image) · {link}")
                    out.append(Image(data=_render(m, n), format="jpeg"))
                    images += 1
                else:
                    out.append(f"--- Page {n}: more images than fit in one call; ask for it separately.")
            else:
                out.append(f"--- Page {n} · {link}\n{page_text}")
        return out


@server.tool(annotations=READ_ONLY)
def get_my_work(exercise_id: int) -> list[str | Image]:
    """The user's own answer to an exercise: notes (Markdown/LaTeX), code with its last output,
    and photos of handwritten work. Use it to check their attempt."""
    with _db() as db:
        e = _get(db, Exercise, exercise_id)
        s = e.sheet
        out: list[str | Image] = [
            f"Exercise {e.label} (id {e.id}) on “{s.title}”, {s.course.code if s.course else 'practice, no course'}: "
            f"{_status(e.status, e.confidence)}"
        ]
        if policy := _policy(s):
            out.append(policy)
        if e.prompt_md.strip() and s.ai_policy != "no_ai":  # like read_pages: no-AI work isn't shown
            out.append(f"The problem (written or pasted in by the user):\n{e.prompt_md}")
            # Screenshots in it (![](/api/problem-images/<id>)), in order, as images.
            shots = [db.get(ProblemImage, int(i)) for i in re.findall(r"/api/problem-images/(\d+)", e.prompt_md)]
            shots = [p for p in shots if p is not None and p.exercise_id == e.id]
            for i, shot in enumerate(shots[:MAX_IMAGES], 1):
                out.append(f"Screenshot {i} in the problem (/api/problem-images/{shot.id}):")
                out.append(Image(data=storage.absolute(shot.file_path).read_bytes(), format="jpeg"))
        a = e.answer
        if a and a.notes_md.strip():
            out.append(f"Notes:\n{a.notes_md}")
        if a and a.code.strip():
            out.append(f"Code ({a.code_language}):\n```{a.code_language}\n{a.code}\n```")
            if a.code_output.strip():
                out.append(f"Output of the last run:\n```\n{a.code_output}\n```")
        for i, photo in enumerate(e.photos[:MAX_IMAGES], 1):
            out.append(f"Photo {i} of their handwritten work:")
            out.append(Image(data=storage.absolute(photo.file_path).read_bytes(), format="jpeg"))
        if len(e.photos) > MAX_IMAGES:
            out.append(f"(+{len(e.photos) - MAX_IMAGES} more photos not shown)")
        if not (a and (a.notes_md.strip() or a.code.strip())) and not e.photos:
            out.append("No work saved yet for this exercise.")
        out.append(f"Workspace: {_workspace(db, s, e)}")
        return out


@server.tool(annotations=WRITES)
def update_exercise(
    exercise_id: int,
    status: Literal["not_started", "in_progress", "done", "skipped"],
    confidence: Literal["solo", "hints", "solution"] | None = None,
) -> str:
    """Record progress on an exercise. For "done", confidence says how: solo (on their own),
    hints, or solution (after seeing the solution). Only do this when the user says so."""
    with _db() as db:
        e = _http(sheets.update_exercise, exercise_id, ExerciseUpdate(status=status, confidence=confidence), db)
        return f"Exercise {e.label} on “{e.sheet.title}” is now: {_status(e.status, e.confidence)}."


@server.tool(annotations=WRITES)
def add_exercises(sheet_id: int, spec: str) -> str:
    """Split a sheet into exercises, like the app's quick entry: "1-6, 7a-c, (8)" (ranges,
    lettered parts, parentheses = optional). For textbook references use labels like
    "1.1.13ace" (section 1.1, exercise 13, parts a, c, e). Read the sheet first."""
    with _db() as db:
        s = _http(sheets.add_exercises, sheet_id, ExerciseSpecIn(spec=spec), db)
        labels = ", ".join(e.label for e in s.exercises)
        return f"“{s.title}” now has {len(s.exercises)} exercises: {labels}"


# --- Practice sets ---------------------------------------------------------------------------

_PROBLEM_FORMAT = (
    "Each problem is Markdown, shown in the app as a document: math as $x^2$ inside a sentence (no "
    "space just inside the dollars) and $$…$$ as a paragraph of its own (\\(…\\) and \\[…\\] are "
    "converted); code in ``` fences with its language (```python, ```r); lists and tables as usual. "
    "No solutions or answers in the text."
)


def _practice_set(db: Session, sheet_id: int) -> Sheet:
    s = _get(db, Sheet, sheet_id)
    if s.kind != "practice":
        raise ToolError(f"Sheet {sheet_id} (“{s.title}”) isn't a practice set; only practice sets can get problems from you.")
    return s


def _problem_lines(db: Session, s: Sheet, exercises: list[Exercise]) -> list[str]:
    return [f"- problem {e.label} (exercise {e.id}): {_workspace(db, s, e)}" for e in exercises]


def _checked(problems: list[str]) -> list[str]:
    texts = [practice.editor_markdown(p) for p in problems if p.strip()]
    if not texts:
        raise ToolError("Give at least one problem.")
    if len(texts) > 30 or any(len(t) > 20_000 for t in texts):
        raise ToolError("At most 30 problems of up to 20,000 characters each per call.")
    return texts


@server.tool(
    annotations=CREATES,
    description=(
        "Make a practice set in StudyBuddy: problems for the user to work on in the app (practice never counts "
        'towards progress). course: a course like "DS820", or leave out for general practice. tags: one to three '
        'short topic tags, e.g. ["induction", "proofs"]; reuse tags the user already has (list_practice_sets). '
        "Returns a link to each problem. " + _PROBLEM_FORMAT
    ),
)
def create_practice_set(title: str, problems: list[str], course: str | None = None, tags: list[str] | None = None) -> str:
    with _db() as db:
        texts = _checked(problems)
        if not title.strip() or len(title) > 256:
            raise ToolError("Give the set a title of up to 256 characters.")
        if len(tags or []) > 12:
            raise ToolError("Give at most 12 tags.")
        s = practice.make_practice_set(db, title, _course(db, course) if course else None, texts, tags=tags, made_by="tutor")
        tagged = f", tags {', '.join(s.tags)}" if s.tags else ""
        lines = [f"Made practice set {s.id}: “{s.title}” ({s.course.code if s.course else 'no course'}{tagged}), {len(texts)} problems:"]
        return "\n".join(lines + _problem_lines(db, s, s.exercises) + [f"Open it: {_workspace(db, s)}"])


@server.tool(
    annotations=CREATES,
    description="Add problems to the end of an existing practice set (sheet_id from list_practice_sets). " + _PROBLEM_FORMAT,
)
def add_practice_problems(sheet_id: int, problems: list[str]) -> str:
    with _db() as db:
        s = _practice_set(db, sheet_id)
        added = practice.add_problems(s, _checked(problems))
        db.commit()
        return "\n".join([f"Added {len(added)} problems to “{s.title}”:"] + _problem_lines(db, s, added))


@server.tool(annotations=READ_ONLY)
def list_practice_sets(course: str | None = None) -> str:
    """The user's practice sets (newest first), with ids and how many problems are done. course
    filters by a course like "DS820". Read one with get_sheet, an answer with get_my_work."""
    with _db() as db:
        query = select(Sheet).where(Sheet.kind == "practice").order_by(Sheet.created_at.desc(), Sheet.id.desc())
        if course:
            query = query.where(Sheet.course_id == _course(db, course).id)
        sets = db.scalars(query).all()
        if not sets:
            return "No practice sets" + (f" for {course}." if course else " yet.")
        lines = ["Practice sets (the user's own problems, newest first):"]
        for s in sets[:40]:
            done = sum(e.status == "done" for e in s.exercises)
            lines.append(
                f"- set {s.id}: “{s.title}” · {s.course.code if s.course else 'no course'} · "
                + (f"tags {', '.join(s.tags)} · " if s.tags else "")
                + f"{done}/{len(s.exercises)} done · made {s.created_at:%-d %b}{' by you (the tutor)' if s.made_by == 'tutor' else ''} · "
                f"{_workspace(db, s)}"
            )
        return "\n".join(lines)


# --- Notes: topics, concept notes and cheat-sheet rows -----------------------------------------


def _notes_call(fn, *args):
    try:
        return fn(*args)
    except notes.NoteError as e:
        raise ToolError(str(e)) from None


def _check_text(b: NoteBlock) -> str:
    status = {"unchecked": "WAITING FOR A CHECK", "checked": "checked", "failed": "FAILED A CHECK"}[b.check_status]
    if b.check_note:
        status += f" ({b.check_note})"
    if b.truth_table:
        status += f" · truth table: {b.truth_table}"
    return status


@server.tool(annotations=READ_ONLY)
def notes_overview(course: str | None = None) -> str:
    """Notes so far: each course's topics (ids, textbook sections, blocks and their checks), the
    lectures until this week without notes yet, and how many blocks are waiting for a check. course: e.g. "DS820";
    leave out for all courses this semester."""
    with _db() as db:
        courses = [_course(db, course)] if course else _semester(db).courses
        lines = []
        for c in courses:
            topics = db.scalars(select(Topic).where(Topic.course_id == c.id).order_by(Topic.sort)).all()
            lines.append(f"{c.code} {c.name}:")
            if not topics:
                lines.append("  No topics yet.")
            for t in topics:
                waiting = sum(b.check_status == "unchecked" and b.made_by == "tutor" for b in t.blocks)
                failed = sum(b.check_status == "failed" for b in t.blocks)
                states = [f"{len(t.blocks)} blocks"] + ([f"{waiting} waiting for a check"] if waiting else []) + ([f"{failed} FAILED"] if failed else [])
                sections = f" · §{', '.join(t.sections)}" if t.sections else ""
                lines.append(f"  - topic {t.id} “{t.title}”{sections} · {', '.join(states)}")
            todo = notes.lectures_without_notes(db, c, date.today())
            sheets_based = notes.from_sheets(db, c)
            if sheets_based:
                lines.append(
                    "  Programming course without lectures: notes come from the concepts its exercise sheets practise; "
                    "cheat-sheet rules are Python code (no LaTeX); run every example with run_python."
                )
            if todo:
                lines.append(f"  {'Exercise sheets' if sheets_based else 'Lectures'} without notes yet (oldest first):")
                for m in todo:
                    lines.append(f"  - material {m.id} “{m.title}”, {_week(c.semester, m.week_start)}, {m.page_count} pages")
        return "\n".join(lines)


@server.tool(annotations=READ_ONLY)
def get_topic(topic_id: int) -> str:
    """One topic: its summary, textbook sections, the exercises on them, and every block with its
    id, sources, check and whether the user wrote or edited it (never change those)."""
    with _db() as db:
        t = _get(db, Topic, topic_id)
        lines = [f"Topic {t.id} “{t.title}” ({t.course.code}) · sections: {', '.join(t.sections) or 'none'}"]
        lines.append(f"Summary: {t.summary or '(none)'}" + (" (edited by the user: leave it)" if t.edited_by_user else ""))
        exercises = notes.topic_exercises(db, t)
        db.commit()  # keep the sections looked up in the book
        if exercises:
            lines.append("Exercises on it: " + ", ".join(f"{e.label} (exercise {e.id}, {_status(e.status, e.confidence)})" for e in exercises))
        for b in t.blocks:
            who = "WRITTEN BY THE USER" if b.made_by == "me" else ("EDITED BY THE USER: never change it" if b.edited_by_user else "by the tutor")
            lines.append("")
            if b.kind == "cheat":
                lines.append(f"block {b.id} · cheat-sheet row [{b.section}] “{b.heading}” · {who}")
                lines.append(f"  Rule: {b.rule_md}")
                lines.append(f"  What it lets you do: {b.body_md}")
            else:
                lines.append(f"block {b.id} · concept “{b.heading}” · {who}")
                lines.append(b.body_md)
            if b.sources:
                lines.append(f"  Sources: {notes.describe_sources(db, b.sources)}")
            lines.append(f"  Check: {_check_text(b)}")
        if not t.blocks:
            lines.append("No blocks yet.")
        return "\n".join(lines)


@server.tool(annotations=CREATES)
def create_topic(course: str, title: str, summary: str, sections: list[str]) -> str:
    """A new topic in a course's notes, only for a subject that has none yet (check notes_overview).
    summary: 1-3 sentences on what the topic is about. sections: the textbook sections it covers,
    e.g. ["1.3"]; exercises labelled 1.3.x then belong to it."""
    with _db() as db:
        t = _notes_call(notes.create_topic, db, _course(db, course), title, summary, sections)
        db.commit()
        return f"Made topic {t.id} “{t.title}” in {t.course.code}. Add its notes with add_notes."


@server.tool(annotations=WRITES)
def update_topic(topic_id: int, title: str | None = None, summary: str | None = None, sections: list[str] | None = None) -> str:
    """Change a topic's title, summary or textbook sections (not if the user edited them)."""
    with _db() as db:
        t = _get(db, Topic, topic_id)
        _notes_call(notes.update_topic, t, title, summary, sections)
        db.commit()
        return f"Updated topic {t.id} “{t.title}”."


@server.tool(annotations=CREATES)
def add_notes(topic_id: int, blocks: list[notes.NoteIn], from_lecture: int | None = None) -> str:
    """Add blocks to the end of a topic: concepts (heading + short Markdown note with $…$ maths)
    and cheat-sheet rows (name, LaTeX rule, what it lets you do, section). Each must cite the exact
    pages it comes from. from_lecture: the lecture (material id) these notes are made from; in a
    programming course without lectures, the exercise sheet. A programming course's rows have the
    rule as Python code, not LaTeX. All or nothing: if one block breaks a rule, none are saved and
    the reply says why."""
    with _db() as db:
        t = _get(db, Topic, topic_id)
        lecture = _get(db, Material, from_lecture) if from_lecture is not None else None
        added = _notes_call(notes.add_notes, db, t, blocks, lecture)
        db.commit()
        logic = sum(b.truth_table == "ok" for b in added)
        extra = f" StudyBuddy's truth table confirmed the logic in {logic} of them." if logic else ""
        return f"Added {len(added)} blocks to “{t.title}” (ids {', '.join(str(b.id) for b in added)}), waiting for a check.{extra}"


@server.tool(annotations=WRITES)
def revise_note(block_id: int, changes: notes.NoteChanges) -> str:
    """Fix one of your own blocks, e.g. after it failed a check (read the check note first). It
    goes back to waiting for a check. Blocks the user wrote or edited can't be changed."""
    with _db() as db:
        b = _get(db, NoteBlock, block_id)
        _notes_call(notes.revise_note, db, b, changes)
        db.commit()
        return f"Revised block {b.id} “{b.heading}”; it's waiting for a check again."


@server.tool(annotations=WRITES)
def record_check(block_id: int, verdict: Literal["checked", "failed"], note: str) -> str:
    """Record your check of a block you did NOT write, after re-reading every page it cites:
    "checked" only if every claim is right (note: the pages you re-read), else "failed" with
    exactly what's wrong and what the material says instead."""
    with _db() as db:
        b = _get(db, NoteBlock, block_id)
        _notes_call(notes.record_check, b, verdict, note)
        db.commit()
        return f"Block {b.id} “{b.heading}”: {verdict}."


@server.tool(annotations=WRITES)
def finish_lecture(material_id: int, summary: str) -> str:
    """Mark a lecture's notes as done, with one or two sentences on what it covered (shown in the
    app's lecture list). In a programming course without lectures: an exercise sheet."""
    with _db() as db:
        m = _get(db, Material, material_id)
        _notes_call(notes.finish_lecture, db, m, summary)
        db.commit()
        left = len(notes.lectures_without_notes(db, m.course, date.today()))
        what = "exercise sheet" if notes.from_sheets(db, m.course) else "lecture"
        return f"“{m.title}” is done. {left} {what}{'' if left == 1 else 's'} of {m.course.code} still without notes."


@server.tool(annotations=READ_ONLY)
def run_python(code: str, stdin: str = "") -> str:
    """Run a short Python snippet in a fresh process (10 s limit) and get what it printed,
    including any traceback. Use it to check every code example in programming notes: print each
    expression you claim a value or type for. stdin: lines fed to input()."""
    result = python_runner.run(code, stdin)
    status = "timed out after 10 s" if result.exit_code is None else f"exit code {result.exit_code}"
    return f"{python_runner.version()} · {status}\n{result.output or '(no output)'}"


# --- Prompts (shown in Claude Desktop's "+" menu) ---------------------------------------------


@server.prompt(title="Study session")
def study_session() -> str:
    """Start studying: see where you stand and pick what to work on."""
    return (
        "Let's study. Use StudyBuddy's overview to see where I stand, then suggest what I should work "
        "on now: deadlines first, then this week's sheets, then catching up (oldest first, weighted by "
        "ECTS). Keep it short and ask me what I want to start with."
    )


@server.prompt(title="Help with an exercise")
def help_with_exercise(course: str, exercise: str) -> str:
    """Get hints for an exercise, e.g. course "DS820", exercise "sheet 3, 1.5.9ab"."""
    return (
        f"I'm working on {exercise} in {course}. Find it with the StudyBuddy tools (list_sheets, get_sheet, "
        "then read the sheet's PDF), look at what I've written so far (get_my_work) and the lecture pages "
        "it builds on. Then help me get started with a hint or a guiding question, not the solution."
    )


@server.prompt(title="Practice a topic")
def practice_topic(topic: str, course: str = "") -> str:
    """Get a set of practice problems in StudyBuddy, e.g. topic "proof by induction", course "DS820"."""
    where = f" for {course}" if course else ""
    return (
        f"Make me a practice set{where} on {topic}. First look at how the course material covers it "
        "(search_material, the relevant lecture pages), then use create_practice_set: 5 problems from easy "
        "to hard, in the course's language and notation, no solutions, tagged with the topic (reuse my tags "
        "from list_practice_sets if one fits). Give me the link. When I've worked "
        "on them, I'll ask you to check my answers."
    )


@server.prompt(title="Make notes for new lectures")
def make_notes(course: str = "") -> str:
    """Write notes and cheat-sheet rows for lectures that have none yet, e.g. course "DS820"."""
    where = f" in {course}" if course else ""
    scope = f'"{course}"' if course else "no course"
    return (
        f"Make notes for my new lectures{where}. Work like this:\n"
        f"1. Call notes_overview ({scope}). If any blocks failed a check, fix those first with revise_note, "
        "following the checker's note.\n"
        "2. Take the lectures without notes, oldest first, one at a time. Read every page with read_pages "
        "(handwritten pages come back as images: read them carefully). If the lecture names textbook "
        "sections, read those too.\n"
        "3. Decide which topics it belongs to. Prefer adding to an existing topic: read it with get_topic first "
        "and don't repeat what's there. Make a new topic (create_topic) only for a new subject, named after it, "
        "with its textbook sections.\n"
        "4. Write the notes with add_notes, in English, in the lecture's own notation:\n"
        "   - Concept blocks: a heading (a question like 'What does ≡ mean?' when that helps), 1-3 plain "
        "sentences giving the intuition first, then the definition or formula in LaTeX, and one tiny worked "
        "example. No 'Watch out' lines or warnings about common mistakes: the user doesn't want them.\n"
        "   - Cheat-sheet rows for each law, rule, formula or definition worth looking up: its name, the "
        "rule in LaTeX, and one sentence on what it lets you do (how you use it, not the rule again). Group "
        "them in sections. Put what does NOT hold in a section 'Does not hold', with ≢ and when the two "
        "sides differ.\n"
        "   - Say only what the material says, and cite the exact pages of every block. If the lecture and "
        "the book differ, follow the lecture and say so. Work out every example yourself and double-check it.\n"
        "   - Keep it short: don't copy the slides, no filler.\n"
        "5. finish_lecture with one or two sentences on what the lecture covered.\n"
        "A programming course without lectures (notes_overview says so) works differently:\n"
        "   - Take its exercise sheets without notes instead, oldest first. Read every page and list every concept "
        "the exercises practise, with its nuances (edge cases, int vs float, what raises which error, what a "
        "function returns when nothing matches, …). For each concept, read where the course textbook explains it "
        "(find it with search_material) and cite the sheet page and the book page.\n"
        "   - One topic per concept area (e.g. 'Lists: slicing'), not per sheet. Write in general form: never how a "
        "concept applies to a particular exercise, and no exercise solutions.\n"
        "   - Concept blocks: plain sentences, then a short ```python example with its output in comments.\n"
        "   - Cheat-sheet rows are for looking things up: name each by the task it does ('Reverse a list', 'Round "
        "up a number'), put the Python construct in the rule as plain code (no LaTeX, no backticks), and in 'what it "
        "lets you do' name the construct too, so a search finds it either way. Group them in sections by area.\n"
        "   - Run every example and every claimed value, type or error with run_python before writing it. If the "
        "textbook (an older Python) differs from what run_python shows, follow run_python and say so.\n"
        "   - finish_lecture on the sheet when its concepts are in.\n"
        "When you're done, tell me what you added, and remind me to open a NEW chat and run 'Check new "
        "notes', so a fresh pair of eyes checks everything before it reaches my cheat sheet."
    )


@server.prompt(title="Check new notes")
def check_notes(course: str = "") -> str:
    """Check the notes waiting for a check against the course material (use a new chat)."""
    where = f" in {course}" if course else ""
    scope = f'"{course}"' if course else "no course"
    return (
        f"Check the new notes{where} against the course material. You didn't write them: check them like a "
        "strict examiner.\n"
        f"1. notes_overview ({scope}) shows which topics have blocks waiting for a check.\n"
        "2. For each, read the topic with get_topic, then re-read every page each waiting block cites "
        "(read_pages; handwriting comes back as images).\n"
        "3. Check every claim: that the material really says it; that definitions and formulas match exactly "
        "(symbols, conditions, edge cases); that examples are right (redo them yourself); that each 'does not "
        "hold' row really fails where it says; and that nothing is added that the material doesn't support. In a "
        "programming course, run every code example and rule with run_python and compare with what the block says.\n"
        "4. record_check: 'checked' only if everything is right, with a note naming the pages you re-read; "
        "otherwise 'failed', saying exactly what's wrong and what the material says instead. Don't fix blocks "
        "yourself.\n"
        "At the end, tell me how many passed and what failed."
    )


@server.prompt(title="Check my work")
def check_my_work(course: str, exercise: str) -> str:
    """Have your saved answer to an exercise checked, e.g. course "DS827", exercise "W41, problem 2"."""
    return (
        f"Check my answer to {exercise} in {course}. Find the exercise and read it, then read my work "
        "(get_my_work). Solve it yourself first, then compare: tell me what's right, point out the first "
        "real mistake precisely, and give a hint to fix it rather than the fix itself."
    )


if __name__ == "__main__":
    backups.start_schedule()  # Claude Desktop runs this even when the web app is closed
    server.run()
