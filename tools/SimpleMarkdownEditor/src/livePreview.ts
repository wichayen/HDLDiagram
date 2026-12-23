// Live Preview, as in Obsidian: the note is edited in place and shown formatted.
//   - Markup (#, **, `, [](url), >, -) is hidden except where the cursor is.
//   - Headings, quotes and code blocks get their own line styles.
//   - Rendered in place when the cursor is elsewhere: mermaid / wavedrom / hdldiagram blocks,
//     tables, callouts, front matter (as properties), images, task boxes, bullets, rules.
// Click a rendered block to edit its source.
import { hdlToolbar } from "./zoomBar";
import { EditorState, Extension, Prec, Range, StateEffect, StateField } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType, keymap } from "@codemirror/view";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { SyntaxNodeRef } from "@lezer/common";
import type { HdlReply } from "./globals";
import { MIN_WIDTH, alignAbove, applyCenter, applyWidths, fitWidths, isAlignLine, parseWidths, widthsAbove, writeCenter, writeWidths } from "./tableWidths";
import { escapeCell, readTable, rowCount, rowOf, setCellChange, tableOps, unescapeCell } from "./tableEdit";
import { redo, undo } from "@codemirror/commands";
import { blockIdOf, linkFound } from "./links";
import { centerLines } from "./center";
import { make, setHtml } from "./dom";

export interface Host {
  isDark(): boolean;
  renderHdl(source: string): Promise<HdlReply>;
  /** Open the HDLDiagram editor on the hdldiagram block whose fence is on `line` (0-based). */
  editHdl(line: number, source: string): void;
  /** Go to the heading a same-note link ("#Heading") points to; false when there is none. */
  followLink(href: string): boolean;
}

let host: Host;
export const setHost = (h: Host) => (host = h);

/** Dispatch this to redraw the rendered blocks (after a theme change). */
export const refreshWidgets = StateEffect.define<null>();

const DIAGRAMS = new Set(["mermaid", "wavedrom", "hdldiagram", "tinycalc", "tinygantt"]);
const IMAGE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

/** Does the selection touch [from, to]? */
function touches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/** Does the selection touch any line of [from, to]? */
function touchesLines(state: EditorState, from: number, to: number): boolean {
  return touches(state, state.doc.lineAt(from).from, state.doc.lineAt(to).to);
}

/** Leading '---' front matter: its range and text, or null. */
function frontMatter(state: EditorState): { from: number; to: number; text: string } | null {
  if (state.doc.lines < 2 || state.doc.line(1).text.trim() !== "---") return null;
  for (let n = 2; n <= Math.min(state.doc.lines, 200); n++) {
    const l = state.doc.line(n);
    if (/^(---|\.\.\.)\s*$/.test(l.text)) return { from: 0, to: l.to, text: state.doc.sliceString(0, l.to) };
  }
  return null;
}

// ------------------------------------------------------------------ widgets

/** The Edit button of an hdldiagram block (shown on hover; always when the block has errors). */
export function editButton(failed: boolean, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `diagram-edit-btn${failed ? " always" : ""}`;
  b.textContent = "Edit";
  b.title = "Edit this diagram in the HDLDiagram editor";
  // Keep the press away from the block (which would open its source) and from CodeMirror.
  for (const type of ["mousedown", "pointerdown"]) b.addEventListener(type, (e) => (e.stopPropagation(), e.preventDefault()));
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** Click on a rendered block: put the cursor in its source. */
/** True when the press is on the element's own scrollbar (a wide table or diagram): that drag
 *  scrolls the block and must not open its source. A classic scrollbar sits outside the client
 *  area; an overlay one (no width of its own) is drawn over the bottom edge. */
function onScrollbar(el: HTMLElement, e: MouseEvent): boolean {
  const r = el.getBoundingClientRect();
  if (e.clientY >= r.top + el.clientTop + el.clientHeight || e.clientX >= r.left + el.clientLeft + el.clientWidth) return true;
  return el.scrollWidth > el.clientWidth && e.clientY >= r.bottom - 16;
}

function editOnClick(dom: HTMLElement, view: EditorView) {
  dom.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return; // right-click: the block's own menu
    // On a scrollbar (the block's own, or that of the box an hdldiagram or a tinygantt chart scrolls
    // in): the browser scrolls it.
    const inner = (e.target as HTMLElement).closest<HTMLElement>(".hdl-canvas, .tg-scroll");
    if (onScrollbar(dom, e) || (inner && dom.contains(inner) && onScrollbar(inner, e))) return;
    const t = e.target as HTMLElement;
    if (t.closest("a, input, button, .callout.foldable > .callout-title")) return;
    e.preventDefault();
    const pos = view.posAtDOM(dom);
    view.dispatch({ selection: { anchor: pos } });
    view.focus();
  });
}

/** The text of a link: a same-note link ("#Heading") carries its target for Ctrl+click, and is
 *  red when no heading matches. */
function linkMark(state: EditorState, href: string, wiki = false): Decoration {
  const cls = wiki ? "cm-lp-link cm-internal-link" : "cm-lp-link";
  if (!href.startsWith("#")) return Decoration.mark({ class: cls });
  const found = linkFound(state, href);
  const what = blockIdOf(href) ? "block id" : "heading";
  return Decoration.mark({
    class: `${cls} cm-heading-link${found ? "" : " is-unresolved"}`,
    attributes: { "data-href": href, title: found ? `Ctrl+click to go to this ${what}` : `No ${what} ${blockIdOf(href) ? `^${blockIdOf(href)}` : "with this name"} in the note` },
  });
}

/** Ctrl+click (Cmd+click) on a link to a heading follows it; a plain click edits the text. */
const followOnClick = EditorView.domEventHandlers({
  mousedown(e) {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false;
    const a = (e.target as HTMLElement).closest<HTMLElement>("[data-href]");
    if (!a) return false;
    e.preventDefault();
    host.followLink(a.dataset.href!);
    return true;
  },
});

const heights = new Map<string, number>(); // last height of each rendered source, for steady scrolling

class DiagramWidget extends WidgetType {
  constructor(readonly kind: string, readonly src: string, readonly dark: boolean) {
    super();
  }
  eq(o: DiagramWidget) {
    return o.kind === this.kind && o.src === this.src && o.dark === this.dark;
  }
  get estimatedHeight() {
    return heights.get(this.kind + this.src) ?? 120;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = `cm-lp-block diagram ${this.kind}`;
    const show = (r: { html?: string; error?: string }) => {
      dom.classList.remove("pending");
      setHtml(dom, r.error ? `<div class="diagram-error">${r.error}</div>` : r.html ?? ""); // the error is HTML (escaped by markdown.js)
      if (this.kind === "hdldiagram") {
        hdlToolbar(dom, this.src, !!r.error, () => host.editHdl(view.state.doc.lineAt(view.posAtDOM(dom)).number - 1, this.src), () => {
          if (dom.isConnected) heights.set(this.kind + this.src, dom.offsetHeight);
          view.requestMeasure();
        });
      }
      window.requestAnimationFrame(() => {
        if (dom.isConnected) heights.set(this.kind + this.src, dom.offsetHeight);
        view.requestMeasure();
      });
    };
    const ready = window.mdRender.peekDiagram(this.kind, this.src, this.dark);
    if (ready) show(ready);
    else {
      dom.classList.add("pending");
      dom.textContent = `Rendering ${this.kind}…`;
      void window.mdRender.diagram(this.kind, this.src, { dark: this.dark, renderHdl: (s) => host.renderHdl(s) }).then(show);
    }
    editOnClick(dom, view);
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

/** Markdown rendered as HTML (tables, callouts, properties). */
class HtmlWidget extends WidgetType {
  constructor(readonly src: string, readonly html: () => string, readonly cls: string) {
    super();
  }
  eq(o: HtmlWidget) {
    return o.src === this.src && o.cls === this.cls;
  }
  get estimatedHeight() {
    return heights.get(this.cls + this.src) ?? -1;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = `cm-lp-block markdown-rendered ${this.cls}`;
    setHtml(dom, this.html());
    window.mdRender.callouts(dom);
    editOnClick(dom, view);
    window.requestAnimationFrame(() => dom.isConnected && heights.set(this.cls + this.src, dom.offsetHeight));
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}

const renderMd = (src: string) => () => window.mdRender.render(src).html;

/** A context-menu row: an action, a submenu, a separator ("-"), or a label that is not clickable. */
export type MenuItem = { title: string; run: () => void; indent?: number } | { title: string; items: MenuItem[] } | "-" | { label: string };

/** A context menu at the pointer (same look as the ⋮ menu). A row with `items` opens a submenu
 *  beside it, on hover or click. */
export function contextMenu(x: number, y: number, items: MenuItem[]) {
  for (const m of document.querySelectorAll(".menu.is-context")) m.remove();
  const open: HTMLElement[] = []; // the menu, then its open submenus
  const closeAll = () => {
    for (const m of open) m.remove();
    open.length = 0;
    document.removeEventListener("mousedown", outside, true);
    document.removeEventListener("keydown", esc, true);
  };
  const outside = (e: MouseEvent) => !open.some((m) => m.contains(e.target as Node)) && closeAll();
  const esc = (e: KeyboardEvent) => e.key === "Escape" && closeAll();
  /** Closes the submenus deeper than `level`. */
  const closeFrom = (level: number) => {
    for (const m of open.splice(level + 1)) m.remove();
  };
  const build = (list: MenuItem[], level: number, at: (menu: HTMLElement) => void) => {
    const menu = document.createElement("div");
    menu.className = "menu is-context";
    for (const it of list) {
      if (it === "-" || "label" in it) {
        const el = document.createElement("div");
        el.className = it === "-" ? "menu-separator" : "menu-label";
        if (it !== "-") el.textContent = it.label;
        menu.appendChild(el);
        continue;
      }
      const row = document.createElement("div");
      row.className = "menu-item";
      row.append(make("span", "menu-item-check"), make("span", "menu-item-title", it.title));
      if ("items" in it) {
        row.classList.add("has-submenu");
        row.appendChild(make("span", "menu-item-arrow", "›"));
        const show = () => {
          if (open[level + 1]?.dataset.from === it.title) return; // already open
          closeFrom(level);
          for (const r of menu.querySelectorAll(".is-open")) r.classList.remove("is-open");
          row.classList.add("is-open");
          const sub = build(it.items, level + 1, (m) => {
            // The side its parent opened to (right at first), if there is room; else the other.
            const r = row.getBoundingClientRect();
            const fitsRight = r.right + 2 + m.offsetWidth <= innerWidth - 8;
            const fitsLeft = r.left - m.offsetWidth - 2 >= 8;
            const right = menu.dataset.side === "left" ? !fitsLeft : fitsRight;
            m.dataset.side = right ? "right" : "left";
            m.style.left = `${right ? r.right + 2 : Math.max(8, r.left - m.offsetWidth - 2)}px`;
            m.style.top = `${Math.max(8, Math.min(r.top - 7, innerHeight - m.offsetHeight - 8))}px`;
          });
          sub.dataset.from = it.title;
        };
        row.addEventListener("mouseenter", show);
        row.addEventListener("click", show);
      } else {
        if (it.indent) (row.lastElementChild as HTMLElement).style.paddingLeft = `${it.indent * 14}px`;
        row.addEventListener("mouseenter", () => {
          closeFrom(level);
          for (const r of menu.querySelectorAll(".is-open")) r.classList.remove("is-open");
        });
        row.addEventListener("click", () => {
          closeAll();
          it.run();
        });
      }
      menu.appendChild(row);
    }
    open[level] = menu;
    document.body.appendChild(menu);
    at(menu);
    return menu;
  };
  document.addEventListener("mousedown", outside, true);
  document.addEventListener("keydown", esc, true);
  build(items, 0, (m) => {
    m.style.left = `${Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8))}px`;
    m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
  });
}

/** Line (1-based) of the header of the table drawn by the widget `dom` (below its widths comment). */
function headerLineOf(view: EditorView, dom: HTMLElement): number {
  const doc = view.state.doc;
  let n = doc.lineAt(view.posAtDOM(dom)).number;
  while (n < doc.lines && (parseWidths(doc.line(n).text) || isAlignLine(doc.line(n).text) || doc.line(n).text.trim() === "")) n++;
  return n;
}

/** State of a drawn table, kept on its DOM (the widget object changes with every edit). */
interface TableState {
  widget: TableWidget;
  /** The cell being edited, or null. */
  editing: HTMLTableCellElement | null;
  /** Edit cell (r, c) (r 0 = header); caret at `caret` (default: end). */
  editAt(r: number, c: number, caret?: number): void;
}
const tableState = (dom: Element): TableState | undefined => (dom as unknown as { cmTable?: TableState }).cmTable;

/**
 * A table, drawn and edited in place, as in Obsidian:
 * - click a cell to edit its text (its Markdown); Tab / Shift+Tab, Enter and the arrow keys move
 *   between cells (Tab after the last cell and Enter on the last row add a row); Shift+Enter is a
 *   line break in the cell (stored as `<br>`); Escape leaves;
 * - right-click: insert / delete / move rows and columns, align a column, show the source;
 * - drag the right edge of a column to set its width (as Cult Wide Tables does): the widths go
 *   into a `<!-- col-widths: ... -->` line above the table.
 * Every change goes into the note at once, as one undo step per typing pause.
 */
class TableWidget extends WidgetType {
  constructor(readonly src: string, readonly widths: number[] | null, readonly center = false) {
    super();
  }
  eq(o: TableWidget) {
    return o.src === this.src && String(o.widths) === String(this.widths) && o.center === this.center;
  }
  /** While a cell is being edited the drawn table stays (so typing keeps the focus). */
  updateDOM(dom: HTMLElement): boolean {
    const st = tableState(dom);
    if (!st?.editing) return false;
    st.widget = this;
    return true;
  }
  get estimatedHeight() {
    return heights.get("table" + this.src) ?? -1;
  }
  toDOM(view: EditorView) {
    const dom = document.createElement("div");
    dom.className = "cm-lp-block markdown-rendered cm-lp-table";
    const st: TableState = { widget: this, editing: null, editAt: () => undefined };
    (dom as unknown as { cmTable: TableState }).cmTable = st;
    const table = () => dom.querySelector<HTMLTableElement>(".wt-inner > table");
    const read = () => readTable(view.state.doc, headerLineOf(view, dom));
    const posOf = (cell: HTMLTableCellElement) => [(cell.parentElement as HTMLTableRowElement).rowIndex, cell.cellIndex] as const;

    /** Draw the table from the current source. */
    const draw = () => {
      dom.textContent = "";
      const inner = document.createElement("div");
      inner.className = "wt-inner";
      setHtml(inner, window.mdRender.render(st.widget.src).html);
      dom.appendChild(inner);
      const t = table();
      if (t) {
        applyWidths(t, st.widget.widths);
        applyCenter(t, st.widget.center);
        this.handles(view, dom, inner, t, () => st.widget.widths);
      }
    };

    const finish = () => {
      const el = st.editing;
      if (!el) return;
      st.editing = null;
      draw();
      void el;
    };

    /** Leave the table: the cursor goes to the line above or below it. */
    const leave = (down: boolean) => {
      const t = read();
      finish();
      if (!t) return;
      const doc = view.state.doc;
      const first = doc.lineAt(view.posAtDOM(dom)).number;
      const last = t.body.length ? t.body[t.body.length - 1].line : t.sepLine;
      const anchor = down ? (last < doc.lines ? doc.line(last + 1).from : doc.line(last).to) : first > 1 ? doc.line(first - 1).to : 0;
      view.dispatch({ selection: { anchor }, scrollIntoView: true });
      view.focus();
    };

    st.editAt = (r0, c0, caret) => {
      finish();
      const t = read();
      const rows = table()?.rows;
      // The nearest cell that is there (after an undo the row may be gone).
      const r = Math.min(r0, (rows?.length ?? 1) - 1, t ? rowCount(t) - 1 : 0);
      const c = Math.min(c0, (rows?.[r]?.cells.length ?? 1) - 1);
      const el = rows?.[r]?.cells[c];
      if (!t || !el || r < 0 || c < 0) {
        view.focus();
        return;
      }
      const text = unescapeCell(rowOf(t, r).cells[c]?.text ?? "");
      el.textContent = text;
      el.contentEditable = "plaintext-only";
      el.spellcheck = false;
      el.classList.add("is-editing");
      st.editing = el;
      el.focus();
      const at = Math.max(0, Math.min(caret ?? text.length, text.length));
      const node = el.firstChild;
      const range = document.createRange();
      if (node) range.setStart(node, Math.min(at, node.textContent?.length ?? 0));
      else range.setStart(el, 0);
      range.collapse(true);
      const sel = getSelection()!;
      sel.removeAllRanges();
      sel.addRange(range);

      el.addEventListener("input", () => {
        const now = read();
        if (!now || st.editing !== el) return;
        view.dispatch({ changes: setCellChange(view.state.doc, now, r, c, escapeCell(el.textContent ?? "")), userEvent: "input.type" });
      });
      el.addEventListener("blur", () => st.editing === el && finish());
      el.addEventListener("keydown", (e) => {
        const now = read();
        if (!now) return;
        const rows = rowCount(now);
        const cols = now.cols;
        const s = getSelection()!;
        const value = el.textContent ?? "";
        const len = value.length;
        let caretAt = -1;
        if (s.rangeCount && s.isCollapsed && el.contains(s.anchorNode)) {
          const pre = document.createRange();
          pre.setStart(el, 0);
          pre.setEnd(s.anchorNode!, s.anchorOffset);
          caretAt = pre.toString().length;
        }
        // Column of the caret in its line, and whether it is on the cell's first / last line.
        const lineStart = caretAt < 0 ? 0 : value.lastIndexOf("\n", caretAt - 1) + 1;
        const firstLine = caretAt >= 0 && !value.slice(0, caretAt).includes("\n");
        const lastLine = caretAt >= 0 && !value.slice(caretAt).includes("\n");
        const go = (rr: number, cc: number, car?: number) => (e.preventDefault(), st.editAt(rr, cc, car));
        const mod = e.ctrlKey || e.metaKey;
        if (e.key === "Tab" && !e.shiftKey) {
          if (c + 1 < cols) go(r, c + 1);
          else if (r + 1 < rows) go(r + 1, 0);
          else {
            e.preventDefault();
            tableOps.insertRow(view, now, r, true);
            st.editAt(r + 1, 0);
          }
        } else if (e.key === "Tab") {
          if (c > 0) go(r, c - 1);
          else if (r > 0) go(r - 1, cols - 1);
          else e.preventDefault();
        } else if (e.key === "Enter" && e.shiftKey && !mod) {
          // A line break in the cell (written as <br>).
          e.preventDefault();
          document.execCommand("insertText", false, "\n");
        } else if (e.key === "Enter" && !mod) {
          e.preventDefault();
          if (r + 1 >= rows) tableOps.insertRow(view, now, r, true);
          st.editAt(r + 1, c);
        } else if (e.key === "ArrowUp" && !e.shiftKey && firstLine) {
          if (r > 0) go(r - 1, c, caretAt - lineStart);
          else {
            e.preventDefault();
            leave(false);
          }
        } else if (e.key === "ArrowDown" && !e.shiftKey && lastLine) {
          if (r + 1 < rows) go(r + 1, c, caretAt - lineStart);
          else {
            e.preventDefault();
            leave(true);
          }
        } else if (e.key === "ArrowLeft" && !e.shiftKey && caretAt === 0) {
          if (c > 0) go(r, c - 1);
          else if (r > 0) go(r - 1, cols - 1);
        } else if (e.key === "ArrowRight" && !e.shiftKey && caretAt === len) {
          if (c + 1 < cols) go(r, c + 1, 0);
          else if (r + 1 < rows) go(r + 1, 0, 0);
        } else if (e.key === "Escape") {
          e.preventDefault();
          leave(true);
        } else if (mod && !e.altKey && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
          // The note's undo history, not the cell's.
          e.preventDefault();
          (e.key.toLowerCase() === "y" || e.shiftKey ? redo : undo)(view);
          st.editAt(r, c);
        }
      });
    };

    draw();
    dom.addEventListener("mousedown", (e) => {
      const t = e.target as HTMLElement;
      const cell = t.closest<HTMLTableCellElement>("th, td");
      if (e.button !== 0 || !cell || t.closest("a, input, button, .wt-handle")) return;
      e.stopImmediatePropagation(); // not the source-on-click handler below
      if (cell === st.editing) return; // move the caret inside the cell as usual
      e.preventDefault();
      // Caret where the click was (as far as the drawn text matches the source).
      const hit = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      let caret: number | undefined;
      if (hit && cell.contains(hit.startContainer)) {
        const pre = document.createRange();
        pre.setStart(cell, 0);
        pre.setEnd(hit.startContainer, hit.startOffset);
        caret = pre.toString().length + pre.cloneContents().querySelectorAll("br").length;
      }
      const [r, c] = posOf(cell);
      st.editAt(r, c, caret);
    });
    editOnClick(dom, view); // outside the cells: the source
    dom.addEventListener("contextmenu", (e) => {
      const cell = (e.target as HTMLElement).closest<HTMLTableCellElement>("th, td");
      const t = read();
      if (!t) return;
      e.preventDefault();
      const [r, c] = cell ? posOf(cell) : [0, 0];
      const op = (f: () => void) => () => (finish(), f());
      const items: { title: string; run: () => void }[] = [];
      if (cell) {
        items.push(
          { title: "Insert row above", run: op(() => tableOps.insertRow(view, t, r, false)) },
          { title: "Insert row below", run: op(() => tableOps.insertRow(view, t, r, true)) },
        );
        if (r > 0) items.push({ title: "Delete row", run: op(() => tableOps.deleteRow(view, t, r)) });
        if (r > 1) items.push({ title: "Move row up", run: op(() => tableOps.moveRow(view, t, r, -1)) });
        if (r > 0 && r < t.body.length) items.push({ title: "Move row down", run: op(() => tableOps.moveRow(view, t, r, 1)) });
        items.push(
          { title: "Insert column left", run: op(() => tableOps.insertCol(view, t, c, false)) },
          { title: "Insert column right", run: op(() => tableOps.insertCol(view, t, c, true)) },
        );
        if (t.cols > 1) items.push({ title: "Delete column", run: op(() => tableOps.deleteCol(view, t, c)) });
        if (c > 0) items.push({ title: "Move column left", run: op(() => tableOps.moveCol(view, t, c, -1)) });
        if (c + 1 < t.cols) items.push({ title: "Move column right", run: op(() => tableOps.moveCol(view, t, c, 1)) });
        for (const a of ["left", "center", "right"] as const) {
          items.push({ title: `Align column ${a}${t.aligns[c] === a ? "  ✓" : ""}`, run: op(() => tableOps.align(view, t, c, t.aligns[c] === a ? null : a)) });
        }
      }
      items.push({ title: st.widget.center ? "Reset table align" : "Align table center", run: op(() => writeCenter(view, headerLineOf(view, dom), !st.widget.center)) });
      if (st.widget.widths) items.push({ title: "Reset column widths", run: op(() => writeWidths(view, headerLineOf(view, dom), null)) });
      items.push({
        title: "Edit table source",
        run: op(() => {
          view.dispatch({ selection: { anchor: view.state.doc.line(t.header.line).from } });
          view.focus();
        }),
      });
      contextMenu(e.clientX, e.clientY, items);
    });
    window.requestAnimationFrame(() => dom.isConnected && heights.set("table" + this.src, dom.offsetHeight));
    return dom;
  }
  private handles(view: EditorView, dom: HTMLElement, inner: HTMLElement, table: HTMLTableElement, widths: () => number[] | null) {
    const bar = document.createElement("div");
    bar.className = "wt-handles";
    inner.appendChild(bar);
    const cells = () => [...(table.rows[0]?.cells ?? [])];
    const place = () => {
      bar.style.top = `${table.offsetTop}px`;
      bar.style.height = `${table.offsetHeight}px`;
      cells().forEach((th, i) => {
        const h = bar.children[i] as HTMLElement | undefined;
        // (kept inside the block, so the last edge does not make the block scroll)
        if (h) h.style.left = `${Math.min(table.offsetLeft + th.offsetLeft + th.offsetWidth, inner.offsetWidth - 4)}px`;
      });
    };
    cells().forEach((_th, i) => {
      const h = document.createElement("div");
      h.className = "wt-handle";
      h.title = "Drag to set the column width";
      bar.appendChild(h);
      h.addEventListener("mousedown", (e) => (e.stopPropagation(), e.preventDefault()));
      h.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const n = cells().length;
        const now = widths();
        const stored = now ? fitWidths(now, n) : null;
        // No widths yet: start from what the table looks like now (+1 so a word that just fits stays).
        const start = stored ?? cells().map((c) => Math.max(MIN_WIDTH, Math.ceil(c.getBoundingClientRect().width) + 1));
        let ws = start;
        const x0 = e.clientX;
        h.setPointerCapture(e.pointerId);
        h.classList.add("is-active");
        document.body.classList.add("wt-resizing");
        const move = (ev: PointerEvent) => {
          ws = start.slice();
          ws[i] = Math.max(MIN_WIDTH, Math.round(start[i] + ev.clientX - x0));
          applyWidths(table, ws);
          place();
        };
        const end = (commit: boolean) => {
          h.removeEventListener("pointermove", move);
          h.removeEventListener("pointerup", up);
          h.removeEventListener("pointercancel", cancel);
          h.classList.remove("is-active");
          document.body.classList.remove("wt-resizing");
          if (commit && String(ws) !== String(start)) writeWidths(view, headerLineOf(view, dom), ws);
          else {
            applyWidths(table, widths());
            place();
          }
        };
        const up = () => end(true);
        const cancel = () => end(false);
        h.addEventListener("pointermove", move);
        h.addEventListener("pointerup", up);
        h.addEventListener("pointercancel", cancel);
      });
    });
    new ResizeObserver(place).observe(table);
    window.requestAnimationFrame(place);
  }
  ignoreEvent() {
    return true;
  }
}

function propertiesHtml(text: string) {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
  const rows = text
    .split("\n")
    .slice(1, -1)
    .map((l) => /^([\w -]+):\s*(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map(([, k, v]) => `<div><span class="k">${esc(k.trim())}</span><span>${esc(v.replace(/^["']|["']$/g, ""))}</span></div>`);
  return () => `<div class="properties"><div class="properties-head">Properties</div>${rows.join("")}</div>`;
}

class ImageWidget extends WidgetType {
  constructor(readonly src: string, readonly alt: string, readonly width: string) {
    super();
  }
  eq(o: ImageWidget) {
    return o.src === this.src && o.width === this.width;
  }
  toDOM(view: EditorView) {
    const img = document.createElement("img");
    img.className = "cm-lp-image";
    img.src = window.mdRender.docUrl(this.src);
    img.alt = this.alt;
    if (this.width) img.width = +this.width;
    img.onload = () => view.requestMeasure();
    editOnClick(img, view);
    return img;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(o: CheckboxWidget) {
    return o.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "task-list-item-checkbox";
    box.checked = this.checked;
    box.addEventListener("mousedown", (e) => {
      e.preventDefault();
      // The widget stands for '[ ]' / '[x]': flip the character between the brackets.
      const pos = view.posAtDOM(box) + 1;
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.checked ? " " : "x" } });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-lp-bullet";
    s.textContent = "•";
    return s;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-lp-hr";
    return s;
  }
}

const hide = Decoration.replace({});
const faint = Decoration.mark({ class: "cm-formatting" });

// ------------------------------------------------------------------ block widgets (state field)

function codeInfo(state: EditorState, node: SyntaxNodeRef): string {
  const info = node.node.getChild("CodeInfo");
  return info ? state.doc.sliceString(info.from, info.to).trim().split(/\s+/)[0].toLowerCase() : "";
}

function codeText(state: EditorState, node: SyntaxNodeRef): string {
  const first = state.doc.lineAt(node.from);
  const last = state.doc.lineAt(node.to);
  if (last.number <= first.number + 1) return "";
  return state.doc.sliceString(state.doc.line(first.number + 1).from, state.doc.line(last.number - 1).to) + "\n";
}

function buildBlocks(state: EditorState): DecorationSet {
  const tree = ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state);
  const out: Range<Decoration>[] = [];
  const dark = host.isDark();
  const fm = frontMatter(state);
  if (fm && !touches(state, fm.from, fm.to)) {
    out.push(Decoration.replace({ widget: new HtmlWidget(fm.text, propertiesHtml(fm.text), "cm-lp-properties"), block: true }).range(fm.from, fm.to));
  }
  tree.iterate({
    enter: (n) => {
      if (fm && n.from <= fm.to) return n.name === "Document";
      const from = state.doc.lineAt(n.from).from;
      const to = state.doc.lineAt(n.to).to;
      if (n.name === "FencedCode") {
        const kind = codeInfo(state, n);
        // Only a closed fence is drawn, so typing a new block does not swallow the rest of the note.
        const closed = /^\s*(`{3,}|~{3,})\s*$/.test(state.doc.lineAt(n.to).text) && state.doc.lineAt(n.to).number > state.doc.lineAt(n.from).number;
        if (DIAGRAMS.has(kind) && closed && !touches(state, from, to)) {
          out.push(Decoration.replace({ widget: new DiagramWidget(kind, codeText(state, n), dark), block: true }).range(from, to));
        }
        return false;
      }
      if (n.name === "Table") {
        // Its widths comment (and the blank line under it) is part of the drawn table; while the
        // table's source is shown, the comment is shown too (faint), so the widths can be typed.
        const header = state.doc.lineAt(n.from).number;
        const stored = widthsAbove(state.doc, header);
        const center = alignAbove(state.doc, header);
        const start = center ? center.from : stored ? stored.from : from;
        if (!touches(state, start, to)) {
          const src = state.doc.sliceString(from, to);
          out.push(Decoration.replace({ widget: new TableWidget(src, stored?.widths ?? null, !!center), block: true }).range(start, to));
        } else {
          if (center) out.push(Decoration.line({ class: "cm-lp-widths" }).range(center.from));
          if (stored) out.push(Decoration.line({ class: "cm-lp-widths" }).range(stored.from));
        }
        return false;
      }
      if (n.name === "Blockquote") {
        if (/^\s*>\s*\[![\w-]+\]/.test(state.doc.lineAt(n.from).text) && !touches(state, from, to)) {
          const src = state.doc.sliceString(from, to);
          out.push(Decoration.replace({ widget: new HtmlWidget(src, renderMd(src), "cm-lp-callout"), block: true }).range(from, to));
        }
        return false;
      }
      return undefined;
    },
  });
  return Decoration.set(out, true);
}

const blockField = StateField.define<DecorationSet>({
  create: buildBlocks,
  update(deco, tr) {
    if (tr.docChanged || tr.selection || tr.effects.some((e) => e.is(refreshWidgets)) || syntaxTree(tr.state) !== syntaxTree(tr.startState)) {
      return buildBlocks(tr.state);
    }
    return deco.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ------------------------------------------------------------------ inline decorations (view plugin)

function buildInline(view: EditorView): DecorationSet {
  const state = view.state;
  const out: Range<Decoration>[] = [];
  const code: [number, number][] = []; // code spans and blocks: no Obsidian extras inside
  const fm = frontMatter(state);
  const lineClass = (pos: number, cls: string) => out.push(Decoration.line({ class: cls }).range(state.doc.lineAt(pos).from));

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        if (fm && n.from <= fm.to) {
          if (n.name === "Document") return undefined;
          return false;
        }
        const name = n.name;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) {
          lineClass(n.from, `HyperMD-header HyperMD-header-${h[1]}`);
          const mark = n.node.getChild("HeaderMark");
          if (mark) {
            const end = Math.min(mark.to + 1, n.to);
            out.push((touchesLines(state, n.from, n.to) ? faint : hide).range(mark.from, end));
          }
          return undefined;
        }
        switch (name) {
          case "SetextHeading1":
          case "SetextHeading2":
            for (let p = n.from; p <= n.to; ) {
              const l = state.doc.lineAt(p);
              lineClass(l.from, `HyperMD-header HyperMD-header-${name.slice(-1)}`);
              p = l.to + 1;
            }
            return undefined;
          case "EmphasisMark":
          case "StrikethroughMark": {
            const parent = n.node.parent!;
            out.push((touches(state, parent.from, parent.to) ? faint : hide).range(n.from, n.to));
            return undefined;
          }
          case "InlineCode": {
            code.push([n.from, n.to]);
            const active = touches(state, n.from, n.to);
            for (const m of n.node.getChildren("CodeMark")) out.push((active ? faint : hide).range(m.from, m.to));
            return false;
          }
          case "FencedCode":
          case "CodeBlock": {
            code.push([n.from, n.to]);
            const first = state.doc.lineAt(n.from).number;
            const last = state.doc.lineAt(n.to).number;
            for (let i = first; i <= last; i++) {
              const edge = name === "FencedCode" && (i === first || i === last);
              const cls = `HyperMD-codeblock${i === first ? " HyperMD-codeblock-begin" : ""}${i === last ? " HyperMD-codeblock-end" : ""}${edge ? " cm-fence" : ""}`;
              out.push(Decoration.line({ class: cls }).range(state.doc.line(i).from));
            }
            return false;
          }
          case "Link":
          case "Image": {
            const active = touches(state, n.from, n.to);
            const marks = n.node.getChildren("LinkMark");
            const url = n.node.getChild("URL");
            if (name === "Image" && !active && url) {
              const alt = marks.length >= 2 ? state.doc.sliceString(marks[0].to, marks[1].from) : "";
              const [, width = ""] = /\|(\d+)$/.exec(alt) ?? [];
              out.push(Decoration.replace({ widget: new ImageWidget(state.doc.sliceString(url.from, url.to), alt, width) }).range(n.from, n.to));
              return false;
            }
            if (marks.length >= 2) {
              const href = url ? state.doc.sliceString(url.from, url.to) : "";
              out.push(linkMark(state, href).range(marks[0].to, marks[1].from));
              if (!active) {
                out.push(hide.range(marks[0].from, marks[0].to));
                out.push(hide.range(marks[1].from, n.to));
              } else for (const m of marks) out.push(faint.range(m.from, m.to));
            }
            return undefined;
          }
          case "Blockquote": {
            for (let p = n.from; p <= n.to; ) {
              const l = state.doc.lineAt(p);
              lineClass(l.from, "HyperMD-quote");
              p = l.to + 1;
            }
            return undefined;
          }
          case "QuoteMark": {
            const l = state.doc.lineAt(n.from);
            const end = state.doc.sliceString(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
            out.push((touches(state, l.from, l.to) ? faint : hide).range(n.from, end));
            return undefined;
          }
          case "ListMark": {
            const item = n.node.parent;
            const bullet = item?.parent?.name === "BulletList";
            const task = item?.getChild("Task");
            const end = n.to + (state.doc.sliceString(n.to, n.to + 1) === " " ? 1 : 0);
            if (bullet && !task && !touches(state, n.from, end)) out.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
            else if (bullet && task && !touches(state, n.from, task.from + 3)) out.push(hide.range(n.from, end));
            else out.push(Decoration.mark({ class: "cm-formatting-list" }).range(n.from, n.to));
            return undefined;
          }
          case "TaskMarker": {
            const checked = /x/i.test(state.doc.sliceString(n.from, n.to));
            if (checked) lineClass(n.from, "task-done");
            const item = n.node.parent!.parent!;
            const mark = item.getChild("ListMark");
            if (!touches(state, mark ? mark.from : n.from, n.to)) out.push(Decoration.replace({ widget: new CheckboxWidget(checked) }).range(n.from, n.to));
            return undefined;
          }
          case "HorizontalRule": {
            const l = state.doc.lineAt(n.from);
            if (!touches(state, l.from, l.to)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
            else out.push(faint.range(n.from, n.to));
            return undefined;
          }
          case "URL":
            // A bare autolink: style it, keep it.
            if (n.node.parent?.name !== "Link" && n.node.parent?.name !== "Image") out.push(Decoration.mark({ class: "cm-lp-link" }).range(n.from, n.to));
            return undefined;
        }
        return undefined;
      },
    });

    // Obsidian extras the Markdown parser does not know: ==mark==, [[links]], ![[images]], #tags, %%comments%%
    const inCode = (a: number, b: number) => code.some(([c, d]) => a < d && b > c);
    for (let p = from; p <= to; ) {
      const line = state.doc.lineAt(p);
      p = line.to + 1;
      if (fm && line.from <= fm.to) continue;
      const t = line.text;
      const at = line.from;
      const rules: [RegExp, (m: RegExpExecArray, a: number, b: number) => void][] = [
        [
          /%%.*?%%/g,
          (m, a, b) => out.push(Decoration.mark({ class: "cm-comment" }).range(a, b)),
        ],
        [
          /==(?=\S)(.+?\S)==/g,
          (m, a, b) => {
            const active = touches(state, a, b);
            out.push((active ? faint : hide).range(a, a + 2), Decoration.mark({ class: "cm-highlight" }).range(a + 2, b - 2), (active ? faint : hide).range(b - 2, b));
          },
        ],
        [
          /(!?)\[\[([^\]\n|]*)(?:\|([^\]\n]*))?\]\]/g,
          (m, a, b) => {
            const active = touches(state, a, b);
            const [, bang, target, alias] = m;
            if (bang && IMAGE.test(target) && !active) {
              out.push(Decoration.replace({ widget: new ImageWidget(target.trim(), target, alias !== undefined && /^\d+$/.test(alias) ? alias : "") }).range(a, b));
              return;
            }
            // [[#Heading]] reads "Heading", as in Obsidian: the # is markup.
            const textFrom = alias !== undefined ? b - 2 - alias.length : a + 2 + bang.length + (/^#[^#]/.test(target) ? 1 : 0);
            const textTo = b - 2;
            out.push(linkMark(state, target.trim(), true).range(textFrom, textTo));
            out.push((active ? faint : hide).range(a, textFrom), (active ? faint : hide).range(textTo, b));
          },
        ],
        [
          /(^|\s)(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu,
          (m, a, b) => out.push(Decoration.mark({ class: "cm-tag" }).range(a + m[1].length, b)),
        ],
      ];
      for (const [re, add] of rules) {
        re.lastIndex = 0;
        for (let m = re.exec(t); m; m = re.exec(t)) {
          const a = at + m.index;
          const b = a + m[0].length;
          if (b > a && !inCode(a, b)) add(m, a, b);
        }
      }
    }
  }
  return Decoration.set(out, true);
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildInline(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) {
        this.decorations = buildInline(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/**
 * Up / Down from the line next to a drawn block go into it instead of over it (as in Obsidian):
 * a table starts editing its nearest row, a diagram or callout shows its source.
 */
function arrowIntoBlock(down: boolean) {
  return (view: EditorView): boolean => {
    const sel = view.state.selection.main;
    if (!sel.empty) return false;
    const doc = view.state.doc;
    const line = doc.lineAt(sel.head);
    // Within a wrapped line the arrow keys move as usual.
    if (doc.lineAt(view.moveVertically(sel, down).head).number === line.number) return false;
    const n = line.number + (down ? 1 : -1);
    if (n < 1 || n > doc.lines) return false;
    const at = doc.line(n).from;
    let block: { from: number; to: number; widget: WidgetType } | null = null;
    view.state.field(blockField).between(at, at, (from, to, deco) => {
      const widget = (deco.spec as { widget?: WidgetType }).widget;
      if (widget && from <= at && to >= at) block = { from, to, widget };
    });
    if (!block) return false;
    const b = block as { from: number; to: number; widget: WidgetType };
    if (b.widget instanceof TableWidget) {
      const dom = [...view.contentDOM.querySelectorAll(".cm-lp-table")].find((d) => view.posAtDOM(d) === b.from);
      const st = dom && tableState(dom);
      const rows = dom?.querySelector("table")?.rows.length ?? 0;
      if (st && rows) {
        st.editAt(down ? 0 : rows - 1, 0, 0);
        return true;
      }
    }
    view.dispatch({ selection: { anchor: down ? b.from : b.to }, scrollIntoView: true });
    return true;
  };
}

/** The Live Preview extension (leave it out for source mode). */
export function livePreview(): Extension {
  return [
    blockField,
    inlinePlugin,
    Prec.high(keymap.of([
      { key: "ArrowDown", run: arrowIntoBlock(true) },
      { key: "ArrowUp", run: arrowIntoBlock(false) },
    ])),
    EditorView.contentAttributes.of({ class: "is-live-preview" }),
    followOnClick,
    centerLines,
  ];
}
