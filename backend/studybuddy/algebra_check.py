"""Does the algebra you typed work out to the same as the right answer? For answers such as
n(2n+1), 1 - 1/3^n or 4^{k+1} < (k+1)!, typed plainly or in LaTeX (what the equation editor
produces): + - * / ^, fractions, square roots, factorials, binomials and sums with Σ.

Two expressions are the same when they give the same value wherever both have one. StudyBuddy
plugs whole numbers from 1 to 12 into the letters (24 rounds, exact fractions, no rounding), so
2n^2+n, n(2n+1) and n+2n^2 are all the same answer and 3^{n} is 3^n. A statement with = or <
(4^{k+1} < (k+1)!) is the same when its sides are, with a > b read as b < a and the sides of = and
≠ in either order; it isn't rearranged across the sign, so k < 3 is a different answer from
k - 3 < 0.

formula_check does the logic formulas (∀, ∃, ¬, ...); an answer without any of those is algebra.
"""

import math
import random
import re
from dataclasses import dataclass
from fractions import Fraction

from studybuddy.formula_check import Unreadable, normalize

SAMPLES = 24
SAMPLE_UP_TO = 12
MIN_COMPARED = 6  # rounds where both have a value (n - 3 under a factorial has none for n < 3)
MAX_FACTORIAL = 200
MAX_POWER_BITS = 20_000
MAX_SUM_TERMS = 300

_RELATIONS = "=≠<>≤≥"
_LOGIC = re.compile(r"[∀∃¬∧∨⇒⇔∈∉:]|[A-Z]\(")  # P(x) is a predicate, not P times x
_NUMBER = re.compile(r"\d+(?:[.,]\d+)?")
_COMMAND = re.compile(r"\\([A-Za-z]+)")
_GREEK = {
    "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "theta", "lambda", "mu", "pi", "rho",
    "sigma", "tau", "phi", "varphi", "omega",
}
_FACTORIAL = "‼"  # stands in for ! so that (k+1)!=… isn't read as ≠


def _prepare(text: str) -> str:
    text = text.replace("$", "").replace("\\!", " ").replace("!", _FACTORIAL)
    text = re.sub(r"\\(?:cdots|ldots|dots)(?![a-zA-Z])|\.\.\.", "…", text)
    text = re.sub(r"\\[dt]frac(?![a-zA-Z])", r"\\frac", text)
    text = re.sub(r"\\div(?![a-zA-Z])|÷", "/", text)
    text = re.sub(r"[−–]", "-", text)
    text = re.sub(r"[·×⋅]", "*", text)
    return normalize(text)


@dataclass
class Statement:
    """One expression (no ops), or expressions with a relation between each two neighbours."""

    sides: list[tuple]
    ops: list[str]


class _Parser:
    def __init__(self, text: str):
        self.s = text
        self.i = 0

    def peek(self) -> str:
        while self.i < len(self.s) and self.s[self.i] == " ":
            self.i += 1
        return self.s[self.i] if self.i < len(self.s) else ""

    def take(self, ch: str) -> bool:
        if self.peek() == ch:
            self.i += 1
            return True
        return False

    def expect(self, ch: str) -> None:
        if not self.take(ch):
            raise Unreadable(f"a “{ch}” is missing" if not self.peek() else f"“{self.s[self.i:]}” should start with “{ch}”")

    def stuck(self) -> Unreadable:
        c = self.peek()
        if not c:
            return Unreadable("something is missing at the end")
        if c == "…":
            return Unreadable("it can't work with “…”: write the expression out, or the sum with Σ")
        return Unreadable(f"“{self.s[self.i:]}” isn't something it can work out")

    def statement(self) -> Statement:
        sides, ops = [self.expr()], []
        while (c := self.peek()) and c in _RELATIONS:
            self.i += 1
            ops.append(c)
            sides.append(self.expr())
        if self.peek():
            raise self.stuck()
        return Statement(sides, ops)

    def expr(self) -> tuple:
        left = self.term()
        while (c := self.peek()) and c in "+-":
            self.i += 1
            left = ("add" if c == "+" else "sub", left, self.term())
        return left

    def term(self) -> tuple:
        left = self.unary()
        while c := self.peek():
            if c in "*/":
                self.i += 1
                left = ("mul" if c == "*" else "div", left, self.unary())
            elif c.isdigit() or c.isalpha() or c in "(\\":  # 2n, n(n+1): times without a sign
                left = ("mul", left, self.power())
            else:
                break
        return left

    def unary(self) -> tuple:
        if self.take("-"):
            return ("neg", self.unary())
        if self.take("+"):
            return self.unary()
        return self.power()

    def power(self) -> tuple:
        base = self.primary()
        while True:
            if self.take(_FACTORIAL):
                base = ("fact", base)
            elif self.take("^"):
                base = ("pow", base, self.group())
            else:
                return base

    def group(self) -> tuple:
        """What ^, \\frac and \\sqrt apply to: a bracket, or as in LaTeX the one character after."""
        c = self.peek()
        if c == "(":
            self.i += 1
            inside = self.expr()
            self.expect(")")
            return inside
        if c.isdigit():
            self.i += 1
            return ("num", Fraction(int(c)))
        if c.isalpha() or c == "\\":
            return self.primary()
        raise self.stuck()

    def primary(self) -> tuple:
        c = self.peek()
        if c == "(":
            return self.group()
        if m := _NUMBER.match(self.s, self.i):
            self.i = m.end()
            return ("num", Fraction(m.group().replace(",", ".")))
        if m := _COMMAND.match(self.s, self.i):
            self.i = m.end()
            name = m.group(1)
            if name == "frac":
                top = self.group()
                return ("div", top, self.group())
            if name == "sqrt":
                if self.peek() == "[":
                    raise Unreadable("it only knows square roots")
                return ("sqrt", self.group())
            if name == "binom":
                top = self.group()
                return ("binom", top, self.group())
            if name == "sum":
                return self.sum()
            if name in _GREEK:
                return ("var", name)
            raise Unreadable(f"it doesn't know “\\{name}”")
        if c.isalpha():
            self.i += 1
            if self.take("_"):  # x_1, a_{12}
                if self.take("("):
                    end = self.s.find(")", self.i)
                    if end < 0:
                        raise Unreadable("a “)” is missing")
                    c, self.i = f"{c}_{self.s[self.i:end]}", end + 1
                elif self.peek():
                    c, self.i = f"{c}_{self.s[self.i]}", self.i + 1
                else:
                    raise self.stuck()
            return ("var", c)
        raise self.stuck()

    def sum(self) -> tuple:
        """\\sum_{i=1}^{n} followed by what is added up: everything up to the next + or -."""
        var = low = high = None
        for _ in range(2):
            if self.take("_"):
                self.expect("(")
                var = self.peek()
                if not var.isalpha():
                    raise Unreadable("a sum needs its counter: \\sum_{i=1}^{n}")
                self.i += 1
                self.expect("=")
                low = self.expr()
                self.expect(")")
            elif self.take("^"):
                high = self.group()
        if var is None or high is None:
            raise Unreadable("a sum needs both its bounds: \\sum_{i=1}^{n}")
        return ("sum", var, low, high, self.term())


def parse(text: str) -> Statement:
    prepared = _prepare(text)
    if not prepared:
        raise Unreadable("there is nothing to read")
    if m := _LOGIC.search(prepared):
        raise Unreadable(f"the answer is algebra, so “{m.group()[0]}” doesn't belong")
    return _Parser(prepared).statement()


def looks_like_algebra(text: str) -> bool:
    """True for an answer key that is algebra (n(2n+1), 2k+2 < 3^{k+1}), false for a logic formula."""
    if _prepare(text) in ("T", "F"):
        return False
    try:
        parse(text)
    except Unreadable:
        return False
    return True


# --- Values -----------------------------------------------------------------------------------


class _NoValue(Exception):
    """Dividing by zero, the factorial of something that isn't 0, 1, 2, ..., or a number too big."""


def _whole(value) -> int:
    if isinstance(value, Fraction) and value.denominator == 1:
        return value.numerator
    raise _NoValue


def _power(base, exponent):
    if isinstance(exponent, Fraction) and exponent.denominator == 1:
        e = exponent.numerator
        if base == 0 and e < 0:
            raise _NoValue
        if isinstance(base, Fraction):
            if abs(e) * max(base.numerator.bit_length(), base.denominator.bit_length()) > MAX_POWER_BITS:
                raise _NoValue
            return base**e
        return base**e
    if base < 0 or (base == 0 and exponent <= 0):
        raise _NoValue
    return float(base) ** float(exponent)


def _sqrt(value):
    if value < 0:
        raise _NoValue
    if isinstance(value, Fraction):
        top, bottom = math.isqrt(value.numerator), math.isqrt(value.denominator)
        if top * top == value.numerator and bottom * bottom == value.denominator:
            return Fraction(top, bottom)
    return math.sqrt(value)


def _value(tree: tuple, env: dict):
    kind = tree[0]
    if kind == "num":
        return tree[1]
    if kind == "var":
        return env[tree[1]]
    if kind == "sum":
        _, var, low, high, body = tree
        first, last = _whole(_value(low, env)), _whole(_value(high, env))
        if last - first >= MAX_SUM_TERMS:
            raise _NoValue
        return sum((_value(body, {**env, var: Fraction(i)}) for i in range(first, last + 1)), Fraction(0))
    args = [_value(t, env) for t in tree[1:]]
    if kind == "add":
        return args[0] + args[1]
    if kind == "sub":
        return args[0] - args[1]
    if kind == "mul":
        return args[0] * args[1]
    if kind == "div":
        if args[1] == 0:
            raise _NoValue
        return args[0] / args[1]
    if kind == "neg":
        return -args[0]
    if kind == "pow":
        return _power(*args)
    if kind == "sqrt":
        return _sqrt(args[0])
    if kind == "fact":
        n = _whole(args[0])
        if not 0 <= n <= MAX_FACTORIAL:
            raise _NoValue
        return Fraction(math.factorial(n))
    if kind == "binom":
        n, k = _whole(args[0]), _whole(args[1])
        if n < 0 or k < 0 or n > MAX_FACTORIAL:
            raise _NoValue
        return Fraction(math.comb(n, k))
    raise AssertionError(kind)


def _value_or_none(tree: tuple, env: dict):
    try:
        return _value(tree, env)
    except (_NoValue, OverflowError, ZeroDivisionError):
        return None


def _letters(tree: tuple, bound: frozenset = frozenset()) -> set[str]:
    if tree[0] == "num":
        return set()
    if tree[0] == "var":
        return set() if tree[1] in bound else {tree[1]}
    if tree[0] == "sum":
        _, var, low, high, body = tree
        return _letters(low, bound) | _letters(high, bound) | _letters(body, bound | {var})
    return set().union(*(_letters(t, bound) for t in tree[1:]))


def letters(statement: Statement) -> set[str]:
    """The letters it is written with (not a sum's own counter)."""
    return set().union(*(_letters(side) for side in statement.sides))


def _same_value(a: tuple, b: tuple) -> bool:
    names = sorted(_letters(a) | _letters(b))
    rng = random.Random(0)
    compared = 0
    for _ in range(SAMPLES):
        env = {name: Fraction(rng.randint(1, SAMPLE_UP_TO)) for name in names}
        va, vb = _value_or_none(a, env), _value_or_none(b, env)
        if va is None or vb is None:
            continue
        if isinstance(va, Fraction) and isinstance(vb, Fraction):
            if va != vb:
                return False
        elif not math.isclose(va, vb, rel_tol=1e-9, abs_tol=1e-12):
            return False
        compared += 1
    return compared >= MIN_COMPARED


def _pieces(statement: Statement) -> list[tuple]:
    """a > b → b < a, a ≥ b → b ≤ a."""
    out = []
    for left, op, right in zip(statement.sides, statement.ops, statement.sides[1:]):
        out.append(("<" if op == ">" else "≤", right, left) if op in ">≥" else (op, left, right))
    return out


def same(mine: Statement, key: Statement) -> bool:
    """Unreadable when one is a bare expression and the other a statement with = or <."""
    if not key.ops:
        if mine.ops:
            raise Unreadable("the answer is one expression, so leave out the “=” (or “<”) and what's on its other side")
        return _same_value(mine.sides[0], key.sides[0])
    if not mine.ops:
        raise Unreadable("the answer is a whole statement, with both sides and the sign between them")
    left = _pieces(key)
    if len(_pieces(mine)) != len(left):
        return False
    for op, a, b in _pieces(mine):
        for other in left:
            _, x, y = other
            if other[0] == op and (
                (_same_value(a, x) and _same_value(b, y)) or (op in "=≠" and _same_value(a, y) and _same_value(b, x))
            ):
                left.remove(other)
                break
        else:
            return False
    return True
