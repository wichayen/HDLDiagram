// --diff: the page shows what changed between two versions of a note, read-only.
//   Rendered: the note as it reads, changed words marked, unchanged parts folded.
//   Source:   the Markdown text, line by line.
import { mergeMarkdown, sourceRows, type SourceRow } from "./diff";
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

const CONTEXT_BLOCKS = 1; // unchanged blocks shown around a change
const CONTEXT_LINES = 3; // unchanged lines shown around a change (source)

const $ = (id: string) => document.getElementById(id)!;

let doc: DiffDoc;
let deps: DiffDeps;
let mode: Mode = "rendered";
let changes: HTMLElement[] = [];
let current = -1;
let countEl: HTMLElement;
let markers: HTMLElement;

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
  $("inline-title").textContent = title;
  $("inline-title").removeAttribute("contenteditable");

  const sizer = $("sizer");
  const rendered = make("div", "markdown-rendered markdown-preview-view diff-view");
  rendered.id = "diff";
  const source = make("div", "diff-source");
  source.id = "diff-source";
  sizer.append(rendered, source);

  // Header: change count, previous / next, view switch.
  const actions = document.querySelector(".view-actions")!;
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
  const seg = make("div", "diff-seg");
  const views: [Mode, HTMLElement][] = [
    ["rendered", btn("Rendered", "Show the note as it reads (Ctrl+E)", () => setMode("rendered"))],
    ["source", btn("Source", "Show the Markdown text (Ctrl+E)", () => setMode("source"))],
  ];
  for (const [, b] of views) seg.appendChild(b);
  bar.append(countEl, btn(deps.icon.up, "Previous change (Alt+↑)", () => go(-1), true), btn(deps.icon.down, "Next change (Alt+↓)", () => go(1), true), seg);
  actions.prepend(bar);
  const showMode = () => {
    for (const [m, b] of views) b.classList.toggle("is-active", m === mode);
  };

  markers = make("div", "diff-markers");
  $("view-content").parentElement!.appendChild(markers);
  new ResizeObserver(() => placeMarkers()).observe(sizer);
  $("view-content").addEventListener("scroll", () => placeMarkers(false));

  document.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      go(e.key === "ArrowDown" ? 1 : -1);
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "e" || e.code === "KeyE")) {
      e.preventDefault();
      setMode(mode === "rendered" ? "source" : "rendered");
    }
  });

  const setMode = (m: Mode) => {
    mode = m;
    showMode();
    rendered.hidden = m !== "rendered";
    source.hidden = m !== "source";
    if (m === "rendered" && !rendered.childElementCount) renderRendered(rendered);
    if (m === "source" && !source.childElementCount) renderSource(source);
    collect();
  };
  setMode("rendered");
}

// ------------------------------------------------------------------ rendered

function renderRendered(el: HTMLElement) {
  const r = window.mdRender.render(mergeMarkdown(doc.old.text, doc.new.text));
  setHtml(el, r.html);
  window.mdRender.callouts(el);
  for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  for (const box of el.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) box.disabled = true;
  void window.mdRender.fillDiagrams(el, r.sources, { dark: deps.isDark(), renderHdl: deps.renderHdl, previous: [] });

  // Mark what changed: whole blocks, and list items and table rows that are all new or all gone.
  const blocks = [...el.children] as HTMLElement[];
  for (const b of blocks) {
    const s = changeOf(b);
    if (s) b.classList.add("diff-block", `diff-${s}`);
  }
  for (const part of el.querySelectorAll<HTMLElement>("li, tr")) {
    const s = changeOf(part);
    if (s === "add" || s === "del") part.classList.add(`diff-part-${s}`);
  }
  for (const pair of el.querySelectorAll(".diff-pair")) {
    pair.querySelector(".diff-old")?.prepend(make("div", "diff-label", "Before"));
    pair.querySelector(".diff-new")?.prepend(make("div", "diff-label", "After"));
  }

  // Fold the unchanged blocks between changes.
  if (!blocks.some((b) => b.classList.contains("diff-block"))) {
    el.prepend(make("div", "diff-none", "No changes in the text."));
    return;
  }
  let run: HTMLElement[] = [];
  const foldRun = (atStart: boolean, atEnd: boolean) => {
    const keepBefore = atStart ? 0 : CONTEXT_BLOCKS;
    const keepAfter = atEnd ? 0 : CONTEXT_BLOCKS;
    const hide = run.slice(keepBefore, run.length - keepAfter);
    if (hide.length > 1) fold(hide, hide.length === 1 ? "1 unchanged block" : `${hide.length} unchanged blocks`);
    run = [];
  };
  let first = true;
  for (const b of blocks) {
    if (b.classList.contains("diff-block")) {
      foldRun(first, false);
      first = false;
    } else run.push(b);
  }
  foldRun(first, true);
}

function changeOf(el: HTMLElement): "add" | "del" | "mod" | null {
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

/** Hides these elements behind a bar that shows them again when clicked. */
function fold(hide: HTMLElement[], label: string) {
  const bar = make("button", "diff-fold", label);
  bar.title = "Show";
  for (const h of hide) h.hidden = true;
  hide[0].before(bar);
  bar.addEventListener("click", () => {
    for (const h of hide) h.hidden = false;
    bar.remove();
    collect();
  });
}

// ------------------------------------------------------------------ source

function renderSource(el: HTMLElement) {
  const rows = sourceRows(doc.old.text, doc.new.text);
  const table = make("table", "diff-lines");
  const body = document.createElement("tbody");
  table.appendChild(body);
  const near = rows.map(() => false);
  rows.forEach((r, i) => {
    if (r.op) for (let j = Math.max(0, i - CONTEXT_LINES); j <= Math.min(rows.length - 1, i + CONTEXT_LINES); j++) near[j] = true;
  });
  const anyChange = rows.some((r) => r.op);
  let hidden: HTMLElement[] = [];
  const flush = () => {
    if (hidden.length > 1) {
      const tr = document.createElement("tr");
      tr.className = "diff-fold-row";
      const td = make("td", "", `${hidden.length} unchanged lines`);
      td.colSpan = 4;
      tr.appendChild(td);
      const rowsHidden = hidden;
      for (const h of rowsHidden) h.hidden = true;
      rowsHidden[0].before(tr);
      tr.addEventListener("click", () => {
        for (const h of rowsHidden) h.hidden = false;
        tr.remove();
        collect();
      });
    }
    hidden = [];
  };
  rows.forEach((r, i) => {
    const tr = lineRow(r);
    body.appendChild(tr);
    if (anyChange && !near[i]) hidden.push(tr);
    else flush();
  });
  flush();
  el.appendChild(table);
  if (!anyChange) el.prepend(make("div", "diff-none", "No changes in the text."));
}

function lineRow(r: SourceRow): HTMLTableRowElement {
  const tr = document.createElement("tr");
  tr.className = r.op === 1 ? "diff-line-del" : r.op === 2 ? "diff-line-add" : "";
  tr.append(make("td", "diff-no", r.oldNo ? String(r.oldNo) : ""), make("td", "diff-no", r.newNo ? String(r.newNo) : ""), make("td", "diff-sign", r.op === 1 ? "−" : r.op === 2 ? "+" : ""));
  const code = make("td", "diff-code");
  if (r.parts) {
    for (const [op, t] of r.parts) code.appendChild(op ? make(op === 1 ? "del" : "ins", "", t) : document.createTextNode(t));
  } else code.textContent = r.text;
  tr.appendChild(code);
  return tr;
}

// ------------------------------------------------------------------ moving between changes

/** The changes shown now, in order: blocks (rendered) or the first line of each change (source). */
function collect() {
  if (mode === "rendered") changes = [...$("diff").children].filter((b): b is HTMLElement => b instanceof HTMLElement && b.classList.contains("diff-block"));
  else {
    const rows = [...$("diff-source").querySelectorAll<HTMLElement>("tr")];
    changes = rows.filter((r, i) => r.className.startsWith("diff-line") && !rows[i - 1]?.className.startsWith("diff-line"));
  }
  current = -1;
  showCount();
  placeMarkers();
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

/** Marks beside the scrollbar where the changes are; click one to go there. */
function placeMarkers(rebuild = true) {
  const scroller = $("view-content");
  markers.style.top = `${scroller.offsetTop}px`;
  markers.style.height = `${scroller.clientHeight}px`;
  if (!rebuild) return;
  markers.replaceChildren();
  const total = scroller.scrollHeight || 1;
  const top = scroller.getBoundingClientRect().top - scroller.scrollTop;
  changes.forEach((el, i) => {
    const r = el.getBoundingClientRect();
    if (!r.height) return;
    const m = make("div", "diff-marker");
    const kind = /diff-(add|del)\b|diff-line-(add|del)/.exec(el.className);
    m.classList.add(kind ? `is-${kind[1] ?? kind[2]}` : "is-mod");
    m.style.top = `${((r.top - top) / total) * 100}%`;
    m.style.height = `${Math.max(3, (r.height / total) * scroller.clientHeight)}px`;
    m.addEventListener("click", () => {
      current = i - 1;
      go(1);
    });
    markers.appendChild(m);
  });
}
