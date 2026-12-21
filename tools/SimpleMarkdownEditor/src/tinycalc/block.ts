// Runs a tinycalc block: Markdown tables and formula lines, in order. Each formula line, and
// each "=" cell of a table, sees the variables set above it and the nearest table above it.

import { Scope, evaluate } from "./evaluate";
import { assignedName, parseLine } from "./parse";
import { Table, isTableLine } from "./table";
import { CalcError, type Value, format } from "./values";

export interface Row {
  /** 1-based line in the block. */
  line: number;
  /** The variable assigned on this line. */
  name?: string;
  /** The result as shown. */
  value?: string;
  /** The result is a number (shown right-aligned). */
  numeric?: boolean;
  error?: string;
}

export type Part =
  | { kind: "rows"; rows: Row[] }
  /** A table as Markdown, its formula cells replaced by their results. */
  | { kind: "table"; markdown: string; errors: Map<string, string> };

const message = (e: unknown) => (e instanceof CalcError ? e.message : `Internal error: ${e instanceof Error ? e.message : String(e)}`);

/** Runs a block. A failing line or cell does not stop the rest. */
export function calcBlock(source: string): Part[] {
  const scope = new Scope();
  const parts: Part[] = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (isTableLine(lines[i])) {
      let end = i;
      while (end + 1 < lines.length && isTableLine(lines[end + 1])) end++;
      const table = new Table(lines.slice(i, end + 1), (text) => cellFormula(text, scope));
      scope.table = table; // its own cells' formulas read it too
      const errors = table.calculate();
      parts.push({ kind: "table", markdown: table.markdown(), errors });
      i = end;
      continue;
    }
    const row = runLine(lines[i], i + 1, scope);
    if (!row) continue;
    const last = parts[parts.length - 1];
    if (last?.kind === "rows") last.rows.push(row);
    else parts.push({ kind: "rows", rows: [row] });
  }
  return parts;
}

/** The formula lines' results, without the tables. */
export const runBlock = (source: string): Row[] => calcBlock(source).flatMap((p) => (p.kind === "rows" ? p.rows : []));

function runLine(text: string, line: number, scope: Scope): Row | null {
  const name = assignedName(text);
  try {
    const st = parseLine(text);
    if (!st) return null;
    const v = evaluate(st.expr, scope);
    if (st.name) {
      scope.vars.set(st.name, v);
      scope.failed.delete(st.name);
    }
    // An error on a hidden line is still shown (below); only a result is hidden.
    if (st.hidden) return null;
    return { line, name: st.name, value: format(v), numeric: v.t !== "str" };
  } catch (e) {
    if (name) {
      scope.vars.delete(name);
      scope.failed.add(name);
    }
    // A formula must never break the note: anything unexpected is shown as an error too.
    return { line, name, error: message(e) };
  }
}

function cellFormula(text: string, scope: Scope): Value {
  const st = parseLine(text);
  if (!st) throw new CalcError("syntax", "the formula is empty");
  if (st.name) throw new CalcError("syntax", "a cell formula cannot set a variable");
  return evaluate(st.expr, scope);
}
