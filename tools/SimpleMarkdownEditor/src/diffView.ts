// A diff tab: what changed between two versions of a note, read-only.
//   Rendered: the note as it reads, changed words marked.
//   Source:   the Markdown text, line by line.
// Each in one column (old and new merged) or side by side (old left, new right). The whole note
// shows, unchanged parts too (Only changes folds those away). The navigation bar on the right
// shows the whole note: where the changes are, on the old side and on the new, and the part on
// screen; click or drag it to move, drag its edge to resize it.
// Several diff tabs can be open; only the active one is in the page (activate / deactivate).
import { mergeMarkdown, sourceRows, splitRows, splitSourceRows, type SourceRow } from "./diff";
import { make, setHtml } from "./dom";
import type { HdlReply } from "./globals";

export interface DiffDoc {
  /** `path`: the file it was read from (--diff), so Refresh can read it again. */
  old: { name: string; text: string; path?: string };
  new: { name: string; text: string; path?: string };
  /** The server's number for the folder whose images the notes show (the newer file's). */
  dir?: number | null;
}

export interface DiffDeps {
  renderHdl: (source: string) => Promise<HdlReply>;
  isDark: () => boolean;
  icon: { up: string; down: string; swap: string; reload: string };
  /** Refresh: compare the versions as they are now (files read again, or the compared tabs). */
  refresh: (tab: DiffTab) => void;
  /** The title changed (Swap sides): the page shows it in the tab and the header. */
  retitle: () => void;
}

type Mode = "rendered" | "source";
type Kind = "add" | "del" | "mod";

const CONTEXT_BLOCKS = 1; // unchanged blocks shown around a change (Only changes)
const CONTEXT_LINES = 3; // unchanged lines shown around a change (Only changes, source)
const NAV_WIDTH = 22;

const $ = (id: string) => document.getElementById(id)!;

export class DiffTab {
  /** The two versions as given; shown the other way round after Swap sides. */
  private base: DiffDoc;
  private swapped = false;
  private mode: Mode = localStorage.getItem("diff-mode") === "source" ? "source" : "rendered";
  private split = localStorage.getItem("diff-split") !== "0";
  /** Unchanged parts folded away (off: the whole note shows, as WinMerge does). */
  private folding = localStorage.getItem("diff-fold") === "1";
  private readonly views = new Map<string, HTMLElement>(); // built views, by mode and layout
  private changes: HTMLElement[] = [];
  private current = -1;
  private active = false;
  private observers: ResizeObserver[] = [];
  private readonly onScroll = () => this.placeView();

  private readonly root = make("div", "diff-root");
  private readonly bar = make("div", "diff-actions");
  private readonly countEl = make("span", "diff-count");
  private readonly nav = make("div", "diff-nav");
  private readonly navMarks = make("div", "diff-nav-marks");
  private readonly navView = make("div", "diff-nav-view");
  private readonly modeButtons: HTMLElement[];
  private readonly layoutButtons: HTMLElement[];
  private readonly foldBtn: HTMLElement;

  constructor(
    doc: DiffDoc,
    private readonly deps: DiffDeps,
  ) {
    this.base = doc;
    // Header: change count, previous / next, swap, fold, view and layout switches.
    const btn = (label: string, title: string, run: () => void, html = false) => {
      const b = make("button", "clickable-icon view-action diff-btn");
      if (html) setHtml(b, label);
      else b.textContent = label;
      b.title = title;
      b.setAttribute("aria-label", title);
      b.addEventListener("click", run);
      return b;
    };
    const group = (items: [string, string, () => void][]) => {
      const seg = make("div", "diff-seg");
      const buttons = items.map(([label, title, run]) => btn(label, title, run));
      seg.append(...buttons);
      return { seg, buttons };
    };
    const modes = group([
      ["Rendered", "Show the note as it reads (Ctrl+E)", () => this.show("rendered", this.split)],
      ["Source", "Show the Markdown text (Ctrl+E)", () => this.show("source", this.split)],
    ]);
    const layouts = group([
      ["Side by side", "Old on the left, new on the right (Ctrl+Shift+E)", () => this.show(this.mode, true)],
      ["Inline", "Old and new in one column (Ctrl+Shift+E)", () => this.show(this.mode, false)],
    ]);
    this.modeButtons = modes.buttons;
    this.layoutButtons = layouts.buttons;
    this.foldBtn = btn("Only changes", "Fold the unchanged parts away, or show the whole note", () => {
      this.folding = !this.folding;
      localStorage.setItem("diff-fold", this.folding ? "1" : "0");
      this.rebuild();
    });
    this.foldBtn.classList.add("diff-toggle");
    const swap = btn(deps.icon.swap, "Swap sides: old on the right, new on the left", () => {
      this.swapped = !this.swapped;
      this.rebuild();
      deps.retitle();
    }, true);
    const refresh = btn(deps.icon.reload, "Refresh: compare the files as they are now", () => deps.refresh(this), true);
    this.bar.append(
      refresh,
      this.countEl,
      btn(deps.icon.up, "Previous change (Alt+↑)", () => this.go(-1), true),
      btn(deps.icon.down, "Next change (Alt+↓)", () => this.go(1), true),
      swap,
      this.foldBtn,
      modes.seg,
      layouts.seg,
    );

    // The navigation bar: two lanes (old, new) and the part on screen.
    this.nav.title = "Changes in the whole note: click or drag to move";
    this.nav.append(this.navMarks, this.navView, this.resizeHandle());
    setNavWidth(Number(localStorage.getItem("diff-nav-width")) || NAV_WIDTH);
    const jump = (e: PointerEvent) => {
      const scroller = $("view-content");
      const r = this.navMarks.getBoundingClientRect();
      const at = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
      scroller.scrollTop = at * scroller.scrollHeight - scroller.clientHeight / 2;
    };
    this.nav.addEventListener("pointerdown", (e) => {
      this.nav.setPointerCapture(e.pointerId);
      jump(e);
      const move = (ev: PointerEvent) => jump(ev);
      const up = () => {
        this.nav.removeEventListener("pointermove", move);
        this.nav.removeEventListener("pointerup", up);
      };
      this.nav.addEventListener("pointermove", move);
      this.nav.addEventListener("pointerup", up);
    });
  }

  /** The versions shown: old on the left (or first), new on the right. */
  get doc(): DiffDoc {
    const b = this.base;
    return this.swapped ? { old: b.new, new: b.old, dir: b.dir } : b;
  }

  /** "a.md → b.md", or the one name when both versions have it. */
  get title(): string {
    const d = this.doc;
    return d.old.name === d.new.name ? d.new.name : `${d.old.name} → ${d.new.name}`;
  }

  /** The versions as given (before Swap sides): Refresh reads them again. */
  get source(): DiffDoc {
    return this.base;
  }

  /** New texts to compare (a tab compared with another, after edits): built again if changed.
   *  Returns false when nothing changed. */
  setDoc(doc: DiffDoc): boolean {
    const b = this.base;
    if (b.old.text === doc.old.text && b.new.text === doc.new.text && b.old.name === doc.old.name && b.new.name === doc.new.name) return false;
    this.base = doc;
    this.rebuild();
    return true;
  }

  /** Into the page: the views, the header buttons and the navigation bar. */
  activate() {
    this.active = true;
    document.body.classList.add("diff-mode");
    $("sizer").appendChild(this.root);
    document.querySelector(".view-actions")!.prepend(this.bar);
    const scroller = $("view-content");
    scroller.parentElement!.appendChild(this.nav);
    for (const el of [$("sizer"), scroller]) {
      const o = new ResizeObserver(() => {
        this.placeNav();
        const w = $("sizer").clientWidth;
        if (w !== this.levelWidth) {
          this.levelWidth = w;
          this.levelTables();
        }
      });
      o.observe(el);
      this.observers.push(o);
    }
    scroller.addEventListener("scroll", this.onScroll);
    this.show(this.mode, this.split);
  }

  /** Out of the page (another tab is shown); everything built is kept for coming back. */
  deactivate() {
    this.active = false;
    this.root.remove();
    this.bar.remove();
    this.nav.remove();
    for (const o of this.observers) o.disconnect();
    this.observers = [];
    $("view-content").removeEventListener("scroll", this.onScroll);
    document.body.classList.remove("diff-mode", "diff-split-mode");
  }

  /** Keys for the active diff: Alt+↑/↓ (changes), Ctrl+E (view), Ctrl+Shift+E (layout). */
  onKey(e: KeyboardEvent): boolean {
    if (e.altKey && !e.ctrlKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      this.go(e.key === "ArrowDown" ? 1 : -1);
      return true;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === "e" || e.code === "KeyE")) {
      if (e.shiftKey) this.show(this.mode, !this.split);
      else this.show(this.mode === "rendered" ? "source" : "rendered", this.split);
      return true;
    }
    return false;
  }

  private rebuild() {
    for (const v of this.views.values()) v.remove();
    this.views.clear();
    this.levelRows = [];
    if (this.active) this.show(this.mode, this.split);
  }

  private show(m: Mode, s: boolean) {
    this.mode = m;
    this.split = s;
    localStorage.setItem("diff-mode", m);
    localStorage.setItem("diff-split", s ? "1" : "0");
    this.modeButtons.forEach((b, i) => b.classList.toggle("is-active", i === (m === "rendered" ? 0 : 1)));
    this.layoutButtons.forEach((b, i) => b.classList.toggle("is-active", i === (s ? 0 : 1)));
    this.foldBtn.classList.toggle("is-active", this.folding);
    document.body.classList.toggle("diff-split-mode", s);
    window.mdRender.setDocBase(`/doc/${this.doc.dir ?? "-"}/`);
    const key = `${m}-${s ? "split" : "inline"}`;
    for (const [k, v] of this.views) v.hidden = k !== key;
    let el = this.views.get(key);
    if (!el) {
      el = make("div", m === "rendered" ? "diff-view" : "diff-source");
      this.views.set(key, el);
      this.root.appendChild(el);
      if (m === "rendered" && s) this.buildRenderedSplit(el);
      else if (m === "rendered") this.buildRendered(el);
      else if (s) this.buildSourceSplit(el);
      else this.buildSource(el);
    }
    this.levelTables();
    this.collect(el);
  }

  // ---------------------------------------------------------------- rendering Markdown

  /** Renders Markdown into `el` as the reading view does (diagrams included). */
  private renderInto(el: HTMLElement, markdown: string) {
    const r = window.mdRender.render(markdown);
    setHtml(el, r.html);
    window.mdRender.callouts(el);
    for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      a.target = "_blank";
      a.rel = "noopener noreferrer";
    }
    for (const box of el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) box.disabled = true;
    if (r.sources.length) void window.mdRender.fillDiagrams(el, r.sources, { dark: this.deps.isDark(), renderHdl: this.deps.renderHdl, previous: [] });
  }

  private buildRendered(el: HTMLElement) {
    const doc = this.doc;
    el.classList.add("markdown-rendered", "markdown-preview-view");
    this.renderInto(el, mergeMarkdown(doc.old.text, doc.new.text));
    // Mark what changed: whole blocks, and list items and table rows that are all new or all gone.
    const blocks = [...el.children] as HTMLElement[];
    for (const b of blocks) {
      const k = changeOf(b);
      if (k) b.classList.add("diff-block", "diff-change", `diff-${k}`);
    }
    for (const part of el.querySelectorAll<HTMLElement>("li, tr")) {
      const k = changeOf(part);
      if (k === "add" || k === "del") part.classList.add(`diff-part-${k}`);
    }
    for (const pair of el.querySelectorAll(".diff-pair")) {
      pair.querySelector(".diff-old")?.prepend(make("div", "diff-label", "Before"));
      pair.querySelector(".diff-new")?.prepend(make("div", "diff-label", "After"));
    }
    this.foldUnchanged(el, blocks, (b) => b.classList.contains("diff-change"), "block");
  }

  private buildRenderedSplit(el: HTMLElement) {
    const doc = this.doc;
    el.classList.add("diff-split");
    const head = make("div", "diff-row diff-head");
    head.append(make("div", "diff-cell", doc.old.name), make("div", "diff-cell", doc.new.name));
    el.appendChild(head);
    const rows: HTMLElement[] = [];
    for (const r of splitRows(doc.old.text, doc.new.text)) {
      const row = make("div", "diff-row");
      const kind: Kind | null = r.op === 1 ? "del" : r.op === 2 ? "add" : r.op === 3 ? "mod" : null;
      if (kind) row.classList.add("diff-change", `diff-${kind}`);
      for (const side of [r.left, r.right]) {
        const cell = make("div", "diff-cell");
        if (side === undefined) cell.classList.add("diff-empty");
        else {
          cell.classList.add("markdown-rendered", "markdown-preview-view");
          this.renderInto(cell, side);
        }
        row.appendChild(cell);
      }
      rows.push(row);
      el.appendChild(row);
      if (r.tableRows) this.pairTables(row, r.tableRows);
    }
    this.foldUnchanged(el, rows, (r) => r.classList.contains("diff-change"), "block");
  }

  /** A changed table, old and new side by side: an empty row stands in for a row that is on one
   *  side only, and each row is made as tall as its counterpart, so the rows stay level. */
  private pairTables(row: HTMLElement, pairs: [number | null, number | null][]) {
    const tables = [...row.children].map((c) => c.querySelector("table"));
    const [left, right] = tables;
    if (!left || !right) return;
    const sides = [left, right].map((t) => [...t.rows]);
    const lined: HTMLTableRowElement[][] = [[], []];
    for (const pair of pairs) {
      for (const s of [0, 1]) {
        const n = pair[s];
        let tr = n === null ? undefined : sides[s][n];
        if (!tr) {
          // Placed after the row before it on this side (or first in the body).
          const t = tables[s]!;
          tr = document.createElement("tr");
          tr.className = "diff-spacer";
          const td = document.createElement("td");
          td.colSpan = Math.max(1, sides[s][0]?.cells.length ?? 1);
          tr.appendChild(td);
          const prev = lined[s][lined[s].length - 1];
          if (prev && prev.parentElement?.tagName !== "THEAD") prev.after(tr);
          else (t.tBodies[0] ?? t.createTBody()).prepend(tr);
        }
        lined[s].push(tr);
      }
    }
    this.levelRows.push(lined);
  }

  /** Paired table rows made the same height (again when the page width changes). */
  private levelRows: HTMLTableRowElement[][][] = [];
  private levelWidth = -1;
  private levelTables() {
    for (const [l, r] of this.levelRows) for (const tr of [...l, ...r]) tr.style.removeProperty("height");
    const heights = this.levelRows.map(([l, r]) => l.map((tr, i) => Math.max(tr.getBoundingClientRect().height, r[i].getBoundingClientRect().height)));
    this.levelRows.forEach(([l, r], k) =>
      l.forEach((tr, i) => {
        const h = heights[k][i];
        if (!h) return;
        tr.style.height = `${h}px`;
        r[i].style.height = `${h}px`;
      }),
    );
  }

  /** Folds runs of unchanged items (more than a little context around the changes) behind a bar
   *  that shows them again when clicked. Only with Only changes on. */
  private foldUnchanged(el: HTMLElement, items: HTMLElement[], changed: (x: HTMLElement) => boolean, unit: "block" | "line") {
    if (!items.some(changed)) {
      el.prepend(make("div", "diff-none", "No changes in the text."));
      return;
    }
    if (!this.folding) return;
    const context = unit === "block" ? CONTEXT_BLOCKS : CONTEXT_LINES;
    let run: HTMLElement[] = [];
    let first = true;
    const end = (last: boolean) => {
      const hide = run.slice(first ? 0 : context, run.length - (last ? 0 : context));
      if (hide.length > 1) this.fold(hide, `${hide.length} unchanged ${unit}s`, unit === "line");
      run = [];
    };
    for (const x of items) {
      if (changed(x)) {
        end(false);
        first = false;
      } else run.push(x);
    }
    end(true);
  }

  private fold(hide: HTMLElement[], label: string, tableRow: boolean) {
    let bar: HTMLElement;
    if (tableRow) {
      bar = make("tr", "diff-fold-row");
      const td = make("td", "", label);
      td.colSpan = 4; // both line tables have four columns
      bar.appendChild(td);
    } else bar = make("button", "diff-fold", label);
    bar.title = "Show";
    for (const h of hide) h.hidden = true;
    hide[0].before(bar);
    bar.addEventListener("click", () => {
      for (const h of hide) h.hidden = false;
      bar.remove();
      this.placeNav();
    });
  }

  // ---------------------------------------------------------------- source

  private buildSource(el: HTMLElement) {
    const doc = this.doc;
    const table = make("table", "diff-lines");
    const body = document.createElement("tbody");
    table.appendChild(body);
    const rows = sourceRows(doc.old.text, doc.new.text).map((r, i, all) => {
      const tr = document.createElement("tr");
      if (r.op) tr.className = r.op === 1 ? "diff-line-del" : "diff-line-add";
      if (r.op && !all[i - 1]?.op) tr.classList.add("diff-change", hunkKind(all, i));
      tr.append(num(r.oldNo), num(r.newNo), make("td", "diff-sign", r.op === 1 ? "−" : r.op === 2 ? "+" : ""), code(r));
      body.appendChild(tr);
      return tr;
    });
    el.appendChild(table);
    this.foldUnchanged(el, rows, (r) => r.className !== "", "line");
  }

  private buildSourceSplit(el: HTMLElement) {
    const doc = this.doc;
    const table = make("table", "diff-lines diff-lines-split");
    const cols = document.createElement("colgroup");
    for (const c of ["diff-no", "", "diff-no", ""]) cols.appendChild(make("col", c));
    table.appendChild(cols);
    const body = document.createElement("tbody");
    table.appendChild(body);
    const pairs = splitSourceRows(doc.old.text, doc.new.text);
    const rows = pairs.map(([l, r], i) => {
      const tr = document.createElement("tr");
      const changed = !l || !r || l.op !== 0;
      const before = pairs[i - 1];
      if (changed) {
        tr.className = "diff-line";
        const startsHunk = !before || (before[0] && before[1] && before[0].op === 0);
        if (startsHunk) tr.classList.add("diff-change", !l ? "diff-add" : !r ? "diff-del" : "diff-mod");
      }
      for (const side of [l, r]) {
        if (!side) {
          tr.append(make("td", "diff-no diff-empty"), make("td", "diff-code diff-empty"));
          continue;
        }
        const c = code(side);
        if (side.op === 1) c.classList.add("diff-old-line");
        if (side.op === 2) c.classList.add("diff-new-line");
        tr.append(num(side === l ? side.oldNo : side.newNo), c);
      }
      body.appendChild(tr);
      return tr;
    });
    el.appendChild(table);
    this.foldUnchanged(el, rows, (r) => r.className !== "", "line");
  }

  // ---------------------------------------------------------------- moving between changes

  private collect(view: HTMLElement) {
    this.changes = [...view.querySelectorAll<HTMLElement>(".diff-change")];
    this.current = -1;
    this.showCount();
    this.placeNav();
  }

  private showCount() {
    const n = this.changes.length;
    this.countEl.textContent = !n ? "No changes" : this.current < 0 ? `${n} ${n === 1 ? "change" : "changes"}` : `${this.current + 1} of ${n}`;
  }

  private go(step: number) {
    const n = this.changes.length;
    if (!n) return;
    this.current = this.current < 0 ? (step > 0 ? 0 : n - 1) : (this.current + step + n) % n;
    const el = this.changes[this.current];
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("diff-flash");
    void el.offsetWidth; // restart the animation
    el.classList.add("diff-flash");
    this.showCount();
  }

  // ---------------------------------------------------------------- navigation bar

  /** A mark per change, in the old lane (deleted, changed) and the new lane (added, changed),
   *  where it is in the whole note. */
  private placeNav() {
    if (!this.active) return;
    const scroller = $("view-content");
    this.nav.style.top = `${scroller.offsetTop}px`;
    this.nav.style.height = `${scroller.clientHeight}px`;
    this.navMarks.replaceChildren();
    const total = scroller.scrollHeight || 1;
    const top = scroller.getBoundingClientRect().top - scroller.scrollTop;
    for (const el of this.changes) {
      const r = el.getBoundingClientRect();
      if (!r.height) continue;
      const kind = /\bdiff-(add|del|mod)\b/.exec(el.className)?.[1] ?? "mod";
      const at = `${((r.top - top) / total) * 100}%`;
      // The whole change: down to the next row that is not part of it (source lines).
      let height = r.height;
      for (let n = el.nextElementSibling; n && !n.classList.contains("diff-change") && /\bdiff-line/.test(n.className); n = n.nextElementSibling) height += n.getBoundingClientRect().height;
      const h = `${Math.max(0.4, (height / total) * 100)}%`;
      for (const lane of kind === "mod" ? ["old", "new"] : [kind === "del" ? "old" : "new"]) {
        const m = make("div", `diff-nav-mark is-${kind} lane-${lane}`);
        m.style.top = at;
        m.style.height = h;
        this.navMarks.appendChild(m);
      }
      if (kind === "mod" && el.closest(".diff-view")) this.markParts(el, top, total);
    }
    this.placeView();
  }

  /** In a changed block of the rendered view, the parts that really differ (the changed words,
   *  or the table rows that hold them) in a darker mark over the block's: old words in the old
   *  lane, new words in the new one. */
  private markParts(el: HTMLElement, top: number, total: number) {
    const done = { old: new Set<Element>(), new: new Set<Element>() };
    for (const w of el.querySelectorAll("ins, del")) {
      const lane = w.tagName === "INS" ? "new" : "old";
      const part = w.closest("tr") ?? w; // one mark per table row and lane
      if (done[lane].has(part)) continue;
      done[lane].add(part);
      const r = part.getBoundingClientRect();
      if (!r.height) continue;
      const m = make("div", `diff-nav-mark is-part lane-${lane}`);
      m.style.top = `${((r.top - top) / total) * 100}%`;
      m.style.height = `${Math.max(0.2, (r.height / total) * 100)}%`;
      this.navMarks.appendChild(m);
    }
  }

  private placeView() {
    const s = $("view-content");
    const total = s.scrollHeight || 1;
    this.navView.style.top = `${(s.scrollTop / total) * 100}%`;
    this.navView.style.height = `${Math.min(100, (s.clientHeight / total) * 100)}%`;
  }

  /** The bar's left edge: drag to widen or narrow it, double-click for the default width. */
  private resizeHandle(): HTMLElement {
    const h = make("div", "diff-nav-resize");
    h.title = "Drag to resize. Double-click: default width";
    h.addEventListener("pointerdown", (e) => {
      e.stopPropagation(); // not a click on the bar (that moves the page)
      e.preventDefault();
      h.setPointerCapture(e.pointerId);
      const right = this.nav.getBoundingClientRect().right;
      const move = (ev: PointerEvent) => localStorage.setItem("diff-nav-width", String(setNavWidth(right - ev.clientX)));
      const up = () => {
        h.removeEventListener("pointermove", move);
        h.removeEventListener("pointerup", up);
        this.placeNav();
      };
      h.addEventListener("pointermove", move);
      h.addEventListener("pointerup", up);
    });
    h.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      localStorage.removeItem("diff-nav-width");
      setNavWidth(NAV_WIDTH);
      this.placeNav();
    });
    return h;
  }
}

function setNavWidth(w: number) {
  const width = Math.round(Math.min(160, Math.max(12, w)));
  document.body.style.setProperty("--diff-nav-w", `${width}px`);
  return width;
}

function changeOf(el: HTMLElement): Kind | null {
  if (el.classList.contains("diff-pair")) return "mod";
  if (el.classList.contains("diff-new")) return "add";
  if (el.classList.contains("diff-old")) return "del";
  const size = (sel: string) => [...el.querySelectorAll(sel)].reduce((n, x) => n + chars(x), 0);
  const ins = size("ins, .diff-new");
  const del = size("del, .diff-old");
  if (!ins && !del) return null;
  const all = chars(el);
  if (!del && ins >= all) return "add";
  if (!ins && del >= all) return "del";
  return "mod";
}

const chars = (el: Element) => (el.textContent ?? "").replace(/\s+/g, "").length;

function hunkKind(rows: SourceRow[], start: number): string {
  let del = false;
  let add = false;
  for (let i = start; i < rows.length && rows[i].op; i++) {
    if (rows[i].op === 1) del = true;
    else add = true;
  }
  return del && add ? "diff-mod" : add ? "diff-add" : "diff-del";
}

const num = (n?: number) => make("td", "diff-no", n ? String(n) : "");

function code(r: SourceRow): HTMLElement {
  const td = make("td", "diff-code");
  if (r.parts) {
    for (const [op, t] of r.parts) td.appendChild(op ? make(op === 1 ? "del" : "ins", "", t) : document.createTextNode(t));
  } else td.textContent = r.text;
  return td;
}
