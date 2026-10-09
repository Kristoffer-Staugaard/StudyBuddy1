import pytest

from studybuddy.formula_check import Unreadable, parse, same_meaning


def same(a: str, b: str) -> bool:
    return same_meaning(parse(a), parse(b))


def test_the_equation_editors_latex_and_the_tutors_mean_the_same():
    key = r"\forall n \in \mathbb{Z} : \forall m \in \mathbb{Z} : n^2 + m^2 \neq 3"
    assert same(r"\forall n\in\mathbb{Z}:\forall m\in Z:n^2+m^2\ne3", key)
    assert same("∀n∈ℤ: ∀m∈ℤ: n^2+m^2 ≠ 3", key)
    assert same(r"\forall a:\forall b: a^2+b^2\ne 3", key)  # other names for the variables
    assert same(r"\neg\exists n:\exists m: n^2+m^2=3", key)
    assert not same(r"\exists n:\forall m: n^2+m^2\ne 3", key)  # one quantifier not flipped
    assert not same(r"\forall n:\forall m: n^2+m^2 = 3", key)  # the inside not negated


def test_negation_mistakes_are_caught():
    key = r"\exists x \in \mathbb{Z}^+ : \forall y \in \mathbb{Z}^+ : x + y \neq 2"
    assert same(r"\exists x\in\mathbb{Z}^{+}:\forall y\in\mathbb{Z}^{+}:x+y\ne2", key)
    assert not same(r"\exists x\in\mathbb{Z}^{+}:\forall y\in\mathbb{Z}^{+}:x+y=2", key)
    assert not same(r"\forall x:\exists y: x+y\ne 2", key)
    assert not same(r"\exists y:\forall x: x+y\ne 2", key)  # quantifiers swapped


def test_relations_are_read_both_ways():
    assert same(r"\forall y : \exists x : x \ge y", r"\forall y : \exists x : \neg(x < y)")
    assert same(r"\forall y : \exists x : y \le x", r"\forall y : \exists x : x \ge y")
    assert same("∃x: x > 1", "∃x: 1 < x")
    assert not same("∃x: x > 1", "∃x: x < 1")
    assert same("∀z: (z ≤ x ∨ z ≥ y)", r"\forall z : \neg(x < z \wedge z < y)")
    assert same("∃z: x < z < y", "∃z: (x < z ∧ z < y)")  # a chain
    assert same("∀x∀y (x = y ⇒ P(x))", "∀x∀y (y = x ⇒ P(x))")


def test_exactly_one_and_equality():
    expanded = r"\exists y \in H : \big(P(x,y) \wedge \forall z \in H : (P(x,z) \Rightarrow z = y)\big)"
    assert same(r"\exists! y \in H : P(x,y)", expanded)
    assert not same(r"\exists y \in H : P(x,y)", expanded)
    negated = r"\forall y : \big(P(x,y) \Rightarrow \exists z : (P(x,z) \wedge z \neq y)\big)"
    assert same(r"\neg \exists! y : P(x,y)", negated)
    assert same(r"\forall y : (\neg P(x,y) \vee \exists z : (P(x,z) \wedge z \ne y))", negated)


def test_names_in_text_and_the_problem_6_answers():
    key = r"\exists y \in S : \big(F(\text{Jonas},y) \wedge \forall z \in S : (F(\text{Jonas},z) \Rightarrow z = y)\big)"
    assert same(r"\exists! y\in S: F(\text{Jonas}, y)", key)
    assert not same(r"\exists! y\in S: F(y, \text{Jonas})", key)  # Jonas is followed, not following
    assert same(r"\forall y \in S : \exists x \in S : \neg F(x,y)", r"\neg\exists y\in S:\forall x\in S:F(x,y)")
    assert not same(r"\forall x \in S : \exists y \in S : \neg F(x,y)", r"\neg\exists y\in S:\forall x\in S:F(x,y)")


def test_rosens_scope_without_a_colon():
    # ∃x P(x) ∧ Q(x): the ∃ covers P(x) only; with a colon it reaches to the end.
    assert not same(r"\exists x\, P(x) \wedge Q(x)", r"\exists x : P(x) \wedge Q(x)")
    assert same(r"\forall x\, (P(x) \vee Q)", r"\forall x : P(x) \vee Q")
    assert same(r"\forall x \exists y\, P(x,y)", r"\forall x : \exists y : P(x,y)")
    assert same(r"\forall x\,(x+1)^2 > 0", r"\forall x : 0 < (x+1)^2")  # a bracket inside a statement


def test_products_without_a_dot():
    assert same(r"\exists n : \forall m : nm = n", r"\exists n : \forall m : n \cdot m = n")


def test_a_negation_left_in_front_is_noticed():
    assert parse(r"\neg\forall x : P(x)").negated_compound
    assert parse(r"\neg(P \wedge Q)").negated_compound
    assert not parse(r"\exists x : \neg P(x)").negated_compound
    assert not parse(r"\forall x : x \ne 2").negated_compound


def test_the_exam_question_negation():
    key = r"\exists x \in \mathbb{Z}^+ : \exists y \in \mathbb{Z}^+ : \big(x < y \wedge \forall z \in \mathbb{Z}^+ : (z \le x \vee z \ge y)\big)"
    d = r"\forall x : \forall y : \big(x < y \Rightarrow \exists z : (x < z \wedge z < y)\big)"
    assert same(r"\neg" + "(" + d + ")", key)
    assert not same(d, key)
    assert not same(r"\exists x : \exists y : (x < y \wedge \forall z : (z < x \vee z > y))", key)  # strict instead of ≤ ≥


def test_unreadable_input_says_why():
    for text in ["", r"\forall : P", "(P ∧ Q", "P ⇒ Q ⇒ R", "∃x: = 2"]:
        with pytest.raises(Unreadable):
            parse(text)
