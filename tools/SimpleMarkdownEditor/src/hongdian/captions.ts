// Caption numbers: "Figure: Block diagram ^fig-block" becomes "Figure 1.2: Block diagram
// ^fig-block": the number of the top heading it is under, then its place there among the captions
// with the same label. Links to a caption's block id show its number:
//   [[#^fig-block|Figure 1.2]]  [[Note#^fig-block|Figure 1.2]]  [Figure 1.2](Note.md#^fig-block)
import { type Heading, headingOnLine, scan } from "./headings";
import { type Edit, applyEdits } from "./links";

/** A caption's number; "1.xx" is a placeholder, filled in like a missing number. */
const NUMBER = "\\d+(?:\\.(?:\\d+|[xX]+))*";
const BLOCK_ID = /(?:^|[ \t])\^([A-Za-z0-9-]+)[ \t]*$/;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The labels unless the setting says otherwise. */
export const DEFAULT_LABELS = "Figure, Table, 図, 表";

/** The labels in the setting's text: "Figure, Table". */
export const parseLabels = (s: string): string[] => [
  ...new Set(
    s
      .split(/[,、，]/)
      .map((l) => l.trim())
      .filter(Boolean),
  ),
];

/** Longest first, so that one label may start with another. */
const anyOf = (labels: string[]) =>
  [...labels]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");

/** Where a numbered caption line's block id starts, with the space before it; null if the line is
 *  not a numbered caption with an id. */
export function captionIdStart(line: string, labels: string[]): number | null {
  const id = BLOCK_ID.exec(line);
  return id && new RegExp(`^(?:[ ]{0,3}>)*[ ]{0,3}[*_]{0,3}(?:${anyOf(labels)})[ \\t]*${NUMBER}[ \\t]*[:：]`).test(line) ? id.index : null;
}

const inside = (ranges: [number, number][], p: number) => ranges.some(([a, b]) => p >= a && p < b);

export interface Caption {
  label: string;
  /** With its number, as links show it: "Figure 1.2". */
  shown: string;
  title: string;
  /** Its block id as written, if it has one. */
  id: string | null;
  /** Where its line ends, without trailing spaces: a block id is added there. */
  end: number;
}

export interface CaptionNumbers {
  edits: Edit[];
  /** Block id (lower case) → what links to it show: "Figure 1.2". */
  shown: Map<string, string>;
  /** The captions found, in order. */
  captions: Caption[];
}

/** The edits that number (or, with `remove`, un-number) the captions outside the `skip` ranges. */
export function captionEdits(text: string, headings: Heading[], skip: [number, number][], labels: string[], remove = false): CaptionNumbers {
  const edits: Edit[] = [];
  const shown = new Map<string, string>();
  const repeated = new Set<string>();
  const captions: Caption[] = [];
  if (!labels.length) return { edits, shown, captions };
  // A caption starts its line, maybe in a quote or callout, maybe in bold or italics. The colon
  // tells it from a sentence that starts with "Figure 1.2 shows".
  const caption = new RegExp(`^((?:[ ]{0,3}>)*[ ]{0,3}[*_]{0,3})(${anyOf(labels)})(?:([ \\t]*)${NUMBER})?(?=[ \\t]*[:：])`);
  const top = Math.min(...headings.map((h) => h.level));
  const chapters = headings.filter((h) => h.level === top);
  let chapter = 0;
  let counters = new Map<string, number>();
  let pos = 0;
  for (const raw of text.split("\n")) {
    const start = pos;
    pos += raw.length + 1;
    while (chapter < chapters.length && chapters[chapter].from < start) {
      chapter++;
      counters = new Map();
    }
    const line = raw.replace(/\r$/, "");
    const m = caption.exec(line);
    if (!m || inside(skip, start)) continue;
    const [whole, before, label, gap] = m;
    const n = (counters.get(label) ?? 0) + 1;
    counters.set(label, n);
    // "Figure 1.2", but "図1.2": no space after a Japanese or Chinese label, unless one was typed.
    const space = gap ?? (/[\u3040-\u30ff\u3400-\u9fff]$/.test(label) ? "" : " ");
    // In a note without headings there is no first part: "Figure 2".
    const number = remove ? "" : space + (chapters.length ? `${chapter}.${n}` : `${n}`);
    const from = start + before.length + label.length;
    const to = start + whole.length;
    if (text.slice(from, to) !== number) edits.push({ from, to, insert: number });
    const block = BLOCK_ID.exec(line);
    const title = line
      .slice(whole.length, block?.index)
      .replace(/^[ \t]*[:：]|[*_]{2,}/g, "")
      .trim();
    captions.push({ label, shown: label + number, title, id: block?.[1] ?? null, end: start + line.trimEnd().length });
    const id = block?.[1].toLowerCase();
    if (!id) continue;
    if (shown.has(id)) repeated.add(id);
    shown.set(id, label + number);
  }
  // An id used twice: a link could mean either caption, so its text is left alone.
  for (const id of repeated) shown.delete(id);
  return { edits, shown, captions };
}

// No lookbehind in these: iOS before 16.4 cannot load it.
const WIKI = /\[\[([^\]|#\n]*)#\^([A-Za-z0-9-]+)(?:(\\?\|)([^\]\n]*))?\]\]/g;
const MD = /\[([^\]\n]*)\]\(([^()\s#<>]*)#\^([A-Za-z0-9-]+)\)/g;
const INLINE_CODE = /(`+)[^`\n](?:[^\n]*?[^`\n])?\1(?!`)/g;

/** Edits that make links to captions show their numbers. Only a link with no text of its own, or
 *  with a caption label ("Figure 1.1"), is changed: text the user wrote stays. */
export function captionLinkEdits(text: string, shown: Map<string, string>, labels: string[], pointsHere: (path: string) => boolean, skip: [number, number][] = []): Edit[] {
  const edits: Edit[] = [];
  if (!shown.size || !labels.length) return edits;
  const auto = new RegExp(`^[ \\t]*(?:(?:${anyOf(labels)})(?:[ \\t]*${NUMBER})?)?[ \\t]*$`);
  const code = [...text.matchAll(INLINE_CODE)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  const target = (at: number, path: string, id: string) => {
    if (text[at - 1] === "!") return null; // an embed shows the caption itself
    const label = shown.get(id.toLowerCase());
    return label !== undefined && !inside(skip, at) && !inside(code, at) && pointsHere(path) ? label : null;
  };
  for (const m of text.matchAll(WIKI)) {
    const label = target(m.index, m[1].trim(), m[2]);
    if (label === null || !auto.test(m[4] ?? "")) continue;
    const to = m.index + m[0].length - 2;
    if (m[3]) {
      if (m[4] !== label) edits.push({ from: to - m[4].length, to, insert: label });
    } else {
      // In a table row a bare "|" would end the cell.
      const row = text.slice(text.lastIndexOf("\n", m.index) + 1, m.index).trimStart().startsWith("|");
      edits.push({ from: to, to, insert: (row ? "\\|" : "|") + label });
    }
  }
  for (const m of text.matchAll(MD)) {
    let path = m[2];
    try {
      path = decodeURIComponent(path);
    } catch {
      // keep as written
    }
    const label = target(m.index, path, m[3]);
    if (label === null || !auto.test(m[1]) || m[1] === label) continue;
    edits.push({ from: m.index + 1, to: m.index + 1 + m[1].length, insert: label });
  }
  return edits;
}

/** Where a new caption goes for the block at `at`, and the line breaks that make it a paragraph of
 *  its own: above a table (or a tinycalc block), below anything else, or on the blank line there. */
function captionPlace(text: string, at: number): { pos: number; before: string; after: string } {
  const { skip } = scan(text);
  let pos = 0;
  const lines = text.split("\n").map((line) => {
    const from = pos;
    pos += line.length + 1;
    return { line, from, block: skip.findIndex(([a, b]) => from >= a && from <= b) };
  });
  const cur = lines.reduce((n, l, i) => (l.from <= at ? i : n), 0);
  const blank = (i: number) => !lines[i] || (lines[i].block < 0 && !lines[i].line.trim());
  if (blank(cur)) return { pos: lines[cur].from, before: blank(cur - 1) ? "" : "\n", after: blank(cur + 1) ? "" : "\n" };
  // The block: a code (math, comment...) block, a heading, or a run of lines.
  const same = (i: number) =>
    !blank(i) && lines[i].block === lines[cur].block && (lines[cur].block >= 0 || (!headingOnLine(lines[i].line) && !headingOnLine(lines[cur].line)));
  let first = cur;
  let last = cur;
  while (same(first - 1)) first--;
  while (same(last + 1)) last++;
  const start = lines[first].line.trimStart();
  if (start.startsWith("|") || /^[`~]{3,}[ \t]*tinycalc\b/.test(start)) {
    return { pos: lines[first].from, before: blank(first - 1) ? "" : "\n", after: "\n\n" };
  }
  return { pos: lines[last].from + lines[last].line.length, before: "\n\n", after: blank(last + 1) ? "" : "\n" };
}

export interface NewCaption {
  /** The new caption, the captions after it renumbered, and the links to them: one edit. */
  edits: Edit[];
  /** Where its title is typed, in the note after the edits. */
  cursor: number;
  shown: Map<string, string>;
}

/** Adds an empty numbered caption with a block id for the block at `at`. `pointsHere` null: links
 *  are left alone. */
export function addCaption(text: string, at: number, label: string, id: string, labels: string[], pointsHere: ((path: string) => boolean) | null): NewCaption {
  const { pos, before, after } = captionPlace(text, at);
  const title = `${before}${label}: `;
  const added = `${title} ^${id}${after}`;
  const next = text.slice(0, pos) + added + text.slice(pos);
  const { headings, skip } = scan(next);
  const { edits: numbers, shown } = captionEdits(next, headings, skip, labels);
  if (pointsHere) numbers.push(...captionLinkEdits(next, shown, labels, pointsHere, skip));
  // Those edits are for the note with the caption in it: back to the note as it is.
  const end = pos + added.length;
  const own = numbers.filter((e) => e.from >= pos && e.from < end).map((e) => ({ ...e, from: e.from - pos, to: e.to - pos }));
  const grown = (es: Edit[]) => es.reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);
  const earlier = numbers.filter((e) => e.from < pos);
  const later = numbers.filter((e) => e.from >= end).map((e) => ({ ...e, from: e.from - added.length, to: e.to - added.length }));
  return {
    edits: [...earlier, { from: pos, to: pos, insert: applyEdits(added, own) }, ...later].sort((a, b) => a.from - b.from),
    cursor: pos + grown(earlier) + title.length + grown(own),
    shown,
  };
}

export interface NewLink {
  /** The link, the caption's block id if it had none, and captions and links renumbered. */
  edits: Edit[];
  /** Just after the link, in the note after the edits. */
  cursor: number;
  shown: Map<string, string>;
}

/** Adds a link to the note's caption number `index` over the selection `from`..`to` (the selected
 *  text becomes the link's), or at the cursor. `newId` is used if the caption has no block id. */
export function addCaptionLink(text: string, from: number, to: number, index: number, newId: string, labels: string[], pointsHere: ((path: string) => boolean) | null): NewLink {
  const { headings, skip } = scan(text);
  const { edits, shown, captions } = captionEdits(text, headings, skip, labels);
  const caption = captions[index];
  if (pointsHere) edits.push(...captionLinkEdits(text, shown, labels, pointsHere, skip));
  const id = caption.id ?? newId;
  let own = /^[^[\]|\n]+$/.test(text.slice(from, to)) ? text.slice(from, to) : null;
  // Not over or into a number that changes in the same edit: after it instead.
  const hit = edits.find((e) => e.from < to && e.to > from) ?? edits.find((e) => e.from < to && e.to > to);
  if (hit) {
    own = null;
    to = Math.max(to, hit.to);
  }
  // Not after a block id, which must stay last on its line.
  const lineStart = text.lastIndexOf("\n", to - 1) + 1;
  const lineEnd = text.indexOf("\n", to) < 0 ? text.length : text.indexOf("\n", to);
  const block = BLOCK_ID.exec(text.slice(lineStart, lineEnd));
  const last = block ? lineStart + block.index : caption.id === null && caption.end >= lineStart && caption.end <= lineEnd ? caption.end : lineEnd;
  if (to > last) {
    own = null;
    to = last;
  }
  if (own === null) from = to;
  const bar = text.slice(lineStart, lineEnd).trimStart().startsWith("|") ? "\\|" : "|";
  const link: Edit = { from, to, insert: `[[#^${id}${bar}${own ?? caption.shown}]]` };
  let cursor = link.insert.length;
  if (caption.id === null) {
    const added = ` ^${id}`;
    shown.set(id.toLowerCase(), caption.shown);
    if (caption.end === from && from === to) link.insert += added;
    else edits.push({ from: caption.end, to: caption.end, insert: added });
  }
  // Insertions at one place are made one edit, so that their order is certain: a number, then the
  // link, then the block id.
  const others = edits.filter((e) => {
    if (e.from !== from || e.to !== from) return true;
    link.insert = e.insert + link.insert;
    cursor += e.insert.length;
    return false;
  });
  const grown = others.filter((e) => e.to <= from).reduce((n, e) => n + e.insert.length - (e.to - e.from), 0);
  return { edits: [...others, link].sort((a, b) => a.from - b.from), cursor: from + grown + cursor, shown };
}

/** A block id that the note does not have yet: "fig-k3x9a2". */
export function newCaptionId(text: string, label: string): string {
  const prefix = /^(?:fig|図)/i.test(label) ? "fig" : /^(?:tab|表)/i.test(label) ? "tab" : "cap";
  for (;;) {
    const id = `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
    if (!text.includes(`^${id}`)) return id;
  }
}
