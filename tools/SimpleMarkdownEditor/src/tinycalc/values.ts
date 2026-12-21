// TinyCalc values, number literals and how values are shown.
//
// Integers are BigInt, so 64-bit values stay exact. A result is a decimal (a JS number) only
// when it cannot be an integer: a division that does not come out even, a fractional literal,
// a negative power. Integers written in hex (0xFF) are shown in hex, and so are integer results
// computed from them.

export type Value =
  | { t: "int"; v: bigint; hex: boolean }
  | { t: "num"; v: number }
  | { t: "str"; v: string };

export type Kind = "syntax" | "function" | "undefined" | "number" | "arithmetic" | "reference" | "bit";

const LABEL: Record<Kind, string> = {
  syntax: "Syntax error",
  function: "Unsupported function",
  undefined: "Undefined variable",
  number: "Conversion error",
  arithmetic: "Arithmetic error",
  reference: "Reference error",
  bit: "Bit range error",
};

/** An error in a user's formula: shown on its line, never thrown out of the block. */
export class CalcError extends Error {
  constructor(
    readonly kind: Kind,
    detail: string,
  ) {
    super(`${LABEL[kind]}: ${detail}`);
  }
}

export const int = (v: bigint, hex = false): Value => ({ t: "int", v, hex });
export const num = (v: number): Value => ({ t: "num", v });
export const str = (v: string): Value => ({ t: "str", v });

const BASES: Record<string, RegExp> = { x: /^[0-9a-f]+$/i, b: /^[01]+$/, o: /^[0-7]+$/ };

/**
 * Reads a number literal: 255, 0xFF, 0b1111_0000, 0o377, 3.14, 1e-3, with an optional leading
 * "-" (for text from strings and table cells). Underscores may separate digits.
 * Returns null if the text is not a number.
 */
export function parseNumber(text: string): Value | null {
  const s = text.trim();
  const based = /^(-?)0([xbo])([0-9a-z]+(?:_[0-9a-z]+)*)$/i.exec(s);
  if (based) {
    const base = based[2].toLowerCase();
    const digits = based[3].replace(/_/g, "");
    if (!BASES[base].test(digits)) return null;
    const v = BigInt(`0${base}${digits}`);
    return int(based[1] ? -v : v, base === "x");
  }
  if (/^-?[0-9]+(?:_[0-9]+)*$/.test(s)) return int(BigInt(s.replace(/_/g, "")));
  if (/^-?(?:[0-9]+(?:_[0-9]+)*)?(?:\.[0-9]+(?:_[0-9]+)*)?(?:e[+-]?[0-9]+)?$/i.test(s) && /[0-9]/.test(s)) {
    const v = Number(s.replace(/_/g, ""));
    if (Number.isFinite(v)) return num(v);
  }
  return null;
}

/** A value as a number: text is read as a number literal, or it is an error. */
export function numeric(v: Value): Exclude<Value, { t: "str" }> {
  if (v.t !== "str") return v;
  const n = parseNumber(v.v);
  if (!n || n.t === "str") throw new CalcError("number", `"${v.v}" is not a number`);
  return n;
}

/** How a value is shown, and how it reads when joined into text with &. */
export function format(v: Value): string {
  switch (v.t) {
    case "str":
      return v.v;
    case "int":
      return v.hex ? `${v.v < 0n ? "-" : ""}0x${(v.v < 0n ? -v.v : v.v).toString(16).toUpperCase()}` : v.v.toString();
    case "num":
      // 15 significant digits hide binary rounding noise: 0.1 + 0.2 shows 0.3.
      return String(Number(v.v.toPrecision(15)));
  }
}
