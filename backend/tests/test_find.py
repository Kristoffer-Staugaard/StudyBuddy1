from studybuddy.find import _first_together, _matches, _snippet, _words


def test_every_word_at_the_start_of_a_word():
    assert _matches(_words("proof contra"), "Proof by contrapositive")
    assert not _matches(_words("positive"), "Proof by contrapositive")  # not inside a word
    assert _matches(_words("INDUCTION base"), "Base case of an induction proof")  # any order, any case


def test_numbers_match_whole():
    assert _matches(_words("sheet 3"), "Exercise sheet 3 (week 38, part 1)")
    assert not _matches(_words("sheet 3"), "Exercise sheet 1 (week 37, part 1)")  # not the 3 of 37
    assert _matches(_words("1.5.9"), "1.5.9ab")
    assert not _matches(_words("5.9"), "1.5.9ab")  # not the middle of a label


def test_snippet_marks_matches_without_clashing_with_markdown():
    s = _snippet(_words("contrapositive"), "An implication says the same as its *contrapositive* and **more**.")
    assert "**contrapositive**" in s and "***" not in s and "more" in s
    assert _snippet(_words("missing"), "nothing here") == ""


def test_together_first():
    assert _first_together([(False, "a"), (True, "b"), (False, "c")], 2) == ["b", "a"]
