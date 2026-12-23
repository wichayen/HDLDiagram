// Column widths for tables, in the format of the Obsidian plugin "Cult Wide Tables"
// (github.com/saneety/cult-wide-tables), so notes look the same in both:
//
//   <!-- col-widths: 166 156 378 -->
//
//   | Name | Type | Description |
//   |---|---|---|
//
// One width in px per column, in an HTML comment directly above the table's header (a blank line
// between is allowed, and written). Other Markdown viewers ignore the comment.
//
// A centered table has a line of its own above that (or above the table, when it has no widths):
//
//   <!-- table-align: center -->
//   <!-- col-widths: 166 156 378 -->
//
// Not in the col-widths comment itself: Cult Wide Tables reads only numbers there, and would drop
// the widths.
import { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";

export const MIN_WIDTH = 40;
const DEFAULT_WIDTH = 120;
const COMMENT = /^\s*<!--\s*col-widths:\s*([0-9.\s]*?)\s*-->\s*$/;

/** The widths of a `<!-- col-widths: ... -->` line, or null. */
export function parseWidths(line: string): number[] | null {
  const m = COMMENT.exec(line);
  if (!m) return null;
  const ws = m[1]
    .split(/\s+/)
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
    .map(Math.round);
  return ws.length ? ws : null;
}

const ALIGN = /^\s*<!--\s*table-align:\s*center\s*-->\s*$/i;
export const isAlignLine = (line: string) => ALIGN.test(line);

/** The `<!-- table-align: center -->` line of the table whose header is line `header`: its start,
 *  and the start of the line after it (null: the table is not centered). */
export function alignAbove(doc: Text, header: number): { from: number; to: number } | null {
  if (header < 2 || header > doc.lines) return null;
  let n = header - 1;
  const blank = (k: number) => k >= 1 && doc.line(k).text.trim() === "";
  if (blank(n)) n--;
  if (n >= 1 && parseWidths(doc.line(n).text)) {
    n--;
    if (blank(n)) n--;
  }
  if (n < 1 || !ALIGN.test(doc.line(n).text)) return null;
  const line = doc.line(n);
  return { from: line.from, to: n < doc.lines ? doc.line(n + 1).from : line.to };
}

/** Centers the table whose header is line `header`, or (on false) not. One undo step. */
export function writeCenter(view: EditorView, header: number, on: boolean) {
  const doc = view.state.doc;
  const old = alignAbove(doc, header);
  if (on === !!old) return;
  let change: { from: number; to?: number; insert: string };
  if (old) {
    // The line, and the blank line written under it when there were no widths.
    const next = doc.lineAt(old.to);
    const to = old.to < doc.length && next.text.trim() === "" && next.number < header ? Math.min(doc.length, next.to + 1) : old.to;
    change = { from: old.from, to, insert: "" };
  } else {
    const widths = widthsAbove(doc, header);
    const at = doc.lineAt(widths ? widths.from : doc.line(header).from);
    const indent = at.text.match(/^\s*/)![0];
    change = { from: at.from, insert: `${indent}<!-- table-align: center -->\n${widths ? "" : "\n"}` };
  }
  view.dispatch({ changes: change, annotations: isolateHistory.of("full"), userEvent: "input.table-align" });
}

/** Centers a rendered table (the screen and Word read align="center"). */
export function applyCenter(table: HTMLTableElement, on: boolean) {
  if (on) table.setAttribute("align", "center");
  else table.removeAttribute("align");
}

export const formatWidths = (ws: number[]) => `<!-- col-widths: ${ws.map((w) => Math.round(w)).join(" ")} -->`;

export interface StoredWidths {
  widths: number[];
  /** Start of the comment line. */
  from: number;
  /** Start of the table's header line (so from..to is the comment and the blank line). */
  to: number;
}

/** The widths stored for the table whose header is line `header` (1-based), or null. */
export function widthsAbove(doc: Text, header: number): StoredWidths | null {
  if (header < 2 || header > doc.lines) return null;
  let n = header - 1;
  if (doc.line(n).text.trim() === "" && n > 1) n--; // one blank line between
  const ws = parseWidths(doc.line(n).text);
  return ws ? { widths: ws, from: doc.line(n).from, to: doc.line(header).from } : null;
}

/** Widths for `n` columns: missing ones get the average, extra ones are dropped. */
export function fitWidths(ws: number[], n: number): number[] {
  const avg = ws.length ? Math.round(ws.reduce((a, b) => a + b, 0) / ws.length) : DEFAULT_WIDTH;
  return Array.from({ length: n }, (_, i) => ws[i] ?? avg);
}

export const columnCount = (t: HTMLTableElement) => t.rows[0]?.cells.length ?? 0;

/** Fixed column widths on a rendered table (null: back to automatic layout). */
export function applyWidths(table: HTMLTableElement, ws: number[] | null) {
  table.querySelector(":scope > colgroup.wt-cols")?.remove();
  if (!ws) {
    table.classList.remove("wt-sized");
    table.parentElement?.classList.remove("wt-has-sized");
    table.style.removeProperty("width");
    return;
  }
  const fit = fitWidths(ws, columnCount(table));
  const cols = document.createElement("colgroup");
  cols.className = "wt-cols";
  for (const w of fit) {
    const col = document.createElement("col");
    col.style.setProperty("width", `${w}px`);
    cols.appendChild(col);
  }
  table.prepend(cols);
  table.style.setProperty("width", `${fit.reduce((a, b) => a + b, 0)}px`);
  table.classList.add("wt-sized");
  table.parentElement?.classList.add("wt-has-sized"); // its box grows to the table (CSS has no parent selector without :has)
}

/**
 * Store widths for the table whose header is line `header` (null: remove them, back to
 * automatic). One undo step.
 */
export function writeWidths(view: EditorView, header: number, ws: number[] | null) {
  const doc = view.state.doc;
  const old = widthsAbove(doc, header);
  const head = doc.line(header);
  let change: { from: number; to?: number; insert: string };
  if (!ws) {
    if (!old) return;
    change = { from: old.from, to: old.to, insert: "" };
  } else if (old) {
    const line = doc.lineAt(old.from);
    change = { from: line.from, to: line.to, insert: line.text.match(/^\s*/)![0] + formatWidths(ws) };
  } else {
    const indent = head.text.match(/^\s*/)![0]; // a table in a list item keeps its indent
    change = { from: head.from, insert: `${indent}${formatWidths(ws)}\n\n` };
  }
  view.dispatch({ changes: change, annotations: isolateHistory.of("full"), userEvent: "input.table-widths" });
}
