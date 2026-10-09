"""Does a formula you typed mean the same as the right answer? For predicate logic as the course
writes it: ∀x ∈ S : …, ∃y …, ∃!z …, ¬ ∧ ∨ ⇒ ⇔, with statements inside such as P(x,y), x < y or
n^2+m^2 ≠ 3, typed with symbols or in LaTeX (what the equation editor produces).

Two formulas mean the same when they agree in every world. StudyBuddy tries small worlds of 1 to 4
things (all of them while there are at most 2^10 of a size, else 300 random ones), where each inner
statement may be true or false for any choice of values (x = y is real equality). That catches a wrong negation, a swapped quantifier or a lost
bracket, but it knows no arithmetic: n^2 ≠ 3 − m^2 is a different statement from n^2 + m^2 ≠ 3.
So inner statements are compared as written, except that ≠, ≥, ≤ and > are read as ¬=, ¬<, ¬< and
< with the sides swapped, and the sides of = may be swapped. The domains after ∈ are not compared.

Scope: after "∀x :" (or "." or ",") a quantifier reaches as far right as it can, as in the
lectures; without one (Rosen's ∀x P(x) ∨ Q) it covers only what follows directly.
"""

import random
import re
from dataclasses import dataclass
from itertools import product

MAX_WORLD = 4
ENUMERATE_UP_TO_BITS = 10  # every world when there are at most 2^10 of a size, else random ones
SAMPLES_PER_SIZE = 300


class Unreadable(ValueError):
    """The text isn't a formula StudyBuddy can read; the message says where."""


_REPLACEMENTS = [
    (r"\\(?:begin|end)\{[a-zA-Z*]+\}", " "),
    (r"\\left|\\right|\\bigg|\\Bigg|\\big|\\Big", " "),
    (r"\\[,;: ]|\\!|\\quad|\\qquad|&|~", " "),
    (r"\\\{", "⦃"),
    (r"\\\}", "⦄"),
    (r"\\exists\s*!|∃\s*!", "∃!"),
    (r"\\exists", "∃"),
    (r"\\forall", "∀"),
    (r"\\notin", "∉"),
    (r"\\in(?![a-zA-Z])", "∈"),
    (r"\\Leftrightarrow|\\leftrightarrow|\\iff|↔|⟺|⟷", "⇔"),
    (r"\\Rightarrow|\\rightarrow|\\implies|\\to(?![a-zA-Z])|→|⟹|⟶", "⇒"),
    (r"\\neg|\\lnot", "¬"),
    (r"\\land|\\wedge", "∧"),
    (r"\\lor|\\vee", "∨"),
    (r"\\neq|\\ne(?![a-zA-Z])|!=", "≠"),
    (r"\\leq|\\le(?![a-zA-Z])|⩽|<=", "≤"),
    (r"\\geq|\\ge(?![a-zA-Z])|⩾|>=", "≥"),
    (r"\\lt(?![a-zA-Z])", "<"),
    (r"\\gt(?![a-zA-Z])", ">"),
    (r"\\cdot|\\times", "*"),
    (r"\\top", "T"),
    (r"\\bot", "F"),
    # Last, so \in\mathbb{Z} isn't read as \inZ.
    (r"\\(?:mathbb|mathbf|mathrm|text|textbf|mathsf|mathit|operatorname)\s*\{([^{}]*)\}", r"\1"),
]
_CONNECTIVES = "¬∧∨⇒⇔"
_RELATIONS = "=≠<>≤≥"
_VARIABLE = re.compile(r"[A-Za-z](?:_\(?\d+\)?)?'*")
_DOMAIN = re.compile(r"⦃[^⦄]*⦄|[^\W\d_](?:\^\(?[+\-*]\)?|_\(?\w+\)?)?")
_IDENTIFIER = re.compile(r"\\[A-Za-z]+|[A-Za-z]+(?:_\(?\d+\)?)?'*")


def normalize(text: str) -> str:
    for pattern, replacement in _REPLACEMENTS:
        text = re.sub(pattern, replacement, text)
    text = text.replace("{", "(").replace("}", ")")
    # Spaces mean nothing, except that "\alpha x" isn't "\alphax".
    text = re.sub(r"(\\[A-Za-z]+)\s+(?=[A-Za-z])", "\\1\u2423", text)
    return re.sub(r"\s+", "", text).replace("\u2423", " ")


def _var_name(raw: str) -> str:
    return raw.replace("(", "").replace(")", "")


@dataclass
class Formula:
    tree: tuple
    negated_compound: bool  # a ¬ stands in front of a quantifier or a bracket


class _Parser:
    def __init__(self, text: str):
        self.s = text
        self.i = 0
        self.bound: list[str] = []
        self.negated_compound = False

    def peek(self) -> str:
        return self.s[self.i] if self.i < len(self.s) else ""

    def fail(self, why: str):
        near = self.s[max(0, self.i - 8): self.i + 8]
        raise Unreadable(f"{why} (near “{near}”)" if near else why)

    def parse(self) -> tuple:
        if not self.s:
            raise Unreadable("it's empty")
        tree = self.iff()
        if self.i != len(self.s):
            self.fail("couldn't read all of it")
        return tree

    def iff(self):
        left = self.imp()
        if self.peek() == "⇔":
            self.i += 1
            left = ("iff", left, self.imp())
            if self.peek() == "⇔":
                self.fail("a chain of ⇔ needs brackets")
        return left

    def imp(self):
        left = self.disj()
        if self.peek() == "⇒":
            self.i += 1
            left = ("imp", left, self.disj())
            if self.peek() == "⇒":
                self.fail("a chain of ⇒ needs brackets")
        return left

    def disj(self):
        left = self.conj()
        while self.peek() == "∨":
            self.i += 1
            left = ("or", left, self.conj())
        return left

    def conj(self):
        left = self.unary()
        while self.peek() == "∧":
            self.i += 1
            left = ("and", left, self.unary())
        return left

    def unary(self):
        c = self.peek()
        if c == "¬":
            self.i += 1
            if self.peek() in ("∀", "∃") or (self.peek() == "(" and self._is_group()):
                self.negated_compound = True
            return ("not", self.unary())
        if c in ("∀", "∃"):
            return self.quantified()
        if c == "(" and self._is_group():
            return self.group()
        if c == "":
            self.fail("it ends too early")
        return self.atom()

    def quantified(self):
        if self.s.startswith("∃!", self.i):
            kind, self.i = "exists1", self.i + 2
        else:
            kind, self.i = ("forall" if self.peek() == "∀" else "exists"), self.i + 1
        names = [self._variable()]
        while self.peek() == "," and (m := _VARIABLE.match(self.s, self.i + 1)) and self.s[m.end(): m.end() + 1] in (",", "∈", ":", "."):
            self.i += 1
            names.append(self._variable())
        if self.peek() == "∈":
            self.i += 1
            if not (m := _DOMAIN.match(self.s, self.i)):
                self.fail("can't read the domain after ∈")
            self.i = m.end()
        wide = self.peek() in (":", ".", ",")
        if wide:
            self.i += 1
        self.bound += names
        body = self.iff() if wide else self.unary()
        del self.bound[-len(names):]
        for name in reversed(names):
            body = (kind, name, body)
        return body

    def _variable(self) -> str:
        m = _VARIABLE.match(self.s, self.i)
        if not m:
            self.fail("expected a variable after the quantifier")
        self.i = m.end()
        return _var_name(m.group())

    def _close(self, start: int) -> int:
        depth = 0
        for j in range(start, len(self.s)):
            depth += {"(": 1, ")": -1}.get(self.s[j], 0)
            if depth == 0:
                return j
        self.fail("a bracket isn't closed")

    def _is_group(self) -> bool:
        """A bracket around a formula, not the start of (x+1)^2 = 4."""
        j = self._close(self.i)
        inner, depth = self.s[self.i + 1: j], 0
        for c in inner:
            depth += {"(": 1, ")": -1}.get(c, 0)
            if depth == 0 and c in _CONNECTIVES + "∀∃":
                return True
        return not (j + 1 < len(self.s) and self.s[j + 1] in _RELATIONS + "+-*/^∈∉")

    def group(self):
        j = self._close(self.i)
        inner = _Parser(self.s[self.i + 1: j])
        inner.bound = list(self.bound)
        tree = inner.parse()
        self.negated_compound |= inner.negated_compound
        self.i = j + 1
        return tree

    def atom(self):
        start, depth = self.i, 0
        while self.i < len(self.s):
            c = self.s[self.i]
            if depth == 0 and (c in _CONNECTIVES or c in "∀∃" or c == ")"):
                break
            depth += {"(": 1, ")": -1}.get(c, 0)
            self.i += 1
        text = self.s[start: self.i]
        if not text:
            self.fail("expected a statement")
        return _statement(text, set(self.bound))


def _statement(text: str, bound: set[str]) -> tuple:
    """x ≥ y → ¬(x < y), a > b → b < a, 1 < z < 2 → 1 < z ∧ z < 2, sides of = sorted."""
    if text in ("T", "F"):
        return ("const", text == "T")
    parts = re.split(f"([{_RELATIONS}])", text)
    sides, ops = parts[0::2], parts[1::2]
    if not ops:
        return _atom(text, bound)
    if any(not s for s in sides):
        raise Unreadable(f"“{text}” is missing a side")
    pieces = []
    for left, op, right in zip(sides, ops, sides[1:]):
        if op in "=≠":
            a, b = sorted((left, right))
            piece = _atom(f"{a}={b}", bound)
        elif op in "<≥":
            piece = _atom(f"{left}<{right}", bound)
        else:  # > and ≤: the other way round
            piece = _atom(f"{right}<{left}", bound)
        pieces.append(("not", piece) if op in "≠≥≤" else piece)
    tree = pieces[0]
    for piece in pieces[1:]:
        tree = ("and", tree, piece)
    return tree


def _atom(text: str, bound: set[str]) -> tuple:
    """An inner statement as a predicate of its bound variables: n^2+m^2=3 → ("#0^2+#1^2=3", n, m)."""
    args: list[str] = []

    def slot(name: str) -> str:
        if name not in args:
            args.append(name)
        return f"#{args.index(name)}"

    def replace(m: re.Match) -> str:
        word = m.group()
        if word.startswith("\\"):
            return word
        name = _var_name(word)
        if name in bound:
            return slot(name)
        if word.isalpha() and len(word) > 1 and all(c in bound for c in word):  # nm: n times m
            return "*".join(slot(c) for c in word)
        return word

    key = _IDENTIFIER.sub(replace, text)
    if key in ("#0=#1",):
        return ("same", args[0], args[1])
    return ("atom", key, tuple(args))


def parse(text: str) -> Formula:
    parser = _Parser(normalize(text))
    tree = parser.parse()
    return Formula(tree=tree, negated_compound=parser.negated_compound)


# --- Worlds -----------------------------------------------------------------------------------


def _predicates(tree, found: dict[str, int]) -> dict[str, int]:
    if tree[0] == "atom":
        found[tree[1]] = len(tree[2])
    elif tree[0] in ("not",):
        _predicates(tree[1], found)
    elif tree[0] in ("and", "or", "imp", "iff"):
        _predicates(tree[1], found)
        _predicates(tree[2], found)
    elif tree[0] in ("forall", "exists", "exists1"):
        _predicates(tree[2], found)
    return found


def _free(tree, bound: frozenset = frozenset()) -> set[str]:
    op = tree[0]
    if op == "atom":
        return {a for a in tree[2] if a not in bound}
    if op == "same":
        return {a for a in tree[1:] if a not in bound}
    if op == "const":
        return set()
    if op == "not":
        return _free(tree[1], bound)
    if op in ("forall", "exists", "exists1"):
        return _free(tree[2], bound | {tree[1]})
    return _free(tree[1], bound) | _free(tree[2], bound)


def _value(tree, world: dict, size: int, env: dict) -> bool:
    op = tree[0]
    if op == "atom":
        return world[tree[1]][tuple(env[a] for a in tree[2])]
    if op == "same":
        return env[tree[1]] == env[tree[2]]
    if op == "const":
        return tree[1]
    if op == "not":
        return not _value(tree[1], world, size, env)
    if op in ("forall", "exists", "exists1"):
        results = (_value(tree[2], world, size, {**env, tree[1]: d}) for d in range(size))
        if op == "forall":
            return all(results)
        if op == "exists":
            return any(results)
        return sum(results) == 1
    a = _value(tree[1], world, size, env)
    if op == "and":
        return a and _value(tree[2], world, size, env)
    if op == "or":
        return a or _value(tree[2], world, size, env)
    b = _value(tree[2], world, size, env)
    return (not a or b) if op == "imp" else a == b


def _worlds(predicates: dict[str, int], size: int, rng: random.Random):
    cells = [(name, args) for name, arity in sorted(predicates.items()) for args in product(range(size), repeat=arity)]
    if len(cells) <= ENUMERATE_UP_TO_BITS:
        assignments = product([False, True], repeat=len(cells))
    else:
        assignments = ([rng.random() < 0.5 for _ in cells] for _ in range(SAMPLES_PER_SIZE))
    for bits in assignments:
        world: dict[str, dict] = {name: {} for name in predicates}
        for (name, args), bit in zip(cells, bits):
            world[name][args] = bit
        yield world


def same_meaning(a: Formula, b: Formula) -> bool:
    """True when no world (up to MAX_WORLD things) tells them apart."""
    free = sorted(_free(a.tree) | _free(b.tree))
    predicates = _predicates(a.tree, {}) | _predicates(b.tree, {})
    rng = random.Random(0)
    for size in range(1, MAX_WORLD + 1):
        if size == MAX_WORLD and all(n == 0 for n in predicates.values()):
            break
        for world in _worlds(predicates, size, rng):
            for values in product(range(size), repeat=len(free)):
                env = dict(zip(free, values))
                if _value(a.tree, world, size, env) != _value(b.tree, world, size, env):
                    return False
    return True
