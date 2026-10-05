"""Quick entry for exercises: "1-6, 7a-c, (8), 3.1-3.4" -> a list of exercises.

    1-6        1, 2, 3, 4, 5, 6
    7a-c       7a, 7b, 7c  (also "7a-7c"; lettered parts default to small effort)
    3.1-3.4    3.1, 3.2, 3.3, 3.4  (also "3.1-4")
    A1-A3      A1, A2, A3
    (8)        8, optional: doesn't count towards being behind
    Bonus      any other text is used as a label as-is

Items are separated by commas, semicolons or new lines.
"""

import re
from dataclasses import dataclass

MAX_EXERCISES = 300
MAX_RANGE = 100

_DASH = r"\s*[-–—]\s*"
# "1-6", "3.1-3.4", "3.1-4", "A1-A3", "A1-3"
_NUMBER_RANGE = re.compile(rf"^(?P<pre>[A-Za-z]*\s?(?:\d+\.)*)(?P<a>\d+){_DASH}(?:(?P=pre))?(?P<b>\d+)$")
# "7a-c", "7a-7c", "2.3a-d"
_LETTER_RANGE = re.compile(rf"^(?P<stem>.*?\d)(?P<a>[a-z]){_DASH}(?:(?P=stem))?(?P<b>[a-z])$", re.IGNORECASE)
_LETTERED = re.compile(r"\d[a-z]$", re.IGNORECASE)  # "7b" is a part of exercise 7


class SpecError(ValueError):
    """The message is shown to the user."""


@dataclass(frozen=True)
class ParsedExercise:
    label: str
    optional: bool
    effort: str  # "S" | "M"


def parse_exercise_spec(spec: str) -> list[ParsedExercise]:
    result: list[ParsedExercise] = []
    seen: set[str] = set()
    for raw in re.split(r"[,;\n]+", spec):
        item = raw.strip()
        if not item:
            continue
        optional = item.startswith("(") and item.endswith(")")
        if optional:
            item = item[1:-1].strip()
        for label, effort in _expand(item):
            if label.lower() not in seen:
                seen.add(label.lower())
                result.append(ParsedExercise(label, optional, effort))
        if len(result) > MAX_EXERCISES:
            raise SpecError(f"That's more than {MAX_EXERCISES} exercises.")
    return result


def _expand(item: str) -> list[tuple[str, str]]:
    if m := _LETTER_RANGE.match(item):
        a, b = m["a"].lower(), m["b"].lower()
        if a > b:
            raise SpecError(f"“{item}” counts backwards.")
        return [(f"{m['stem']}{chr(c)}", "S") for c in range(ord(a), ord(b) + 1)]
    if m := _NUMBER_RANGE.match(item):
        a, b = int(m["a"]), int(m["b"])
        if a > b:
            raise SpecError(f"“{item}” counts backwards.")
        if b - a + 1 > MAX_RANGE:
            raise SpecError(f"“{item}” is more than {MAX_RANGE} exercises.")
        return [(f"{m['pre']}{n}", "M") for n in range(a, b + 1)]
    if re.search(_DASH, item) and re.search(r"\d", item):
        raise SpecError(f"Couldn't read “{item}”. Try e.g. 1-6 or 7a-c.")
    if len(item) > 32:
        raise SpecError(f"“{item[:20]}…” is too long for a label.")
    return [(item, "S" if _LETTERED.search(item) else "M")]
