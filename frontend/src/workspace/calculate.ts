// The calculator's arithmetic: one typed line in, one value out. Whole numbers and fractions stay
// exact (as n/d with big integers) for as long as the operations allow; roots, logs and the like
// that don't come out even turn into ordinary decimals.

export type Value = { kind: "exact"; n: bigint; d: bigint } | { kind: "float"; x: number };

/** Something wrong with the line, said in words the calculator can show as is. */
export class CalcError extends Error {}

const MAX_BITS = 200_000n; // exact powers stop here (about 60 000 digits); beyond it they'd freeze the page
const MAX_STEPS = 20_000; // the same for n!, C(n,k) and P(n,k)

const abs = (a: bigint) => (a < 0n ? -a : a);
const bits = (a: bigint) => BigInt(abs(a).toString(2).length);

function bigGcd(a: bigint, b: bigint): bigint {
  a = abs(a);
  b = abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

function exact(n: bigint, d = 1n): Value {
  if (d === 0n) throw new CalcError("Can't divide by zero");
  if (d < 0n) [n, d] = [-n, -d];
  const g = bigGcd(n, d) || 1n;
  return { kind: "exact", n: n / g, d: d / g };
}

function float(x: number): Value {
  if (Number.isNaN(x)) throw new CalcError("That isn't a real number");
  if (!Number.isFinite(x)) throw new CalcError("Too large to work out");
  return { kind: "float", x };
}

export function toNumber(v: Value): number {
  if (v.kind === "float") return v.x;
  // Numbers past ~300 digits don't fit in a decimal: shorten both parts by the same amount first.
  const over = bits(v.n) > bits(v.d) ? bits(v.n) - 1000n : bits(v.d) - 1000n;
  return over > 0n ? Number(v.n >> over) / Number(v.d >> over) : Number(v.n) / Number(v.d);
}

/** Natural log that also works for whole numbers too large to be a decimal. */
function ln(v: Value): number {
  const big = (a: bigint) => {
    const over = bits(a) - 1000n;
    return over > 0n ? Math.log(Number(a >> over)) + Number(over) * Math.LN2 : Math.log(Number(a));
  };
  if (v.kind === "float") return Math.log(v.x);
  if (v.n <= 0n) return v.n === 0n ? -Infinity : NaN;
  return big(v.n) - big(v.d);
}

const isWhole = (v: Value): v is { kind: "exact"; n: bigint; d: bigint } => v.kind === "exact" && v.d === 1n;

function floorOf(v: Value): Value {
  if (v.kind === "float") return float(Math.floor(v.x));
  const q = v.n / v.d; // rounds towards zero
  return exact(v.n < 0n && v.n % v.d !== 0n ? q - 1n : q);
}

function add(a: Value, b: Value): Value {
  if (a.kind === "exact" && b.kind === "exact") return exact(a.n * b.d + b.n * a.d, a.d * b.d);
  return float(toNumber(a) + toNumber(b));
}
function mul(a: Value, b: Value): Value {
  if (a.kind === "exact" && b.kind === "exact") return exact(a.n * b.n, a.d * b.d);
  return float(toNumber(a) * toNumber(b));
}
function neg(a: Value): Value {
  return a.kind === "exact" ? exact(-a.n, a.d) : float(-a.x);
}
function div(a: Value, b: Value): Value {
  if (toNumber(b) === 0) throw new CalcError("Can't divide by zero");
  if (a.kind === "exact" && b.kind === "exact") return exact(a.n * b.d, a.d * b.n);
  return float(toNumber(a) / toNumber(b));
}
/** The remainder as in maths: it has the sign of what you divide by, so -7 mod 3 = 2. */
function mod(a: Value, b: Value): Value {
  if (toNumber(b) === 0) throw new CalcError("Can't take mod 0");
  return add(a, neg(mul(b, floorOf(div(a, b)))));
}
function pow(a: Value, b: Value): Value {
  if (a.kind === "exact" && isWhole(b)) {
    const e = abs(b.n);
    if (a.n === 0n && b.n < 0n) throw new CalcError("Can't divide by zero");
    const size = bits(a.n) > bits(a.d) ? bits(a.n) : bits(a.d);
    if (size * e <= MAX_BITS) {
      const [n, d] = [a.n ** e, a.d ** e];
      return b.n < 0n ? exact(d, n) : exact(n, d);
    }
  }
  return float(Math.pow(toNumber(a), toNumber(b)));
}

function bigSqrt(a: bigint): bigint | null {
  if (a < 2n) return a;
  let x = 1n << ((bits(a) + 1n) / 2n);
  for (;;) {
    const y = (x + a / x) / 2n;
    if (y >= x) break;
    x = y;
  }
  return x * x === a ? x : null;
}
function sqrt(a: Value): Value {
  if (toNumber(a) < 0) throw new CalcError("Can't take the square root of a negative number");
  if (a.kind === "exact") {
    const [n, d] = [bigSqrt(a.n), bigSqrt(a.d)];
    if (n !== null && d !== null) return exact(n, d);
  }
  return float(Math.sqrt(toNumber(a)));
}

/** A whole number 0 or more, or an error naming what needed it. */
function count(v: Value, what: string): bigint {
  if (!isWhole(v) || v.n < 0n) throw new CalcError(`${what} needs whole numbers, 0 or more`);
  return v.n;
}
function factorial(v: Value): Value {
  const n = count(v, "n!");
  if (n > BigInt(MAX_STEPS)) throw new CalcError("Too large to work out");
  let out = 1n;
  for (let i = 2n; i <= n; i++) out *= i;
  return exact(out);
}
function choose(nv: Value, kv: Value): Value {
  const n = count(nv, "C(n, k)");
  let k = count(kv, "C(n, k)");
  if (k > n) return exact(0n);
  if (k > n - k) k = n - k;
  if (k > BigInt(MAX_STEPS)) throw new CalcError("Too large to work out");
  let out = 1n;
  for (let i = 1n; i <= k; i++) out = (out * (n - k + i)) / i;
  return exact(out);
}
function permutations(nv: Value, kv: Value): Value {
  const n = count(nv, "P(n, k)");
  const k = count(kv, "P(n, k)");
  if (k > n) return exact(0n);
  if (k > BigInt(MAX_STEPS)) throw new CalcError("Too large to work out");
  let out = 1n;
  for (let i = 0n; i < k; i++) out *= n - i;
  return exact(out);
}

function whole(v: Value, what: string): bigint {
  if (!isWhole(v)) throw new CalcError(`${what} needs whole numbers`);
  return v.n;
}
function round(v: Value, places: Value = exact(0n)): Value {
  const scale = pow(exact(10n), exact(whole(places, "round")));
  return div(floorOf(add(mul(v, scale), exact(1n, 2n))), scale); // halves go up
}
const less = (a: Value, b: Value) =>
  a.kind === "exact" && b.kind === "exact" ? a.n * b.d < b.n * a.d : toNumber(a) < toNumber(b);

type Fn = { args: [number, number]; run: (...a: Value[]) => Value };
const maths = (f: (x: number) => number): Fn => ({ args: [1, 1], run: (a) => float(f(toNumber(a))) });
const chooseFn: Fn = { args: [2, 2], run: choose };
const permFn: Fn = { args: [2, 2], run: permutations };

const FUNCTIONS: Record<string, Fn> = {
  sqrt: { args: [1, 1], run: sqrt },
  abs: { args: [1, 1], run: (a) => (less(a, exact(0n)) ? neg(a) : a) },
  floor: { args: [1, 1], run: floorOf },
  ceil: { args: [1, 1], run: (a) => neg(floorOf(neg(a))) },
  round: { args: [1, 2], run: round },
  gcd: { args: [2, 99], run: (...a) => exact(a.map((v) => whole(v, "gcd")).reduce(bigGcd)) },
  lcm: {
    args: [2, 99],
    run: (...a) => exact(a.map((v) => whole(v, "lcm")).reduce((x, y) => (x && y ? abs(x * y) / bigGcd(x, y) : 0n))),
  },
  c: chooseFn,
  ncr: chooseFn,
  choose: chooseFn,
  p: permFn,
  npr: permFn,
  min: { args: [1, 99], run: (...a) => a.reduce((x, y) => (less(y, x) ? y : x)) },
  max: { args: [1, 99], run: (...a) => a.reduce((x, y) => (less(x, y) ? y : x)) },
  ln: { args: [1, 1], run: (a) => float(ln(a)) },
  log: { args: [1, 2], run: (a, base) => float(ln(a) / (base ? ln(base) : Math.LN10)) },
  log2: { args: [1, 1], run: (a) => float(isWhole(a) && a.n > 0n && a.n === 1n << (bits(a.n) - 1n) ? Number(bits(a.n)) - 1 : ln(a) / Math.LN2) },
  log10: { args: [1, 1], run: (a) => float(ln(a) / Math.LN10) },
  exp: maths(Math.exp),
  sin: maths(Math.sin),
  cos: maths(Math.cos),
  tan: maths(Math.tan),
};

type Token = { type: "num"; value: Value } | { type: "name"; name: string } | { type: "op"; op: string };

function tokens(line: string): Token[] {
  const out: Token[] = [];
  const pattern = /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+(?:e[+-]?\d+)?)|([a-z_][a-z_0-9]*)|(\*\*|[-+*/^%!(),×·÷−]))/giy;
  let at = 0;
  while (at < line.length) {
    pattern.lastIndex = at;
    const m = pattern.exec(line);
    if (!m) {
      if (!line.slice(at).trim()) break;
      throw new CalcError(`Didn't understand "${line.slice(at).trim()[0]}"`);
    }
    at = pattern.lastIndex;
    if (m[1]) out.push({ type: "num", value: number(m[1].toLowerCase()) });
    else if (m[2]) {
      const name = m[2].toLowerCase();
      out.push(name === "mod" ? { type: "op", op: "mod" } : { type: "name", name });
    } else out.push({ type: "op", op: { "**": "^", "×": "*", "·": "*", "÷": "/", "−": "-", "%": "mod" }[m[3]] ?? m[3] });
  }
  return out;
}

/** "12.50" is exactly 25/2, so 0.1 + 0.2 comes out as 0.3. */
function number(text: string): Value {
  const [mantissa, exponent = "0"] = text.split("e");
  const [int, frac = ""] = mantissa.split(".");
  const value = exact(BigInt((int || "0") + frac), 10n ** BigInt(frac.length));
  if (Math.abs(Number(exponent)) > 400) return float(Number(text));
  return mul(value, pow(exact(10n), exact(BigInt(exponent))));
}

/** Work out one line. `ans` is the previous result, if there is one. */
export function evaluate(line: string, ans: Value | null = null): Value {
  const toks = tokens(line);
  let i = 0;
  const isOp = (op: string) => {
    const t = toks[i];
    return t?.type === "op" && t.op === op;
  };
  const expect = (op: string) => {
    if (!isOp(op)) throw new CalcError(`Missing "${op}"`);
    i++;
  };

  const sum = (): Value => {
    let left = product();
    for (;;) {
      if (isOp("+")) (i++, (left = add(left, product())));
      else if (isOp("-")) (i++, (left = add(left, neg(product()))));
      else return left;
    }
  };
  const product = (): Value => {
    let left = signed();
    for (;;) {
      if (isOp("*")) (i++, (left = mul(left, signed())));
      else if (isOp("/")) (i++, (left = div(left, signed())));
      else if (isOp("mod")) (i++, (left = mod(left, signed())));
      else return left;
    }
  };
  // -2^2 is -(2^2), and 2^-3 works: the minus sits above the power on the left, below it on the right.
  const signed = (): Value => {
    if (isOp("-")) return (i++, neg(signed()));
    if (isOp("+")) return (i++, signed());
    return power();
  };
  const power = (): Value => {
    let base = atom();
    while (isOp("!")) (i++, (base = factorial(base)));
    return isOp("^") ? (i++, pow(base, signed())) : base;
  };
  const atom = (): Value => {
    const t = toks[i++];
    if (!t) throw new CalcError("The line stops too early");
    if (t.type === "num") return t.value;
    if (t.type === "op") {
      if (t.op !== "(") throw new CalcError(`Didn't expect "${t.op}" there`);
      const inside = sum();
      expect(")");
      return inside;
    }
    if (isOp("(")) {
      const fn = FUNCTIONS[t.name];
      if (!fn) throw new CalcError(`Don't know "${t.name}"`);
      i++;
      const args: Value[] = [];
      if (!isOp(")")) {
        do args.push(sum());
        while (isOp(",") && ++i);
      }
      expect(")");
      const [min, max] = fn.args;
      if (args.length < min || args.length > max) {
        throw new CalcError(`${t.name} takes ${min === max ? min : max === 99 ? `${min} or more` : `${min} or ${max}`} number${max > 1 ? "s" : ""}`);
      }
      return fn.run(...args);
    }
    if (t.name === "pi") return float(Math.PI);
    if (t.name === "e") return float(Math.E);
    if (t.name === "ans") {
      if (!ans) throw new CalcError("There is no earlier answer yet");
      return ans;
    }
    throw new CalcError(t.name in FUNCTIONS ? `${t.name} needs brackets: ${t.name}(…)` : `Don't know "${t.name}"`);
  };

  if (!toks.length) throw new CalcError("Type a calculation");
  const value = sum();
  if (i < toks.length) {
    const t = toks[i];
    throw new CalcError(t.type === "op" && t.op !== "(" ? `Didn't expect "${t.op}" there` : "Write the multiplication sign: 2*(3+4), 2*pi");
  }
  return value;
}

const decimal = (x: number) => String(Number(x.toPrecision(12)));

/** How a result reads: the exact form, and a decimal beside it when that tells you more. */
export function show(v: Value): { text: string; approx: string | null } {
  if (v.kind === "float") return { text: decimal(v.x), approx: null };
  if (v.d !== 1n) return { text: `${v.n}/${v.d}`, approx: decimal(toNumber(v)) };
  const digits = abs(v.n).toString();
  if (digits.length <= 21) return { text: v.n.toString(), approx: null };
  return { text: v.n.toString(), approx: `${v.n < 0n ? "-" : ""}${digits[0]}.${digits.slice(1, 6)}e${digits.length - 1}` };
}
