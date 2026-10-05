from datetime import date

import pytest

from studybuddy.guess import CourseRef, PdfFacts, filename_words, guess_placement, guess_title
from studybuddy.weeks import semester_weeks

COURSES = [
    CourseRef(1, "DS803", "Statistics for Data Science", ("OpenIntro",)),
    CourseRef(2, "DS820", "Discrete Methods for Data Science", ("Discrete Methods", "DM549")),
    CourseRef(3, "DS827", "Linear Algebra for Data Science", ("Linear Algebra", "LAWA")),
    CourseRef(4, "DS830", "Introduction to Programming", ("DM857",)),
]
WEEKS = semester_weeks(date(2026, 8, 31), date(2026, 12, 11), date(2027, 1, 31), [date(2026, 10, 12)])
TODAY = date(2026, 10, 7)  # week 41


def guess(filename, text="", landscape=False, title=None, context=None, folder="", pages=1, created=None):
    facts = PdfFacts(filename, text, landscape, title, folder, pages, created)
    return guess_placement(facts, COURSES, WEEKS, TODAY, context)


def test_filename_words():
    assert filename_words("DS820_Uge37-Opgaver.pdf") == "ds 820 uge 37 opgaver"
    assert filename_words("lecture3.slides.pdf") == "lecture 3 slides"


@pytest.mark.parametrize(
    "filename, course_id",
    [("DS820_uge37.pdf", 2), ("ds-827 week 3.pdf", 3), ("DS 830 lab.pdf", 4), ("DS8200.pdf", None)],
)
def test_course_from_filename(filename, course_id):
    assert guess(filename).course_id == course_id


def test_course_from_text_and_context():
    g = guess("slides.pdf", text="DS803 Statistics for Data Science\nDS803 lecture")
    assert (g.course_id, g.course_reason) == (1, "“DS803” in the PDF")
    g = guess("slides.pdf", context=3)
    assert (g.course_id, g.course_reason) == (3, "the course you were viewing")


@pytest.mark.parametrize(
    "filename, text, landscape, kind",
    [
        ("Løsninger_uge37.pdf", "", False, "solution"),
        ("solutions to exercise sheet 3.pdf", "", False, "solution"),
        ("DS827 Assignment 2.pdf", "", False, "assignment"),
        ("Reeksamen 2024.pdf", "", False, "past_exam"),
        ("Opgaver uge 38.pdf", "", False, "sheet"),
        ("Forelæsning 4.pdf", "", False, "lecture"),
        ("file.pdf", "Some induction proofs", True, "lecture"),  # slide-shaped
        ("file.pdf", "Løsninger til ugeseddel 3", True, "solution"),  # strong keyword beats shape
        ("file.pdf", "Ugeseddel 3\nOpgave 1", False, "sheet"),
        ("file.pdf", "", False, "sheet"),  # portrait default
    ],
)
def test_kind(filename, text, landscape, kind):
    assert guess(filename, text, landscape).kind == kind


@pytest.mark.parametrize(
    "filename, text, week_start, reason_start",
    [
        ("DS820_uge37_opgaver.pdf", "", date(2026, 9, 7), "“uge 37” in the filename"),
        ("W40 lecture.pdf", "", date(2026, 9, 28), "“w 40” in the filename"),
        # English "week 3" = teaching week 3 (14 Sep), not ISO week 3
        ("Week 3 exercises.pdf", "", date(2026, 9, 14), "“week 3” in the filename (teaching week)"),
        # Danish "uge 2" in autumn = teaching week 2, not January's ISO week 2
        ("Opgaver uge 2.pdf", "", date(2026, 9, 7), "“uge 2” in the filename (teaching week)"),
        ("slides.pdf", "Opgaver til uge 39", date(2026, 9, 21), "“uge 39” in the PDF"),
        ("slides.pdf", "DS820\n8. september 2026\nInduktion", date(2026, 9, 7), "date 8 Sep in the PDF"),
        ("slides.pdf", "Lecture held on 15/9-2026", date(2026, 9, 14), "date 15 Sep"),
        ("slides.pdf", "October 21st", date(2026, 10, 19), "date 21 Oct"),
        ("lecture_2026-11-03.pdf", "", date(2026, 11, 2), "date 3 Nov in the filename"),
        ("Exercise sheet 5.pdf", "", date(2026, 9, 28), "“sheet 5” in the filename → teaching week 5"),
        ("notes.pdf", "Copyright 2026", date(2026, 10, 5), "this week"),
    ],
)
def test_week(filename, text, week_start, reason_start):
    g = guess(filename, text)
    assert g.week_start == week_start
    assert g.week_reason.startswith(reason_start)


def test_no_week_outside_semester():
    g = guess_placement(PdfFacts("notes.pdf", "", False, None), COURSES, WEEKS, date(2027, 3, 1))
    assert (g.week_start, g.week_reason) == (None, None)


@pytest.mark.parametrize(
    "filename, pdf_title, title",
    [
        ("DS820_uge37_opgaver.pdf", None, "DS820 uge37 opgaver"),
        ("x.pdf", "Lecture 3: Induction", "Lecture 3: Induction"),
        ("x.pdf", "Microsoft Word - Opgaver uge 37.docx", "Opgaver uge 37"),
        ("lecture_3.pdf", "Untitled", "lecture 3"),
        ("lecture_3.pdf", "PowerPoint Presentation", "lecture 3"),
    ],
)
def test_title(filename, pdf_title, title):
    assert guess_title(filename, pdf_title) == title


def test_folders_inside_a_zip_are_clues():
    # DS820_export.zip › Uge 37 › Forelæsning.pdf
    g = guess("Forelæsning.pdf", folder="DS820_export/Uge 37", landscape=True)
    assert (g.course_id, g.course_reason) == (2, "“DS820” in the folder name")
    assert (g.week_start, g.week_reason) == (date(2026, 9, 7), "“uge 37” in the folder name (calendar week)")
    assert (g.kind, g.kind_reason) == ("lecture", "“forelæsning” in the filename")


def test_filename_beats_folder_and_deepest_folder_beats_zip_name():
    g = guess("Opgaver uge 39.pdf", folder="Uge 37")
    assert g.week_start == date(2026, 9, 21)
    g = guess("x.pdf", folder="Forelæsninger/Løsninger")  # deepest folder decides the type
    assert (g.kind, g.kind_reason) == ("solution", "“løsninger” in the folder name")
    g = guess("problems.pdf", folder="DS803/Exercise sheet 2")
    assert g.course_id == 1
    assert g.week_reason == "“sheet 2” in the folder name → teaching week 2"


def test_date_in_folder_name():
    g = guess("slides.pdf", folder="2026-10-20 lecture")
    assert (g.week_start, g.week_reason) == (date(2026, 10, 19), "date 20 Oct in the folder name")


def test_pdf_content_beats_folder_for_course():
    g = guess("Week 4 exercises.pdf", text="DS803 Statistics", folder="DS820_export/statistik")
    assert (g.course_id, g.course_reason) == (1, "“DS803” in the PDF")


# --- Cases from real course material (autumn 2026) ------------------------------------------


@pytest.mark.parametrize(
    "filename, text, folder, course_id, reason",
    [
        ("slides_1-1-export.pdf", "Linear Algebra for Data Science (2026) Lecture Slides 1.1", "", 3,
         "“Linear Algebra for Data Science” in the PDF"),
        ("Exercise_Set_9.pdf", "Exercises Set 9 DM857 Introduction to Programming", "", 4,
         "“Introduction to Programming” in the PDF"),
        ("Exercise_Set_9.pdf", "DM857 Programming", "", 4, "“DM857” in the PDF"),
        ("Discrete Methods Problemsets.pdf", "", "", 2, "“Discrete Methods” in the filename"),
        ("NW1_Section_2-1.pdf", "", "Reading_Slides/Textbook", None, None),
    ],
)
def test_course_from_names_and_aliases(filename, text, folder, course_id, reason):
    g = guess(filename, text, folder=folder)
    assert (g.course_id, g.course_reason) == (course_id, reason)


@pytest.mark.parametrize(
    "filename, folder, pages, kind",
    [
        ("2025-exam-solutions.pdf", "Prvious MCQ Exams", 22, "past_exam"),  # not "solution"
        ("Exercise-Sheet-W38-Solutions.pdf", "Exercise Sheets/Week 38", 8, "solution"),
        ("NW1_Section_1-1.pdf", "Reading_Slides/Week 36", 11, "reading"),
        ("NW1-LAWA-2019A.pdf", "Reading_Slides/Textbook", 698, "reading"),
        ("rprogramming.pdf", "", 182, "reading"),  # long portrait PDF without keywords
        ("rprogramming.pdf", "Lecture", 182, "reading"),  # ... even in a folder called "Lecture"
        ("slides_1-1-export.pdf", "Reading_Slides/Week 36", 30, "lecture"),
    ],
)
def test_kind_real_files(filename, folder, pages, kind):
    assert guess(filename, folder=folder, pages=pages).kind == kind


def test_handwritten_lecture_is_dated_by_creation_date():
    # Xournal++ notes have no text at all
    g = guess("lecture_3_ready.pdf", folder="Lectures", created=date(2026, 9, 8))
    assert (g.week_start, g.week_reason) == (date(2026, 9, 7), "PDF created 8 Sep")


def test_lecture_ignores_other_weeks_mentioned_in_its_text():
    text = "DS820 efterår 26 Introduction\n5 ECTS course will end around week 43"
    g = guess("Introduction.pdf", text=text, landscape=True, created=date(2026, 9, 1))
    assert g.week_start == date(2026, 8, 31)


def test_sheet_header_week_beats_creation_date():
    text = "DS803 – Statistics for Data Science\nExercise Nr. 1\nDiscussion in Week 37 - part 1"
    g = guess("DS803_Ex1.pdf", text=text, created=date(2026, 9, 6))
    assert g.week_start == date(2026, 9, 7)


def test_creation_date_from_an_earlier_year_is_ignored():
    g = guess("Exercise_Set_2.pdf", text="DS830 Introduction to Programming", created=date(2025, 10, 2))
    assert g.week_reason == "“set 2” in the filename → teaching week 2"


@pytest.mark.parametrize(
    "pdf_title, title",
    [("Xournal++", "lecture 2 ready"), ("bevismetoder.xopp", "bevismetoder"), ("Slidev", "lecture 2 ready"),
     ("Exercise sheet W38 | Courses", "Exercise sheet W38")],
)
def test_title_real_files(pdf_title, title):
    assert guess_title("lecture_2_ready.pdf", pdf_title) == title
