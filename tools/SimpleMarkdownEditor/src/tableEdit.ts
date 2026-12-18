// Markdown tables as data, for editing a drawn table in place (as Obsidian does): where each cell
// is in the source, and changes to one cell or to rows / columns / alignment.
import { ChangeSpec, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseWidths, formatWidths, widthsAbove } from "./tableWidths";

export type Align = "left" | "center" | "right" | null;

/** One cell in the source: its text (trimmed, still escaped) and where that text is. */
export interface CellSrc {
  text: string;
  from: number;
  to: number;
}

export interface RowSrc {
  /** Line number (1-based). */
  line: number;
  cells: CellSrc[];
}

export interface TableSrc {
  header: RowSrc;
  /** Line of the |---|:-:| row. */
  sepLine: number;
  aligns: Align[];
  body: RowSrc[];
  /** Number of columns (the header's). */
  cols: number;
}

/** Split a table line into cells: unescaped '|' separates; leading and trailing pipes are optional. */
export function splitRow(text: string, lineFrom: number, line: number): RowSrc {
  const bars: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === "|") bars.push(i);
  }
  const lead = /^\s*/.exec(text)![0].length;
  const trail = text.replace(/\s+$/, "").length; // end of the text (exclusive)
  const leading = bars.length > 0 && bars[0] === lead;
  const trailing = bars.length > (leading ? 1 : 0) && bars[bars.length - 1] === trail - 1;
  const inner = bars.slice(leading ? 1 : 0, trailing ? -1 : undefined);
  // Cell i lies between bounds[i] and bounds[i + 1] (a bar, or just outside the text).
  const bounds = [leading ? bars[0] : lead - 1, ...inner, trailing ? bars[bars.length - 1] : trail];
  const cells: CellSrc[] = [];
  for (let i = 0; i + 1 < bounds.length; i++) {
    let a = bounds[i] + 1;
    let b = bounds[i + 1];
    const raw = text.slice(a, b);
    const l = /^\s*/.exec(raw)![0].length;
    if (l === raw.length) {
      // Empty cell: the text goes in the middle of its spaces.
      const mid = a + Math.floor(raw.length / 2);
      cells.push({ text: "", from: lineFrom + mid, to: lineFrom + mid });
      continue;
    }
    a += l;
    b -= raw.length - raw.replace(/\s+$/, "").length;
    cells.push({ text: text.slice(a, b), from: lineFrom + a, to: lineFrom + b });
  }
  return { line, cells };
}

const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** The table whose header is on `headerLine` (1-based), or null. */
export function readTable(doc: Text, headerLine: number): TableSrc | null {
  if (headerLine < 1 || headerLine + 1 > doc.lines) return null;
  const h = doc.line(headerLine);
  const s = doc.line(headerLine + 1);
  if (!SEP.test(s.text)) return null;
  const header = splitRow(h.text, h.from, h.number);
  const aligns = splitRow(s.text, s.from, s.number).cells.map((c): Align => {
    const t = c.text.trim();
    const l = t.startsWith(":");
    const r = t.endsWith(":");
    return l && r ? "center" : r ? "right" : l ? "left" : null;
  });
  const body: RowSrc[] = [];
  for (let n = headerLine + 2; n <= doc.lines; n++) {
    const l = doc.line(n);
    if (!l.text.trim() || !l.text.includes("|")) break;
    body.push(splitRow(l.text, l.from, n));
  }
  return { header, sepLine: s.number, aligns, body, cols: header.cells.length };
}

export const rowOf = (t: TableSrc, r: number): RowSrc => (r === 0 ? t.header : t.body[r - 1]);
export const rowCount = (t: TableSrc) => 1 + t.body.length;

/** A cell's text as shown while editing it: '\|' becomes '|'. */
/** A cell's Markdown as edited: `\|` is `|`, and `<br>` is a line break (Shift+Enter). */
export const unescapeCell = (s: string) => s.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");
/** Text typed into a cell, as it goes into the source: one line, '|' escaped. */
/** Back to one table line: `|` escaped, line breaks as `<br>` (a Markdown table cannot hold a newline). */
export const escapeCell = (s: string) => s.replace(/\r?\n/g, "<br>").replace(/\\\|/g, "|").replace(/\|/g, "\\|");

/** Change for setting cell (r, c) to `text` (already escaped). Missing cells are added. */
export function setCellChange(doc: Text, t: TableSrc, r: number, c: number, text: string): ChangeSpec {
  const row = rowOf(t, r);
  const cell = row.cells[c];
  if (cell) {
    const empty = cell.from === cell.to;
    return { from: cell.from, to: cell.to, insert: empty && text ? ` ${text} ` : text };
  }
  // The row is short: add empty cells up to c, then this one, at the end of the line.
  const line = doc.line(row.line);
  const body = line.text.replace(/\s+$/, "");
  const end = line.from + body.length;
  const closed = body.endsWith("|") && !body.endsWith("\\|");
  const missing = c - row.cells.length;
  const add = `${"  |".repeat(missing)} ${text} |`;
  return { from: end, insert: closed ? add : ` |${add}` };
}

// ---------------- whole-table edits (rows, columns, alignment): the table is written anew

function sepCell(a: Align): string {
  return a === "center" ? ":-:" : a === "right" ? "--:" : a === "left" ? ":--" : "---";
}

function writeLine(cells: string[]): string {
  return `| ${cells.map((c) => c || " ").join(" | ")} |`;
}

interface Grid {
  header: string[];
  aligns: Align[];
  body: string[][];
}

function gridOf(t: TableSrc): Grid {
  const pad = (cells: CellSrc[]) => Array.from({ length: t.cols }, (_, i) => cells[i]?.text ?? "");
  return {
    header: pad(t.header.cells),
    aligns: Array.from({ length: t.cols }, (_, i) => t.aligns[i] ?? null),
    body: t.body.map((r) => pad(r.cells)),
  };
}

/** Replace the table with `g` (keeping its indentation), and its widths comment with `widths`. */
function writeGrid(view: EditorView, t: TableSrc, g: Grid, widths?: number[] | null): void {
  const doc = view.state.doc;
  const first = doc.line(t.header.line);
  const last = doc.line(t.body.length ? t.body[t.body.length - 1].line : t.sepLine);
  const indent = /^\s*/.exec(first.text)![0];
  const lines = [writeLine(g.header), `| ${g.aligns.map(sepCell).join(" | ")} |`, ...g.body.map(writeLine)].map((l) => indent + l);
  const changes: ChangeSpec[] = [{ from: first.from, to: last.to, insert: lines.join("\n") }];
  const stored = widthsAbove(doc, t.header.line);
  if (stored && widths !== undefined) {
    const c = doc.lineAt(stored.from);
    changes.push(widths ? { from: c.from, to: c.to, insert: c.text.replace(/<!--.*-->/, formatWidths(widths)) } : { from: stored.from, to: stored.to });
  }
  view.dispatch({ changes, userEvent: "input.table", scrollIntoView: false });
}

/** The stored widths with one column added at `at` or removed. */
function widthsWith(doc: Text, t: TableSrc, edit: (ws: number[]) => void): number[] | undefined {
  const stored = widthsAbove(doc, t.header.line);
  if (!stored) return undefined;
  const ws = parseWidths(doc.lineAt(stored.from).text)?.slice() ?? [];
  while (ws.length < t.cols) ws.push(ws[ws.length - 1] ?? 100);
  ws.length = t.cols;
  edit(ws);
  return ws;
}

export const tableOps = {
  insertRow(view: EditorView, t: TableSrc, r: number, below: boolean) {
    const g = gridOf(t);
    // Body index: row r (0 = header) below → body r; above → body r - 1 (header: none above).
    const at = Math.max(0, below ? r : r - 1);
    g.body.splice(at, 0, new Array<string>(t.cols).fill(""));
    writeGrid(view, t, g);
  },
  deleteRow(view: EditorView, t: TableSrc, r: number) {
    if (r === 0) return; // the header stays
    const g = gridOf(t);
    g.body.splice(r - 1, 1);
    writeGrid(view, t, g);
  },
  insertCol(view: EditorView, t: TableSrc, c: number, right: boolean) {
    const g = gridOf(t);
    const at = right ? c + 1 : c;
    g.header.splice(at, 0, "");
    g.aligns.splice(at, 0, null);
    for (const r of g.body) r.splice(at, 0, "");
    writeGrid(view, t, g, widthsWith(view.state.doc, t, (ws) => ws.splice(at, 0, 100)));
  },
  deleteCol(view: EditorView, t: TableSrc, c: number) {
    if (t.cols <= 1) return;
    const g = gridOf(t);
    g.header.splice(c, 1);
    g.aligns.splice(c, 1);
    for (const r of g.body) r.splice(c, 1);
    writeGrid(view, t, g, widthsWith(view.state.doc, t, (ws) => ws.splice(c, 1)));
  },
  align(view: EditorView, t: TableSrc, c: number, a: Align) {
    const g = gridOf(t);
    g.aligns[c] = a;
    writeGrid(view, t, g);
  },
  moveRow(view: EditorView, t: TableSrc, r: number, by: number) {
    const to = r + by;
    if (r === 0 || to < 1 || to > t.body.length) return;
    const g = gridOf(t);
    const [row] = g.body.splice(r - 1, 1);
    g.body.splice(to - 1, 0, row);
    writeGrid(view, t, g);
  },
  moveCol(view: EditorView, t: TableSrc, c: number, by: number) {
    const to = c + by;
    if (to < 0 || to >= t.cols) return;
    const g = gridOf(t);
    const mv = <T,>(a: T[]) => a.splice(to, 0, a.splice(c, 1)[0]);
    mv(g.header);
    mv(g.aligns);
    for (const r of g.body) mv(r);
    writeGrid(view, t, g, widthsWith(view.state.doc, t, mv));
  },
};
