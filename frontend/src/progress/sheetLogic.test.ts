// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { splitSheetTitle } from "./sheetLogic";

describe("splitSheetTitle", () => {
  it("drops the week and keeps the part", () => {
    expect(splitSheetTitle("Exercise sheet 4 (week 38, part 2)")).toEqual(["Exercise sheet 4", "part 2"]);
  });

  it("drops a bare week", () => {
    expect(splitSheetTitle("Exercise sheet 5 (week 39)")).toEqual(["Exercise sheet 5", null]);
  });

  it("leaves other titles alone", () => {
    expect(splitSheetTitle("Exercise set 2: Conditionals")).toEqual(["Exercise set 2: Conditionals", null]);
    expect(splitSheetTitle("Mandatory Test 1 (retake)")).toEqual(["Mandatory Test 1 (retake)", null]);
  });
});
