// --diff: the page shows what changed between two versions of a note, read-only.
//   Rendered: the note as it reads, changed words marked, unchanged parts folded.
//   Source:   the Markdown text, line by line.
// Each in one column (old and new merged) or side by side (old left, new right). The
// navigation bar on the left shows the whole note: where the changes are, on the old side and
// on the new, and the part on screen; click or drag it to move.
import { mergeMarkdown, sourceRows, splitRows, splitSourceRows, type SourceRow } from "./diff";
import { make, setHtml } from "./dom";
import type { HdlReply } from "./globals";

export interface DiffDoc {
  old: { name: string; text: string };
  new: { name: string; text: string };
}

export interface DiffDeps {
  renderHdl: (source: string) => Promise<HdlReply>;
  isDark: () => boolean;
  icon: { up: string; down: string };
}

type Mode = "rendered" | "source";
type Kind = "add" | "del" | "mod";

const CONTEXT_BLOCKS = 1; // unchanged blocks shown around a change
const CONTEXT_LINES = 3; // unchanged lines shown around a change (source)

const $ = (id: string) => document.getElementById(id)!;

let doc: DiffDoc;
let deps: DiffDeps;
let mode: Mode = localStorage.getItem("diff-mode") === "source" ? "source" : "rendered";
let split = localStorage.getItem("diff-split") !== "0";
/** Unchanged parts folded away (off: the whole note shows, as WinMerge does). */
let folding = localStorage.getItem("diff-fold") === "1";
const views = new Map<string, HTMLElement>(); // built views, by mode and layout
let changes: HTMLElement[] = [];
let current = -1;
let countEl: HTMLElement;
let nav: HTMLElement;
let navMarks: HTMLElement;
let navView: HTMLElement;

export function showDiff(d: DiffDoc, dependencies: DiffDeps) {
  doc = d;
  deps = dependencies;
  document.body.classList.add("diff-mode");
  const title = d.old.name === d.new.name ? d.new.name : `${d.old.name} → ${d.new.name}`;
  document.title = `Diff: ${d.new.name}`;
  $("tab-title").textContent = `Diff: ${d.new.name}`;
  $("crumb-folder").textContent = "";
  $("crumb-sep").hidden = true;
  $("crumb-title").textContent = title;
  $("inline-title").hidden = true;

  // Header: change count, previous / next, view and layout switches.
  const bar = make("div", "diff-actions");
  countEl = make("span", "diff-count");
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
    ["Rendered", "Show the note as it reads (Ctrl+E)", () => show("rendered", split)],
    ["Source", "Show the Markdown text (Ctrl+E)", () => show("source", split)],
  ]);
  const layouts = group([
    ["Side by side", "Old on the left, new on the right (Ctrl+Shift+E)", () => show(mode, true)],
    ["Inline", "Old and new in one column (Ctrl+Shift+E)", () => show(mode, false)],
  ]);
  const foldBtn = btn("Only changes", "Fold the unchanged parts away, or show the whole note", () => {
    folding = !folding;
    localStorage.setItem("diff-fold", folding ? "1" : "0");
    for (const v of views.values()) v.remove();
    views.clear(); // built again, folded or not
    show(mode, split);
  });
  foldBtn.classList.add("diff-toggle");
  bar.append(countEl, btn(deps.icon.up, "Previous change (Alt+↑)", () => go(-1), true), btn(deps.icon.down, "Next change (Alt+↓)", () => go(1), true), foldBtn, modes.seg, layouts.seg);
  document.querySelector(".view-actions")!.prepend(bar);

  // The navigation bar: two lanes (old, new) and the part on screen.
  nav = make("div", "diff-nav");
  nav.title = "Changes in the whole note: click or drag to move";
  navMarks = make("div", "diff-nav-marks");
  navView = make("div", "diff-nav-view");
  nav.append(navMarks, navView, resizeHandle());
  setNavWidth(Number(localStorage.getItem("diff-nav-width")) || NAV_WIDTH);
  const scroller = $("view-content");
  scroller.parentElement!.appendChild(nav);
  const jump = (e: PointerEvent) => {
    const r = navMarks.getBoundingClientRect();
    const at = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
    scroller.scrollTop = at * scroller.scrollHeight - scroller.clientHeight / 2;
  };
  nav.addEventListener("pointerdown", (e) => {
    nav.setPointerCapture(e.pointerId);
    jump(e);
    const move = (ev: PointerEvent) => jump(ev);
    const up = () => {
      nav.removeEventListener("pointermove", move);
      nav.removeEventListener("pointerup", up);
    };
    nav.addEventListener("pointermove", move);
    nav.addEventListener("pointerup", up);
  });
  new ResizeObserver(() => placeNav()).observe($("sizer"));
  new ResizeObserver(() => placeNav()).observe(scroller);
  scroller.addEventListener("scroll", () => placeView());

  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      go(e.key === "ArrowDown" ? 1 : -1);
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "e" || e.code === "KeyE")) {
      e.preventDefault();
      if (e.shiftKey) show(mode, !split);
      else show(mode === "rendered" ? "source" : "rendered", split);
    }
  });

  const show = (m: Mode, s: boolean) => {
    mode = m;
    split = s;
    localStorage.setItem("diff-mode", m);
    localStorage.setItem("diff-split", s ? "1" : "0");
    modes.buttons.forEach((b, i) => b.classList.toggle("is-active", i === (m === "rendered" ? 0 : 1)));
    layouts.buttons.forEach((b, i) => b.classList.toggle("is-active", i === (s ? 0 : 1)));
    document.body.classList.toggle("diff-split-mode", s);
    foldBtn.classList.toggle("is-active", folding);
    const key = `${m}-${s ? "split" : "inline"}`;
    for (const [k, v] of views) v.hidden = k !== key;
    let el = views.get(key);
    if (!el) {
      el = make("div", m === "rendered" ? "diff-view" : "diff-source");
      views.set(key, el);
      $("sizer").appendChild(el);
      if (m === "rendered" && s) buildRenderedSplit(el);
      else if (m === "rendered") buildRendered(el);
      else if (s) buildSourceSplit(el);
      else buildSource(el);
    }
    collect(el);
  };
  show(mode, split);
}

// ------------------------------------------------------------------ rendering Markdown

/** Renders Markdown into `el` as the reading view does (diagrams included). */
function renderInto(el: HTMLElement, markdown: string) {
  const r = window.mdRender.render(markdown);
  setHtml(el, r.html);
  window.mdRender.callouts(el);
  for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  for (const box of el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) box.disabled = true;
  if (r.sources.length) void window.mdRender.fillDiagrams(el, r.sources, { dark: deps.isDark(), renderHdl: deps.renderHdl, previous: [] });
}

function buildRendered(el: HTMLElement) {
  el.classList.add("markdown-rendered", "markdown-preview-view");
  renderInto(el, mergeMarkdown(doc.old.text, doc.new.text));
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
  foldUnchanged(el, blocks, (b) => b.classList.contains("diff-change"), "block");
}

function buildRenderedSplit(el: HTMLElement) {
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
        renderInto(cell, side);
      }
      row.appendChild(cell);
    }
    rows.push(row);
    el.appendChild(row);
  }
  foldUnchanged(el, rows, (r) => r.classList.contains("diff-change"), "block");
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

/** Folds runs of unchanged items (more than a little context around the changes) behind a bar
 *  that shows them again when clicked. */
function foldUnchanged(el: HTMLElement, items: HTMLElement[], changed: (x: HTMLElement) => boolean, unit: "block" | "line") {
  if (!items.some(changed)) {
    el.prepend(make("div", "diff-none", "No changes in the text."));
    return;
  }
  if (!folding) return;
  const context = unit === "block" ? CONTEXT_BLOCKS : CONTEXT_LINES;
  let run: HTMLElement[] = [];
  let first = true;
  const end = (last: boolean) => {
    const hide = run.slice(first ? 0 : context, run.length - (last ? 0 : context));
    if (hide.length > 1) fold(hide, `${hide.length} unchanged ${unit}s`, unit === "line");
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

function fold(hide: HTMLElement[], label: string, tableRow: boolean) {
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
    placeNav();
  });
}

// ------------------------------------------------------------------ source

function buildSource(el: HTMLElement) {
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
  foldUnchanged(el, rows, (r) => r.className !== "", "line");
}

function buildSourceSplit(el: HTMLElement) {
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
  foldUnchanged(el, rows, (r) => r.className !== "", "line");
}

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

// ------------------------------------------------------------------ moving between changes

function collect(view: HTMLElement) {
  changes = [...view.querySelectorAll<HTMLElement>(".diff-change")];
  current = -1;
  showCount();
  placeNav();
}

function showCount() {
  const n = changes.length;
  countEl.textContent = !n ? "No changes" : current < 0 ? `${n} ${n === 1 ? "change" : "changes"}` : `${current + 1} of ${n}`;
}

function go(step: number) {
  if (!changes.length) return;
  current = current < 0 ? (step > 0 ? 0 : changes.length - 1) : (current + step + changes.length) % changes.length;
  const el = changes[current];
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("diff-flash");
  void el.offsetWidth; // restart the animation
  el.classList.add("diff-flash");
  showCount();
}

/** The navigation bar: a mark per change, in the old lane (deleted, changed) and the new lane
 *  (added, changed), where it is in the whole note. */
function placeNav() {
  const scroller = $("view-content");
  nav.style.top = `${scroller.offsetTop}px`;
  nav.style.height = `${scroller.clientHeight}px`;
  navMarks.replaceChildren();
  const total = scroller.scrollHeight || 1;
  const top = scroller.getBoundingClientRect().top - scroller.scrollTop;
  for (const el of changes) {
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
      navMarks.appendChild(m);
    }
  }
  placeView();
}

// ------------------------------------------------------------------ navigation bar width

const NAV_WIDTH = 22;

function setNavWidth(w: number) {
  const width = Math.round(Math.min(160, Math.max(12, w)));
  document.body.style.setProperty("--diff-nav-w", `${width}px`);
  return width;
}

/** The bar's left edge: drag to widen or narrow it, double-click for the default width. */
function resizeHandle(): HTMLElement {
  const h = make("div", "diff-nav-resize");
  h.title = "Drag to resize. Double-click: default width";
  h.addEventListener("pointerdown", (e) => {
    e.stopPropagation(); // not a click on the bar (that moves the page)
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const right = nav.getBoundingClientRect().right;
    const move = (ev: PointerEvent) => localStorage.setItem("diff-nav-width", String(setNavWidth(right - ev.clientX)));
    const up = () => {
      h.removeEventListener("pointermove", move);
      h.removeEventListener("pointerup", up);
      placeNav();
    };
    h.addEventListener("pointermove", move);
    h.addEventListener("pointerup", up);
  });
  h.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    localStorage.removeItem("diff-nav-width");
    setNavWidth(NAV_WIDTH);
    placeNav();
  });
  return h;
}

function placeView() {
  const s = $("view-content");
  const total = s.scrollHeight || 1;
  navView.style.top = `${(s.scrollTop / total) * 100}%`;
  navView.style.height = `${Math.min(100, (s.clientHeight / total) * 100)}%`;
}
