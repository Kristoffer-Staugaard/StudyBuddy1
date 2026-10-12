import pytest

from studybuddy.algebra_check import letters, looks_like_algebra, parse, same
from studybuddy.formula_check import Unreadable


def ok(mine: str, key: str) -> bool:
    return same(parse(mine), parse(key))


def test_the_equation_editors_way_of_writing_it_is_the_same_answer():
    assert ok(r"1-\frac{1}{3^{n}}", r"1 - \frac{1}{3^n}")  # what was marked wrong on Sheet 5, problem 4
    assert ok(r"n\left(2n+1\right)", "n(2n + 1)")
    assert ok(r"\frac23", "2/3")
    assert ok("1 − 3^(-n)", r"1 - \frac{1}{3^n}")


def test_any_way_of_writing_it_that_works_out_the_same():
    assert ok("2n^2+n", "n(2n + 1)")
    assert ok("n+2n^2", "n(2n + 1)")
    assert ok("-1+4n", "4n - 1")
    assert ok("3+4(n-1)", "4n - 1")
    assert ok(r"\frac{3^n-1}{3^n}", r"1 - \frac{1}{3^n}")
    assert ok(r"3\cdot3^{k}", "3^{k+1}")
    assert ok(r"\left(2k+2\right)\left(2k+1\right)\left(2k\right)!", "(2k+2)!")
    assert ok(r"\left(k+1\right)k!", "(k+1)!")
    assert ok(r"\frac{n\left(n+1\right)}{2}", r"\sum_{i=1}^{n} i")
    assert ok(r"\sqrt{4n^2}", "2n")
    assert ok(r"\frac{n(n-1)}{2}", r"\binom{n}{2}")


def test_a_different_answer_is_wrong():
    assert not ok("n(2n-1)", "n(2n + 1)")
    assert not ok("2n^2", "n(2n + 1)")
    assert not ok("4n+1", "4n - 1")
    assert not ok(r"1-\frac{1}{3^{n+1}}", r"1 - \frac{1}{3^n}")
    assert not ok(r"1-\frac{1}{3n}", r"1 - \frac{1}{3^n}")
    assert not ok("2^n", "n^2")  # equal at n = 2 and n = 4
    assert not ok("k(2k+1)", "n(2n + 1)")
    assert not ok("(2k)!", "2k!")
    assert not ok("-n^2", "(-n)^2")
    assert letters(parse("k(2k+1)")) == {"k"} and letters(parse(r"\sum_{i=1}^{n} i")) == {"n"}


def test_statements_are_the_same_when_their_sides_are():
    key = r"2(k+1) < 3^{k+1}"
    assert ok(r"2k+2<3\cdot3^{k}", key)
    assert ok(r"3^{k+1}>2\left(k+1\right)", key)
    assert not ok(r"2k+2\le3^{k+1}", key)
    assert not ok(r"2k<3^{k}", key)
    assert ok(r"\left(k+1\right)!=\left(k+1\right)k!", "(k+1) k! = (k+1)!")  # != after a factorial isn't ≠
    assert ok(r"4^{k+1}<4\cdot k!<\left(k+1\right)!", r"4 \cdot 4^k < 4 \cdot k! < (k+1)!")
    assert ok(r"\sum_{i=1}^{k+1}\frac{2}{3^{i}}=1-\frac{1}{3^{k+1}}", r"1 - \frac{3}{3^{k+2}} = \sum_{i=1}^{k} \frac{2}{3^i} + \frac{2}{3^{k+1}}")
    assert not ok("k-3<0", "k<3")  # not rearranged across the sign


def test_unreadable_input_says_why():
    for text in ["", "n(2n+1", "2n+", r"\frac23+\cdots+\frac{2}{3^n}", r"\log n", r"\forall n : n > 0", "n,m"]:
        with pytest.raises(Unreadable):
            parse(text)
    with pytest.raises(Unreadable, match="leave out"):
        ok("3+7=n(2n+1)", "n(2n + 1)")
    with pytest.raises(Unreadable, match="whole statement"):
        ok("3^{k+1}", "2(k+1) < 3^{k+1}")


def test_logic_formulas_are_left_to_the_logic_checker():
    assert looks_like_algebra("n(2n + 1)") and looks_like_algebra(r"2(k+1) < 3^{k+1}")
    for text in [r"\forall x : x + y \neq 2", r"p \land \neg q", "P(x)", "Q(x,y)", "T", r"\exists! z : z > 0"]:
        assert not looks_like_algebra(text)
