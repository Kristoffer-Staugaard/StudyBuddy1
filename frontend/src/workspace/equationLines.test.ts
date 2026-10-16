import katex from "katex";
import { describe, expect, test } from "vitest";

import { alignLine, fillEmptyCells, fromLatex, toLatex } from "./equationLines";

describe("alignLine", () => {
  test("lines up at the first relation outside brackets", () => {
    expect(alignLine("a+b=(2k+1)+(2m+1)")).toBe("a+b&=(2k+1)+(2m+1)");
    expect(alignLine("=2(k+m+1)")).toBe("&=2(k+m+1)");
    expect(alignLine("\\neg(p\\land q)\\Leftrightarrow\\neg p\\lor\\neg q")).toBe("\\neg(p\\land q)&\\Leftrightarrow\\neg p\\lor\\neg q");
    expect(alignLine("x^2\\le 7")).toBe("x^2&\\le 7");
  });

  test("not inside fractions, exponents or matrices", () => {
    expect(alignLine("\\frac{a=b}{2}+c=d")).toBe("\\frac{a=b}{2}+c&=d");
    expect(alignLine("\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}=A")).toBe("\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}&=A");
  });

  test("a line without a relation is left as is", () => {
    expect(alignLine("(2k+1)(2m+1)")).toBe("(2k+1)(2m+1)");
  });
});

describe("lines <-> equation", () => {
  const derivation = ["a+b=(2k+1)+(2m+1)", "=2k+2m+2", "=2(k+m+1)"];

  test("one line stays a plain equation", () => {
    expect(toLatex(["x^2"])).toBe("x^2");
    expect(toLatex(["x^2", ""])).toBe("x^2"); // an empty new line doesn't count
    expect(toLatex(["", "x^2", " "])).toBe("x^2");
    expect(toLatex([""])).toBe("");
    expect(fromLatex("x^2")).toEqual(["x^2"]);
  });

  test("several lines become an aligned block and come back the same", () => {
    const latex = toLatex(derivation);
    expect(latex).toBe("\\begin{aligned}\na+b&=(2k+1)+(2m+1) \\\\\n&=2k+2m+2 \\\\\n&=2(k+m+1)\n\\end{aligned}");
    expect(fromLatex(latex)).toEqual(derivation);
  });

  test("a matrix inside a line keeps its own rows and columns", () => {
    const lines = ["A=\\begin{bmatrix}1 & 2\\\\3 & 4\\end{bmatrix}", "\\det A=-2"];
    expect(fromLatex(toLatex(lines))).toEqual(lines);
  });

  test("KaTeX displays the result", () => {
    const html = katex.renderToString(toLatex(derivation), { displayMode: true, throwOnError: true });
    expect(html).toContain("katex-display");
  });
});

describe("fillEmptyCells", () => {
  const P = " \\placeholder{} ";

  test("an empty cell gets a box, filled cells stay as they are", () => {
    expect(fillEmptyCells("\\begin{bmatrix}1 &  & 2\\\\ 3 &  & 4\\end{bmatrix}")).toBe(`\\begin{bmatrix}1 &${P}& 2\\\\ 3 &${P}& 4\\end{bmatrix}`);
    expect(fillEmptyCells("\\begin{pmatrix}a & b\\end{pmatrix}")).toBe("\\begin{pmatrix}a & b\\end{pmatrix}");
  });

  test("an empty cell at the start or end of a row", () => {
    expect(fillEmptyCells("\\begin{vmatrix} & 1\\\\2 & \\end{vmatrix}")).toBe(`\\begin{vmatrix}${P}& 1\\\\2 &${P}\\end{vmatrix}`);
  });

  test("& and \\\\ inside braces or a nested matrix don't split cells", () => {
    expect(fillEmptyCells("\\begin{bmatrix}\\text{a\\&b} & \\end{bmatrix}")).toBe(`\\begin{bmatrix}\\text{a\\&b} &${P}\\end{bmatrix}`);
    expect(fillEmptyCells("\\begin{bmatrix}\\begin{bmatrix}1 & \\end{bmatrix} & \\end{bmatrix}")).toBe(
      `\\begin{bmatrix}\\begin{bmatrix}1 &${P}\\end{bmatrix} &${P}\\end{bmatrix}`,
    );
  });

  test("outside matrices nothing changes", () => {
    expect(fillEmptyCells("x^2 + \\frac{1}{2}")).toBe("x^2 + \\frac{1}{2}");
  });
});
