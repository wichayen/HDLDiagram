// HDLDiagram editor front end: code editor with highlighting, live preview, problems list,
// zoom, open/save through the Python server, SVG/PNG export.
// Inside Obsidian the same page runs in an iframe: window.HDL_HOST (set by the plugin before
// this script) answers the /api/* calls instead of the server, and saves into the note.
"use strict";

const HOST = window.HDL_HOST || null;
if (HOST) document.documentElement.classList.add("in-obsidian");

const $ = (id) => document.getElementById(id);
const src = $("source");
const hl = $("highlight");
const gutter = $("gutter");
const canvas = $("canvas");
const preview = $("preview");

const state = {
  path: null,          // file on disk, or null for an untitled buffer
  kind: "text",        // "text" (whole file is the diagram) or "md" (one block of a note)
  blocks: [],          // md: blocks of the note
  block: null,         // md: index of the block being edited, null = append on save
  saved: "",           // text at last open/save, to track unsaved changes
  diagnostics: [],
  zoom: { mode: "fit", value: 100 },
  natural: null,       // { w, h } of the current SVG
};

const DRAFT_KEY = "hdldiagram-editor-draft";

// ---------------------------------------------------------------- server API

async function api(path, body) {
  if (HOST) return HOST.call(path, body);
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "Content-Type": "application/json", "X-HDL-Editor": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json();
  if (data && data.error) throw new Error(data.error);
  return data;
}

// ---------------------------------------------------------------- syntax highlighting

const KEYWORDS = new Set([
  "diagram", "is", "begin", "end", "component", "port", "map", "signal", "layout", "of", "group", "note",
  "symbol", "in", "out", "inout", "generic",
]);
const TYPES = new Set(["std_logic", "std_logic_vector", "bus", "any", "downto", "to"]);
const SETTINGS = new Set([
  "style", "mode", "direction", "routing", "row", "column", "region", "size",
  "label", "comment", "color", "position", "locked", "ports", "side",
]);
const TOKEN = /(--.*|\/\/.*)|("(?:[^"\\]|\\.)*"?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_\u0E00-\u0E7F\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F][\w\u0E00-\u0E7F\u3005\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uFF66-\uFF9F-]*)/g;

const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

function highlightLine(line) {
  let out = "";
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    out += esc(line.slice(last, m.index));
    const [t, comment, str, num, word] = m;
    let cls = "";
    if (comment) cls = "tok-comment";
    else if (str) cls = "tok-str";
    else if (num) cls = "tok-num";
    else if (word) {
      const w = word.toLowerCase();
      if (KEYWORDS.has(w)) cls = "tok-kw";
      else if (TYPES.has(w) || SETTINGS.has(w)) cls = "tok-type";
    }
    out += cls ? `<span class="${cls}">${esc(t)}</span>` : esc(t);
    last = m.index + t.length;
  }
  return out + esc(line.slice(last));
}

function paintEditor() {
  const lines = src.value.split("\n");
  const marks = new Map();
  for (const d of state.diagnostics) {
    if (marks.get(d.line) !== "error") marks.set(d.line, d.severity);
  }
  hl.innerHTML =
    lines
      .map((l, i) => {
        const html = highlightLine(l);
        return marks.get(i + 1) === "error" && l.trim() ? `<span class="line-error">${html}</span>` : html;
      })
      .join("\n") + "\n";
  gutter.innerHTML = lines
    .map((_, i) => {
      const m = marks.get(i + 1);
      return `<div${m ? ` class="${m}"` : ""}>${i + 1}</div>`;
    })
    .join("");
  syncScroll();
}

function syncScroll() {
  hl.scrollTop = src.scrollTop;
  hl.scrollLeft = src.scrollLeft;
  gutter.scrollTop = src.scrollTop;
}

function updateCaret() {
  const before = src.value.slice(0, src.selectionStart).split("\n");
  $("caret-pos").textContent = `Ln ${before.length}, Col ${before[before.length - 1].length + 1}`;
}

// ---------------------------------------------------------------- rendering

let renderSeq = 0;
let renderTimer = 0;

function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(render, 250);
}

async function render() {
  const seq = ++renderSeq;
  const t0 = performance.now();
  $("render-status").textContent = "rendering…";
  let r;
  try {
    r = await api("/api/render", { source: src.value });
  } catch (e) {
    $("render-status").textContent = `render failed: ${e.message}`;
    return;
  }
  if (seq !== renderSeq) return; // a newer render is on its way

  state.diagnostics = r.diagnostics || [];
  $("diagram-title").textContent = r.title || "";
  if (r.svg) {
    canvas.innerHTML = r.svg;
    const svg = canvas.querySelector("svg");
    state.natural = { w: parseFloat(svg.getAttribute("width")), h: parseFloat(svg.getAttribute("height")) };
    preview.classList.remove("stale");
    $("empty").hidden = true;
    applyZoom();
  } else {
    // Keep the last good picture, dimmed, while the code has errors.
    preview.classList.add("stale");
    $("empty").hidden = false;
    // Errors the picture cannot show or fix: show the code (the setting is kept).
    if (document.body.classList.contains("gui-mode")) setCodeShown(true, false);
  }
  $("render-status").textContent = `${Math.round(performance.now() - t0)} ms`;
  paintEditor();
  showProblems();
}

function showProblems() {
  const list = $("problems-list");
  const ds = [...state.diagnostics].sort((a, b) => a.line - b.line || a.col - b.col);
  const errors = ds.filter((d) => d.severity === "error").length;
  const warnings = ds.length - errors;
  $("problems-count").textContent =
    ds.length === 0 ? "No problems" : [errors && `${errors} error${errors > 1 ? "s" : ""}`, warnings && `${warnings} warning${warnings > 1 ? "s" : ""}`].filter(Boolean).join(", ");
  list.innerHTML = "";
  for (const d of ds) {
    const li = document.createElement("li");
    li.className = d.severity;
    li.innerHTML = `<span class="loc">${d.line}:${d.col}</span>${esc(d.message)}`;
    li.addEventListener("click", () => goTo(d.line, d.col));
    list.appendChild(li);
  }
}

function goTo(line, col) {
  setCodeShown(true, false);
  const lines = src.value.split("\n");
  let pos = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i].length + 1;
  pos += Math.max(0, col - 1);
  src.focus();
  src.setSelectionRange(pos, pos);
  src.scrollTop = Math.max(0, (line - 5) * 20);
  syncScroll();
  updateCaret();
}

// ---------------------------------------------------------------- zoom

const STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];

function currentPct() {
  if (state.zoom.mode === "pct" || !state.natural) return state.zoom.value;
  // Fit shrinks wide diagrams to the pane but never enlarges small ones past 100%.
  const avail = preview.clientWidth - 24;
  return Math.max(5, Math.min(100, (avail / state.natural.w) * 100));
}

function applyZoom() {
  const svg = canvas.querySelector("svg");
  const p = currentPct();
  if (svg && state.natural) {
    svg.style.width = `${(state.natural.w * p) / 100}px`;
    svg.style.height = `${(state.natural.h * p) / 100}px`;
  }
  $("zoom-pct").textContent = `${Math.round(p)}%`;
  $("zoom-fit").classList.toggle("active", state.zoom.mode === "fit");
}

function zoomStep(dir) {
  const p = currentPct();
  const next = dir > 0 ? STEPS.find((s) => s > p + 0.5) : [...STEPS].reverse().find((s) => s < p - 0.5);
  state.zoom = { mode: "pct", value: next ?? (dir > 0 ? STEPS[STEPS.length - 1] : STEPS[0]) };
  applyZoom();
}

$("zoom-in").onclick = () => zoomStep(1);
$("zoom-out").onclick = () => zoomStep(-1);
$("zoom-pct").onclick = () => { state.zoom = { mode: "pct", value: 100 }; applyZoom(); };
$("zoom-fit").onclick = () => { state.zoom = { mode: "fit", value: 100 }; applyZoom(); };
preview.addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoomStep(e.deltaY < 0 ? 1 : -1);
}, { passive: false });
new ResizeObserver(() => state.zoom.mode === "fit" && applyZoom()).observe(preview);

// ---------------------------------------------------------------- files

const isDirty = () => src.value !== state.saved;

function updateTitle() {
  let name = state.path ? state.path.split(/[\\/]/).pop() : "Untitled";
  $("file-name").textContent = name;
  $("file-name").title = state.path || "Not saved yet";
  $("dirty").hidden = !isDirty();
  document.title = `${isDirty() ? "● " : ""}${name} - HDLDiagram Editor`;

  const sel = $("block-select");
  sel.hidden = state.kind !== "md";
  if (state.kind === "md") {
    sel.innerHTML = "";
    state.blocks.forEach((b) => sel.add(new Option(`Block ${b.index + 1}: ${b.title || "(untitled)"}  (line ${b.start + 1})`, String(b.index))));
    sel.add(new Option("New block at end of note", "new"));
    sel.value = state.block === null ? "new" : String(state.block);
  }
}

/**
 * Code written before 0.4 sets the look with 'profile : x;'. It is a style now:
 * circuit -> schematic, fpga -> rtl, system -> the default (line removed).
 * A style the code already sets other than classic is kept. Returns the text and what changed.
 */
function migrateProfile(text) {
  const m = /^([ \t]*)profile\s*:\s*([\w-]+)\s*;[^\r\n]*(\r?\n)?/im.exec(text);
  if (!m) return { text, note: "" };
  const val = m[2].toLowerCase();
  const target = { circuit: "schematic", fpga: "rtl" }[val];
  let rest = text.slice(0, m.index) + text.slice(m.index + m[0].length);
  const style = /^([ \t]*style\s*:\s*)([\w-]+)(\s*;)/im.exec(rest);
  let note = `Converted 'profile : ${m[2]};' (removed in 0.4): `;
  if (!target) note += "classic is the default, so the line was removed.";
  else if (!style) {
    rest = rest.slice(0, m.index) + `${m[1]}style : ${target};${m[3] ?? "\n"}` + rest.slice(m.index);
    note += `now 'style : ${target};'.`;
  } else if (style[2].toLowerCase() === "classic") {
    rest = rest.replace(style[0], style[1] + target + style[3]);
    note += `now 'style : ${target};'.`;
  } else note += `kept 'style : ${style[2]};' (one style per diagram).`;
  return { text: rest, note };
}

function setText(text, savedText = text) {
  // Old code is converted on load; it shows as unsaved until you save it.
  const mig = migrateProfile(text);
  text = mig.text;
  src.value = text;
  state.saved = savedText;
  src.scrollTop = 0;
  src.setSelectionRange(0, 0);
  paintEditor();
  updateCaret();
  updateTitle();
  // The note goes after the render time, which would overwrite it.
  render().then(() => mig.note && setStatus(mig.note));
  // Lets other scripts (the Style selector) follow the new text.
  src.dispatchEvent(new Event("hdl-loaded"));
}

function confirmDiscard() {
  return !isDirty() || confirm("Discard unsaved changes?");
}

function loadFile(f) {
  state.path = f.path;
  state.kind = f.kind;
  if (f.kind === "md") {
    state.blocks = f.blocks;
    state.block = f.blocks.length ? 0 : null;
    const text = f.blocks.length ? f.blocks[0].source + "\n" : "";
    setText(text);
    if (!f.blocks.length) setStatus("This note has no hdldiagram block yet; saving adds one at the end.");
  } else {
    state.blocks = [];
    state.block = null;
    setText(f.source);
  }
}

async function openFile() {
  if (!confirmDiscard()) return;
  try {
    const f = await api("/api/open", {});
    if (f.cancelled) return;
    loadFile(f);
  } catch (e) {
    alert(`Open failed: ${e.message}`);
  }
}

async function saveFile(saveAs = false) {
  const body = { source: src.value, block: state.block };
  if (!saveAs && state.path) body.path = state.path;
  if (saveAs) {
    body.suggested = state.path ? state.path.split(/[\\/]/).pop() : "diagram.hdl";
    body.block = null;
  }
  try {
    const r = await api("/api/save", body);
    if (r.cancelled) return;
    state.path = r.path;
    state.kind = r.kind;
    if (r.kind === "md") {
      state.blocks = r.blocks;
      state.block = r.block;
    } else {
      state.blocks = [];
      state.block = null;
    }
    state.saved = src.value;
    localStorage.removeItem(DRAFT_KEY);
    updateTitle();
    setStatus(`Saved ${r.path}${r.kind === "md" ? ` (block ${r.block + 1})` : ""}`);
  } catch (e) {
    alert(`Save failed: ${e.message}`);
  }
}

function setStatus(text) {
  $("render-status").textContent = text;
}

$("btn-open").onclick = openFile;
$("btn-save").onclick = () => saveFile(false);
$("btn-save-as").onclick = () => saveFile(true);

$("block-select").onchange = (e) => {
  const v = e.target.value;
  if (!confirmDiscard()) {
    e.target.value = state.block === null ? "new" : String(state.block);
    return;
  }
  if (v === "new") {
    state.block = null;
    setText(src.value, ""); // keep the text; it is not in the note yet
  } else {
    state.block = Number(v);
    setText(state.blocks[state.block].source + "\n");
  }
};

$("templates").onchange = async (e) => {
  const i = e.target.value;
  e.target.value = "";
  if (i === "" || !confirmDiscard()) return;
  const ex = examples[Number(i)];
  // In Obsidian the editor stays on the note's block: Save writes the example there.
  if (!HOST) state.path = null;
  state.kind = "text";
  state.blocks = [];
  state.block = null;
  setText(ex.source, "");
};

// ---------------------------------------------------------------- export

async function standaloneSvg() {
  const svg = canvas.querySelector("svg");
  // The dimmed picture shown while the code has errors is out of date: do not export it.
  if (!svg || !state.natural || preview.classList.contains("stale")) throw new Error("Nothing to export: fix the errors first.");
  const css = await (await fetch("/plugin.css")).text();
  const host = document.querySelector(".hdldiagram");
  const cs = getComputedStyle(host);
  const vars = [...new Set(css.match(/--hdl-[\w-]+/g) || [])]
    .map((v) => [v, cs.getPropertyValue(v).trim()])
    .filter(([, value]) => value)
    .map(([v, value]) => `${v}: ${value};`)
    .join(" ");
  const clone = svg.cloneNode(true);
  clone.removeAttribute("style");
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", state.natural.w);
  clone.setAttribute("height", state.natural.h);
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = `${css}\nsvg.hdl-svg { ${vars} font-family: var(--hdl-font); background: ${cs.getPropertyValue("--hdl-bg").trim()}; }`;
  clone.insertBefore(style, clone.firstChild);
  return new XMLSerializer().serializeToString(clone);
}

function baseName() {
  const t = ($("diagram-title").textContent || "diagram").trim();
  return t.replace(/[^\w\- ]+/g, "").replace(/\s+/g, "_") || "diagram";
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

$("btn-export-svg").onclick = async () => {
  try {
    download(new Blob([await standaloneSvg()], { type: "image/svg+xml" }), `${baseName()}.svg`);
  } catch (e) {
    alert(e.message);
  }
};

$("btn-export-png").onclick = async () => {
  try {
    const text = await standaloneSvg();
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(text);
    await img.decode();
    const scale = 2;
    const c = document.createElement("canvas");
    c.width = state.natural.w * scale;
    c.height = state.natural.h * scale;
    const g = c.getContext("2d");
    g.fillStyle = getComputedStyle(document.querySelector(".hdldiagram")).getPropertyValue("--hdl-bg").trim() || "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    c.toBlob((b) => download(b, `${baseName()}.png`), "image/png");
  } catch (e) {
    alert(e.message);
  }
};

// ---------------------------------------------------------------- editing keys

function replaceSelection(text, selStart, selEnd) {
  // execCommand keeps the browser's undo stack working.
  src.focus();
  if (!document.execCommand("insertText", false, text)) {
    src.setRangeText(text, src.selectionStart, src.selectionEnd, "end");
  }
  if (selStart !== undefined) src.setSelectionRange(selStart, selEnd ?? selStart);
  onInput();
  // Code hidden: keys must not go on typing into it.
  if (document.body.classList.contains("gui-mode")) src.blur();
}

function selectedLines() {
  const v = src.value;
  const start = v.lastIndexOf("\n", src.selectionStart - 1) + 1;
  let end = v.indexOf("\n", src.selectionEnd - (src.selectionEnd > src.selectionStart && v[src.selectionEnd - 1] === "\n" ? 1 : 0));
  if (end < 0) end = v.length;
  return { start, end, lines: v.slice(start, end).split("\n") };
}

// The letter of a shortcut: the typed letter on a Latin layout, else the key's place (e.code),
// so Ctrl+S still saves with the Thai layout on (e.key is then a Thai letter).
function shortcutLetter(e) {
  const k = e.key.toLowerCase();
  if (/^[a-z]$/.test(k)) return k;
  const m = /^Key([A-Z])$/.exec(e.code);
  return m ? m[1].toLowerCase() : k;
}

// Ctrl+S / Ctrl+O anywhere on the page (code, diagram or a panel), never the browser's own.
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = shortcutLetter(e);
  if (k === "s") {
    e.preventDefault();
    saveFile(e.shiftKey);
  } else if (k === "o" && !e.shiftKey) {
    e.preventDefault();
    openFile();
  }
});

src.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key === "/") {
    // Toggle '-- ' comments on the selected lines.
    e.preventDefault();
    const { start, end, lines } = selectedLines();
    const all = lines.filter((l) => l.trim()).every((l) => /^\s*--/.test(l));
    const out = lines.map((l) => (!l.trim() ? l : all ? l.replace(/^(\s*)-- ?/, "$1") : l.replace(/^(\s*)/, "$1-- ")));
    src.setSelectionRange(start, end);
    replaceSelection(out.join("\n"), start, start + out.join("\n").length);
  } else if (e.key === "Tab") {
    e.preventDefault();
    if (src.selectionStart === src.selectionEnd && !e.shiftKey) {
      replaceSelection("    ");
    } else {
      const { start, end, lines } = selectedLines();
      const out = lines.map((l) => (e.shiftKey ? l.replace(/^ {1,4}/, "") : "    " + l));
      src.setSelectionRange(start, end);
      replaceSelection(out.join("\n"), start, start + out.join("\n").length);
    }
  } else if (e.key === "Enter" && !mod) {
    // Keep the indentation of the current line.
    e.preventDefault();
    const v = src.value;
    const lineStart = v.lastIndexOf("\n", src.selectionStart - 1) + 1;
    const indent = /^\s*/.exec(v.slice(lineStart, src.selectionStart))[0];
    replaceSelection("\n" + indent);
  }
});

function onInput() {
  paintEditor();
  updateCaret();
  updateTitle();
  if (!state.path) localStorage.setItem(DRAFT_KEY, src.value);
  scheduleRender();
}

src.addEventListener("input", onInput);
src.addEventListener("scroll", syncScroll);
src.addEventListener("click", updateCaret);
src.addEventListener("keyup", updateCaret);

window.addEventListener("beforeunload", (e) => {
  if (state.path && isDirty()) e.preventDefault();
});

// ---------------------------------------------------------------- splitter and theme

(() => {
  const split = $("splitter");
  const left = document.querySelector(".editor-pane");
  split.addEventListener("pointerdown", (e) => {
    split.setPointerCapture(e.pointerId);
    split.classList.add("dragging");
    const move = (ev) => {
      const w = Math.min(Math.max(ev.clientX, 200), window.innerWidth - 250);
      left.style.width = `${w}px`;
    };
    const up = () => {
      split.classList.remove("dragging");
      split.removeEventListener("pointermove", move);
      split.removeEventListener("pointerup", up);
      if (state.zoom.mode === "fit") applyZoom();
    };
    split.addEventListener("pointermove", move);
    split.addEventListener("pointerup", up);
  });
})();

// ---------------------------------------------------------------- Code: shown or hidden (picture only)

const GUI_KEY = "hdldiagram-editor-gui";

/** Show or hide the code pane; `remember` keeps the choice for next time. */
function setCodeShown(show, remember = true) {
  const was = !document.body.classList.contains("gui-mode");
  document.body.classList.toggle("gui-mode", !show);
  $("btn-code").setAttribute("aria-pressed", String(show));
  $("btn-code").textContent = show ? "Hide code" : "Show code";
  if (remember) {
    try {
      localStorage.setItem(GUI_KEY, show ? "0" : "1");
    } catch {
      /* no storage here (Obsidian's frame): just this time */
    }
  }
  if (was !== show && state.zoom.mode === "fit") applyZoom();
  if (show) src.focus({ preventScroll: true });
  else src.blur();
}
$("btn-code").onclick = () => setCodeShown(document.body.classList.contains("gui-mode"));
try {
  if (localStorage.getItem(GUI_KEY) === "1") setCodeShown(false, false);
} catch {
  /* no storage */
}

// Code hidden: Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) undo the picture's edits, through the code's undo.
document.addEventListener("keydown", (e) => {
  if (!document.body.classList.contains("gui-mode") || !(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select, [contenteditable]")) return;
  const k = shortcutLetter(e);
  const redo = k === "y" || (k === "z" && e.shiftKey);
  if (k !== "z" && k !== "y") return;
  e.preventDefault();
  src.focus({ preventScroll: true });
  document.execCommand(redo ? "redo" : "undo");
  onInput();
  src.blur();
});

function setTheme(dark) {
  document.documentElement.classList.toggle("dark", dark);
  if (!HOST) localStorage.setItem("hdldiagram-editor-theme", dark ? "dark" : "light");
}
$("btn-theme").onclick = () => setTheme(!document.documentElement.classList.contains("dark"));
setTheme(
  HOST
    ? HOST.dark // follow Obsidian's theme
    : (localStorage.getItem("hdldiagram-editor-theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) === "dark",
);

// Obsidian: Close asks before dropping unsaved changes; the plugin asks the same way.
$("btn-close").onclick = () => {
  if (confirmDiscard()) HOST.close();
};
window.hdlEditor = { isDirty, confirmDiscard };

// ---------------------------------------------------------------- start

let examples = [];

(async () => {
  const st = await api("/api/state");
  examples = await api("/api/examples");
  const sel = $("templates");
  examples.forEach((ex, i) => sel.add(new Option(ex.name, String(i))));
  if (st.file) {
    loadFile(st.file);
  } else {
    if (st.error) alert(`Could not open the file: ${st.error}`);
    const draft = localStorage.getItem(DRAFT_KEY);
    setText(draft ?? examples[0].source, "");
  }
  if (!document.body.classList.contains("gui-mode")) src.focus();
})();
