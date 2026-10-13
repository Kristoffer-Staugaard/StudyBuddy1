// @vitest-environment jsdom
import { describe, expect, test } from "vitest";

import { ruleLines, rulePieces } from "./Math";

describe("rulePieces", () => {
  test("words in \\text{…} become text that can wrap", () => {
    expect(rulePieces(String.raw`\text{numerical} \iff \text{sums make sense}`)).toEqual([
      { text: "numerical" },
      { math: String.raw`\iff` },
      { text: "sums make sense" },
    ]);
  });

  test("a group closes where its braces do, and maths after it stays maths", () => {
    expect(rulePieces(String.raw`\text{continuous: any value (5.5 h)};\quad \text{discrete (counts } 0,1,2,\dots)`)).toEqual([
      { text: "continuous: any value (5.5 h)" },
      { text: "; " },
      { text: "discrete (counts " },
      { math: String.raw`0,1,2,\dots)` },
    ]);
  });

  test("text inside a formula stays part of the formula", () => {
    const formula = String.raw`\mathrm{SE} = \sqrt{\frac{\text{p}(1-p)}{n}}`;
    expect(rulePieces(formula)).toEqual([{ math: formula }]);
  });

  test("LaTeX escapes in text become characters", () => {
    expect(rulePieces(String.raw`\text{95\% of values, 2--3 SDs}`)).toEqual([{ text: "95% of values, 2–3 SDs" }]);
  });

  test("a LaTeX space next to text doesn't leave a stray backslash", () => {
    expect(rulePieces(String.raw`H_A;\ \text{otherwise keep } H_0`)).toEqual([{ math: "H_A;" }, { text: "otherwise keep " }, { math: "H_0" }]);
    expect(rulePieces(String.raw`x > Q_3 + 1.5 \times IQR \ \text{(outlier)}`)).toEqual([{ math: String.raw`x > Q_3 + 1.5 \times IQR` }, { text: "(outlier)" }]);
  });

  test("a gap between two formulas stays a gap", () => {
    const rule = String.raw`A \cup B = B \cup A \quad A \cap B = B \cap A`;
    expect(rulePieces(rule)).toEqual([{ math: rule }]);
  });
});

describe("ruleLines", () => {
  test("a \\qquad between formulas starts a new line", () => {
    expect(ruleLines(String.raw`S \subseteq S \qquad \emptyset \subseteq S`)).toEqual([String.raw`S \subseteq S`, String.raw`\emptyset \subseteq S`]);
  });

  test("a \\qquad inside a group stays in its formula", () => {
    const rule = String.raw`\underbrace{a \qquad b}_{n}`;
    expect(ruleLines(rule)).toEqual([rule]);
  });
});
