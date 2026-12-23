// Links to headings of the same note, as Obsidian writes and resolves them:
//   [[#Heading]]  [[#Heading|shown text]]  [[#Parent#Heading]]  [text](#Heading%20text)
// A link finds its heading as Obsidian does: same text, ignoring case and punctuation, so a link
// that works here works in Obsidian. Heading numbers are part of the text: when a heading's text
// or number changes (also by Number headings), headingRenames rewrites the links to it, as the
// Hongdian plugin does (src/hongdian/ is its copy: links in other notes, code left alone).
import { EditorState, StateEffect, type Text, type TransactionSpec } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { scan } from "./hongdian/headings";
import { renameLinks } from "./hongdian/links";

export interface Heading {
  level: number;
  text: string;
  line: number; // 0-based
}

/** Length of the leading '---' front matter (0 when there is none). */
export function frontMatterEnd(t: string): number {
  const m = /^---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(t);
  return m ? m[0].length : 0;
}

const cache = new WeakMap<Text, Heading[]>();

/** The note's headings, from the Markdown syntax tree (so '#' inside code is not one). */
export function noteHeadings(state: EditorState): Heading[] {
  const known = cache.get(state.doc);
  if (known) return known;
  const fmEnd = frontMatterEnd(state.doc.sliceString(0, 20000));
  const tree = ensureSyntaxTree(state, state.doc.length, 500);
  const out: Heading[] = [];
  tree?.iterate({
    enter: (n) => {
      const m = /^(?:ATXHeading|SetextHeading)(\d)$/.exec(n.name);
      if (!m) return !/^(FencedCode|CodeBlock|HTMLBlock)$/.test(n.name);
      if (n.from < fmEnd) return false; // the front matter's closing '---' reads as a heading underline
      const line = state.doc.lineAt(n.from);
      const t = headingText(line.text, n.name.startsWith("ATX"));
      out.push({ level: +m[1], text: t || "(empty heading)", line: line.number - 1 });
      return false;
    },
  });
  if (tree && tree.length >= state.doc.length) cache.set(state.doc, out);
  return out;
}

/** A heading line's text as it reads: no '#' marks, emphasis, code or link markup. */
function headingText(line: string, atx: boolean): string {
  const t = atx ? line.replace(/^\s*#+\s*/, "").replace(/\s+#+\s*$/, "") : line.trim();
  return t
    .replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|\*|~~|==|`)(?=\S)(.+?)\1/g, "$2")
    // _ and __ are emphasis only at word edges, as in Markdown: CYCLE_TIME_MAX keeps its underscores.
    .replace(/(^|[^\p{L}\p{N}_])(__?)(?=\S)(.+?)\2(?![\p{L}\p{N}_])/gu, "$1$3");
}

/** Text compared by links, as Obsidian's stripHeading: punctuation is a space, spaces are
 *  collapsed, case is ignored; %20 in a [text](#...) link is a space. */
export function linkKey(s: string): string {
  let t = s;
  try {
    t = decodeURIComponent(s);
  } catch {
    // not URL-encoded
  }
  return t
    .replace(/[!"#$%&()*+,.:;<=>?@^`{|}~/[\]\\\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The heading part of a same-note link ("#A#B" → "B"), or null for a link to another note. */
export function headingOf(href: string): string | null {
  if (!href.startsWith("#")) return null;
  const parts = href.slice(1).split("#").filter((p) => p.trim());
  return parts.length ? parts[parts.length - 1] : null;
}

/** Index of the heading that `href` (a same-note link) points to, among headings with these
 *  texts, or -1. */
export function findHeadingIndex(texts: string[], href: string): number {
  const target = headingOf(href);
  if (target === null) return -1;
  const key = linkKey(target);
  return key ? texts.findIndex((t) => linkKey(t) === key) : -1;
}

export function findHeading(list: Heading[], href: string): Heading | undefined {
  const i = findHeadingIndex(
    list.map((h) => h.text),
    href,
  );
  return i >= 0 ? list[i] : undefined;
}

// ---- links to a block id: [[#^fig-block|Figure 1.1]], [Figure 1.1](#^fig-block)

/** The block id a same-note link points to ("#^fig-block" → "fig-block"), or null. */
export const blockIdOf = (href: string): string | null => /^#\^([A-Za-z0-9-]+)$/.exec(href)?.[1] ?? null;

const BLOCK_AT_END = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;
const blockCache = new WeakMap<Text, Map<string, number>>();

/** The note's block ids (lower case) → their 0-based lines; code, math and comment blocks left out. */
export function blockLines(doc: Text): Map<string, number> {
  const known = blockCache.get(doc);
  if (known) return known;
  const text = doc.toString();
  const { skip } = scan(text);
  const out = new Map<string, number>();
  let pos = 0;
  text.split("\n").forEach((line, i) => {
    const from = pos;
    pos += line.length + 1;
    const m = BLOCK_AT_END.exec(line.replace(/\r$/, ""));
    if (m && !skip.some(([a, b]) => from >= a && from < b) && !out.has(m[1].toLowerCase())) out.set(m[1].toLowerCase(), i);
  });
  blockCache.set(doc, out);
  return out;
}

/** Does a same-note link find its target: a heading, or a block id? */
export function linkFound(state: EditorState, href: string): boolean {
  const id = blockIdOf(href);
  if (id) return blockLines(state.doc).has(id.toLowerCase());
  return findHeadingIndex(noteHeadings(state).map((h) => h.text), href) >= 0;
}

/** A heading's text as Obsidian writes it in a link (its stripHeadingForLink). */
export const linkText = (heading: string) =>
  heading
    .replace(/[:#|^\\\r\n]|%%|\[\[|\]\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** The target of a [text](#...) link, as Obsidian writes it: spaces as %20. */
export const mdTarget = (heading: string) => linkText(heading).replace(/[ ()]/g, (c) => encodeURIComponent(c));

/** Same-note links in Markdown text: [[#...]] (group 1: the target) and [text](#...) (group 2). */
export const LINK_RE = /\[\[(#[^\]|\n]*)(?:\|[^\]\n]*)?\]\]|\]\((#[^)\s]*)\)/g;

/** Where the heading part of a link's target is, in the target ("#A#B" → B), with whether it is
 *  a [text](#...) link (written URL-encoded). */
export function targetPart(m: RegExpMatchArray): { from: number; to: number; md: boolean } {
  const md = m[1] === undefined;
  const target = md ? m[2] : m[1];
  const start = m.index! + m[0].indexOf(target);
  const last = target.lastIndexOf("#");
  return { from: start + last + 1, to: start + target.length, md };
}

// ------------------------------------------------------------------ keeping links to renamed headings

/** The user event of an edit that renumbers headings, so headingRenames follows it. */
export const NUMBER_EVENT = "number";

const HEADING_LINE = /^\s{0,3}#{1,6}(?:[ \t]|$)/;
const SETEXT_LINE = /^\s{0,3}(?:=+|-+)\s*$/;

/** Old link key → new heading text, for the headings an edit renamed (for other notes' links). */
export const headingsRenamed = StateEffect.define<Map<string, string>>();

export interface RenameOptions {
  enabled: () => boolean;
  /** Does a link's note part ("" for none: [[#Heading]]) name the note being edited? */
  pointsHere: () => (path: string) => boolean;
}

/** When an edit changes a heading's text (typing, Number headings, Remove heading numbers), the
 *  links to it in the note get the new text in the same edit, so one Ctrl+Z undoes both. A link
 *  is left alone when the old or new text is shared by another heading (ambiguous), when the
 *  heading is deleted or emptied (it then shows red until it is pointed at a heading again), and
 *  in code, math and comment blocks. The renames ride along as headingsRenamed, for other notes. */
export const headingRenames = (opts: RenameOptions) => EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo") || (!tr.isUserEvent("input") && !tr.isUserEvent("delete") && !tr.isUserEvent(NUMBER_EVENT))) return tr;
  if (!opts.enabled()) return tr;
  const old = tr.startState.doc;
  // Cheap check first: does the edit touch a line that looks like a heading?
  let touches = false;
  tr.changes.iterChangedRanges((from, to) => {
    for (let pos = from; !touches && pos <= to; ) {
      const line = old.lineAt(pos);
      const next = line.number < old.lines ? old.line(line.number + 1).text : "";
      touches = HEADING_LINE.test(line.text) || (line.text.trim() !== "" && SETEXT_LINE.test(next));
      pos = line.to + 1;
    }
  });
  if (!touches) return tr;
  const before = noteHeadings(tr.startState);
  const keys = before.map((h) => linkKey(h.text));
  const renames = new Map<string, string>(); // old key → new heading text
  const renamed = new Set<number>();
  for (let i = 0; i < before.length; i++) {
    const line = old.line(before[i].line + 1);
    if (!tr.changes.touchesRange(line.from, line.to)) continue;
    // The line now (a deleted or joined heading lands on another line, which then is not a
    // heading, or is one whose text another heading has: both are skipped).
    const atx = HEADING_LINE.test(line.text);
    const now = tr.newDoc.lineAt(tr.changes.mapPos(line.from, 1));
    if (atx !== HEADING_LINE.test(now.text)) continue;
    const text = headingText(now.text, atx);
    const key = linkKey(text);
    if (!key || key === keys[i] || keys.filter((k) => k === keys[i]).length > 1) continue;
    renames.set(keys[i], text);
    renamed.add(i);
  }
  // A new text that another (unchanged) heading has would make its links ambiguous.
  for (const [k, text] of renames) {
    if (keys.some((other, i) => !renamed.has(i) && other === linkKey(text))) renames.delete(k);
  }
  if (!renames.size) return tr;
  const doc = tr.newDoc.toString();
  const changes = renameLinks(doc, renames, opts.pointsHere(), scan(doc).skip);
  const extra: TransactionSpec = { changes, sequential: true, effects: headingsRenamed.of(renames) };
  return [tr, extra];
});
