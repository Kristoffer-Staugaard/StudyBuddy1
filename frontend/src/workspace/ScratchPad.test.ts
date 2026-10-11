import { describe, expect, it } from "vitest";

import { strokePath, touches } from "./ScratchPad";

describe("strokePath", () => {
  it("draws a single click as a dot", () => {
    expect(strokePath([[5, 7]])).toBe("M 5 7 l 0.01 0");
  });
  it("curves through the midpoints and ends on the last point", () => {
    expect(strokePath([[0, 0], [10, 0], [10, 10]])).toBe("M 0 0 Q 10 0 10 5 L 10 10");
  });
});

describe("touches", () => {
  const line = { points: [[0, 0], [100, 0]] as [number, number][], color: "#fff", width: 2 };
  it("hits anywhere along a line, not only at its points", () => {
    expect(touches(line, [50, 8])).toBe(true);
  });
  it("misses when the eraser is clear of the line", () => {
    expect(touches(line, [50, 20])).toBe(false);
    expect(touches(line, [120, 0])).toBe(false);
  });
  it("hits a dot", () => {
    expect(touches({ ...line, points: [[5, 5]] }, [10, 5])).toBe(true);
  });
});
