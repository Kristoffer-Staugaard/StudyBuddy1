import { describe, expect, test } from "vitest";

import { evaluate, show } from "./calculate";

const calc = (line: string) => show(evaluate(line)).text;
const error = (line: string) => {
  try {
    evaluate(line);
  } catch (e) {
    return (e as Error).message;
  }
  return null;
};

describe("arithmetic", () => {
  test.each([
    ["1 + 2 * 3", "7"],
    ["(1 + 2) * 3", "9"],
    ["10 - 4 - 3", "3"],
    ["2^10", "1024"],
    ["2^3^2", "512"],
    ["-2^2", "-4"],
    ["2^-2", "1/4"],
    ["2 ** 5", "32"],
    ["6/4", "3/2"],
    ["0.1 + 0.2", "3/10"],
    ["1.5e3", "1500"],
    [".5 * 4", "2"],
    ["2 × 3 − 1", "5"],
  ])("%s = %s", (line, result) => expect(calc(line)).toBe(result));

  test("keeps whole numbers exact however large", () => {
    expect(calc("2^100")).toBe("1267650600228229401496703205376");
    expect(calc("30!")).toBe("265252859812191058636308480000000");
    expect(show(evaluate("2^100")).approx).toBe("1.26765e30");
  });
  test("shows a fraction with its decimal", () => {
    expect(show(evaluate("3/4"))).toEqual({ text: "3/4", approx: "0.75" });
    expect(show(evaluate("1/3")).approx).toBe("0.333333333333");
  });
});

describe("discrete maths", () => {
  test.each([
    ["17 mod 5", "2"],
    ["17 % 5", "2"],
    ["-7 mod 3", "2"],
    ["7 mod -3", "-2"],
    ["2^10 mod 7", "2"],
    ["gcd(12, 18)", "6"],
    ["gcd(12, 18, 8)", "2"],
    ["lcm(4, 6)", "12"],
    ["5!", "120"],
    ["0!", "1"],
    ["3!!", "720"],
    ["2*3!", "12"],
    ["C(10, 3)", "120"],
    ["nCr(52, 5)", "2598960"],
    ["C(3, 5)", "0"],
    ["P(10, 3)", "720"],
    ["floor(7/2)", "3"],
    ["floor(-7/2)", "-4"],
    ["ceil(7/2)", "4"],
    ["log2(1024)", "10"],
    ["log2(2^2000)", "2000"],
  ])("%s = %s", (line, result) => expect(calc(line)).toBe(result));
});

describe("statistics", () => {
  test.each([
    ["sqrt(16)", "4"],
    ["sqrt(9/4)", "3/2"],
    ["sqrt(2)", "1.41421356237"],
    ["ln(e)", "1"],
    ["log(1000)", "3"],
    ["log(8, 2)", "3"],
    ["exp(0)", "1"],
    ["round(2.5)", "3"],
    ["round(3.14159, 2)", "157/50"],
    ["abs(-3)", "3"],
    ["max(1, 5/2, 2)", "5/2"],
    ["min(3, 1.5)", "3/2"],
    ["2*pi", "6.28318530718"],
  ])("%s = %s", (line, result) => expect(calc(line)).toBe(result));
});

test("ans is the previous result", () => {
  expect(show(evaluate("ans * 2", evaluate("3/4"))).text).toBe("3/2");
  expect(error("ans + 1")).toBe("There is no earlier answer yet");
});

describe("mistakes are explained", () => {
  test.each([
    ["1/0", "Can't divide by zero"],
    ["5 mod 0", "Can't take mod 0"],
    ["sqrt(-1)", "Can't take the square root of a negative number"],
    ["ln(-1)", "That isn't a real number"],
    ["2.5!", "n! needs whole numbers, 0 or more"],
    ["(1 + 2", 'Missing ")"'],
    ["1 +", "The line stops too early"],
    ["2(3+4)", "Write the multiplication sign: 2*(3+4), 2*pi"],
    ["2pi", "Write the multiplication sign: 2*(3+4), 2*pi"],
    ["foo(2)", 'Don\'t know "foo"'],
    ["x + 1", 'Don\'t know "x"'],
    ["sqrt 2", "sqrt needs brackets: sqrt(…)"],
    ["gcd(4)", "gcd takes 2 or more numbers"],
    ["sqrt(1, 2)", "sqrt takes 1 number"],
    ["1 # 2", 'Didn\'t understand "#"'],
    ["", "Type a calculation"],
    ["10^10^10", "Too large to work out"],
    ["100000!", "Too large to work out"],
  ])("%s → %s", (line, message) => expect(error(line)).toBe(message));
});
