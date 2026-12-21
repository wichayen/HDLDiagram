// Arithmetic on TinyCalc values, shared by the operators and the functions.

import { CalcError, type Value, int, num, numeric } from "./values";

export type ArithmeticOp = "+" | "-" | "*" | "/" | "%" | "^";

/** Integer powers and shifts larger than this many bits are refused, so a typo cannot hang Obsidian. */
export const MAX_BITS = 4096;

export function arithmetic(op: ArithmeticOp, left: Value, right: Value): Value {
  const a = numeric(left);
  const b = numeric(right);
  if (a.t === "int" && b.t === "int") {
    const hex = a.hex || b.hex;
    switch (op) {
      case "+":
        return int(a.v + b.v, hex);
      case "-":
        return int(a.v - b.v, hex);
      case "*":
        return int(a.v * b.v, hex);
      case "/":
        if (b.v === 0n) throw new CalcError("arithmetic", "division by zero");
        return a.v % b.v === 0n ? int(a.v / b.v, hex) : num(Number(a.v) / Number(b.v));
      case "%":
        if (b.v === 0n) throw new CalcError("arithmetic", "modulo by zero");
        return int(a.v % b.v, hex);
      case "^": {
        if (b.v < 0n) break; // a fraction: computed as decimals below
        const base = a.v < 0n ? -a.v : a.v;
        if (base > 1n && BigInt(base.toString(2).length) * b.v > BigInt(MAX_BITS)) {
          throw new CalcError("arithmetic", `the result is larger than ${MAX_BITS} bits`);
        }
        return int(a.v ** b.v, hex);
      }
    }
  }
  const x = Number(a.v);
  const y = Number(b.v);
  if (y === 0 && (op === "/" || op === "%")) throw new CalcError("arithmetic", op === "/" ? "division by zero" : "modulo by zero");
  const r = op === "+" ? x + y : op === "-" ? x - y : op === "*" ? x * y : op === "/" ? x / y : op === "%" ? x % y : x ** y;
  return real(r);
}

/** A decimal result, or an error if it is not a finite real number. */
export function real(r: number): Value {
  if (Number.isNaN(r)) throw new CalcError("arithmetic", "the result is not a real number");
  if (!Number.isFinite(r)) throw new CalcError("arithmetic", "the result is too large");
  return num(r);
}

/** A value as a whole number (a decimal must have no fraction). */
export function whole(v: Value, what = "the value"): bigint {
  const n = numeric(v);
  if (n.t === "int") return n.v;
  if (!Number.isInteger(n.v)) throw new CalcError("number", `${what} must be a whole number, not ${n.v}`);
  return BigInt(n.v);
}
