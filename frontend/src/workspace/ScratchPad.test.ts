import { describe, expect, it } from "vitest";

import { constrain, drawingSvg, fillAt, flood, patchPath, shapePath, strokePath, touches } from "./ScratchPad";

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

describe("shapes", () => {
  const shape = (kind: "line" | "arrow" | "box" | "circle", to: [number, number]) => ({
    points: [[0, 0], to] as [number, number][],
    color: "#fff",
    width: 2,
    shape: kind,
  });
  it("draws a line straight from start to end", () => {
    expect(shapePath(shape("line", [30, 40]))).toBe("M 0 0 L 30 40");
  });
  it("puts an arrow's head at the end of the drag", () => {
    expect(shapePath(shape("arrow", [100, 0]))).toMatch(/^M 0 0 L 100 0 M [\d.]+ -[\d.]+ L 100 0 L [\d.]+ [\d.]+$/);
  });
  it("draws a box through all four corners", () => {
    expect(shapePath(shape("box", [40, 20]))).toBe("M 0 0 L 40 0 L 40 20 L 0 20 L 0 0 Z");
  });
  it("fits a circle inside the dragged corners", () => {
    expect(shapePath(shape("circle", [40, 20]))).toBe("M 0 10 A 20 10 0 1 0 40 10 A 20 10 0 1 0 0 10");
  });
  it("erases a box or circle by its outline, not its inside", () => {
    expect(touches(shape("box", [100, 100]), [50, 50])).toBe(false);
    expect(touches(shape("box", [100, 100]), [100, 50])).toBe(true);
    expect(touches(shape("circle", [100, 100]), [50, 50])).toBe(false);
    expect(touches(shape("circle", [100, 100]), [50, 2])).toBe(true);
  });
  it("erases an arrow by its head too", () => {
    expect(touches(shape("arrow", [100, 0]), [92, 5], 1)).toBe(true);
    expect(touches(shape("line", [100, 0]), [92, 5], 1)).toBe(false);
  });
  it("with Shift, turns lines in steps of 45° and evens out boxes", () => {
    expect(constrain("line", [0, 0], [100, 8])).toEqual([100.3, 0]);
    expect(constrain("arrow", [0, 0], [50, 60])[0]).toBe(constrain("arrow", [0, 0], [50, 60])[1]);
    expect(constrain("box", [10, 10], [50, -20])).toEqual([50, -30]);
    expect(constrain("circle", [0, 0], [-30, 10])).toEqual([-30, 30]);
  });
});

describe("drawingSvg", () => {
  it("cuts the picture to what's drawn, with a margin", () => {
    const { svg, width, height } = drawingSvg([
      { points: [[100, 200], [300, 260]], color: "#60a5fa", width: 5, shape: "box" },
      { points: [[150, 500]], color: "#e6edf3", width: 2 },
    ]);
    expect([width, height]).toEqual([248, 348]);
    expect(svg).toContain('viewBox="76 176 248 348"');
    expect(svg).toContain('<path d="M 100 200 L 300 200 L 300 260 L 100 260 L 100 200 Z" stroke="#60a5fa" stroke-width="5"');
    expect(svg.match(/<path /g)).toHaveLength(2);
  });
});

describe("fill", () => {
  // "#" is ink. Two rooms side by side; the right-hand one has a gap in its wall.
  const rows = [
    ".........",
    ".#######.",
    ".#..#....",
    ".#..#..#.",
    ".#######.",
    ".........",
  ];
  const walls = Uint8Array.from(rows.join(""), (c) => (c === "#" ? 1 : 0));
  const region = (x: number, y: number) => flood(walls, 9, rows.length, [x, y]);
  const patch = { runs: region(2, 2)!, color: "#f00" };
  const line = { points: [[0, 0], [9, 0]] as [number, number][], color: "#fff", width: 2 };

  it("fills the closed area around the click and stops at the lines", () => {
    expect(region(2, 2)!.sort()).toEqual([[2, 2, 3], [3, 2, 3]]);
  });
  it("fills nothing where the lines don't meet, on open paper, or on a line", () => {
    expect(region(5, 3)).toBeNull();
    expect(region(0, 0)).toBeNull();
    expect(region(1, 1)).toBeNull();
  });
  it("draws each row a pixel bigger all round", () => {
    expect(patchPath([[2, 2, 3]])).toBe("M1 1h4v3h-4z");
  });
  it("shades a closed area, recolours it, and unshades it on a click with the same colour", () => {
    const once = fillAt([line], [2.5, 2.5], "#f00", () => region(2, 2))!;
    expect(once).toEqual([line, patch]);
    expect(fillAt(once, [3.5, 3.5], "#0f0", () => patch.runs)).toEqual([line, { ...patch, color: "#0f0" }]);
    expect(fillAt(once, [3.5, 3.5], "#f00", () => region(3, 3))).toEqual([line]);
    expect(fillAt([line], [5, 3], "#f00", () => region(5, 3))).toBeNull();
  });
  it("erases shading when the eraser's middle is on it", () => {
    expect(touches(patch, [2.5, 3.5])).toBe(true);
    expect(touches(patch, [6, 3])).toBe(false);
  });
  it("saves the shading in the picture, under the lines", () => {
    const { svg } = drawingSvg([line, patch]);
    expect(svg).toContain('fill="#f00"/><path d="M 0 0 L 9 0"');
  });
});
