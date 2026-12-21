// Walks a TinyCalc expression tree.

import { FUNCTIONS } from "./functions";
import { arithmetic } from "./ops";
import type { Node } from "./parse";
import type { Table } from "./table";
import { CalcError, type Value, format, int, num, numeric, str } from "./values";

/** The variables of one block, and the table that cell references read. */
export class Scope {
  readonly vars = new Map<string, Value>();
  /** Variables whose last assignment failed: using one names the cause, not "not defined". */
  readonly failed = new Set<string>();
  /** The nearest table above the line being worked out. */
  table: Table | null = null;
}

function table(scope: Scope, ref: string): Table {
  if (!scope.table) throw new CalcError("reference", `${ref} needs a table above it in the block`);
  return scope.table;
}

export function evaluate(node: Node, scope: Scope): Value {
  switch (node.type) {
    case "lit":
      return node.value;
    case "name": {
      const v = scope.vars.get(node.name);
      if (v) return v;
      throw new CalcError("undefined", scope.failed.has(node.name) ? `${node.name} has an error` : `${node.name} is not defined`);
    }
    case "cell":
      return table(scope, node.ref).cell(node.ref);
    case "range":
      throw new CalcError("reference", `a range (${node.from}:${node.to}) can only be given to a function such as SUM() or CONCAT()`);
    case "call":
      return call(node.name, node.args, scope);
    case "unary": {
      const v = numeric(evaluate(node.arg, scope));
      if (node.op === "+") return v;
      return v.t === "int" ? int(-v.v, v.hex) : num(-v.v);
    }
    case "binary": {
      const a = evaluate(node.left, scope);
      const b = evaluate(node.right, scope);
      return node.op === "&" ? str(format(a) + format(b)) : arithmetic(node.op, a, b);
    }
  }
}

function call(name: string, args: Node[], scope: Scope): Value {
  const fn = FUNCTIONS[name];
  if (!fn) throw new CalcError("function", `${name}() is not a TinyCalc function`);
  const [min, max] = fn.args;
  const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  // A list function counts its values once ranges are read: OR(A1:C1) has 3.
  if (args.length > max || (!fn.ranges && args.length < min)) {
    const n = min === max ? many(min, "argument") : max === Infinity ? `at least ${many(min, "argument")}` : `${min} to ${max} arguments`;
    throw new CalcError("function", `${name}() takes ${n}, not ${args.length}`);
  }
  const values: Value[] = [];
  for (const a of args) {
    if (a.type !== "range") {
      values.push(evaluate(a, scope));
    } else if (fn.ranges) {
      // A range's empty cells are left out: SUM(A1:A10) over a column with blanks.
      values.push(...table(scope, a.from).range(a.from, a.to).filter((v) => !(v.t === "str" && v.v === "")));
    } else {
      throw new CalcError("function", `${name}() does not take a range`);
    }
  }
  if (values.length < min) {
    throw new CalcError("function", `${name}() takes at least ${many(min, "value")}, not ${values.length} (empty cells are left out)`);
  }
  return fn.run(values, name);
}
