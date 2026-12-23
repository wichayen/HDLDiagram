// Simple Markdown editor: one file in an Obsidian-like window.
//   Editing view = Live Preview (livePreview.ts), or Source mode; Reading view = markdown.js.
//   Saves by itself a moment after you stop typing, like Obsidian (a new note asks for a file once).
//   Ctrl+P command palette, Ctrl+E reading / editing, Ctrl+O open, Ctrl+N new, Ctrl+S save now.
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, KeyBinding, drawSelection, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, indentOnInput, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import { type MenuItem, contextMenu, livePreview, refreshWidgets, setHost } from "./livePreview";
import { openWordExport } from "./wordSettings";
import { hdlToolbar } from "./zoomBar";
import { buildDocx, diagramsToImages, fitTables, pageTextWidth, wordStageVars } from "./wordExport";
import { alignAbove, applyCenter, applyWidths, widthsAbove, writeWidths } from "./tableWidths";
import { make, setHtml } from "./dom";
import {
  InlineKind,
  LineKind,
  codeBlockActive,
  insertCallout,
  insertTable,
  inlineActive,
  lineActive,
  linkActive,
  toggleCodeBlock,
  toggleInline,
  toggleLine,
  toggleLink,
} from "./format";
import { BlockRef, findBlock, replaceBlock } from "../../../src/noteBlock";
import type { HdlReply } from "./globals";
import { editorLibrary, editorRender } from "../../../src/core/editorApi";
import { editorDocument, examples } from "../../../src/editorPage";
import { type Heading, LINK_RE, NUMBER_EVENT, blockIdOf, blockLines, findHeading, findHeadingIndex, frontMatterEnd, headingRenames, headingsRenamed, linkFound, linkText, mdTarget, noteHeadings, targetPart } from "./links";
import { OtherNoteLinks } from "./hongdian/otherNotes";
import { type Caption, DEFAULT_LABELS, addCaption, addCaptionLink, captionEdits, captionLinkEdits, newCaptionId, parseLabels } from "./hongdian/captions";
import { scan } from "./hongdian/headings";
import type { Edit } from "./hongdian/links";
import { hideCaptionIds } from "./hongdian/hideIds";
import { centerAround, toggleCenter } from "./center";
import { DiffTab, type DiffDoc } from "./diffView";
import { renderTinycalc } from "./tinycalcView";
import { renderTinygantt, tinyganttClicks } from "./tinyganttView";
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const body = document.body;

// ------------------------------------------------------------------ server

async function api<T = Record<string, unknown>>(path: string, payload: object = {}): Promise<T> {
  const r = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-MD-Editor": "1" },
    body: JSON.stringify(payload),
  });
  const j = (await r.json()) as T & { error?: string };
  if (j.error) throw new Error(j.error);
  return j;
}
// hdldiagram blocks are drawn right here, by the plugin's own core: the server needs no Node.
const renderHdl = (source: string): Promise<HdlReply> => editorRender(source);
// ```tinycalc blocks show their results (the Hongdian plugin's calculator).
window.mdRender.addKind("tinycalc", renderTinycalc);
// ```tinygantt blocks are drawn as timelines.
window.mdRender.addKind("tinygantt", renderTinygantt);
tinyganttClicks();
const isDark = () => body.classList.contains("theme-dark");
setHost({ isDark, renderHdl, editHdl: (line, source) => editHdl(line, source), followLink: (href) => followLink(href) });

// ------------------------------------------------------------------ settings

const settings = {
  get: (k: string, d: string) => localStorage.getItem(`md-${k}`) ?? d,
  set: (k: string, v: string) => localStorage.setItem(`md-${k}`, v),
};
const flag = (k: string, d: boolean) => settings.get(k, d ? "1" : "0") === "1";

// ------------------------------------------------------------------ editor

// Syntax classes; their look is in app.css (themes switch with CSS variables).
const highlight = HighlightStyle.define([
  { tag: t.heading, class: "cm-header" },
  { tag: t.strong, class: "cm-strong" },
  { tag: t.emphasis, class: "cm-em" },
  { tag: t.strikethrough, class: "cm-strikethrough" },
  { tag: t.link, class: "cm-link" },
  { tag: t.url, class: "cm-url" },
  { tag: t.monospace, class: "cm-inline-code" },
  { tag: t.processingInstruction, class: "cm-formatting" },
  { tag: t.meta, class: "cm-formatting" },
  { tag: t.contentSeparator, class: "cm-formatting" },
  { tag: t.comment, class: "cm-comment" },
]);

const lpConf = new Compartment();
const numbersConf = new Compartment();

const editKeys: KeyBinding[] = [
  { key: "Mod-b", run: toggleInline("bold") },
  { key: "Mod-i", run: toggleInline("italic") },
  { key: "Mod-Shift-x", run: toggleInline("strike") },
  { key: "Mod-Shift-h", run: toggleInline("highlight") },
  { key: "Mod-`", run: toggleInline("code") },
  { key: "Mod-k", run: toggleLink },
];

function extensions() {
  return [
    history(),
    drawSelection(),
    indentOnInput(),
    EditorView.lineWrapping,
    markdown({ base: markdownLanguage }),
    syntaxHighlighting(highlight),
    search({ top: true }),
    highlightSelectionMatches(),
    placeholder("Start writing…"),
    autocompletion({ override: [headingCompletions], icons: false }),
    headingRenames({ enabled: () => flag("links", true), pointsHere: () => pointsHere(doc) }),
    keymap.of([...editKeys, ...searchKeymap, ...historyKeymap, indentWithTab, ...defaultKeymap]),
    lpConf.of(flag("source", false) ? [] : livePreview()),
    // A numbered caption's block id is hidden until the cursor is on its line (not in Source mode).
    hideCaptionIds(() => (flag("hide-ids", true) && !flag("source", false) ? captionLabels() : [])),
    numbersConf.of(flag("lines", false) ? lineNumbers() : []),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) changed();
      for (const tr of u.transactions) for (const e of tr.effects) if (e.is(headingsRenamed)) queueOtherLinks(e.value);
      if (u.docChanged || u.selectionSet) {
        updateStatus();
        updateFormatBar();
      }
    }),
  ];
}

const view = new EditorView({ parent: $("editor"), state: EditorState.create({ doc: "", extensions: extensions() }) });

// ------------------------------------------------------------------ document and files

// mtime: when the file was last written, as the server last saw it (outside changes differ).
// dir: the server's number for the file's folder, which serves the note's images.
interface Doc {
  path: string | null;
  name: string;
  saved: string;
  mtime: string | null;
  dir: number | null;
}
type DiskFile = { path: string; name: string; text: string; mtime: string | null; dir?: number | null };
/** The note of the active note tab (while a diff tab is active: the last note shown). */
let doc: Doc = { path: null, name: "Untitled.md", saved: "", mtime: null, dir: null };
const text = () => view.state.doc.toString();
const dirty = () => text() !== doc.saved;
const title = () => doc.name.replace(/\.(md|markdown)$/i, "");

function updateTitle() {
  if (active) refreshTab(active);
  if (active?.kind === "diff") {
    const name = active.diff.title;
    $("crumb-folder").textContent = "";
    $("crumb-sep").hidden = true;
    $("crumb-title").textContent = name;
    $("view-header").title = name;
    document.title = `Diff: ${name} - Markdown`;
    return;
  }
  $("crumb-title").textContent = title();
  const parts = (doc.path ?? "").split(/[\\/]/);
  $("crumb-folder").textContent = doc.path ? parts[parts.length - 2] ?? "" : "";
  $("crumb-sep").hidden = !doc.path;
  $("inline-title").textContent = title();
  $("view-header").title = doc.path ?? "Not saved yet";
  document.title = `${dirty() ? "● " : ""}${title()} - Markdown`;
}

function updateStatus() {
  const s = view.state;
  const sel = s.selection.ranges.reduce((n, r) => n + r.to - r.from, 0);
  const src = sel ? s.selection.ranges.map((r) => s.sliceDoc(r.from, r.to)).join(" ") : s.doc.toString();
  const words = (src.match(/[\p{L}\p{N}_]+/gu) ?? []).length;
  $("st-words").textContent = `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;
  $("st-chars").textContent = `${src.length.toLocaleString()} characters`;
}

let saveMsg = 0;
function status(msg: string, error = false) {
  const el = $("st-save");
  el.textContent = msg;
  el.classList.toggle("mod-error", error);
  window.clearTimeout(saveMsg);
  if (msg && !error) saveMsg = window.setTimeout(() => (el.textContent = ""), 2500);
}

/** A notice at the top right, as Obsidian's: one that stays while work goes on (`busy`), then
 *  says how it ended. A done notice goes after a while; an error one stays until closed. */
interface Notice {
  set(msg: string, kind?: "busy" | "done" | "error", actions?: [string, () => void][]): void;
  close(): void;
}

function notice(msg: string): Notice {
  const box = make("div", "notice-box");
  const text = make("div", "notice-text");
  const buttons = make("div", "notice-actions");
  const shut = make("button", "notice-close", "×");
  shut.title = "Close";
  box.append(text, buttons, shut);
  let timer = 0;
  const close = () => {
    window.clearTimeout(timer);
    box.remove();
  };
  shut.addEventListener("click", close);
  const set: Notice["set"] = (m, kind = "busy", actions = []) => {
    text.textContent = m;
    box.className = `notice-box is-${kind}`;
    buttons.replaceChildren(
      ...actions.map(([label, run]) => {
        const b = make("button", "notice-action", label);
        b.addEventListener("click", run);
        return b;
      }),
    );
    window.clearTimeout(timer);
    if (kind === "done") timer = window.setTimeout(close, actions.length ? 10000 : 4000);
  };
  set(msg);
  let host = document.querySelector(".notice-container");
  if (!host) document.body.appendChild((host = make("div", "notice-container")));
  host.appendChild(box);
  return { set, close };
}

/** Writes an export through the server (it asks where), and says how it went. */
async function writeExport(n: Notice, payload: object) {
  n.set("Choose where to save it…");
  const res = await api<{ cancelled?: boolean; path?: string }>("/api/export", payload);
  if (res.cancelled || !res.path) {
    n.set("Export cancelled", "done");
    return;
  }
  const path = res.path;
  const file = path.split(/[\\/]/).pop() ?? path;
  const reveal = (open: boolean) => () =>
    void api("/api/reveal", { path, open }).then(
      () => n.close(),
      (e: Error) => n.set(`Could not open it: ${e.message}`, "error"),
    );
  n.set(`Exported ${file}`, "done", [
    ["Open", reveal(true)],
    ["Show in folder", reveal(false)],
  ]);
  status(`Exported to ${path}`);
}

// Autosave: a moment after the last change, as Obsidian does. A note never saved stays a draft
// in the browser until Save (Ctrl+S) gives it a file.
let saveTimer = 0;
let saving: Promise<void> | null = null;
// Saving is manual (Ctrl+S) unless Auto-save is on (⋮ menu): then, as in Obsidian, a moment
// after the last change.
const autosave = () => flag("autosave", false);

function changed() {
  updateTitle();
  window.clearTimeout(saveTimer);
  if (doc.path && autosave()) saveTimer = window.setTimeout(() => void save(), 1200);
  else if (!doc.path) localStorage.setItem("md-draft", text());
  if (body.classList.contains("mode-reading")) renderReading();
  scheduleOutline();
}

async function save(as = false, force = false): Promise<void> {
  window.clearTimeout(saveTimer);
  if (saving) await saving;
  if (!as && doc.path && !dirty()) return;
  const content = text();
  let conflict = false;
  saving = (async () => {
    try {
      const r = await api<{ cancelled?: boolean; conflict?: boolean; path: string; name: string; mtime: string | null; dir?: number }>("/api/save", {
        path: doc.path,
        name: doc.name,
        text: content,
        as: as || !doc.path,
        mtime: doc.mtime,
        force,
      });
      if (r.cancelled) return;
      if (r.conflict) {
        conflict = true;
        return;
      }
      const first = !doc.path || as;
      doc.path = r.path;
      doc.name = r.name;
      doc.saved = content;
      doc.mtime = r.mtime;
      doc.dir = r.dir ?? null;
      window.mdRender.setDocBase(`/doc/${doc.dir ?? "-"}/`);
      if (first) localStorage.removeItem("md-draft");
      updateTitle();
      status(first ? `Saved to ${r.path}` : "Saved");
    } catch (e) {
      status(`Not saved: ${(e as Error).message}`, true);
    } finally {
      saving = null;
    }
  })();
  await saving;
  if (conflict) {
    // Another program saved the file after this editor last read or wrote it.
    const overwrite = confirm(
      `"${doc.name}" was changed on disk by another program.\n\n` +
        "OK: overwrite it with the text in this editor.\n" +
        "Cancel: load the other program's version here (Ctrl+Z still brings back this editor's text).",
    );
    if (overwrite) await save(false, true);
    else await reload(false);
  }
}

/**
 * Load the file again from disk (after editing it in another program). Applied as an edit, so
 * the cursor stays where it was and Ctrl+Z goes back to the text before the reload.
 */
async function reload(ask = true) {
  if (!doc.path) {
    status("This note has not been saved to a file yet.");
    return;
  }
  if (ask && dirty() && !confirm("Discard the changes made here and load the file from disk?\n(Ctrl+Z can bring them back.)")) return;
  window.clearTimeout(saveTimer);
  if (saving) await saving;
  let f: DiskFile;
  try {
    f = await api<DiskFile>("/api/read", { path: doc.path });
  } catch (e) {
    status(`Cannot reload: ${(e as Error).message}`, true);
    return;
  }
  const same = f.text === text();
  doc.saved = f.text; // first, so the change below is not "unsaved"
  doc.mtime = f.mtime;
  if (!same) setText(f.text);
  updateTitle();
  status(same ? "Already up to date with the file on disk" : "Reloaded from disk");
}

/** Back in this window: if another program changed the file, load it (or say so). */
async function checkDisk() {
  if (active?.kind !== "note" || !doc.path || saving || document.querySelector(".hdl-edit")) return;
  try {
    const f = await api<DiskFile>("/api/read", { path: doc.path });
    if (f.mtime === doc.mtime) return;
    if (f.text === doc.saved) doc.mtime = f.mtime; // touched, not changed
    else if (!dirty()) await reload(false);
    else status("The file was changed on disk by another program. Reload (Ctrl+R) to load it.", true);
  } catch {
    // the server is gone; nothing to check
  }
}

// ------------------------------------------------------------------ tabs
// Several notes (and comparisons) in one window, as Obsidian's tabs. There is one editor view:
// a note tab keeps its own editor state (text, cursor, undo history) while another is shown.

interface NoteTab {
  kind: "note";
  doc: Doc;
  state: EditorState;
  scroll: number;
  el: HTMLElement;
}
interface CompareTab {
  kind: "diff";
  diff: DiffTab;
  scroll: number;
  el: HTMLElement;
  /** Compared tabs (Compare with): the diff follows their edits. Null: two files (--diff). */
  sources: [NoteTab, NoteTab] | null;
}
type Tab = NoteTab | CompareTab;
/** A note tab moved here from another window, as it was there (unsaved changes too). */
type MovedTab = { path: string | null; name: string; text: string; saved: string; mtime: string | null; dir: number | null };
type InboxItem = { seq: number; file?: DiskFile; diff?: DiffDoc; move?: MovedTab; error?: string };

const tabs: Tab[] = [];
let active: Tab | null = null;
const diffActive = () => active?.kind === "diff";
const noteText = (t: NoteTab) => (t === active ? text() : t.state.doc.toString());
const noteDirty = (t: NoteTab) => noteText(t) !== t.doc.saved;
const tabTitle = (t: Tab) => (t.kind === "diff" ? t.diff.title : t.doc.name.replace(/\.(md|markdown)$/i, ""));
const folderOf = (d: Doc) => (d.path ?? "").split(/[\\/]/).slice(-2, -1)[0] ?? "";
const samePath = (a: string | null, b: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase(); // Windows

function noteState(content: string) {
  // Start below the front matter, so it shows as properties (Obsidian opens a note the same way).
  return EditorState.create({ doc: content, selection: { anchor: frontMatterEnd(content) }, extensions: extensions() });
}

function tabHeader(): HTMLElement {
  const el = make("div", "workspace-tab-header");
  const close = make("span", "workspace-tab-header-close clickable-icon");
  setHtml(close, ICON.close);
  close.title = "Close (Ctrl+W)";
  el.append(make("span", "workspace-tab-header-icon"), make("span", "workspace-tab-header-title"), make("span", "workspace-tab-header-dirty"), close);
  return el;
}

/** Puts a new tab next to the active one (not shown yet: activate it). */
function addTab(tab: Tab) {
  const el = tab.el;
  setHtml(el.firstElementChild as HTMLElement, tab.kind === "diff" ? ICON.compare : ICON.file);
  el.addEventListener("click", (e) => {
    if ((e.target as Element).closest(".workspace-tab-header-close")) void closeTab(tab);
    else void activate(tab);
  });
  el.addEventListener("mousedown", (e) => e.button === 1 && e.preventDefault()); // no autoscroll
  el.addEventListener("auxclick", (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    void closeTab(tab); // middle click
  });
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    tabMenu(tab, e);
  });
  tabs.splice(active ? tabs.indexOf(active) + 1 : tabs.length, 0, tab);
  drawTabs();
}

function removeTab(tab: Tab) {
  tabs.splice(tabs.indexOf(tab), 1);
  tab.el.remove();
  drawTabs();
}

function drawTabs() {
  $("tab-bar").replaceChildren(...tabs.map((t) => t.el), $("tab-new")); // + after the last tab
  for (const t of tabs) refreshTab(t);
  // The files open in this window, to open again after a reload (F5).
  const files = tabs.flatMap((t) => (t.kind === "note" && t.doc.path ? [t.doc.path] : []));
  sessionStorage.setItem("md-open", JSON.stringify({ files, active: active?.kind === "note" ? active.doc.path : null }));
}

/** After a reload: the files this window had open. */
async function restoreTabs() {
  let saved: { files?: string[]; active?: string | null } = {};
  try {
    saved = JSON.parse(sessionStorage.getItem("md-open") ?? "{}") as typeof saved;
  } catch {
    return;
  }
  for (const path of saved.files ?? []) {
    try {
      openNoteTab(await api<DiskFile>("/api/read", { path }));
    } catch {
      // gone since
    }
  }
  const back = tabs.find((t) => t.kind === "note" && samePath(t.doc.path, saved.active ?? null)) ?? tabs[0];
  if (back) await activate(back);
}

function refreshTab(t: Tab) {
  t.el.classList.toggle("is-active", t === active);
  t.el.children[1].textContent = tabTitle(t);
  t.el.title = t.kind === "diff" ? `Compare: ${t.diff.title}` : t.doc.path ?? "Not saved yet";
  (t.el.children[2] as HTMLElement).hidden = t.kind === "diff" || !noteDirty(t);
}

/** Shows `tab`: the note's own editor state, or the comparison. */
async function activate(tab: Tab) {
  if (tab === active) return;
  const scroller = $("view-content");
  const prev = active;
  if (prev?.kind === "note") {
    window.clearTimeout(saveTimer);
    if (doc.path && dirty() && autosave()) await save();
    prev.state = view.state;
    prev.scroll = scroller.scrollTop;
  } else if (prev?.kind === "diff") {
    prev.scroll = scroller.scrollTop;
    prev.diff.deactivate();
  }
  active = tab;
  backStack.length = 0;
  if (tab.kind === "note") {
    doc = tab.doc;
    window.mdRender.setDocBase(`/doc/${doc.dir ?? "-"}/`);
    view.setState(tab.state);
    // Settings changed while another tab was shown.
    view.dispatch({ effects: [lpConf.reconfigure(flag("source", false) ? [] : livePreview()), numbersConf.reconfigure(flag("lines", false) ? lineNumbers() : [])] });
    folds.clear();
    outlineFolds.clear();
    previous = null;
    updateTitle();
    drawOutline();
    updateStatus();
    updateFormatBar();
    if (body.classList.contains("mode-reading")) renderReading();
  } else {
    // Compared tabs: their texts now (edited since?).
    const [a, b] = tab.sources ?? [];
    if (a && b && tabs.includes(a) && tabs.includes(b)) tab.diff.setDoc(compareDoc(a, b));
    tab.diff.activate();
    updateTitle();
  }
  drawTabs();
  scroller.scrollTop = tab.scroll;
  window.requestAnimationFrame(() => (scroller.scrollTop = tab.scroll)); // after the editor has measured
}

/** Before closing the active note: saved notes are saved now; an unsaved new note asks. */
async function closeOk(): Promise<boolean> {
  if (!doc.path) return !text().trim() || confirm("This new note has not been saved to a file. Close it and discard it?");
  if (!dirty()) return true;
  if (autosave() || confirm(`Save the changes to "${doc.name}" first?\n\nOK: save.  Cancel: more choices.`)) {
    await save();
    return !dirty();
  }
  return confirm(`Discard the unsaved changes to "${doc.name}"?\n\nOK: discard them.  Cancel: keep the tab open.`);
}

async function closeTab(tab: Tab) {
  if (!tabs.includes(tab)) return;
  if (tab.kind === "note" && noteDirty(tab)) {
    await activate(tab); // show what is about to close, then ask
    if (!(await closeOk())) return;
  }
  if (tab.kind === "note" && !tab.doc.path) localStorage.removeItem("md-draft");
  if (tab === active) {
    const i = tabs.indexOf(tab);
    await activate(tabs[i + 1] ?? tabs[i - 1] ?? openNoteTab({ text: "" })); // never no tab
  }
  removeTab(tab);
  for (const t of tabs) {
    if (t.kind === "diff" && t.sources?.includes(tab as NoteTab)) t.sources = null; // keeps the last texts
  }
}

/** Moves a note tab to a window of its own, as it is (unsaved changes go with it). */
async function toNewWindow(tab: NoteTab) {
  const id = Math.random().toString(36).slice(2, 12);
  const d = tab.doc;
  try {
    await api("/api/to-window", { to: id, move: { path: d.path, name: d.name, text: noteText(tab), saved: d.saved, mtime: d.mtime, dir: d.dir } });
  } catch (e) {
    status(`Could not move the tab: ${(e as Error).message}`, true);
    return;
  }
  // noopener: the new window starts with nothing of this one's (its tabs, its inbox place).
  window.open(`${location.pathname}?w=${id}`, "_blank", "popup,noopener,width=1280,height=900");
  // The tab now lives there: gone from here without asking (nothing is lost). An untitled note's
  // draft stays, for the new window.
  const only = tabs.length === 1;
  if (tab === active) {
    const i = tabs.indexOf(tab);
    await activate(tabs[i + 1] ?? tabs[i - 1] ?? openNoteTab({ text: "" }));
  }
  removeTab(tab);
  for (const t of tabs) if (t.kind === "diff" && t.sources?.includes(tab)) t.sources = null;
  // Its only tab: the window closes, if the browser lets a page close it (a window opened by "Open
  // in new window" yes; the first one not, and it keeps a new note).
  if (only) window.close();
}

async function closeOthers(keep: Tab) {
  for (const t of [...tabs]) if (t !== keep) await closeTab(t);
}

function stepTab(step: number) {
  if (tabs.length < 2 || !active) return;
  void activate(tabs[(tabs.indexOf(active) + step + tabs.length) % tabs.length]);
}

function openNoteTab(file: { path?: string | null; name?: string; text: string; mtime?: string | null; dir?: number | null }, draft = false): NoteTab {
  const d: Doc = { path: file.path ?? null, name: file.name ?? "Untitled.md", saved: draft ? "" : file.text, mtime: file.mtime ?? null, dir: file.dir ?? null };
  const tab: NoteTab = { kind: "note", doc: d, state: noteState(file.text), scroll: 0, el: tabHeader() };
  addTab(tab);
  return tab;
}

/** A file from the disk: the tab it is in already, else a new tab (in place of an empty new note). */
async function showFile(f: DiskFile) {
  const open = tabs.find((t): t is NoteTab => t.kind === "note" && samePath(t.doc.path, f.path));
  if (open) return activate(open);
  const blank = active?.kind === "note" && !doc.path && !text() ? active : null;
  await activate(openNoteTab(f));
  if (blank) removeTab(blank);
}

function newNote() {
  void activate(openNoteTab({ text: "" })).then(() => {
    setMode("editing");
    view.focus();
  });
}

async function openNote() {
  try {
    const r = await api<{ cancelled?: boolean; files?: DiskFile[] }>("/api/open", { path: active?.kind === "note" ? doc.path : null });
    if (r.cancelled) return;
    for (const f of r.files ?? []) await showFile(f);
  } catch (e) {
    status((e as Error).message, true);
  }
}

/** Files and comparisons sent by the server: given on the command line, or by a later start. */
async function receive(item: InboxItem) {
  if (item.move) {
    const m = item.move;
    const tab = openNoteTab({ path: m.path, name: m.name, text: m.text, mtime: m.mtime, dir: m.dir });
    tab.doc.saved = m.saved; // unsaved changes stay unsaved
    const blank = active?.kind === "note" && !doc.path && !text() ? active : null;
    // The same file open here already (from the disk): the moved tab, with its edits, takes its place.
    const same = m.path ? tabs.find((t): t is NoteTab => t.kind === "note" && t !== tab && samePath(t.doc.path, m.path)) : undefined;
    await activate(tab);
    if (blank) removeTab(blank);
    if (same) removeTab(same);
  } else if (item.file) await showFile(item.file);
  else if (item.diff) {
    const tab: CompareTab = { kind: "diff", diff: new DiffTab(item.diff, diffDeps()), scroll: 0, el: tabHeader(), sources: null };
    addTab(tab);
    await activate(tab);
  } else if (item.error) status(item.error, true);
}

/** This window's id, for the server's inbox (several windows may be open). A window opened by
 *  "Open in new window" is given its id in its address. Kept over a reload. */
const windowId = (() => {
  const given = new URLSearchParams(location.search).get("w");
  const id = given ?? sessionStorage.getItem("md-window") ?? Math.random().toString(36).slice(2, 12);
  sessionStorage.setItem("md-window", id);
  if (given) window.history.replaceState(null, "", location.pathname);
  return id;
})();

/** The last item taken from the server's inbox, and the server run it is from (kept over a
 *  reload, which must not open them again). */
let seen = Number(sessionStorage.getItem("md-seen")) || 0;
let boot = sessionStorage.getItem("md-boot") ?? "";

/** What the server has for this window: files and diffs given at start, or by a later start. */
async function takeInbox(wait: boolean) {
  const r = await api<{ boot: string; items: InboxItem[] }>("/api/inbox", { after: seen, boot, wait, title: document.title, window: windowId });
  if (r.boot !== boot) {
    boot = r.boot; // a new run of the server numbers from 1 again
    seen = 0;
    sessionStorage.setItem("md-boot", boot);
  }
  for (const item of r.items) {
    if (item.seq <= seen) continue;
    seen = item.seq;
    sessionStorage.setItem("md-seen", String(seen));
    await receive(item);
  }
}

/** Waits for what the server sends (a long poll: answered at once when something comes). */
async function inboxLoop() {
  for (;;) {
    try {
      await takeInbox(true);
    } catch {
      await new Promise((done) => window.setTimeout(done, 5000)); // the server is gone or busy
    }
  }
}

// ------------------------------------------------------------------ compare two tabs

const diffDeps = () => ({
  renderHdl,
  isDark,
  icon: { up: ICON.up, down: ICON.down, swap: ICON.swap, reload: ICON.reload },
  retitle: updateTitle,
  refresh: (d: DiffTab) => void refreshDiff(d),
});

/** Refresh of a diff tab: compared tabs give their texts now; files (--diff) are read again. A
 *  file that is gone (git's copy of the old version is deleted once git difftool returns) keeps
 *  the text it had. */
async function refreshDiff(d: DiffTab) {
  const tab = tabs.find((t): t is CompareTab => t.kind === "diff" && t.diff === d);
  if (!tab) return;
  const [a, b] = tab.sources ?? [];
  if (a && b && tabs.includes(a) && tabs.includes(b)) {
    status(d.setDoc(compareDoc(a, b)) ? "Compared again." : "No new changes.");
    return;
  }
  const src = d.source;
  const gone: string[] = [];
  const read = async (side: DiffDoc["old"]) => {
    if (!side.path) return side;
    try {
      const f = await api<DiskFile>("/api/read", { path: side.path });
      // A missing file reads as an empty new note (no mtime): keep the text it had.
      if (f.mtime === null) throw new Error("gone");
      return { ...side, text: f.text };
    } catch {
      gone.push(side.name);
      return side;
    }
  };
  if (!src.old.path && !src.new.path) {
    status("Nothing to refresh: this comparison has no files.", true);
    return;
  }
  const next: DiffDoc = { ...src, old: await read(src.old), new: await read(src.new) };
  const changed = d.setDoc(next);
  if (changed) updateTitle();
  const note = gone.length ? ` (${gone.join(", ")}: file no longer there, kept as it was)` : "";
  status((changed ? "Files read again." : "No new changes.") + note, gone.length > 0 && !changed);
}

function compareDoc(a: NoteTab, b: NoteTab): DiffDoc {
  let [na, nb] = [a.doc.name, b.doc.name];
  if (na === nb) [na, nb] = [a, b].map((t) => (folderOf(t.doc) ? `${folderOf(t.doc)}/${t.doc.name}` : t.doc.name));
  return { old: { name: na, text: noteText(a) }, new: { name: nb, text: noteText(b) }, dir: b.doc.dir ?? a.doc.dir };
}

/** `a` on the left, `b` on the right, in a tab of its own that follows their edits. */
async function compareTabs(a: NoteTab, b: NoteTab) {
  const open = tabs.find((t): t is CompareTab => t.kind === "diff" && !!t.sources && t.sources[0] === a && t.sources[1] === b);
  if (open) return activate(open);
  const tab: CompareTab = { kind: "diff", diff: new DiffTab(compareDoc(a, b), diffDeps()), scroll: 0, el: tabHeader(), sources: [a, b] };
  addTab(tab);
  await activate(tab);
}

/** The active note against another open note (asks which, when there are several). */
function compareWith() {
  if (active?.kind !== "note") return;
  const me = active;
  const others = tabs.filter((t): t is NoteTab => t.kind === "note" && t !== me);
  if (!others.length) status("Open another note (Ctrl+O) to compare this one with.", true);
  else if (others.length === 1) void compareTabs(me, others[0]);
  else openPicker(others.map((t) => ({ name: tabTitle(t), keys: folderOf(t.doc), run: () => void compareTabs(me, t) })), "Compare with…", "No other notes open.");
}

function tabMenu(tab: Tab, e: MouseEvent) {
  const items: MenuItem[] = [];
  const me = active;
  if (tab.kind === "note" && me?.kind === "note" && tab !== me) items.push({ title: `Compare "${tabTitle(me)}" with this`, run: () => void compareTabs(me, tab) }, "-");
  if (tab.kind === "note") items.push({ title: "Open in new window", run: () => void toNewWindow(tab) }, "-");
  items.push({ title: "Close", run: () => void closeTab(tab) }, { title: "Close other tabs", run: () => void closeOthers(tab) });
  contextMenu(e.clientX, e.clientY, items);
}

// Closing the window (or tab) with unsaved changes: the browser asks first. An untitled note is
// kept as a draft in the browser, so it does not need to.
window.addEventListener("beforeunload", (e) => {
  if (tabs.some((t) => t.kind === "note" && t.doc.path && noteDirty(t))) e.preventDefault();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && active?.kind === "note" && doc.path && dirty() && autosave()) void save();
});

// ------------------------------------------------------------------ reading view

const folds = new Map<string, boolean>();
let previous: { kind: string; html: string }[] | null = null;

/** Table widths and link targets on rendered Markdown (reading view and HTML export). */
function finishRendered(el: HTMLElement) {
  // Column widths stored above tables (<!-- col-widths: ... -->). Every table scrolls sideways in
  // a box of its own: wider than the note, it would otherwise be cut off with no way to see the rest.
  for (const t of el.querySelectorAll<HTMLTableElement>("table")) {
    if (t.closest(".wt-scroll")) continue;
    const stored = t.dataset.line ? widthsAbove(view.state.doc, +t.dataset.line + 1) : null;
    if (stored) applyWidths(t, stored.widths);
    if (t.dataset.line) applyCenter(t, !!alignAbove(view.state.doc, +t.dataset.line + 1));
    const wrap = document.createElement("div");
    wrap.className = "wt-scroll";
    t.replaceWith(wrap);
    wrap.appendChild(t);
  }
  for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  }
  hideBlockIds(el);
}

/** Block ids at the end of a paragraph, list item or cell ("Figure 1.1: Title ^fig-block") are
 *  not shown, as Obsidian's reading view does; the block keeps it, for links to find it. */
function hideBlockIds(el: HTMLElement) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const found: Text[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (/(?:^|\s)\^[A-Za-z0-9-]+\s*$/.test(n.textContent ?? "")) found.push(n as Text);
  for (const n of found) {
    if (n.parentElement?.closest("code, pre, .diagram")) continue;
    const block = n.parentElement?.closest<HTMLElement>("p, li, td, th, h1, h2, h3, h4, h5, h6");
    const end = (block?.textContent ?? "").trimEnd();
    if (!block || !end.endsWith((n.textContent ?? "").trimEnd())) continue; // not the block's end
    const m = /(?:^|\s)\^([A-Za-z0-9-]+)\s*$/.exec(n.textContent)!;
    n.textContent = n.textContent.slice(0, m.index).trimEnd();
    block.dataset.blockId = m[1].toLowerCase();
  }
}

const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** A file as a data: URL, so the exported page needs nothing next to it. */
async function dataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((ok) => {
      const fr = new FileReader();
      fr.onload = () => ok(fr.result as string);
      fr.onerror = () => ok(null);
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

// Page rules on top of app.css for the exported file (app.css sizes the editor's window).
const EXPORT_CSS = `
html, body { height: auto; overflow: visible; }
body { background: var(--background-primary); }
.export-page { padding: 32px clamp(16px, 5vw, 56px) 64px; }
.export-page .markdown-reading-view { padding-bottom: 0; }
.callout.foldable .callout-title { cursor: default; }
html { scroll-behavior: smooth; }
.export-page :is(h1, h2, h3, h4, h5, h6) { scroll-margin-top: 16px; }
/* Outline on the right, as in the editor: links to the headings, arrows fold (no scripts) */
.export-layout { display: flex; align-items: flex-start; min-height: 100vh; }
.export-layout > .export-page { flex: 1; min-width: 0; }
.export-outline { font-family: var(--font-text); position: sticky; top: 0; width: 260px; flex: none; max-height: 100vh; overflow: auto; box-sizing: border-box; }
.export-outline .outline { padding-top: 0; }
.export-outline a.tree-item-inner { color: inherit; text-decoration: none; flex: 1; }
.export-outline summary { list-style: none; }
.export-outline summary::-webkit-details-marker { display: none; }
.export-outline details:not([open]) > summary .tree-item-icon .svg-icon { transform: rotate(-90deg); }
.export-outline summary .tree-item-icon { cursor: pointer; }
@media (max-width: 900px) { .export-outline { display: none; } }
@media print { .export-page { padding: 0; } .export-outline { display: none; } }`;

/** Same-note links of the exported page point at the headings' ids (set by exportOutline). */
function exportLinks(box: HTMLElement) {
  const hs = [...box.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")];
  const texts = hs.map((h) => h.textContent ?? "");
  let blocks = 0;
  for (const a of box.querySelectorAll<HTMLAnchorElement>("a[data-href]")) {
    const id = blockIdOf(a.dataset.href!);
    if (id) {
      const el = box.querySelector<HTMLElement>(`[data-block-id="${id.toLowerCase()}"]`);
      if (el) {
        el.id ||= `block-${id.toLowerCase()}-${++blocks}`;
        a.setAttribute("href", "#" + el.id);
      }
      a.removeAttribute("title");
      continue;
    }
    const i = findHeadingIndex(texts, a.dataset.href!);
    if (i >= 0 && hs[i].id) a.setAttribute("href", "#" + hs[i].id);
    a.removeAttribute("title");
  }
}

/** A heading id from its text: lower case, words joined by "-", unique in the page. */
function headingId(text: string, used: Set<string>): string {
  const base = text.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "") || "section";
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

/**
 * The exported page's Outline: every heading gets an id, and a nested list links to them.
 * Headings with sub-headings are <details>, so their arrow folds them without a script.
 */
function exportOutline(box: HTMLElement): string {
  const used = new Set<string>();
  const hs = [...box.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6")];
  if (!hs.length) return "";
  const list = hs.map((h) => {
    if (!h.id) h.id = headingId(h.textContent ?? "", used);
    else used.add(h.id);
    return { level: +h.tagName[1], text: (h.textContent ?? "").trim(), id: h.id };
  });
  let out = "";
  const open: number[] = []; // levels of the <details> still open
  list.forEach((h, i) => {
    while (open.length && open[open.length - 1] >= h.level) {
      open.pop();
      out += "</div></details>";
    }
    const link = `<a class="tree-item-inner" href="#${escHtml(h.id)}" title="${escHtml(h.text)}">${escHtml(h.text)}</a>`;
    if (i + 1 < list.length && list[i + 1].level > h.level) {
      out += `<details class="tree-item" open><summary class="tree-item-self"><span class="tree-item-icon">${ICON.chevron}</span>${link}</summary><div class="tree-item-children">`;
      open.push(h.level);
    } else {
      out += `<div class="tree-item"><div class="tree-item-self"><span class="tree-item-icon"></span>${link}</div></div>`;
    }
  });
  out += "</div></details>".repeat(open.length);
  return [
    '<nav class="side-pane export-outline" aria-label="Outline">',
    '<div class="side-pane-header"><div class="side-pane-title">Outline</div></div>',
    `<div class="outline">${out}</div>`,
    "</nav>",
  ].join("\n");
}

/**
 * Export as HTML: one self-contained file that looks like the reading view (current theme).
 * Diagrams are inline SVG, images from the note's folder are embedded, styles are inline;
 * no scripts. Opens in any browser, also offline.
 */
/** The note rendered for an export, with its diagrams drawn and its images embedded. `whileShown`
 *  runs while it is still in the page (out of sight), laid out: as wide as `width`, in the light
 *  theme when `light`. */
async function renderForExport(opts: { light?: boolean; width?: number; vars?: Record<string, string>; whileShown?: (box: HTMLElement) => Promise<void> } = {}): Promise<HTMLElement> {
  const box = document.createElement("div");
  box.className = "markdown-reading-view markdown-rendered markdown-preview";
  const r = window.mdRender.render(text());
  setHtml(box, r.html);
  window.mdRender.callouts(box);
  finishRendered(box);
  // In the page while diagrams draw (they fill only attached blocks), out of sight.
  const stage = document.createElement("div");
  stage.className = `export-stage${opts.light ? " export-light" : ""}`;
  if (opts.width) stage.style.width = `${opts.width}px`;
  for (const [k, v] of Object.entries(opts.vars ?? {})) stage.style.setProperty(k, v);
  stage.appendChild(box);
  document.body.appendChild(stage);
  try {
    await window.mdRender.fillDiagrams(box, r.sources, { dark: opts.light ? false : isDark(), renderHdl, previous: null });
    box.querySelectorAll(".tg-tools").forEach((t) => t.remove()); // TinyGantt's scale buttons: for the page only
    for (const c of box.querySelectorAll(".callout.folded")) c.classList.remove("folded"); // all content shows
    if (opts.whileShown) await opts.whileShown(box);
  } finally {
    stage.remove();
  }
  for (const i of box.querySelectorAll<HTMLInputElement>("input[type=checkbox]")) i.setAttribute("disabled", "");
  for (const img of box.querySelectorAll<HTMLImageElement>("img[src]")) {
    const src = img.getAttribute("src")!;
    if (!src.startsWith("/doc/")) continue;
    const data = await dataUrl(src);
    if (data) img.src = data;
  }
  return box;
}

async function exportHtml() {
  const n = notice("Preparing the HTML page…");
  try {
    await buildAndWriteHtml(n);
  } catch (e) {
    n.set(`Export failed: ${(e as Error).message}`, "error");
  }
}

async function buildAndWriteHtml(n: Notice) {
  const box = await renderForExport();
  const css = await (await fetch("/static/app.css")).text();
  const name = title();
  markLinks(box);
  const outline = exportOutline(box);
  exportLinks(box);
  const html = [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escHtml(name)}</title>`,
    `<style>${css}${EXPORT_CSS}</style>`,
    "</head>",
    `<body class="theme-${isDark() ? "dark" : "light"}${flag(MONO, true) ? " mono-text" : ""}"">`,
    '<div class="export-layout">',
    '<div class="export-page">',
    `<div class="inline-title">${escHtml(name)}</div>`,
    box.outerHTML,
    "</div>",
    outline,
    "</div>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
  await writeExport(n, { html, name: `${name}.html`, path: doc.path });
}

/** Export as Word: the reading view's content in a .docx, with the template and fonts of its dialog. */
async function exportDocx() {
  const n = notice("Preparing the Word file…");
  try {
    let images: Awaited<ReturnType<typeof diagramsToImages>> = {};
    const box = await renderForExport({ light: true, width: pageTextWidth(), vars: wordStageVars(), whileShown: async (b) => {
        fitTables(b);
        images = await diagramsToImages(b);
      },
    });
    const name = title();
    const base64 = await buildDocx(box, name, images);
    await writeExport(n, { kind: "docx", base64, name: `${name}.docx`, path: doc.path });
  } catch (e) {
    n.set(`Export failed: ${(e as Error).message}`, "error");
  }
}

function renderReading() {
  const el = $("reading");
  const r = window.mdRender.render(text());
  previous = [...el.querySelectorAll<HTMLElement>(".diagram[data-kind]")].map((d) => ({ kind: d.dataset.kind!, html: d.innerHTML }));
  setHtml(el, r.html);
  window.mdRender.callouts(el, folds);
  finishRendered(el);
  markLinks(el);
  void window.mdRender.fillDiagrams(el, r.sources, {
    dark: isDark(),
    renderHdl,
    previous,
    onShow: (d, kind, src, failed) => {
      if (kind === "hdldiagram") hdlToolbar(d, src, failed, () => editHdl(+(d.dataset.line ?? 0), src));
    },
  });
}

$("reading").addEventListener("click", (e) => {
  const box = (e.target as HTMLElement).closest<HTMLInputElement>('li.task > input[type="checkbox"]');
  if (box) {
    e.preventDefault();
    const line = view.state.doc.line(+box.parentElement!.dataset.line! + 1);
    const m = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])\]/.exec(line.text);
    if (m) view.dispatch({ changes: { from: line.from + m[1].length, to: line.from + m[1].length + 1, insert: m[2] === " " ? "x" : " " } });
    return;
  }
  const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.internal-link");
  if (link) {
    e.preventDefault();
    if (link.dataset.href?.startsWith("#")) followLink(link.dataset.href);
    else status("Links to other notes open in Obsidian; this editor edits one file.");
  }
});

// ------------------------------------------------------------------ hdldiagram editor (Edit button)
// The HDLDiagram editor page (src/editorPage.ts) in a full-window frame, as the Obsidian plugin
// shows it: its /api/* calls are answered here, and Save writes the code back into this note.

type HdlPage = Window & { hdlEditor?: { isDirty(): boolean; confirmDiscard(): boolean } };
type HostWindow = Window & { __hdlEditorHosts?: Record<string, unknown> };
const HDL_HOST_KEY = "md";

/** Replace the whole note text with `next`, changing only the part that differs (keeps undo small). */
function setText(next: string) {
  const cur = text();
  let a = 0;
  while (a < cur.length && a < next.length && cur[a] === next[a]) a++;
  let b = 0;
  while (b < cur.length - a && b < next.length - a && cur[cur.length - 1 - b] === next[next.length - 1 - b]) b++;
  view.dispatch({ changes: { from: a, to: cur.length - b, insert: next.slice(a, next.length - b) } });
}

/** The block whose fence is on `line` with this code; anywhere in the note if it moved. */
function locate(line: number, source: string): BlockRef | null {
  const want = source.replace(/\s+$/, "");
  const same = (b: BlockRef | null) => (b && b.source.replace(/\s+$/, "") === want ? b : null);
  const all = text();
  return same(findBlock(all, line, line, source)) ?? same(findBlock(all, 0, view.state.doc.lines, source));
}

function editHdl(line: number, source: string) {
  let block = locate(line, source);
  if (!block) {
    status("Cannot find this diagram's code block in the note.", true);
    return;
  }
  const back = document.createElement("div");
  back.className = "modal-container hdl-edit";
  const box = document.createElement("div");
  box.className = "hdl-edit-modal";
  const frame = document.createElement("iframe");
  frame.title = "HDLDiagram editor";
  box.appendChild(frame);
  back.appendChild(box);

  const page = () => (frame.contentWindow as HdlPage | null)?.hdlEditor; // eslint-disable-line @typescript-eslint/no-unnecessary-type-assertion -- adds the page's hdlEditor type
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  const finish = () => {
    back.remove();
    document.removeEventListener("keydown", onKey, true);
    delete (window as HostWindow).__hdlEditorHosts?.[HDL_HOST_KEY];
    view.focus();
  };
  /** Esc, the backdrop and the page's Close: ask before dropping unsaved changes. */
  const close = () => {
    if (page()?.confirmDiscard() ?? true) finish();
  };

  ((window as HostWindow).__hdlEditorHosts ??= {})[HDL_HOST_KEY] = {
    dark: isDark(),
    close: finish, // the page already asked
    async call(path: string, body?: { source?: string }) {
      switch (path) {
        case "/api/render":
          return renderHdl(String(body?.source ?? ""));
        case "/api/library":
          return editorLibrary();
        case "/api/examples":
          return examples();
        case "/api/state":
          return { file: { path: title(), kind: "text", source: block!.source + "\n" } };
        case "/api/open":
          return { cancelled: true };
        case "/api/save": {
          const next = String(body?.source ?? "").replace(/\s+$/, "");
          // Re-read the note now, so edits made since the editor opened are never overwritten.
          setText(replaceBlock(text(), block!, next));
          block = { start: block!.start, source: next };
          // Save (or Ctrl+S) in the diagram editor saves the note too, as Ctrl+S does in the note.
          if (doc.path) await save(false, true);
          else status("Diagram updated in the note. Save the note (Ctrl+S) to choose where to write it.");
          return { path: title(), kind: "text" };
        }
      }
      throw new Error(`not available here: ${path}`);
    },
  };
  // The page is one document (scripts and styles inline), same-origin with this one.
  frame.srcdoc = editorDocument(HDL_HOST_KEY);
  back.addEventListener("mousedown", (e) => e.target === back && close());
  document.addEventListener("keydown", onKey, true);
  document.body.appendChild(back);
  frame.focus();
}

// ------------------------------------------------------------------ outline (headings)

const headings = (): Heading[] => noteHeadings(view.state);

const outlineFolds = new Set<number>(); // lines of folded headings
let outlineTimer = 0;
const outlineOpen = () => !$("outline-pane").hidden;
function scheduleOutline() {
  if (!outlineOpen()) return;
  window.clearTimeout(outlineTimer);
  outlineTimer = window.setTimeout(drawOutline, 300);
}

function goToHeading(h: Heading, flash = false) {
  const blink = (el: Element | null | undefined) => {
    if (!flash || !el) return;
    el.classList.remove("is-flashing");
    void (el as HTMLElement).offsetWidth; // restart the animation
    el.classList.add("is-flashing");
    window.setTimeout(() => el.classList.remove("is-flashing"), 1500);
  };
  if (body.classList.contains("mode-reading")) {
    // The block that starts on the line, or else the last one before it (a line inside a block).
    let el = $("reading").querySelector<HTMLElement>(`[data-line="${h.line}"]`);
    if (!el) for (const c of $("reading").querySelectorAll<HTMLElement>("[data-line]")) if (+c.dataset.line! <= h.line) el = c;
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
    blink(el);
    return;
  }
  const pos = view.state.doc.line(h.line + 1).from;
  view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 24 }) });
  view.focus();
  if (flash) window.requestAnimationFrame(() => blink((view.domAtPos(pos).node as HTMLElement).parentElement?.closest(".cm-line")));
}

// ------------------------------------------------------------------ links to headings
// [[#Heading]] and [text](#Heading) (see links.ts): Ctrl+click in editing, a click in reading.
// Alt+Left goes back to where the link was followed from, like a browser's Back.

const backStack: (() => void)[] = [];

function followLink(href: string): boolean {
  const id = blockIdOf(href);
  const line = id ? blockLines(view.state.doc).get(id.toLowerCase()) : undefined;
  const h = id ? (line === undefined ? undefined : { level: 0, text: "", line }) : findHeading(headings(), href);
  if (!h) {
    status(id ? `No block ^${id} in this note.` : `No heading "${href.replace(/^#/, "")}" in this note.`, true);
    return false;
  }
  // The page scrolls in .view-content (the editor grows with the note), in both views.
  const scroller = $("reading").closest<HTMLElement>(".view-content")!;
  const top = scroller.scrollTop;
  if (body.classList.contains("mode-reading")) {
    backStack.push(() => {
      setMode("reading");
      scroller.scrollTop = top;
    });
  } else {
    const head = view.state.selection.main.head;
    backStack.push(() => {
      setMode("editing");
      view.dispatch({ selection: { anchor: Math.min(head, view.state.doc.length) } });
      view.contentDOM.focus({ preventScroll: true });
      scroller.scrollTop = top;
      window.requestAnimationFrame(() => (scroller.scrollTop = top)); // after the editor has measured
    });
  }
  if (backStack.length > 50) backStack.shift();
  goToHeading(h, true);
  status("Alt+← goes back.");
  return true;
}

function goBack(): boolean {
  const back = backStack.pop();
  if (!back) return false;
  back();
  return true;
}

/** Typing [[# or ](# lists the note's headings. */
function headingCompletions(ctx: CompletionContext): CompletionResult | null {
  const wiki = ctx.matchBefore(/\[\[#[^\]|#\n]*/);
  const md = wiki ? null : ctx.matchBefore(/\]\(#[^)\s]*/);
  const m = wiki ?? md;
  if (!m) return null;
  const from = m.from + 3;
  return {
    from,
    validFor: wiki ? /^[^\]|#\n]*$/ : /^[^)\s]*$/,
    options: headings().map((h) => {
      const label = linkText(h.text);
      const insert = wiki ? label : mdTarget(h.text);
      const close = wiki ? "]]" : ")";
      return {
        label,
        detail: "H" + h.level,
        apply: (v: EditorView, _c: unknown, a: number, b: number) => {
          const after = v.state.sliceDoc(b, b + close.length) === close;
          const end = a + insert.length + close.length;
          v.dispatch({ changes: { from: a, to: b, insert: after ? insert : insert + close }, selection: { anchor: end } });
        },
      };
    }),
  };
}

/** Right-click a heading in the outline: put a link to it in the note, or copy one. */
function outlineMenu(e: MouseEvent, h: Heading) {
  e.preventDefault();
  const link = `[[#${linkText(h.text)}]]`;
  contextMenu(e.clientX, e.clientY, [
    {
      title: "Insert link at cursor",
      run: () => {
        setMode("editing");
        const r = view.state.selection.main;
        view.dispatch({ changes: { from: r.from, to: r.to, insert: link }, selection: { anchor: r.from + link.length } });
        view.focus();
      },
    },
    {
      title: "Copy link",
      run: () => void navigator.clipboard.writeText(link).then(() => status(`Copied ${link}`)),
    },
  ]);
}

/** Selected text as a link to a heading: [[#Heading|text]], or [[#Heading]] when the text is the
 *  heading's; [text](#Heading) when the text has characters a wiki link cannot hold. */
function linkSelection(h: Heading) {
  const r = view.state.selection.main;
  const shown = view.state.sliceDoc(r.from, r.to);
  const target = linkText(h.text);
  const link =
    !shown.trim() || shown.trim() === target ? `[[#${target}]]`
    : /[|[\]]/.test(shown) ? `[${shown.replace(/([[\]])/g, "\\$1")}](#${mdTarget(h.text)})`
    : `[[#${target}|${shown}]]`;
  view.dispatch({ changes: { from: r.from, to: r.to, insert: link }, selection: { anchor: r.from + link.length } });
  view.focus();
}

/** Points the link at `pos` (in its source) to another heading. */
function retarget(pos: number, h: Heading) {
  const line = view.state.doc.lineAt(pos);
  for (const m of line.text.matchAll(LINK_RE)) {
    if (line.from + m.index > pos || line.from + m.index + m[0].length < pos) continue;
    const part = targetPart(m);
    const insert = part.md ? mdTarget(h.text) : linkText(h.text);
    view.dispatch({ changes: { from: line.from + part.from, to: line.from + part.to, insert } });
    status(`Link now goes to "${h.text}".`);
    return;
  }
}

/** Right-click in the note: Cut / Copy / Paste; on a link to a heading, go there (a broken one:
 *  point it at a heading); Link to heading › (over the selected text, or at the cursor); Figures
 *  and tables ›. A right-click away from the selection puts the cursor there first, as Obsidian. */
function editorMenu(e: MouseEvent) {
  if (e.defaultPrevented) return; // a table cell's own menu
  const items: MenuItem[] = [];
  const link = (e.target as HTMLElement).closest<HTMLElement>("[data-href]");
  const list = headings();
  const top = Math.min(...list.map((h) => h.level));
  const tree = (run: (h: Heading) => void): MenuItem[] => list.map((h) => ({ title: h.text, indent: h.level - top, run: () => run(h) }));
  const r = view.state.selection.main;
  const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
  const onSelection = !r.empty && pos !== null && pos >= r.from && pos <= r.to;
  if (!onSelection && pos !== null && !link) view.dispatch({ selection: { anchor: pos } });
  if (link?.classList.contains("is-unresolved")) {
    // A broken link: pick the heading it should go to.
    const at = view.posAtDOM(link);
    if (list.length) items.push({ title: "Point this link to heading", items: tree((h) => retarget(at, h)) });
  } else if (link) items.push({ title: blockIdOf(link.dataset.href!) ? "Go to caption" : "Go to heading", run: () => followLink(link.dataset.href!) });
  const sel = view.state.selection.main;
  if (!link) {
    const centered = centerAround(view.state, sel.from, sel.to) !== null;
    items.push({ title: centered ? "Align left" : "Align center", run: () => (toggleCenter(view), view.focus()) });
  }
  if (!link && list.length && !view.state.sliceDoc(sel.from, sel.to).includes("\n")) {
    items.push({ title: sel.empty ? "Link to heading" : "Link selection to heading", items: tree(linkSelection) });
  }
  const captions = captionMenu();
  if (captions) items.push(captions);
  e.preventDefault();
  contextMenu(e.clientX, e.clientY, [...clipboardItems(), ...(items.length ? ["-" as const, ...items] : [])]);
}
view.contentDOM.addEventListener("contextmenu", editorMenu);

/** Same-note links in rendered HTML: target as data-href, red when no heading matches. */
function markLinks(root: HTMLElement) {
  const list = headings().map((h) => h.text);
  for (const a of root.querySelectorAll<HTMLAnchorElement>('a.internal-link[data-href^="#"], a[href^="#"]:not(.tag)')) {
    const href = a.dataset.href ?? a.getAttribute("href")!;
    a.dataset.href = href;
    a.classList.add("internal-link");
    a.classList.toggle("is-unresolved", blockIdOf(href) ? !linkFound(view.state, href) : findHeadingIndex(list, href) < 0);
  }
}

function drawOutline() {
  if (!outlineOpen()) return;
  const root = $("outline");
  const list = headings();
  root.replaceChildren();
  if (!list.length) {
    root.append(make("div", "outline-empty", "No headings in this note."));
    return;
  }
  // Nest by level: each heading holds the following ones with a deeper level.
  const stack: { level: number; box: HTMLElement }[] = [{ level: 0, box: root }];
  list.forEach((h, i) => {
    while (stack[stack.length - 1].level >= h.level) stack.pop();
    const parent = stack[stack.length - 1].box;
    const hasKids = i + 1 < list.length && list[i + 1].level > h.level;
    const item = document.createElement("div");
    item.className = "tree-item";
    const self = document.createElement("div");
    self.className = "tree-item-self";
    self.title = h.text;
    const arrow = document.createElement("span");
    arrow.className = "tree-item-icon";
    if (hasKids) setHtml(arrow, ICON.chevron);
    const label = document.createElement("span");
    label.className = "tree-item-inner";
    label.textContent = h.text;
    self.append(arrow, label);
    const kids = document.createElement("div");
    kids.className = "tree-item-children";
    item.append(self, kids);
    if (outlineFolds.has(h.line)) item.classList.add("is-collapsed");
    arrow.addEventListener("click", (e) => {
      e.stopPropagation();
      if (item.classList.toggle("is-collapsed")) outlineFolds.add(h.line);
      else outlineFolds.delete(h.line);
    });
    self.addEventListener("click", () => goToHeading(h));
    self.addEventListener("contextmenu", (e) => outlineMenu(e, h));
    parent.appendChild(item);
    stack.push({ level: h.level, box: kids });
  });
}

// Heading numbers, as the Hongdian plugin writes them: "# 1 Title", "## 1.1 Part". Numbering
// starts at the highest heading level in the note, a single top heading included. Numbers
// already there (this button's, or typed by hand) are replaced, so pressing it again after
// editing renumbers.
const NUMBER = /^\d+(?:\.\d+)*\.?[ \t]+/;

function numberHeadings(remove = false) {
  if (body.classList.contains("mode-reading")) setMode("editing");
  const list = headings();
  // Captions too ("Figure: Title" → "Figure 1.1: Title"), with the links to them, as Hongdian does.
  const text = view.state.doc.toString();
  const scanned = scan(text);
  const labels = captionLabels();
  const captions = captionEdits(text, scanned.headings, scanned.skip, labels, remove);
  if (!list.length && !captions.captions.length) {
    status("No headings or captions to number.");
    return;
  }
  const top = Math.min(...list.map((h) => h.level));
  const counters: number[] = [];
  const changes: { from: number; to: number; insert: string }[] = [];
  for (const h of list) {
    const line = view.state.doc.line(h.line + 1);
    // Where the heading's text starts: after '## ' (ATX) or the indent (setext).
    const lead = /^\s*#{1,6}[ \t]+/.exec(line.text)?.[0] ?? /^\s*/.exec(line.text)![0];
    const from = line.from + lead.length;
    const old = NUMBER.exec(line.text.slice(lead.length))?.[0] ?? "";
    let insert = "";
    if (!remove && h.level >= top) {
      const depth = h.level - top;
      counters.length = depth + 1;
      for (let i = 0; i < depth; i++) counters[i] ??= 0; // a skipped level counts as 0 (1.0.1)
      counters[depth] = (counters[depth] ?? 0) + 1;
      insert = counters.join(".") + " ";
    }
    if (old !== insert) changes.push({ from, to: from + old.length, insert });
  }
  changes.push(...captions.edits);
  if (flag("links", true)) {
    changes.push(...captionLinkEdits(text, captions.shown, labels, pointsHere(doc), scanned.skip));
    // Also when nothing changed here: another tab may have a new link to a caption.
    if (captions.shown.size) queueOtherLinks(new Map(), captions.shown, labels);
  }
  changes.sort((a, b) => a.from - b.from);
  // One step: Ctrl+Z undoes it all, with the links to the headings that headingRenames updates.
  if (changes.length) view.dispatch({ changes, userEvent: NUMBER_EVENT });
  status(remove ? (changes.length ? "Numbers removed" : "No numbers to remove") : changes.length ? "Headings and captions numbered" : "Numbers are up to date");
}

// ------------------------------------------------------------------ figure and table captions
// As the Hongdian plugin (src/hongdian/captions.ts): "Figure 1.1: Title ^fig-block", numbered by
// Number headings, added and linked to from the right-click menu.

/** The words that start a caption; none when captions are turned off. */
function captionLabels(): string[] {
  return flag("captions", true) ? parseLabels(settings.get("caption-labels", DEFAULT_LABELS)) : [];
}

/** Edits made as one step; the cursor goes to `cursor` (in the note after them). */
function applyCaptionEdits(edits: Edit[], cursor: number, shown: Map<string, string>) {
  view.dispatch({ changes: [...edits].sort((a, b) => a.from - b.from), selection: { anchor: cursor }, scrollIntoView: true });
  view.focus();
  if (flag("links", true)) queueOtherLinks(new Map(), shown, captionLabels());
}

/** Adds a numbered caption for the block at the cursor, ready for its title. */
function addCaptionHere(label: string) {
  const text = view.state.doc.toString();
  const added = addCaption(text, view.state.selection.main.head, label, newCaptionId(text, label), captionLabels(), flag("links", true) ? pointsHere(doc) : null);
  applyCaptionEdits(added.edits, added.cursor, added.shown);
}

function noteCaptions(): Caption[] {
  const text = view.state.doc.toString();
  const { headings: hs, skip } = scan(text);
  return captionEdits(text, hs, skip, captionLabels()).captions;
}

/** A link to the caption, at the cursor or over the selected text. */
function linkCaption(index: number, label: string) {
  const text = view.state.doc.toString();
  const { from, to } = view.state.selection.main;
  const added = addCaptionLink(text, from, to, index, newCaptionId(text, label), captionLabels(), flag("links", true) ? pointsHere(doc) : null);
  applyCaptionEdits(added.edits, added.cursor, added.shown);
}

/** The right-click submenu for captions: add one for each label, and links to those there are. */
function captionMenu(): MenuItem | null {
  const labels = captionLabels();
  if (!labels.length) return null;
  const all = noteCaptions();
  const items: MenuItem[] = labels.map((label) => ({ title: `Add ${label}`, run: () => addCaptionHere(label) }));
  const links: MenuItem[] = [];
  for (const label of labels) {
    const list = all.map((c, i) => ({ c, i })).filter(({ c }) => c.label === label);
    if (!list.length) continue; // nothing to link to yet
    links.push({
      title: `Link to ${label}`,
      items: list.map(({ c, i }) => ({ title: c.title ? `${c.shown}: ${c.title}` : c.shown, run: () => linkCaption(i, label) })),
    });
  }
  if (links.length) items.push("-", ...links);
  return { title: "Figures and tables", items };
}

/** Cut, Copy and Paste: the editor's own menu replaces the browser's. */
function clipboardItems(): MenuItem[] {
  const r = view.state.selection.main;
  const items: MenuItem[] = [];
  if (!r.empty) {
    const sel = view.state.sliceDoc(r.from, r.to);
    items.push(
      {
        title: "Cut",
        run: () =>
          void navigator.clipboard.writeText(sel).then(() => {
            view.dispatch({ changes: { from: r.from, to: r.to }, userEvent: "delete.cut" });
            view.focus();
          }),
      },
      { title: "Copy", run: () => void navigator.clipboard.writeText(sel).then(() => view.focus()) },
    );
  }
  items.push({
    title: "Paste",
    run: () =>
      void navigator.clipboard.readText().then(
        (t) => {
          view.dispatch(view.state.replaceSelection(t), { userEvent: "input.paste", scrollIntoView: true });
          view.focus();
        },
        () => status("Paste with Ctrl+V: this page may not read the clipboard.", true),
      ),
  });
  return items;
}

/** The table the cursor is in: its stored column widths are removed (automatic layout again). */
function resetTableWidths() {
  const pos = view.state.selection.main.head;
  for (let n: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, -1); n; n = n.parent) {
    if (n.name !== "Table") continue;
    const header = view.state.doc.lineAt(n.from).number;
    if (!widthsAbove(view.state.doc, header)) break;
    writeWidths(view, header, null);
    status("Column widths reset");
    return;
  }
  status("Put the cursor in a table that has column widths (set by dragging a column edge).");
}

// ------------------------------------------------------------------ formatting toolbar

interface FormatButton {
  label: string; // icon (svg) or glyph html
  title: string;
  run: (v: EditorView) => boolean;
  active: (s: EditorState) => boolean;
}

const glyph = (html: string) => `<span class="fmt-glyph">${html}</span>`;
const inl = (k: InlineKind, label: string, title: string): FormatButton => ({ label, title, run: toggleInline(k), active: (s) => inlineActive(s, k) });
const lin = (k: LineKind, label: string, title: string): FormatButton => ({ label, title, run: toggleLine(k), active: (s) => lineActive(s, k) });

/** Groups of buttons, separated by a thin line. Built in setupChrome (ICON is defined below). */
let formatGroups: FormatButton[][] = [];
const formatEls: [HTMLElement, FormatButton][] = [];

function buildFormatBar() {
  formatGroups = [
    [
      inl("bold", glyph("<b>B</b>"), "Bold (Ctrl+B)"),
      inl("italic", glyph("<i>I</i>"), "Italic (Ctrl+I)"),
      inl("strike", glyph("<s>S</s>"), "Strikethrough (Ctrl+Shift+X)"),
      inl("highlight", ICON.highlight, "Highlight (Ctrl+Shift+H)"),
      inl("code", ICON.code, "Inline code (Ctrl+`)"),
      { label: ICON.link, title: "Link (Ctrl+K)", run: toggleLink, active: linkActive },
    ],
    [lin("h1", glyph("H1"), "Heading 1"), lin("h2", glyph("H2"), "Heading 2"), lin("h3", glyph("H3"), "Heading 3")],
    [
      lin("bullet", ICON.bullets, "Bullet list"),
      lin("numbered", ICON.number, "Numbered list"),
      lin("task", ICON.task, "Task list"),
      lin("quote", ICON.quote, "Quote"),
      { label: ICON.codeBlock, title: "Code block", run: toggleCodeBlock, active: codeBlockActive },
    ],
    [
      { label: ICON.callout, title: "Insert callout", run: insertCallout, active: () => false },
      { label: ICON.table, title: "Insert table", run: insertTable, active: () => false },
    ],
  ];
  const bar = $("format-bar");
  bar.replaceChildren();
  formatGroups.forEach((group, i) => {
    if (i) bar.appendChild(Object.assign(document.createElement("span"), { className: "fmt-sep" }));
    for (const b of group) {
      const el = document.createElement("button");
      el.className = "clickable-icon fmt-btn";
      setHtml(el, b.label);
      el.title = b.title;
      el.setAttribute("aria-label", b.title);
      el.addEventListener("mousedown", (e) => e.preventDefault()); // keep the editor's selection
      el.addEventListener("click", () => {
        if (body.classList.contains("mode-reading")) return;
        b.run(view);
        view.focus();
      });
      bar.appendChild(el);
      formatEls.push([el, b]);
    }
  });
  updateFormatBar();
}

/** Light the buttons whose format is at the cursor. */
function updateFormatBar() {
  for (const [el, b] of formatEls) el.classList.toggle("is-active", b.active(view.state));
}

function setFormatBar(on: boolean) {
  settings.set("formatbar", on ? "1" : "0");
  $("format-bar").hidden = !on;
}

// ------------------------------------------------------------------ outline width

const PANE_MIN = 160;
const PANE_DEFAULT = 260;

function setPaneWidth(w: number) {
  // Keep at least 300 px for the note.
  const max = Math.max(PANE_MIN, window.innerWidth - 300);
  const width = Math.round(Math.min(max, Math.max(PANE_MIN, w)));
  $("outline-pane").style.setProperty("--side-pane-width", `${width}px`);
  return width;
}

/** Drag the outline's left edge to resize it; double-click goes back to the default width. */
function setupPaneResize() {
  const pane = $("outline-pane");
  const grip = $("outline-resize");
  setPaneWidth(+settings.get("outline-width", String(PANE_DEFAULT)));
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    grip.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const startW = pane.getBoundingClientRect().width;
    body.classList.add("pane-resizing");
    const move = (ev: PointerEvent) => setPaneWidth(startW + (startX - ev.clientX));
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      body.classList.remove("pane-resizing");
      settings.set("outline-width", String(Math.round(pane.getBoundingClientRect().width)));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("dblclick", () => settings.set("outline-width", String(setPaneWidth(PANE_DEFAULT))));
}

function setOutline(on: boolean) {
  settings.set("outline", on ? "1" : "0");
  $("outline-pane").hidden = !on;
  $("btn-outline").classList.toggle("is-active", on);
  if (on) drawOutline();
}

/** Collapse all; when everything is collapsed already, expand all (Obsidian's toggle). */
function foldOutline() {
  const items = [...$("outline").querySelectorAll<HTMLElement>(".tree-item")].filter((i) => i.querySelector(".tree-item-children > .tree-item"));
  const fold = items.some((i) => !i.classList.contains("is-collapsed"));
  outlineFolds.clear();
  if (fold) for (const h of headings()) outlineFolds.add(h.line);
  drawOutline();
}

// ------------------------------------------------------------------ view state

function setMode(mode: "editing" | "reading") {
  body.classList.toggle("mode-reading", mode === "reading");
  $("editor").hidden = mode === "reading";
  $("reading").hidden = mode !== "reading";
  const btn = $("btn-mode");
  setHtml(btn, mode === "reading" ? ICON.pencil : ICON.book);
  btn.setAttribute("aria-label", mode === "reading" ? "Current view: reading. Click to edit (Ctrl+E)" : "Current view: editing. Click to read (Ctrl+E)");
  btn.title = btn.getAttribute("aria-label")!;
  settings.set("mode", mode);
  if (mode === "reading") renderReading();
  else view.focus();
}
const toggleMode = () => setMode(body.classList.contains("mode-reading") ? "editing" : "reading");

function setSource(on: boolean) {
  settings.set("source", on ? "1" : "0");
  view.dispatch({ effects: lpConf.reconfigure(on ? [] : livePreview()) });
  body.classList.toggle("source-mode", on);
  status(on ? "Source mode" : "Live Preview");
}
function setNumbers(on: boolean) {
  settings.set("lines", on ? "1" : "0");
  view.dispatch({ effects: numbersConf.reconfigure(on ? lineNumbers() : []) });
}
function setReadable(on: boolean) {
  settings.set("readable", on ? "1" : "0");
  body.classList.toggle("readable-line-width", on);
  view.requestMeasure();
}
// Its own setting name: on by default, also where an older version saved it as off.
const MONO = "font-mono";
/** Monospace font for the note text (every character the same width, so columns line up). */
function setMono(on: boolean) {
  settings.set(MONO, on ? "1" : "0");
  body.classList.toggle("mono-text", on);
  $("btn-mono").classList.toggle("is-active", on);
  view.requestMeasure();
}
function setTheme(dark: boolean) {
  settings.set("theme", dark ? "dark" : "light");
  body.classList.toggle("theme-dark", dark);
  body.classList.toggle("theme-light", !dark);
  view.dispatch({ effects: refreshWidgets.of(null) });
  if (body.classList.contains("mode-reading")) renderReading();
}

function exportPdf() {
  setMode("reading");
  window.setTimeout(() => window.print(), 400);
}

// ------------------------------------------------------------------ links in other tabs
// When a heading is renamed or renumbered, the links to it in the other open tabs
// ([[Note#Heading]], ![[Note#Heading]], [text](Note.md#Heading)) get its new text a moment after
// typing stops, as the Hongdian plugin updates the vault's other notes. Files that are not open
// are not changed.

/** How long typing must pause before links in other tabs are updated. */
const OTHER_LINKS_DELAY = 1500;
const tabIds = new WeakMap<NoteTab, string>();
let lastTabId = 0;
function tabId(t: NoteTab): string {
  let id = tabIds.get(t);
  if (!id) tabIds.set(t, (id = String(++lastTabId)));
  return id;
}
const noteTabs = () => tabs.filter((t): t is NoteTab => t.kind === "note");
const tabById = (id: string) => noteTabs().find((t) => tabId(t) === id);

/** A link's note part as a note name: "folder/My%20Note.md" → "my note". */
const linkName = (path: string) => {
  let p = path;
  try {
    p = decodeURIComponent(p);
  } catch {
    // as written
  }
  return (p.split(/[\\/]/).pop() ?? "").replace(/\.md$/i, "").trim().toLowerCase();
};
const noteName = (d: Doc) => linkName(d.name);

/** Does a link's note part ("" for none) name this note? */
function pointsHere(d: Doc) {
  return (path: string) => path === "" || linkName(path) === noteName(d);
}

const otherLinks = new OtherNoteLinks({
  linkingNotes: (id) => noteTabs().map(tabId).filter((other) => other !== id),
  resolve: (path) => {
    const t = noteTabs().find((n) => noteName(n.doc) === linkName(path));
    return t ? tabId(t) : null;
  },
  process: (id, fn) => {
    const t = tabById(id);
    if (!t) return Promise.resolve(); // closed since
    const old = noteText(t);
    const now = fn(old);
    if (now === old) return Promise.resolve();
    // The changed middle only, so the cursor and the rest of the history stay as they are.
    let a = 0;
    while (a < old.length && a < now.length && old[a] === now[a]) a++;
    let b = 0;
    while (b < old.length - a && b < now.length - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++;
    const spec = { changes: { from: a, to: old.length - b, insert: now.slice(a, now.length - b) }, userEvent: "links" };
    if (t === active) view.dispatch(spec);
    else t.state = t.state.update(spec).state;
    refreshTab(t);
    return Promise.resolve();
  },
});
let otherLinksTimer = 0;

function queueOtherLinks(renames: Map<string, string>, captions?: Map<string, string>, labels: string[] = []) {
  if (active?.kind !== "note" || !flag("other-links", true) || noteTabs().length < 2) return;
  otherLinks.add(tabId(active), renames);
  if (captions) otherLinks.addCaptions(tabId(active), captions, labels);
  window.clearTimeout(otherLinksTimer);
  otherLinksTimer = window.setTimeout(() => {
    void otherLinks.flush().then((n) => n && status(`Updated links in ${n} other ${n === 1 ? "tab" : "tabs"}`));
  }, OTHER_LINKS_DELAY);
}

function setFlag(key: string, on: boolean, onMsg: string, offMsg: string) {
  settings.set(key, on ? "1" : "0");
  status(on ? onMsg : offMsg);
}

// ------------------------------------------------------------------ commands, menu, palette

interface Command {
  id: string;
  name: string;
  keys?: string;
  run: () => void;
  checked?: () => boolean;
  /** Also for a comparison tab (the others work on a note). */
  anyTab?: boolean;
}

const commands: Command[] = [
  { id: "new", name: "Create new note", keys: "Ctrl+N", run: newNote, anyTab: true },
  { id: "open", name: "Open file…", keys: "Ctrl+O", run: () => void openNote(), anyTab: true },
  { id: "close", name: "Close tab", keys: "Ctrl+W", run: () => active && void closeTab(active), anyTab: true },
  { id: "next-tab", name: "Next tab", keys: "Ctrl+Tab", run: () => stepTab(1), anyTab: true },
  { id: "prev-tab", name: "Previous tab", keys: "Ctrl+Shift+Tab", run: () => stepTab(-1), anyTab: true },
  { id: "compare", name: "Compare with another tab…", run: compareWith },
  // Ctrl+S saves at once, without asking, even over a version another program saved meanwhile.
  { id: "save", name: "Save", keys: "Ctrl+S", run: () => void save(false, true) },
  {
    id: "autosave",
    name: "Auto-save",
    run: () => {
      settings.set("autosave", autosave() ? "0" : "1");
      status(autosave() ? "Auto-save on: changes are saved a moment after you stop typing" : "Auto-save off: Ctrl+S saves");
      if (autosave() && dirty()) void save();
    },
    checked: autosave,
  },
  { id: "save-as", name: "Save as…", keys: "Ctrl+Shift+S", run: () => void save(true) },
  { id: "mode", name: "Toggle reading view", keys: "Ctrl+E", run: toggleMode },
  { id: "source", name: "Toggle Live Preview / Source mode", run: () => setSource(!flag("source", false)), checked: () => flag("source", false) },
  { id: "lines", name: "Show line numbers", run: () => setNumbers(!flag("lines", false)), checked: () => flag("lines", false) },
  { id: "readable", name: "Readable line length", run: () => setReadable(!flag("readable", false)), checked: () => flag("readable", false) },
  { id: "mono", name: "Monospace font", run: () => setMono(!flag(MONO, true)), checked: () => flag(MONO, true) },
  { id: "outline", name: "Show outline", keys: "Ctrl+Shift+O", run: () => setOutline(!outlineOpen()), checked: () => outlineOpen() },
  { id: "reload", name: "Reload from disk", keys: "Ctrl+R", run: () => void reload() },
  { id: "reset-widths", name: "Reset column widths of the table at the cursor", run: resetTableWidths },
  { id: "formatbar", name: "Formatting toolbar", run: () => setFormatBar(!flag("formatbar", true)), checked: () => flag("formatbar", true) },
  { id: "center", name: "Align center / align left (the selected lines)", run: () => (setMode("editing"), toggleCenter(view), view.focus()) },
  { id: "number", name: "Number headings", run: () => numberHeadings() },
  { id: "unnumber", name: "Remove heading numbers", run: () => numberHeadings(true) },
  {
    id: "captions",
    name: "Number figures and tables too",
    run: () => setFlag("captions", !flag("captions", true), "Number headings also numbers Figure, Table, 図, 表 captions", "Captions are left as they are"),
    checked: () => flag("captions", true),
  },
  {
    id: "hide-ids",
    name: "Hide caption ids while editing",
    run: () => {
      setFlag("hide-ids", !flag("hide-ids", true), "Caption block ids hidden until the cursor is on the line", "Caption block ids shown");
      view.dispatch({}); // redraw
    },
    checked: () => flag("hide-ids", true),
  },
  {
    id: "links",
    name: "Update links when a heading changes",
    run: () => setFlag("links", !flag("links", true), "Links follow their headings", "Links no longer follow their headings"),
    checked: () => flag("links", true),
  },
  {
    id: "other-links",
    name: "Also in other open tabs",
    run: () => setFlag("other-links", !flag("other-links", true), "Links in other tabs follow headings", "Links in other tabs are left as they are"),
    checked: () => flag("other-links", true),
  },
  { id: "theme", name: "Toggle light / dark theme", run: () => setTheme(!isDark()), anyTab: true },
  { id: "about", name: "About SimpleMarkdownEditor (version)", run: () => void about(), anyTab: true },
  { id: "search", name: "Search in this note", keys: "Ctrl+F", run: () => (setMode("editing"), openSearchPanel(view)) },
  { id: "html", name: "Export as HTML…", run: () => void exportHtml() },
  { id: "docx", name: "Export as Word (.docx)…", run: () => openWordExport(status, () => void exportDocx()) },
  { id: "pdf", name: "Export to PDF / print", run: exportPdf },
];
const cmd = (id: string) => commands.find((c) => c.id === id)!;

/** Which build this is: the version, the commit it was built from, and when. */
async function about() {
  type Info = { kind?: string; version?: string; commit?: string; dirty?: boolean; built?: string };
  let i: Info;
  try {
    i = await api<Info>("/api/version");
  } catch {
    i = {};
  }
  const commit = i.commit ? i.commit + (i.dirty ? " (plus changes not committed)" : "") : "unknown";
  const lines = [
    `SimpleMarkdownEditor ${i.version ?? ""}`.trim(),
    "",
    i.kind === "source" ? "Running from source (editor.py)." : "Program: SimpleMarkdownEditor.exe",
    `Commit: ${commit}`,
  ];
  if (i.built) lines.push(`Built: ${i.built}`);
  alert(lines.join("\n"));
}

/** Runs a command; one for notes does nothing in a comparison tab (it would act on a hidden note). */
function runCmd(c: Command) {
  if (diffActive() && !c.anyTab) status(`${c.name}: switch to a note tab first.`, true);
  else c.run();
}

let menu: HTMLElement | null = null;
function closeMenu() {
  menu?.remove();
  menu = null;
}
function openMenu(anchor: HTMLElement, ids: string[]) { // "-" = separator
  closeMenu();
  menu = document.createElement("div");
  menu.className = "menu";
  for (const id of ids) {
    if (id === "-") {
      menu.appendChild(Object.assign(document.createElement("div"), { className: "menu-separator" }));
      continue;
    }
    const c = cmd(id);
    const item = document.createElement("div");
    item.className = "menu-item";
    const check = make("span", "menu-item-check");
    if (c.checked?.()) setHtml(check, ICON.check);
    item.append(check, make("span", "menu-item-title", c.name), make("span", "menu-item-keys", c.keys ?? ""));
    item.addEventListener("click", () => {
      closeMenu();
      runCmd(c);
    });
    menu.appendChild(item);
  }
  document.body.appendChild(menu);
  const r = anchor.getBoundingClientRect();
  menu.style.top = `${r.bottom + 4}px`;
  menu.style.left = `${Math.max(8, r.right - menu.offsetWidth)}px`;
}
document.addEventListener("mousedown", (e) => menu && !menu.contains(e.target as Node) && closeMenu(), true);
document.addEventListener("keydown", (e) => {
  if (menu && e.key === "Escape") {
    e.preventDefault();
    closeMenu();
  }
});

function openPalette() {
  const shown = commands.filter((c) => !diffActive() || c.anyTab);
  openPicker(
    shown.map((c) => ({ name: c.name + (c.checked ? (c.checked() ? "  (on)" : "  (off)") : ""), keys: c.keys, run: c.run })),
    "Type a command…",
    "No commands found.",
  );
}

/** A list to choose from, filtered as you type (the command palette, Compare with). */
function openPicker(items: { name: string; keys?: string; run: () => void }[], placeholder: string, empty: string) {
  closeMenu();
  const back = $("palette");
  const input = $<HTMLInputElement>("palette-input");
  const list = $("palette-list");
  let sel = 0;
  let shown: typeof items = [];
  const draw = () => {
    const q = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    shown = items.filter((c) => q.every((w) => c.name.toLowerCase().includes(w)));
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.replaceChildren();
    shown.forEach((c, i) => {
      const row = document.createElement("div");
      row.className = `suggestion-item${i === sel ? " is-selected" : ""}`;
      row.append(make("span", "suggestion-title", c.name), make("span", "suggestion-keys", c.keys ?? ""));
      row.addEventListener("mousemove", () => {
        if (sel !== i) {
          sel = i;
          draw();
        }
      });
      row.addEventListener("click", () => choose(i));
      list.appendChild(row);
    });
    if (!shown.length) list.append(make("div", "suggestion-empty", empty));
  };
  const close = () => {
    back.hidden = true;
    input.onkeydown = null;
    input.oninput = null;
  };
  const choose = (i: number) => {
    const c = shown[i];
    close();
    c?.run();
  };
  input.value = "";
  input.placeholder = placeholder;
  back.hidden = false;
  input.oninput = () => {
    sel = 0;
    draw();
  };
  input.onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % Math.max(1, shown.length);
      draw();
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(sel);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
      if (!diffActive()) view.focus();
    }
  };
  back.onmousedown = (e) => e.target === back && close();
  draw();
  input.focus();
}

// ------------------------------------------------------------------ icons (simple line icons)

const svg = (d: string) => `<svg viewBox="0 0 24 24" class="svg-icon" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  newNote: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><path d="M12 12v6M9 15h6"/>'),
  open: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1"/><path d="M3 7v11a2 2 0 0 0 2 2h13l3-9H7l-4 9"/>'),
  save: svg('<path d="M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v5h8"/><path d="M7 21v-7h10v7"/>'),
  palette: svg('<path d="M9 6H7a3 3 0 1 0 3 3v6a3 3 0 1 0 3-3H9V9h6v6a3 3 0 1 0 3-3h-2V9a3 3 0 1 0-3-3v3"/>'),
  theme: svg('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>'),
  book: svg('<path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>'),
  pencil: svg('<path d="M16 3l5 5L8 21H3v-5z"/><path d="M13 6l5 5"/>'),
  more: svg('<circle cx="12" cy="5" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="12" cy="19" r="1"/>'),
  file: svg('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>'),
  check: svg('<path d="M5 12l5 5L20 7"/>'),
  mono: svg('<path d="M4 7V4h16v3M9 20h6M12 4v16"/>'),
  outline: svg('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>'),
  number: svg('<path d="M10 6h11M10 12h11M10 18h11"/><path d="M4 6h1v4M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>'),
  reload: svg('<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>'),
  highlight: svg('<path d="M4 20h16"/><path d="M14.5 4.5l5 5-8 8H6.5v-5z"/>'),
  code: svg('<path d="M9 7l-5 5 5 5M15 7l5 5-5 5"/>'),
  link: svg('<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>'),
  bullets: svg('<path d="M9 6h12M9 12h12M9 18h12"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),
  task: svg('<rect x="3" y="4" width="6" height="6" rx="1"/><path d="M4.5 7l1.2 1.2L8 5.8"/><rect x="3" y="14" width="6" height="6" rx="1"/><path d="M12 7h9M12 17h9"/>'),
  quote: svg('<path d="M5 4v16"/><path d="M10 7h10M10 12h10M10 17h6"/>'),
  callout: svg('<path d="M4 4h16v13H8l-4 4z"/><path d="M8 9h8M8 12.5h5"/>'),
  table: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M12 4v16"/>'),
  up: svg('<path d="M6 15l6-6 6 6"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
  codeBlock: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M10 9.5l-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5"/>'),
  chevron: svg('<path d="M6 9l6 6 6-6"/>'),
  fold: svg('<path d="M7 20l5-5 5 5M7 4l5 5 5-5"/>'),
  close: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  compare: svg('<rect x="3" y="4" width="7" height="16" rx="1"/><rect x="14" y="4" width="7" height="16" rx="1"/><path d="M5.5 9h2M5.5 12h2M16.5 12h2M16.5 15h2"/>'),
  swap: svg('<path d="M4 8h15l-4-4M20 16H5l4 4"/>'),
};

function setupChrome() {
  const ribbon: [string, string, string][] = [
    ["new", ICON.newNote, "Create new note (Ctrl+N)"],
    ["open", ICON.open, "Open file (Ctrl+O)"],
    ["save-as", ICON.save, "Save as (Ctrl+Shift+S)"],
    ["compare", ICON.compare, "Compare with another tab"],
    ["palette", ICON.palette, "Open command palette (Ctrl+P)"],
  ];
  for (const [id, icon, label] of ribbon) {
    const b = document.createElement("div");
    b.className = "side-dock-ribbon-action clickable-icon";
    setHtml(b, icon);
    b.setAttribute("aria-label", label);
    b.title = label;
    b.addEventListener("click", () => (id === "palette" ? openPalette() : runCmd(cmd(id))));
    $("ribbon-top").appendChild(b);
  }
  const theme = $("ribbon-theme");
  setHtml(theme, ICON.theme);
  theme.addEventListener("click", () => setTheme(!isDark()));
  const plus = $("tab-new");
  setHtml(plus, ICON.plus);
  plus.addEventListener("click", newNote);
  // Double-click the empty part of the tab bar: a new note, as in a browser.
  $("tab-bar").addEventListener("dblclick", (e) => e.target === e.currentTarget && newNote());
  setHtml($("btn-more"), ICON.more);
  setHtml($("btn-outline"), ICON.outline);
  setHtml($("btn-mono"), ICON.mono);
  $("btn-mono").addEventListener("click", () => setMono(!flag(MONO, true)));
  setHtml($("btn-number"), ICON.number);
  buildFormatBar();
  setupPaneResize();
  $("format-bar").hidden = !flag("formatbar", true);
  setHtml($("btn-reload"), ICON.reload);
  $("btn-reload").addEventListener("click", () => void reload());
  window.addEventListener("focus", () => void checkDisk());
  $("btn-number").addEventListener("click", () => numberHeadings());
  setHtml($("outline-fold"), ICON.fold);
  setHtml($("outline-close"), ICON.close);
  $("btn-outline").addEventListener("click", () => setOutline(!outlineOpen()));
  $("outline-fold").addEventListener("click", foldOutline);
  $("outline-close").addEventListener("click", () => setOutline(false));
  $("btn-mode").addEventListener("click", toggleMode);
  $("btn-more").addEventListener("click", (e) =>
    openMenu(e.currentTarget as HTMLElement, ["mode", "outline", "formatbar", "number", "unnumber", "captions", "hide-ids", "links", "other-links", "-", "reload", "source", "lines", "readable", "mono", "-", "save", "autosave", "open", "save-as", "html", "docx", "pdf", "-", "compare", "close", "-", "theme", "search", "-", "about"]),
  );
  // Click below the end of the note: put the cursor at the end, as Obsidian does.
  $("view-content").addEventListener("mousedown", (e) => {
    if (e.target === $("view-content") || e.target === $("sizer")) {
      e.preventDefault();
      view.dispatch({ selection: { anchor: view.state.doc.length } });
      view.focus();
    }
  });
  $("inline-title").addEventListener("click", () => {
    view.dispatch({ selection: { anchor: 0 } });
    view.focus();
  });

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === "ArrowLeft" && goBack()) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    // Tabs: Ctrl+Tab and Ctrl+Shift+Tab, or Ctrl+PageDown and Ctrl+PageUp.
    if (mod && !e.altKey && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      stepTab(e.key === "PageUp" || (e.key === "Tab" && e.shiftKey) ? -1 : 1);
      return;
    }
    if (active?.kind === "diff" && active.diff.onKey(e)) {
      e.preventDefault();
      return;
    }
    if (!mod) return;
    const k = shortcutLetter(e);
    const run = (id: string) => {
      e.preventDefault();
      if (id === "palette") openPalette();
      else runCmd(cmd(id));
    };
    if (k === "s") run(e.shiftKey ? "save-as" : "save");
    else if (k === "o" && !e.shiftKey) run("open");
    else if (k === "n" && !e.shiftKey) run("new");
    else if (k === "w" && !e.shiftKey) run("close");
    else if (k === "e") run("mode");
    else if (k === "p") run("palette");
    else if (k === "r" && !e.shiftKey) run("reload"); // instead of reloading the page
    else if (k === "o" && e.shiftKey) run("outline");
  });
}

/** The letter of a shortcut: the typed letter on a Latin layout, else the key's place (e.code),
 *  so Ctrl+S still saves with the Thai layout on (e.key is then "ห"), instead of the browser's
 *  "Save page as". */
function shortcutLetter(e: KeyboardEvent): string {
  const k = e.key.toLowerCase();
  if (/^[a-z]$/.test(k)) return k;
  const m = /^Key([A-Z])$/.exec(e.code);
  return m ? m[1].toLowerCase() : k;
}

// ------------------------------------------------------------------ start

/** Tell the server this page is open (it stops on its own when started as an app window). */
function keepAlive() {
  const ping = () => void api("/api/ping").catch(() => undefined);
  ping();
  window.setInterval(ping, 15000);
  window.addEventListener("pagehide", () => navigator.sendBeacon("/api/bye", windowId));
}

async function start() {
  setupChrome();
  keepAlive();
  const theme = settings.get("theme", "");
  setTheme(theme ? theme === "dark" : !matchMedia("(prefers-color-scheme: light)").matches);
  setReadable(flag("readable", false));
  setMono(flag(MONO, true));
  $("outline-pane").hidden = !flag("outline", false);
  $("btn-outline").classList.toggle("is-active", outlineOpen());
  body.classList.toggle("source-mode", flag("source", false));
  setMode(settings.get("mode", "editing") === "reading" ? "reading" : "editing");
  // What the window had open (a reload), what it opens with (files, or --diff), then what later
  // starts of the program send.
  await restoreTabs();
  try {
    await takeInbox(false);
  } catch {
    status("Cannot reach the editor server.", true);
  }
  if (!tabs.length) {
    const draft = localStorage.getItem("md-draft");
    await activate(openNoteTab({ text: draft ?? "" }, !!draft));
  }
  void inboxLoop();
}

void start();
