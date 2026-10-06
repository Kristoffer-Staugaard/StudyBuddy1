"""Checking claims about propositional logic with a truth table, so notes don't rely on the AI
alone: "¬(p ∧ q) ≡ ¬p ∨ ¬q" holds in every row; "p ⇒ q ≢ q ⇒ p" fails in at least one.

Formulas may be written with symbols or in LaTeX (\\neg, \\land, \\lor, \\Rightarrow, \\to,
\\Leftrightarrow, \\oplus, \\equiv, \\not\\equiv, \\top/\\bot). T and F are the constants;
variables are single letters, optionally with an index (p_1). Precedence as in Rosen (Table 8 of
§1.1): ¬, then ∧, then ∨ and ⊕, then ⇒, then ⇔. Anything ambiguous without brackets (a chain of
⇒ or ⇔, or ∨ mixed with ⊕) or anything that isn't propositional logic (a ≤ b, ∀x) is skipped
rather than guessed: the result says what was checked.
"""

import re
from dataclasses import dataclass, field
from itertools import product

MAX_VARIABLES = 10

# LaTeX and other spellings → one symbol each. Order matters: longer commands first.
_REPLACEMENTS = [
    (r"\\(?:begin|end)\{[a-zA-Z*]+\}", " "),  # \begin{aligned}: the notes editor's multi-line equations
    (r"\\not\s*\\equiv|\\nequiv|≢", " ≢ "),
    (r"\\equiv|≡", " ≡ "),
    (r"\\Leftrightarrow|\\leftrightarrow|\\iff|↔|⟺|⟷", " ⇔ "),
    (r"\\Rightarrow|\\rightarrow|\\implies|\\to(?![a-zA-Z])|→|⟹|⟶", " ⇒ "),
    (r"\\neg|\\lnot|∼", " ¬ "),
    (r"\\land|\\wedge", " ∧ "),
    (r"\\lor|\\vee", " ∨ "),
    (r"\\oplus|⊻", " ⊕ "),
    (r"\\top", " T "),
    (r"\\bot", " F "),
    (r"\\left|\\right|\\big|\\Big|\\bigg|\\Bigg", " "),
    (r"\\[,;:! ]|\\quad|\\qquad|&", " "),
]
_TEXT_COMMAND = re.compile(r"\\(?:mathbf|mathrm|text|textbf|mathsf|mathit|operatorname)\s*\{([^{}]*)\}")
_TOKEN = re.compile(r"\s*(?:(?P<op>[()¬∧∨⇒⇔⊕≡≢])|(?P<const>[TF])(?![A-Za-z_0-9])|(?P<var>[a-zA-Z](?:_\d+|\d*)))")


class NotPropositional(ValueError):
    """The text isn't (unambiguous) propositional logic: it's skipped, not judged."""


@dataclass
class Verdict:
    status: str | None  # "ok": every checked claim holds; "wrong": one doesn't; None: nothing checkable
    checked: list[str] = field(default_factory=list)  # the claims that were checked, as normalized text
    problems: list[str] = field(default_factory=list)  # why a claim is wrong, with a row that shows it


def _normalize(text: str) -> str:
    text = _TEXT_COMMAND.sub(r"\1", text)
    text = re.sub(r"_\{(\d+)\}", r"_\1", text)  # p_{1} → p_1, before braces become brackets
    for pattern, symbol in _REPLACEMENTS:
        text = re.sub(pattern, symbol, text)
    return text.replace("{", "(").replace("}", ")")


def _tokenize(text: str) -> list[tuple[str, str]]:
    tokens, pos = [], 0
    text = text.strip()
    while pos < len(text):
        m = _TOKEN.match(text, pos)
        if not m or m.end() == pos:
            raise NotPropositional(f"can't read “{text[pos:pos + 12].strip()}”")
        kind = m.lastgroup
        tokens.append((kind, m.group(kind)))
        pos = m.end()
        while pos < len(text) and text[pos].isspace():
            pos += 1
    return tokens


class _Parser:
    """Recursive descent over the precedence levels: ⇔ < ⇒ < (∨, ⊕) < ∧ < ¬."""

    def __init__(self, tokens: list[tuple[str, str]]):
        self.tokens = tokens
        self.i = 0

    def peek(self) -> str | None:
        return self.tokens[self.i][1] if self.i < len(self.tokens) else None

    def take(self) -> tuple[str, str]:
        token = self.tokens[self.i]
        self.i += 1
        return token

    def parse(self):
        if not self.tokens:
            raise NotPropositional("empty")
        tree = self.iff()
        if self.i != len(self.tokens):
            raise NotPropositional(f"unexpected “{self.peek()}”")
        return tree

    def _no_chain(self, left, op: str, parse_right):
        if self.peek() != op:
            return left
        self.take()
        right = parse_right()
        if self.peek() == op:
            raise NotPropositional(f"a chain of {op} needs brackets")
        return (op, left, right)

    def iff(self):
        return self._no_chain(self.imp(), "⇔", self.imp)

    def imp(self):
        return self._no_chain(self.disj(), "⇒", self.disj)

    def disj(self):
        left = self.conj()
        ops = set()
        while self.peek() in ("∨", "⊕"):
            op = self.take()[1]
            ops.add(op)
            left = (op, left, self.conj())
        if len(ops) > 1:
            raise NotPropositional("∨ mixed with ⊕ needs brackets")
        return left

    def conj(self):
        left = self.neg()
        while self.peek() == "∧":
            self.take()
            left = ("∧", left, self.neg())
        return left

    def neg(self):
        if self.peek() == "¬":
            self.take()
            return ("¬", self.neg())
        return self.atom()

    def atom(self):
        if self.peek() is None:
            raise NotPropositional("ends too early")
        kind, value = self.take()
        if value == "(":
            inner = self.iff()
            if self.peek() != ")":
                raise NotPropositional("a bracket isn't closed")
            self.take()
            return inner
        if kind == "const":
            return ("const", value == "T")
        if kind == "var":
            return ("var", value)
        raise NotPropositional(f"unexpected “{value}”")


def parse(text: str):
    """A formula (one side of a claim) as a tree. Raises NotPropositional."""
    return _Parser(_tokenize(_normalize(text))).parse()


def _evaluate(tree, row: dict[str, bool]) -> bool:
    op = tree[0]
    if op == "var":
        return row[tree[1]]
    if op == "const":
        return tree[1]
    if op == "¬":
        return not _evaluate(tree[1], row)
    a, b = _evaluate(tree[1], row), _evaluate(tree[2], row)
    return {"∧": a and b, "∨": a or b, "⊕": a != b, "⇒": (not a) or b, "⇔": a == b}[op]


def _variables(tree, found: set[str]) -> set[str]:
    if tree[0] == "var":
        found.add(tree[1])
    elif tree[0] != "const":
        for child in tree[1:]:
            _variables(child, found)
    return found


def _row_text(row: dict[str, bool]) -> str:
    return ", ".join(f"{name} = {'T' if value else 'F'}" for name, value in row.items())


def check_claim(left: str, relation: str, right: str) -> str | None:
    """None when `left relation right` holds (≡: same value in every row; ≢: differ in some row),
    else why not. Raises NotPropositional."""
    a, b = parse(left), parse(right)
    names = sorted(_variables(a, set()) | _variables(b, set()))
    if len(names) > MAX_VARIABLES:
        raise NotPropositional("too many variables")
    differing = None
    for values in product([True, False], repeat=len(names)):
        row = dict(zip(names, values))
        va, vb = _evaluate(a, row), _evaluate(b, row)
        if va != vb:
            differing = (row, va, vb)
            break
    if relation == "≡" and differing:
        row, va, vb = differing
        where = f"with {_row_text(row)}" if row else "always"
        return f"{where} the left side is {'T' if va else 'F'} and the right side is {'T' if vb else 'F'}"
    if relation == "≢" and not differing:
        return "the two sides are actually equivalent: they agree in every row"
    return None


_MATH = re.compile(r"\$\$(.+?)\$\$|\$([^$\n]+?)\$", re.S)
_RELATION = re.compile(r"(≡|≢)")


def _claims_in(text: str) -> list[list[str]]:
    """Each line that states ≡ or ≢, split into [side, relation, side, relation, side, …]. A line
    that starts with a relation continues the previous one (a chain of steps)."""
    claims: list[list[str]] = []
    previous: list[str] | None = None
    for line in re.split(r"\\\\|\n", text):  # LaTeX's \\ breaks lines too (split before normalizing)
        parts = [p.strip() for p in _RELATION.split(_normalize(line))]
        if len(parts) < 3:
            previous = None
            continue
        if parts[0] == "" and previous:  # "≡ ¬¬p ∧ ¬q" continues the chain above
            parts[0] = previous[-1]
        if parts[0] == "":
            continue
        claims.append(parts)
        previous = parts
    return claims


def check_text(text: str, math_only: bool = False) -> Verdict:
    """Check every ≡ / ≢ claim in `text`: Markdown with $…$ maths (math_only) or a bare rule."""
    if math_only:
        segments = [m.group(1) or m.group(2) for m in _MATH.finditer(text)]
    else:
        segments = [text.replace("$", "")]
    verdict = Verdict(status=None)
    for segment in segments:
        for parts in _claims_in(segment):
            for i in range(0, len(parts) - 2, 2):
                left, relation, right = parts[i], parts[i + 1], parts[i + 2]
                try:
                    problem = check_claim(left, relation, right)
                except NotPropositional:
                    continue
                claim = re.sub(r"\s+", " ", f"{left} {relation} {right}")
                verdict.checked.append(claim)
                if problem:
                    verdict.problems.append(f"{claim}: {problem}")
    if verdict.checked:
        verdict.status = "wrong" if verdict.problems else "ok"
    return verdict
