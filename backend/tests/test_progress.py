from datetime import date

from studybuddy.progress import CourseProgress, ExerciseFacts, SheetFacts, course_progress, overall_weeks_behind

W36, W37, W38, W39 = date(2026, 8, 31), date(2026, 9, 7), date(2026, 9, 14), date(2026, 9, 21)


def ex(*statuses, effort="M"):
    return tuple(ExerciseFacts(effort, s) for s in statuses)


def sheet(week, *exercises, status="not_started", kind="exercise"):
    return SheetFacts(week, kind, status, tuple(exercises))


def test_no_sheets():
    assert course_progress([], W38).state == "no_sheets"
    assert course_progress([sheet(W36, kind="graded")], W38).state == "no_sheets"


def test_only_past_weeks_are_expected():
    sheets = [
        SheetFacts(W36, "exercise", "", ex("done", "done")),
        SheetFacts(W37, "exercise", "", ex("done", "not_started")),  # 1 of 2 left
        SheetFacts(W38, "exercise", "", ex("not_started", "not_started")),  # this week
    ]
    p = course_progress(sheets, current_week_start=W38)
    assert p.state == "behind"
    assert (p.expected_effort, p.done_effort, p.behind_effort) == (8, 6, 2)
    assert p.weeks_behind == 0.5  # 2 effort / 4 per week
    assert p.sheets_behind == 1
    assert (p.current_total, p.current_done) == (4, 0)


def test_two_sheets_a_week_counts_as_one_week_of_work():
    # DS803 has "part 1" and "part 2" sheets in the same week
    sheets = [SheetFacts(W37, "exercise", "", ex("not_started", "not_started")) for _ in range(2)]
    assert course_progress(sheets, W38).weeks_behind == 1.0


def test_skipped_and_optional_dont_count():
    sheets = [SheetFacts(W37, "exercise", "", ex("done", "skipped") + (ExerciseFacts("M", "not_started", True),))]
    p = course_progress(sheets, W38)
    assert p.state == "on_track"
    assert p.behind_effort == 0


def test_effort_weights():
    sheets = [SheetFacts(W37, "exercise", "", ex("not_started", effort="L") + ex("done", effort="S"))]
    p = course_progress(sheets, W38)
    assert (p.expected_effort, p.behind_effort) == (5, 4)


def test_unsplit_sheet_counts_as_one_average_sheet():
    split = SheetFacts(W36, "exercise", "", ex("done", "done", "done"))  # 6 effort
    unsplit_done = SheetFacts(W37, "exercise", "done")
    unsplit_todo = SheetFacts(W38, "exercise", "not_started")
    p = course_progress([split, unsplit_done, unsplit_todo], W39)
    assert (p.expected_effort, p.behind_effort) == (18, 6)
    assert p.weeks_behind == 1.0
    assert p.unsplit_sheets == 2
    assert course_progress([SheetFacts(W37, "exercise", "skipped")], W38).state == "on_track"


def test_ahead_when_this_week_is_done_too():
    sheets = [SheetFacts(W37, "exercise", "", ex("done")), SheetFacts(W38, "exercise", "", ex("done"))]
    assert course_progress(sheets, W38).state == "ahead"
    assert course_progress(sheets[:1], W38).state == "on_track"  # nothing this week


def test_graded_items_are_ignored():
    sheets = [SheetFacts(W37, "exercise", "", ex("done")), SheetFacts(W36, "graded", "not_started", ex("not_started"))]
    assert course_progress(sheets, W38).behind_effort == 0


def test_overall_is_ects_weighted():
    def p(wb):
        return CourseProgress("behind", 0, 0, 0, wb, 0, 0, 0, 0)

    assert overall_weeks_behind([(10, p(2.0)), (5, p(0.0)), (5, p(None))]) == 1.3
    assert overall_weeks_behind([(5, p(None))]) is None
