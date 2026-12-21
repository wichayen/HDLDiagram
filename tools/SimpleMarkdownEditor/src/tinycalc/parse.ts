// TinyCalc lexer and parser: one line of a block becomes a statement (an optional
// variable name and an expression tree). No eval(): the tree is walked by evaluate.ts.

import { CalcError, type Value, parseNumber, str } from "./values";

type Token =
  | { t: "lit"; value: Value }
  | { t: "id"; name: string }
  | { t: "op"; op: string };

export type BinaryOp = "+" | "-" | "*" | "/" | "%" | "^" | "&";

export type Node =
  | { type: "lit"; value: Value }
  | { type: "name"; name: string }
  | { type: "cell"; ref: string }
  /** A1:Q1: only as a function argument. */
  | { type: "range"; from: string; to: string }
  | { type: "unary"; op: "+" | "-"; arg: Node }
  | { type: "binary"; op: BinaryOp; left: Node; right: Node }
  | { type: "call"; name: string; args: Node[] };

export interface Statement {
  /** The variable assigned, for `NAME = expression`. */
  name?: string;
  /** The line ends with ";": it runs, but its result is not shown. */
  hidden?: boolean;
  expr: Node;
}

/** Table cell references: one or two capital letters and a row number from 1 (A1, B2, AA10). */
const CELL = /^[A-Z]{1,2}[1-9][0-9]*$/;
export const isCellRef = (name: string) => CELL.test(name);

const OPS = "+-*/%^&(),=:;";

function lex(line: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < line.length) {
    const c = line[i];
    if (c === " " || c === "\t") {
      i++;
    } else if (c === "#") {
      break; // comment to the end of the line
    } else if (c === '"') {
      let s = "";
      let j = i + 1;
      for (;;) {
        if (j >= line.length) throw new CalcError("syntax", "text is missing its closing quote");
        if (line[j] === '"') break;
        // \" and \\ put a quote or backslash in the text.
        if (line[j] === "\\" && j + 1 < line.length) j++;
        s += line[j++];
      }
      out.push({ t: "lit", value: str(s) });
      i = j + 1;
    } else if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(line[i + 1] ?? ""))) {
      let word = /^[0-9A-Za-z_.]+/.exec(line.slice(i))![0];
      // A decimal exponent's sign: 1e-3.
      const sign = /^[+-][0-9]/.exec(line.slice(i + word.length));
      if (sign && /^[0-9_.]*[eE]$/.test(word)) word += line.slice(i + word.length).match(/^[+-][0-9]+/)![0];
      const value = parseNumber(word);
      if (!value) throw new CalcError("number", `${word} is not a valid number`);
      out.push({ t: "lit", value });
      i += word.length;
    } else if (/[\p{L}_]/u.test(c)) {
      // Names may use any script: 初期値 = BIN2HEX(temp, 32).
      const name = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(line.slice(i))![0];
      out.push({ t: "id", name });
      i += name.length;
    } else if (OPS.includes(c)) {
      out.push({ t: "op", op: c });
      i++;
    } else {
      throw new CalcError("syntax", `unexpected character "${c}"`);
    }
  }
  return out;
}

const describe = (t: Token) => (t.t === "op" ? `"${t.op}"` : t.t === "id" ? `"${t.name}"` : t.value.t === "str" ? "text" : "number");

class Parser {
  constructor(
    private toks: Token[],
    private i: number,
  ) {}

  done() {
    return this.i >= this.toks.length;
  }

  rest(): never {
    throw new CalcError("syntax", `unexpected ${describe(this.toks[this.i])}`);
  }

  private next<O extends string>(...ops: O[]): O | null {
    const t = this.toks[this.i];
    if (t?.t === "op" && (ops as string[]).includes(t.op)) {
      this.i++;
      return t.op as O;
    }
    return null;
  }

  // Lowest to highest: &, + -, * / %, unary - +, ^ (right to left, so -2^2 is -4 and 2^3^2 is 512).
  expression(): Node {
    let n = this.additive();
    while (this.next("&")) n = { type: "binary", op: "&", left: n, right: this.additive() };
    return n;
  }

  private additive(): Node {
    let n = this.term();
    for (let op; (op = this.next("+", "-")); ) n = { type: "binary", op, left: n, right: this.term() };
    return n;
  }

  private term(): Node {
    let n = this.unary();
    for (let op; (op = this.next("*", "/", "%")); ) n = { type: "binary", op, left: n, right: this.unary() };
    return n;
  }

  private unary(): Node {
    const op = this.next("-", "+");
    return op ? { type: "unary", op, arg: this.unary() } : this.power();
  }

  private power(): Node {
    const base = this.primary();
    return this.next("^") ? { type: "binary", op: "^", left: base, right: this.unary() } : base;
  }

  private primary(): Node {
    const t = this.toks[this.i++];
    if (!t) throw new CalcError("syntax", "the expression is incomplete");
    if (t.t === "lit") return { type: "lit", value: t.value };
    if (t.t === "id") {
      if (!this.next("(")) {
        if (!isCellRef(t.name)) return { type: "name", name: t.name };
        if (!this.next(":")) return { type: "cell", ref: t.name };
        const to = this.toks[this.i++];
        if (to?.t !== "id" || !isCellRef(to.name)) throw new CalcError("syntax", `${t.name}: must be followed by a cell, as in ${t.name}:B10`);
        return { type: "range", from: t.name, to: to.name };
      }
      const args: Node[] = [];
      if (!this.next(")")) {
        do args.push(this.expression());
        while (this.next(","));
        this.close();
      }
      return { type: "call", name: t.name.toUpperCase(), args };
    }
    if (t.op === "(") {
      const n = this.expression();
      this.close();
      return n;
    }
    this.i--;
    return this.rest();
  }

  private close() {
    if (!this.next(")")) throw new CalcError("syntax", 'missing ")"');
  }
}

/** Parses one line; null for a blank or comment-only line. */
export function parseLine(line: string): Statement | null {
  const toks = lex(line);
  const last = toks[toks.length - 1];
  const hidden = last?.t === "op" && last.op === ";";
  if (hidden) toks.pop();
  if (!toks.length) return null;
  const [a, b] = toks;
  let name: string | undefined;
  if (a.t === "id" && b?.t === "op" && b.op === "=") {
    if (isCellRef(a.name)) throw new CalcError("reference", `${a.name} is a table cell, so it cannot be a variable name`);
    name = a.name;
  }
  const p = new Parser(toks, name ? 2 : 0);
  const expr = p.expression();
  if (!p.done()) p.rest();
  return { name, expr, hidden };
}

/** The variable a line assigns, read without parsing it (so a failed assignment is still known). */
export const assignedName = (line: string) => /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*=/u.exec(line)?.[1];
