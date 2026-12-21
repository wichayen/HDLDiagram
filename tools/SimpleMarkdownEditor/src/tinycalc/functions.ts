// TinyCalc functions (spec section 4). Names are case-insensitive: bin2hex() is BIN2HEX().
// Functions marked `ranges` also take cell ranges (SUM(A1:A10)), read as a list of values.

import { MAX_BITS, arithmetic, real, whole } from "./ops";
import { CalcError, type Value, format, int, num, numeric, str } from "./values";

interface Fn {
  /** Fewest and most arguments, as written (a range counts as one). */
  args: [number, number];
  ranges?: boolean;
  run: (a: Value[], name: string) => Value;
}

const text = (v: Value) => format(v);

/** A whole number argument within [min, max]. */
function count(v: Value, what: string, min = 0n, max = BigInt(MAX_BITS) * 16n): number {
  const n = whole(v, what);
  if (n < min || n > max) throw new CalcError("number", `${what} must be from ${min} to ${max}, not ${n}`);
  return Number(n);
}

/** A bitwise operand: a whole number, not negative. */
function bits(v: Value, name: string): bigint {
  const n = whole(v);
  if (n < 0n) throw new CalcError("number", `${name}() needs values of 0 or more, not ${n}`);
  return n;
}

/** A bit position: 0 and up. */
function position(v: Value, name: string): bigint {
  const n = whole(v);
  if (n < 0n || n >= BigInt(MAX_BITS)) throw new CalcError("bit", `${name}(): bit ${n} is not from 0 to ${MAX_BITS - 1}`);
  return n;
}

const hex = (v: bigint) => int(v, true);

// --- number conversion ---------------------------------------------------------------

const BASE = { HEX: 16, BIN: 2, DEC: 10 } as const;
type Base = keyof typeof BASE;
const DIGITS: Record<Base, RegExp> = { HEX: /^[0-9a-f]+$/i, BIN: /^[01]+$/, DEC: /^[0-9]+$/ };
const PREFIX: Record<Base, RegExp> = { HEX: /^0x/i, BIN: /^0b/i, DEC: /^/ };

/** Reads text in a base: "FF", "0xFF", "1111_0000", "0b1111". A number reads as its digits (HEX2DEC(10) is 16). */
function readBase(v: Value, base: Base, name: string): bigint {
  if (base === "DEC") {
    const n = whole(v);
    if (n < 0n) throw new CalcError("number", `${name}() needs a number of 0 or more, not ${n}`);
    return n;
  }
  const s = text(v).trim().replace(PREFIX[base], "").replace(/_/g, "");
  if (!DIGITS[base].test(s)) throw new CalcError("number", `"${text(v)}" is not a ${base === "HEX" ? "hex" : "binary"} number`);
  return BigInt((base === "HEX" ? "0x" : "0b") + s);
}

/** Writes a number in a base, zero-padded to `width` bits when given. */
function writeBase(n: bigint, base: Base, width: Value | undefined, name: string): Value {
  if (base === "DEC") return int(n);
  let s = n.toString(BASE[base]).toUpperCase();
  if (width !== undefined) {
    const w = count(width, `${name}() width`, 1n, BigInt(MAX_BITS));
    if (n >= 1n << BigInt(w)) throw new CalcError("number", `${format(hex(n))} does not fit in ${w} bits`);
    s = s.padStart(base === "HEX" ? Math.ceil(w / 4) : w, "0");
  }
  return str(s);
}

function convert(from: Base, to: Base): Fn {
  return { args: [1, to === "DEC" ? 1 : 2], run: ([v, width], name) => writeBase(readBase(v, from, name), to, width, name) };
}

// --- the functions ---------------------------------------------------------------------

/** Folds two or more values with a bitwise operator. */
function bitwise(op: (a: bigint, b: bigint) => bigint): Fn {
  return { args: [2, Infinity], ranges: true, run: (a, name) => hex(a.map((v) => bits(v, name)).reduce(op)) };
}

function extreme(pick: (a: Value, b: Value) => boolean): Fn {
  return {
    args: [1, Infinity],
    ranges: true,
    run: (a) => a.map(numeric).reduce((m, v) => (pick(v, m) ? v : m)),
  };
}

/** A decimal result that is a whole number becomes an integer, so bit functions can use it. */
const rounded = (r: number) => (Number.isSafeInteger(r) ? int(BigInt(r)) : real(r));

function round(v: Value, digits: number, f: (x: number) => number): Value {
  const n = numeric(v);
  if (n.t === "int" && digits >= 0) return n;
  const scale = 10 ** digits;
  const r = Math.sign(Number(n.v)) * f(Math.abs(Number(n.v)) * scale) / scale;
  return digits <= 0 ? rounded(r) : real(r);
}

/** A 1-based position in text, as a 0-based index. */
const start = (v: Value, name: string) => count(v, `${name}() start`, 1n) - 1;

export const FUNCTIONS: Record<string, Fn> = {
  // Basic math
  SUM: { args: [0, Infinity], ranges: true, run: (a) => a.reduce((s, v) => arithmetic("+", s, v), int(0n)) },
  MIN: extreme((v, m) => v.v < m.v),
  MAX: extreme((v, m) => v.v > m.v),
  ABS: {
    args: [1, 1],
    run: ([v]) => {
      const n = numeric(v);
      return n.t === "int" ? int(n.v < 0n ? -n.v : n.v, n.hex) : num(Math.abs(n.v));
    },
  },
  ROUND: { args: [1, 2], run: ([v, d], name) => round(v, d ? Number(whole(d, `${name}() digits`)) : 0, Math.round) },
  CEIL: { args: [1, 1], run: ([v]) => rounded(Math.ceil(Number(numeric(v).v))) },
  FLOOR: { args: [1, 1], run: ([v]) => rounded(Math.floor(Number(numeric(v).v))) },
  POW: { args: [2, 2], run: ([a, b]) => arithmetic("^", a, b) },
  SQRT: {
    args: [1, 1],
    run: ([v]) => {
      const x = Number(numeric(v).v);
      if (x < 0) throw new CalcError("arithmetic", `the square root of ${x} is not a real number`);
      return rounded(Math.sqrt(x));
    },
  },
  LOG2: {
    args: [1, 1],
    run: ([v]) => {
      const n = numeric(v);
      if (n.v <= 0) throw new CalcError("arithmetic", `LOG2() needs a number above 0, not ${format(n)}`);
      // Exact for powers of two of any size: LOG2(2 ^ 100) is 100.
      if (n.t === "int" && (n.v & (n.v - 1n)) === 0n) return int(BigInt(n.v.toString(2).length - 1));
      return real(Math.log2(Number(n.v)));
    },
  },

  // Number conversion: text in and out (DEC2HEX(255, 16) is "00FF"); *2DEC gives a number.
  HEX2DEC: convert("HEX", "DEC"),
  DEC2HEX: convert("DEC", "HEX"),
  BIN2DEC: convert("BIN", "DEC"),
  DEC2BIN: convert("DEC", "BIN"),
  HEX2BIN: convert("HEX", "BIN"),
  BIN2HEX: convert("BIN", "HEX"),

  // Bitwise: whole numbers of 0 or more, results in hex.
  AND: bitwise((a, b) => a & b),
  OR: bitwise((a, b) => a | b),
  XOR: bitwise((a, b) => a ^ b),
  NOT: {
    args: [2, 2],
    run: ([v, w], name) => {
      const width = BigInt(count(w, `${name}() width`, 1n, BigInt(MAX_BITS)));
      const x = bits(v, name);
      if (x >= 1n << width) throw new CalcError("number", `${format(hex(x))} does not fit in ${width} bits`);
      return hex(~x & ((1n << width) - 1n));
    },
  },
  LSHIFT: { args: [2, 2], run: ([v, n], name) => hex(bits(v, name) << position(n, name)) },
  RSHIFT: { args: [2, 2], run: ([v, n], name) => hex(bits(v, name) >> position(n, name)) },

  // Register bits: positions from 0; a field is (msb, lsb).
  BIT: { args: [1, 1], run: ([n], name) => hex(1n << position(n, name)) },
  MASK: {
    args: [2, 2],
    run: ([m, l], name) => {
      const msb = position(m, name);
      const lsb = position(l, name);
      if (msb < lsb) throw new CalcError("bit", `${name}(): msb ${msb} is below lsb ${lsb}`);
      return hex(((1n << (msb - lsb + 1n)) - 1n) << lsb);
    },
  },
  GETBIT: { args: [2, 2], run: ([v, n], name) => int((bits(v, name) >> position(n, name)) & 1n) },
  GETBITS: {
    args: [3, 3],
    run: ([v, m, l], name) => {
      const msb = position(m, name);
      const lsb = position(l, name);
      if (msb < lsb) throw new CalcError("bit", `${name}(): msb ${msb} is below lsb ${lsb}`);
      return hex((bits(v, name) >> lsb) & ((1n << (msb - lsb + 1n)) - 1n));
    },
  },
  SETBIT: { args: [2, 2], run: ([v, n], name) => hex(bits(v, name) | (1n << position(n, name))) },
  CLEARBIT: { args: [2, 2], run: ([v, n], name) => hex(bits(v, name) & ~(1n << position(n, name))) },

  // Text: positions are 1-based; numbers are read as they are shown.
  CONCAT: { args: [0, Infinity], ranges: true, run: (a) => str(a.map(text).join("")) },
  LEFT: { args: [1, 2], run: ([t, n], name) => str(text(t).slice(0, n ? count(n, `${name}() length`) : 1)) },
  RIGHT: {
    args: [1, 2],
    run: ([t, n], name) => {
      const k = n ? count(n, `${name}() length`) : 1;
      return str(k ? text(t).slice(-k) : "");
    },
  },
  MID: { args: [3, 3], run: ([t, s, n], name) => {
      const i = start(s, name);
      return str(text(t).slice(i, i + count(n, `${name}() length`)));
    },
  },
  LEN: { args: [1, 1], run: ([t]) => int(BigInt(text(t).length)) },
  UPPER: { args: [1, 1], run: ([t]) => str(text(t).toUpperCase()) },
  LOWER: { args: [1, 1], run: ([t]) => str(text(t).toLowerCase()) },
  TRIM: { args: [1, 1], run: ([t]) => str(text(t).trim()) },
  REPLACE: {
    args: [4, 4],
    run: ([t, s, n, r], name) => {
      const s0 = text(t);
      const i = start(s, name);
      return str(s0.slice(0, i) + text(r) + s0.slice(i + count(n, `${name}() length`)));
    },
  },
  SUBSTITUTE: {
    args: [3, 3],
    run: ([t, o, n]) => {
      const old = text(o);
      return str(old ? text(t).split(old).join(text(n)) : text(t));
    },
  },
  REPEAT: { args: [2, 2], run: ([t, n], name) => str(text(t).repeat(count(n, `${name}() count`, 0n, 100000n))) },
  FIND: {
    args: [2, 3],
    run: ([f, t, s], name) => {
      const i = text(t).indexOf(text(f), s ? start(s, name) : 0);
      if (i < 0) throw new CalcError("function", `${name}(): "${text(f)}" is not in "${text(t)}"`);
      return int(BigInt(i + 1));
    },
  },
  PADLEFT: { args: [2, 3], run: ([t, n, c], name) => str(text(t).padStart(count(n, `${name}() length`, 0n, 100000n), c ? text(c) : " ")) },
  PADRIGHT: { args: [2, 3], run: ([t, n, c], name) => str(text(t).padEnd(count(n, `${name}() length`, 0n, 100000n), c ? text(c) : " ")) },
};
