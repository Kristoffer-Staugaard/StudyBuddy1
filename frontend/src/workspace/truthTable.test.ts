import { describe, expect, test } from "vitest";

import { emptyTable, fillPattern, nextValue, parseTruthTable, toMarkdown, type TruthTable } from "./truthTable";

const table: TruthTable = {
  headers: ["p", "q", "p ∨ q"],
  rows: [
    ["T", "T", "T"],
    ["T", "F", ""],
  ],
};

describe("Markdown", () => {
  test("a table becomes a GFM table and reads back the same", () => {
    const md = toMarkdown(table);
    expect(md).toBe("| p | q | p ∨ q |\n| --- | --- | --- |\n| T | T | T |\n| T | F |   |");
    expect(parseTruthTable(md)).toEqual(table);
  });

  test("empty headers and | in a header survive the round trip", () => {
    const t: TruthTable = { headers: ["", "|x|"], rows: [["", "F"]] };
    expect(parseTruthTable(toMarkdown(t))).toEqual(t);
  });

  test("tables from the imported answers are recognised, 1/0 too", () => {
    const md = "| p | q | p ⇒ q |\n|---|---|---|\n| T | T | T |\n| F | F | 1 |\n| F | T | 0 |";
    expect(parseTruthTable(md)?.rows).toEqual([
      ["T", "T", "T"],
      ["F", "F", "T"],
      ["F", "T", "F"],
    ]);
  });

  test("other tables are not truth tables", () => {
    expect(parseTruthTable("| x | P(x) |\n|---|---|\n| 1 | true for all x |")).toBeNull();
    expect(parseTruthTable("| p | q |\n| T | F |")).toBeNull(); // no separator line
    expect(parseTruthTable("just text")).toBeNull();
  });
});

describe("building", () => {
  test("empty table has the chosen size", () => {
    const t = emptyTable(3, 2);
    expect(t.headers).toEqual(["", ""]);
    expect(t.rows).toEqual([
      ["", ""],
      ["", ""],
      ["", ""],
    ]);
  });

  test("the T/F pattern follows Rosen's order and leaves other columns alone", () => {
    const t = fillPattern({ headers: ["p", "q", "r", "x"], rows: emptyTable(8, 4).rows.map((r) => [...r.slice(0, 3), "T"]) }, 3);
    expect(t.rows.map((r) => r.join(""))).toEqual([
      "TTTT", "TTFT", "TFTT", "TFFT", "FTTT", "FTFT", "FFTT", "FFFT",
    ]);
  });

  test("more rows than combinations start the pattern over", () => {
    expect(fillPattern(emptyTable(5, 1), 1).rows.map((r) => r[0])).toEqual(["T", "F", "T", "F", "T"]);
  });

  test("clicking a cell cycles empty → T → F → empty", () => {
    expect([nextValue(""), nextValue("T"), nextValue("F")]).toEqual(["T", "F", ""]);
  });
});
