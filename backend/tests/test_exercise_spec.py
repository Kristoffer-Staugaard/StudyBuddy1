import pytest

from studybuddy.exercise_spec import SpecError, parse_exercise_spec


def labels(spec):
    return [e.label for e in parse_exercise_spec(spec)]


@pytest.mark.parametrize(
    "spec, expected",
    [
        ("1-6", ["1", "2", "3", "4", "5", "6"]),
        ("1 – 3, 7a-c", ["1", "2", "3", "7a", "7b", "7c"]),
        ("7a-7c", ["7a", "7b", "7c"]),
        ("2.3a-b", ["2.3a", "2.3b"]),
        ("3.1-3.4", ["3.1", "3.2", "3.3", "3.4"]),
        ("3.22-24", ["3.22", "3.23", "3.24"]),
        ("A1-A3; B1", ["A1", "A2", "A3", "B1"]),
        ("1\n2\n3", ["1", "2", "3"]),
        ("Bonus, 4.12", ["Bonus", "4.12"]),
        ("1-3, 2, 3", ["1", "2", "3"]),  # duplicates dropped
        ("  ,, ", []),
    ],
)
def test_labels(spec, expected):
    assert labels(spec) == expected


def test_optional_and_effort():
    parsed = parse_exercise_spec("1, (2-3), 4a-b, 5c")
    assert [(e.label, e.optional, e.effort) for e in parsed] == [
        ("1", False, "M"), ("2", True, "M"), ("3", True, "M"),
        ("4a", False, "S"), ("4b", False, "S"), ("5c", False, "S"),
    ]


@pytest.mark.parametrize("spec", ["6-1", "7c-a", "1-500", "1-6a", "x" * 40])
def test_errors(spec):
    with pytest.raises(SpecError):
        parse_exercise_spec(spec)
