// @vitest-environment jsdom
import { describe, expect, test } from "vitest";

import type { NoteBlock } from "../api";
import { printable } from "./CheatSheet";

const row = (over: Partial<NoteBlock>): NoteBlock => ({
  id: 1, kind: "cheat", heading: "De Morgan", body_md: "", rule_md: "", rule_lang: "latex", section: "Core laws", sources: [], exercise_ids: [],
  made_by: "tutor", from_lecture: null, check_status: "checked", check_note: "", truth_table: "ok", truth_table_note: "",
  approved: true, edited_by_user: false, video: null, ...over,
});

describe("what reaches paper", () => {
  test("the tutor's rows only once checked, and approved if you ask for that", () => {
    expect(printable(row({}), true)).toBe(true);
    expect(printable(row({ approved: false }), true)).toBe(false);
    expect(printable(row({ approved: false }), false)).toBe(true);
    expect(printable(row({ check_status: "unchecked", approved: false }), false)).toBe(false);
    expect(printable(row({ check_status: "failed" }), false)).toBe(false);
  });

  test("your own rows and edits print, unless the truth table disagrees", () => {
    expect(printable(row({ made_by: "me", check_status: "unchecked" }), true)).toBe(true);
    expect(printable(row({ edited_by_user: true, check_status: "failed" }), true)).toBe(true);
    expect(printable(row({ made_by: "me", truth_table: "wrong" }), false)).toBe(false);
  });
});
