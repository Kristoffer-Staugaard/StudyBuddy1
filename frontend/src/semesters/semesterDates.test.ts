import { describe, expect, it } from "vitest";

import { defaultName, defaultTeachingEnd, estimatedEnd, isoWeek, mondays } from "./semesterDates";

describe("semester dates", () => {
  it("numbers weeks like ISO, across New Year", () => {
    expect(isoWeek("2026-10-12")).toBe(42);
    expect(isoWeek("2026-12-18")).toBe(51);
    expect(isoWeek("2027-01-01")).toBe(53); // a Friday in 2026's week 53
    expect(isoWeek("2027-01-04")).toBe(1);
    expect(isoWeek("2027-02-01")).toBe(5);
  });

  it("lists Mondays", () => {
    expect(mondays("2026-10-07", "2026-10-19")).toEqual(["2026-10-05", "2026-10-12", "2026-10-19"]);
  });

  it("estimates 14 teaching weeks, skipping breaks, like the backend", () => {
    expect(defaultTeachingEnd("2027-02-01", ["2027-03-22"])).toBe("2027-05-14");
    expect(defaultTeachingEnd("2027-02-01", [])).toBe("2027-05-07");
  });

  it("estimates the end of exams", () => {
    expect(estimatedEnd("2027-02-01", "2027-05-14")).toBe("2027-06-30");
    expect(estimatedEnd("2026-08-31", "2026-12-18")).toBe("2027-01-31");
    expect(defaultName("2027-02-01")).toBe("Spring 2027");
  });
});
