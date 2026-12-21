// A Markdown table inside a tinycalc block: its cells can be read by reference (A1, B2) and a
// cell that starts with "=" is a formula, shown as its result.

import { CalcError, type Value, format, str } from "./values";

export const isTableLine = (line: string) => line.trimStart().startsWith("|");

const SEPARATOR = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** The cells of a table row; "\|" is a pipe inside a cell. */
function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  // Split at each "|" that is not "\|" (no regex lookbehind: older iOS has none).
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && s[i + 1] === "|") {
      cur += "\\|";
      i++;
    } else if (s[i] === "|") {
      out.push(cur.trim());
      cur = "";
    } else cur += s[i];
  }
  out.push(cur.trim());
  return out;
}

/** A cell's text without Markdown emphasis or code marks: "**31**" reads as "31". */
export function plain(cell: string): string {
  let s = cell.replace(/\*\*|__|`/g, "").trim();
  const wrapped = /^[*_](.*)[*_]$/.exec(s);
  if (wrapped) s = wrapped[1].trim();
  return s;
}

/** A0-style column letters: A is column 0, Z 25, AA 26. */
const columnName = (c: number): string => (c < 26 ? "" : columnName(Math.floor(c / 26) - 1)) + String.fromCharCode(65 + (c % 26));

type Result = { value: Value } | { error: CalcError };

export class Table {
  readonly header: string[];
  /** The separator line as written (it holds the column alignment), if there was one. */
  private readonly separator: string | null;
  /** Data rows: row 1 is the first row after the header and separator. */
  readonly rows: string[][];
  private readonly results = new Map<string, Result>();
  private readonly active = new Set<string>();

  /**
   * @param lines the table's lines
   * @param formula evaluates a formula cell's text (after "=")
   */
  constructor(
    lines: string[],
    private readonly formula: (text: string) => Value,
  ) {
    this.header = cells(lines[0]);
    this.separator = lines.length > 1 && SEPARATOR.test(lines[1]) ? lines[1].trim() : null;
    this.rows = lines.slice(this.separator === null ? 1 : 2).map(cells);
  }

  get columns() {
    return Math.max(this.header.length, ...this.rows.map((r) => r.length));
  }

  /** A cell's row and column (0-based), checked against the table. */
  private locate(ref: string): [number, number] {
    const m = /^([A-Z]{1,2})([1-9][0-9]*)$/.exec(ref);
    if (!m) throw new CalcError("reference", `${ref} is not a cell`);
    const c = [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const r = Number(m[2]) - 1;
    if (c >= this.columns || r >= this.rows.length) {
      throw new CalcError("reference", `${ref} is outside the table (${this.columns} columns, ${this.rows.length} rows)`);
    }
    return [r, c];
  }

  /** The value of a cell, by reference: its text, or a formula's result. */
  cell(ref: string): Value {
    const [r, c] = this.locate(ref);
    return this.at(r, c);
  }

  /** The values of a range of cells, row by row: B1:Q1, A1:A10, A1:C2. */
  range(from: string, to: string): Value[] {
    const [r1, c1] = this.locate(from);
    const [r2, c2] = this.locate(to);
    const out: Value[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++) {
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(this.at(r, c));
    }
    return out;
  }

  private at(r: number, c: number): Value {
    const ref = columnName(c) + (r + 1);
    if (this.active.has(ref)) throw new CalcError("reference", `circular reference through ${ref}`);
    const res = this.result(r, c);
    if ("error" in res) throw new CalcError("reference", `${ref} has an error`);
    return res.value;
  }

  /** A cell's value, or its formula's error. Formulas are worked out once. */
  private result(r: number, c: number): Result {
    const raw = this.rows[r][c] ?? "";
    if (!raw.startsWith("=")) return { value: str(plain(raw)) };
    const ref = columnName(c) + (r + 1);
    const done = this.results.get(ref);
    if (done) return done;
    this.active.add(ref);
    let res: Result;
    try {
      // "\|" is a pipe in the formula (a bare one would end the cell).
      res = { value: this.formula(raw.slice(1).replace(/\\\|/g, "|")) };
    } catch (e) {
      res = { error: e instanceof CalcError ? e : new CalcError("syntax", e instanceof Error ? e.message : String(e)) };
    }
    this.active.delete(ref);
    this.results.set(ref, res);
    return res;
  }

  /** Works out every formula cell; returns the errors, by cell. */
  calculate(): Map<string, string> {
    const errors = new Map<string, string>();
    this.rows.forEach((row, r) =>
      row.forEach((raw, c) => {
        if (!raw.startsWith("=")) return;
        const res = this.result(r, c);
        if ("error" in res) errors.set(columnName(c) + (r + 1), res.error.message);
      }),
    );
    return errors;
  }

  /** The table as Markdown, with each formula cell replaced by its result. */
  markdown(): string {
    const n = this.columns;
    const line = (cs: string[]) => `| ${Array.from({ length: n }, (_, i) => cs[i] ?? "").join(" | ")} |`;
    const shown = this.rows.map((row, r) =>
      row.map((raw, c) => {
        if (!raw.startsWith("=")) return raw;
        const res = this.result(r, c);
        if ("error" in res) return `<span class="tinycalc-cell-error" aria-label="${escapeHtml(res.error.message)}">#ERROR</span>`;
        return escapeMarkdown(format(res.value));
      }),
    );
    return [line(this.header), this.separator ?? line(new Array<string>(n).fill("---")), ...shown.map(line)].join("\n");
  }
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A result shown as itself, not read as Markdown. */
const escapeMarkdown = (s: string) => s.replace(/[\\|*_`[\]<>#~=$%]/g, "\\$&");
