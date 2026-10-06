import { describe, expect, it } from "vitest";

import { averageScore, formatScore } from "./scores";

const test = (score: number | null, score_max: number | null, weight_pct: number | null = null) => ({ score, score_max, weight_pct });

describe("averageScore", () => {
  it("weights by each test's share of the grade", () => {
    // 8/10 counting 10% and 5/10 counting 30%: (0.1·0.8 + 0.3·0.5) / 0.4 = 57.5%
    expect(averageScore([test(8, 10, 10), test(5, 10, 30)])).toEqual({ pct: 58, count: 2, weightPct: 40 });
  });

  it("counts each the same when a weight is missing", () => {
    expect(averageScore([test(8, 10, 10), test(5, 10)])).toEqual({ pct: 65, count: 2, weightPct: null });
  });

  it("skips tests without a score or a maximum", () => {
    expect(averageScore([test(null, 10, 10), test(4, null, 10)])).toBeNull();
    expect(averageScore([test(9, 12, 10), test(null, 10, 10)])).toEqual({ pct: 75, count: 1, weightPct: 10 });
  });
});

describe("formatScore", () => {
  it("shows points of the maximum", () => {
    expect(formatScore(test(7.5, 10))).toBe("7.5/10");
    expect(formatScore(test(8, null))).toBe("8");
    expect(formatScore(test(null, 10))).toBeNull();
  });
});
