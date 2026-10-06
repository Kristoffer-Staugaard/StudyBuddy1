"""The truth-table checker that verifies logic in notes and cheat sheets."""

import pytest

from studybuddy.truth_table import NotPropositional, check_claim, check_text, parse


def test_the_laws_from_rosen_table_6_to_8_hold():
    laws = [
        r"p \land T \equiv p", r"p \lor F \equiv p", r"p \lor T \equiv T", r"p \land F \equiv F",
        "¬(¬p) ≡ p", "(p ∨ q) ∨ r ≡ p ∨ (q ∨ r)", "p ∨ (q ∧ r) ≡ (p ∨ q) ∧ (p ∨ r)",
        r"\neg(p \land q) \equiv \neg p \lor \neg q", "p ∨ (p ∧ q) ≡ p", "p ∧ ¬p ≡ F",
        r"p \to q \equiv \neg p \lor q", "p ⇒ q ≡ ¬q ⇒ ¬p", "p ∨ q ≡ ¬p ⇒ q", "p ∧ q ≡ ¬(p ⇒ ¬q)",
        "(p ⇒ r) ∧ (q ⇒ r) ≡ (p ∨ q) ⇒ r", r"p \leftrightarrow q \equiv (p \to q) \land (q \to p)",
        "¬(p ⇔ q) ≡ p ⇔ ¬q", "p ⊕ q ≡ (p ∨ q) ∧ ¬(p ∧ q)", r"\mathbf{T} \Rightarrow p \equiv p",
    ]
    for law in laws:
        verdict = check_text(law)
        assert (verdict.status, verdict.problems) == ("ok", []), law


def test_a_wrong_law_is_caught_with_a_row_that_shows_it():
    verdict = check_text("¬(p ∧ q) ≡ ¬p ∧ ¬q")
    assert verdict.status == "wrong"
    assert "with p = T, q = F the left side is T and the right side is F" in verdict.problems[0]


def test_does_not_hold_needs_a_differing_row():
    assert check_text("p ⇒ q ≢ q ⇒ p").status == "ok"  # the converse
    assert check_text("(p ⇒ q) ⇒ r ≢ p ⇒ (q ⇒ r)").status == "ok"
    verdict = check_text(r"p \to q \not\equiv \neg q \to \neg p")  # the contrapositive IS equivalent
    assert verdict.status == "wrong" and "actually equivalent" in verdict.problems[0]


def test_a_chain_of_steps_is_checked_step_by_step():
    chain = r"""$$\begin{aligned} \neg(p \Rightarrow q) &\equiv \neg(\neg p \lor q) \\ &\equiv \neg\neg p \land \neg q \\ &\equiv p \land \neg q \end{aligned}$$"""
    verdict = check_text(chain, math_only=True)  # as the notes editor stores a multi-line equation
    assert verdict.status == "ok" and len(verdict.checked) == 3
    bad = "$¬(p ⇒ q) ≡ ¬(¬p ∨ q)$ and then $¬(¬p ∨ q) ≡ p ∨ ¬q$"
    assert check_text(bad, math_only=True).status == "wrong"


def test_what_isnt_propositional_logic_is_skipped_not_judged():
    assert check_text("¬(a ≤ b) ≡ a > b").status is None  # numbers, not logic
    assert check_text(r"\neg \forall x\, P(x) \equiv \exists x\, \neg P(x)").status is None  # quantifiers
    assert check_text("Two ¬ cancel, so you can drop them.", math_only=True).status is None
    for ambiguous in ("p ⇒ q ⇒ r", "p ∨ q ⊕ r", "p ⇔ q ⇔ r"):
        with pytest.raises(NotPropositional):
            parse(ambiguous)


def test_precedence_follows_rosen():
    assert check_claim("¬p ∧ q", "≡", "(¬p) ∧ q") is None
    assert check_claim("p ∨ q ∧ r", "≡", "p ∨ (q ∧ r)") is None
    assert check_claim("p ∧ q ⇒ r", "≡", "(p ∧ q) ⇒ r") is None
    assert check_claim("p ⇒ q ⇔ r", "≡", "(p ⇒ q) ⇔ r") is None
    assert check_claim("p_1 ∧ p_{2}", "≡", "p_{2} ∧ p_1") is None
