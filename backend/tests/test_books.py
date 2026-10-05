import pymupdf
import pytest

from studybuddy.books import find_exercise, find_numbered_exercise, find_section, has_sections


def make_book(layout: str) -> pymupdf.Document:
    """A tiny textbook: section 1.1 (text, then exercises over two pages), then 1.2."""
    doc = pymupdf.open()
    pages = {
        "rosen": [
            "1.1 Propositional Logic\nSome theory about propositions.",
            "Exercises\n1. Which of these are propositions?\na) 2 + 2 = 4\n2. Find the negation.\n*3. Hard one: prove it.",
            "4. Continues on the next page\nand more text.\n1.2 Applications\nNew section text.\n1. Not an exercise",
        ],
        "nicholson": [
            "1.1 Solutions\nTheory.",
            "Exercises for 1.1\nExercise 1.1.1 Verify the solution.\nExercise 1.1.2 Find all solutions.",
            "1.2 Gaussian Elimination\nMore theory.",
        ],
    }[layout]
    for text in pages:
        doc.new_page().insert_text((72, 72), text)
    doc.set_toc([[1, "1 Chapter", 1], [2, "1.1 " + ("Propositional Logic" if layout == "rosen" else "Solutions"), 1],
                 [2, "1.2 " + ("Applications" if layout == "rosen" else "Gaussian Elimination"), 3]])
    return doc


def test_sections():
    doc = make_book("rosen")
    assert has_sections(doc)
    s = find_section(doc, "1.1")
    assert (s.title, s.first_page, s.last_page) == ("Propositional Logic", 1, 3)
    assert find_section(doc, "9.9") is None
    blank = pymupdf.open()
    blank.new_page()
    assert not has_sections(blank)


@pytest.mark.parametrize(
    "n, starts, pages, starred",
    [(1, "1. Which of these", [2], False), (2, "2. Find the negation", [2], False), (3, "*3. Hard one", [2], True)],
)
def test_rosen_exercises(n, starts, pages, starred):
    ex = find_exercise(make_book("rosen"), "1.1", n)
    assert ex.text.startswith(starts) and ex.pages == pages and ex.starred is starred
    assert f"{n + 1}." not in ex.text  # stops before the next exercise


def test_last_exercise_stops_at_the_next_section():
    ex = find_exercise(make_book("rosen"), "1.1", 4)
    assert ex.pages == [3]
    assert "Continues on the next page" in ex.text and "Applications" not in ex.text


def test_nicholson_layout():
    ex = find_exercise(make_book("nicholson"), "1.1", 2)
    assert ex.text.startswith("Exercise 1.1.2 Find all solutions")
    assert find_exercise(make_book("nicholson"), "1.1", 7) is None


def test_openintro_numbering():
    doc = pymupdf.open()
    for text in [
        "Contents\n5.2\nConfidence intervals for a proportion . . . . . 181",  # TOC: not an exercise
        "5.2\nConfidence intervals for a proportion\nSection text without a period title",  # heading
        "Exercises\n5.1\nIdentify the parameter, Part I. For each question...\n5.2\nIdentify the parameter, Part II. Another question.",
        "5.3\nRepeated water samples. A nonprofit...",
    ]:
        doc.new_page().insert_text((72, 72), text)
    ex = find_numbered_exercise(doc, "5.2")
    assert (ex.title, ex.pages) == ("Identify the parameter, Part II", [3])
    assert ex.text.startswith("5.2") and "Another question." in ex.text and "Repeated" not in ex.text
    assert find_numbered_exercise(doc, "5.9") is None
