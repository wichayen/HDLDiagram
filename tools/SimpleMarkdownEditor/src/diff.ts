// Comparing two versions of a note, for --diff (git difftool, TortoiseGit).
//
// The rendered diff is one Markdown text that holds both versions: unchanged text once, changed
// words as <del>old</del><ins>new</ins>, so it renders as the note itself with the changes
// marked. Line marks (list markers, '#', '>', table pipes) are never wrapped, so a deleted list
// item stays a list item, struck through. Code blocks, diagrams and math are compared whole: a
// changed one shows its old and new version side by side.

export type Op = 0 | 1 | 2; // same, deleted (only in the old text), inserted (only in the new)

/** The shortest edit script between `a` and `b` (Myers), as [op, item] in order. Past
 *  `maxEdits` differences it gives up on the middle part: all of it deleted, then inserted. */
export function diff(a: string[], b: string[], maxEdits = 4000): [Op, string][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const head: [Op, string][] = a.slice(0, start).map((x) => [0, x]);
  const tail: [Op, string][] = a.slice(endA).map((x) => [0, x]);
  return [...head, ...middle(a.slice(start, endA), b.slice(start, endB), maxEdits), ...tail];
}

function middle(a: string[], b: string[], maxEdits: number): [Op, string][] {
  const n = a.length;
  const m = b.length;
  if (!n || !m || n + m > 200000) return [...a.map((x): [Op, string] => [1, x]), ...b.map((x): [Op, string] => [2, x])];
  const max = Math.min(n + m, maxEdits);
  // v[k]: furthest x on diagonal k; trace[d]: v before round d, for k in -d..d (index k + d).
  let v = new Int32Array(3).fill(0);
  const trace: Int32Array[] = [];
  const at = (arr: Int32Array, d: number, k: number) => arr[k + d + 1];
  for (let d = 0; d <= max; d++) {
    trace.push(v);
    const next = new Int32Array(2 * (d + 1) + 3);
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && at(v, d, k - 1) < at(v, d, k + 1));
      let x = down ? at(v, d, k + 1) : at(v, d, k - 1) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      next[k + d + 2] = x;
      if (x >= n && y >= m) return backtrack(a, b, trace, next, d);
    }
    v = next;
  }
  return [...a.map((x): [Op, string] => [1, x]), ...b.map((x): [Op, string] => [2, x])];
}

function backtrack(a: string[], b: string[], trace: Int32Array[], last: Int32Array, dEnd: number): [Op, string][] {
  const out: [Op, string][] = [];
  let x = a.length;
  let y = b.length;
  for (let d = dEnd; d >= 0; d--) {
    const v = trace[d]; // furthest x per diagonal before round d (index k + d + 1)
    const k = x - y;
    const get = (kk: number) => v[kk + d + 1];
    const down = k === -d || (k !== d && get(k - 1) < get(k + 1));
    const prevK = down ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : get(prevK);
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      out.push([0, a[--x]]);
      y--;
    }
    if (d > 0) {
      if (x === prevX) out.push([2, b[--y]]);
      else out.push([1, a[--x]]);
    }
  }
  void last;
  return out.reverse();
}

// ------------------------------------------------------------------ blocks

/** Lines with their '\n'. */
const splitLines = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+/g) ?? [];

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The note in pieces to compare: one per line, but a code block (diagrams too), a $$ math
 *  block or the front matter is one piece, compared whole. */
export function pieces(text: string): string[] {
  const lines = splitLines(text.replace(/\r\n?/g, "\n"));
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let end = -1;
    const fence = FENCE.exec(l);
    if (i === 0 && /^---[ \t]*\n$/.test(l)) end = findEnd(lines, i, (s) => /^(?:---|\.\.\.)[ \t]*\n?$/.test(s));
    else if (fence) {
      const close = new RegExp("^ {0,3}" + (fence[1][0] === "`" ? "`" : "~") + "{" + fence[1].length + ",}[ \\t]*\\n?$");
      end = findEnd(lines, i, (s) => close.test(s));
    } else if (/^\s*\$\$\s*\n?$/.test(l)) end = findEnd(lines, i, (s) => /^\s*\$\$\s*\n?$/.test(s));
    if (end < 0) out.push(l);
    else {
      out.push(lines.slice(i, end + 1).join(""));
      i = end;
    }
  }
  return out;
}

function findEnd(lines: string[], from: number, isEnd: (l: string) => boolean): number {
  for (let j = from + 1; j < lines.length; j++) if (isEnd(lines[j])) return j;
  return lines.length - 1;
}

const isBlock = (piece: string) => piece.includes("\n") && piece.indexOf("\n") < piece.length - 1;

// ------------------------------------------------------------------ words

const MARK = "\u0001"; // first character of a line-mark token (not wrapped in <ins>/<del>)
const LINE_MARK = /^[ \t]*(?:>[ \t]?)*(?:#{1,6}[ \t]+|(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/;
const TABLE_RULE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/;
// Kept whole: inline code, links, embeds, HTML tags, URLs.
const ATOM = /`[^`\n]+`|!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]+>|https?:\/\/[^\s)]+/g;

// Intl.Segmenter splits words also where no spaces part them (Thai). Typed here: the
// project's TypeScript library predates it.
interface WordSegmenter {
  segment(s: string): Iterable<{ segment: string }>;
}
type SegmenterClass = new (locale: string | undefined, opts: { granularity: "word" }) => WordSegmenter;
let segmenter: WordSegmenter | null | undefined;
function words(s: string): string[] {
  if (segmenter === undefined) {
    const Seg = (Intl as unknown as { Segmenter?: SegmenterClass }).Segmenter;
    segmenter = Seg ? new Seg(undefined, { granularity: "word" }) : null;
  }
  if (!segmenter) return s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [];
  return [...segmenter.segment(s)].map((x) => x.segment);
}

/** Tokens of some lines: words, spaces, line ends, and line marks (MARK + text). */
export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const line of splitLines(text)) {
    const nl = line.endsWith("\n");
    let rest = nl ? line.slice(0, -1) : line;
    if (TABLE_RULE.test(rest) && rest.includes("-")) {
      out.push(MARK + rest);
      rest = "";
    } else {
      const lead = LINE_MARK.exec(rest)![0];
      if (lead) out.push(MARK + lead);
      rest = rest.slice(lead.length);
    }
    let pos = 0;
    const plain = (s: string) => {
      for (const part of s.split(/(\|)/)) {
        if (part === "|") out.push(MARK + "|");
        else if (part) out.push(...words(part));
      }
    };
    for (const m of rest.matchAll(ATOM)) {
      plain(rest.slice(pos, m.index));
      out.push(m[0]);
      pos = m.index + m[0].length;
    }
    plain(rest.slice(pos));
    if (nl) out.push("\n");
  }
  return out;
}

/** How much of the text stayed: same characters over the shorter side's (spaces and line marks
 *  not counted), so lines only added or only removed do not count as rewriting. */
function similarity(ops: [Op, string][]): number {
  const size = [0, 0, 0];
  for (const [op, t] of ops) if (t[0] !== MARK) size[op] += t.replace(/\s+/g, "").length;
  const shorter = Math.min(size[0] + size[1], size[0] + size[2]);
  return shorter ? size[0] / shorter : 1;
}

const markKind = (t: string) => (t === MARK + "|" ? "|" : TABLE_RULE.test(t.slice(1)) ? "rule" : "lead");

/** Old and new lines as one Markdown text, the changed words in <del>/<ins>. With `side` 1 or
 *  2: only the old (or new) text, its changed words in <del> (or <ins>), for two columns. */
export function mergeWords(oldText: string, newText: string, side: Op = 0): string {
  // As many lines as before: each line is compared with its counterpart.
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);
  // (When each line is mostly the same as the one in its place: a line added in one place and
  // removed in another shifts the rest, and is compared as a whole instead.)
  if (oldText && newText && oldLines.length > 1 && oldLines.length === newLines.length && oldLines.every((l, i) => similarity(diff(tokens(l), tokens(newLines[i]))) >= 0.5))
    return oldLines.map((l, i) => mergeWords(l, newLines[i], side)).join("");
  const ops = diff(tokens(oldText), tokens(newText));
  // Rewritten more than changed: the old lines struck through, then the new ones, whole.
  if (oldText && newText && similarity(ops) < 0.5) {
    if (side) return side === 1 ? mergeWords(oldText, "", 1) : mergeWords("", newText, 2);
    return mergeWords(oldText, "") + (oldText.endsWith("\n") ? "" : "\n") + mergeWords("", newText);
  }
  // In a run of changes, a line mark that is replaced (## → ###) is shown in its new form only.
  const drop = new Set<number>();
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === 0) {
      i++;
      continue;
    }
    let j = i;
    while (j < ops.length && ops[j][0] !== 0) j++;
    if (side) {
      i = j;
      continue;
    }
    const added = new Set(ops.slice(i, j).filter(([op, t]) => op === 2 && t[0] === MARK).map(([, t]) => markKind(t)));
    for (let x = i; x < j; x++) if (ops[x][0] === 1 && ops[x][1][0] === MARK && added.has(markKind(ops[x][1]))) drop.add(x);
    i = j;
  }
  let out = "";
  let run = "";
  let runOp: Op = 0;
  const flush = () => {
    if (!run) return;
    if (!run.trim()) {
      if (runOp === 2) out += run;
    } else {
      const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(run)!;
      const tag = runOp === 1 ? "del" : "ins";
      out += `${m[1]}<${tag}>${m[2]}</${tag}>${m[3]}`;
    }
    run = "";
  };
  ops.forEach(([op, t], i) => {
    if (side && op && op !== side) return; // the other version's text
    const mark = t[0] === MARK;
    if (op === 0 || mark || t === "\n") {
      flush();
      if (!drop.has(i)) out += mark ? t.slice(1) : t;
      return;
    }
    if (op !== runOp) flush();
    runOp = op;
    run += t;
  });
  flush();
  return out;
}

// ------------------------------------------------------------------ the whole note

const box = (cls: string, piece: string) => `\n<div class="${cls}">\n\n${piece.endsWith("\n") ? piece : piece + "\n"}\n</div>\n\n`;

/** A changed front matter shows as YAML code. */
const shown = (piece: string) => (/^---[ \t]*\n/.test(piece) ? "```yaml\n" + piece.replace(/^---[ \t]*\n/, "").replace(/\n?(?:---|\.\.\.)[ \t]*\n?$/, "\n") + "```\n" : piece);

/** Both versions as one Markdown text to render, with the changes marked. */
export function mergeMarkdown(oldText: string, newText: string): string {
  const ops = diff(pieces(oldText), pieces(newText));
  let out = "";
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === 0) {
      out += ops[i++][1];
      continue;
    }
    const dels: string[] = [];
    const inss: string[] = [];
    for (; i < ops.length && ops[i][0] !== 0; i++) (ops[i][0] === 1 ? dels : inss).push(ops[i][1]);
    const oldBlocks = dels.filter(isBlock);
    const newBlocks = inss.filter(isBlock);
    const oldLines = dels.filter((p) => !isBlock(p)).join("");
    const newLines = inss.filter((p) => !isBlock(p)).join("");
    if (oldLines || newLines) out += mergeWords(oldLines, newLines);
    if (out && !out.endsWith("\n")) out += "\n";
    const pairs = Math.min(oldBlocks.length, newBlocks.length);
    for (let p = 0; p < pairs; p++) out += `\n<div class="diff-pair">\n` + box("diff-old", shown(oldBlocks[p])) + box("diff-new", shown(newBlocks[p])) + "</div>\n\n";
    for (const b of oldBlocks.slice(pairs)) out += box("diff-old", shown(b));
    for (const b of newBlocks.slice(pairs)) out += box("diff-new", shown(b));
  }
  return out;
}

// ------------------------------------------------------------------ source (text) diff

export interface SourceRow {
  op: Op;
  oldNo?: number;
  newNo?: number;
  text: string;
  /** For a changed line paired with its other version: [op, text] parts, changed words marked. */
  parts?: [Op, string][];
}

/** A line-by-line diff; a deleted line followed by its replacement gets word marks. */
export function sourceRows(oldText: string, newText: string): SourceRow[] {
  const split = (t: string) => {
    const l = t.replace(/\r\n?/g, "\n").split("\n");
    if (l.length > 1 && l[l.length - 1] === "") l.pop();
    return l;
  };
  const rows: SourceRow[] = [];
  let o = 0;
  let n = 0;
  const ops = diff(split(oldText), split(newText));
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === 0) {
      rows.push({ op: 0, oldNo: ++o, newNo: ++n, text: ops[i++][1] });
      continue;
    }
    const dels: string[] = [];
    const inss: string[] = [];
    for (; i < ops.length && ops[i][0] !== 0; i++) (ops[i][0] === 1 ? dels : inss).push(ops[i][1]);
    const delRows = dels.map((text): SourceRow => ({ op: 1, oldNo: ++o, text }));
    const insRows = inss.map((text): SourceRow => ({ op: 2, newNo: ++n, text }));
    for (let p = 0; p < Math.min(dels.length, inss.length); p++) {
      const w = diff(words(dels[p]), words(inss[p]));
      delRows[p].parts = w.filter(([op]) => op !== 2);
      insRows[p].parts = w.filter(([op]) => op !== 1);
    }
    rows.push(...delRows, ...insRows);
  }
  return rows;
}

// ------------------------------------------------------------------ side by side

export interface SplitRow {
  /** 0 same, 1 only in the old text, 2 only in the new, 3 changed. */
  op: 0 | 1 | 2 | 3;
  left?: string;
  right?: string;
  /** For a changed block with a table on both sides: which table row on the left goes with
   *  which on the right (header first), null where a row is only on one side. */
  tableRows?: [number | null, number | null][];
}

/** The note in Markdown blocks: lines up to a blank line (a paragraph, a whole list or table),
 *  or a code / math block. Blank lines are left out. */
export function mdBlocks(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  const flush = () => {
    if (cur) out.push(cur);
    cur = "";
  };
  for (const p of pieces(text)) {
    if (isBlock(p) || (/^---[ \t]*\n/.test(p) && p.length > 4)) {
      flush();
      out.push(p);
    } else if (!p.trim()) flush();
    else cur += p.endsWith("\n") ? p : p + "\n";
  }
  flush();
  return out;
}

/** A block compared whole (code, math, front matter), not word by word. */
const whole = (block: string) => FENCE.test(block) || /^\s*\$\$/.test(block) || /^---[ \t]*\n/.test(block);


/** Rows for two columns, old left and new right, each row one block on each side: same
 *  blocks once per side, a changed block with its changed words marked on each side, and a
 *  block on one side only next to an empty cell. */
export function splitRows(oldText: string, newText: string): SplitRow[] {
  const rows: SplitRow[] = [];
  const ops = diff(mdBlocks(oldText), mdBlocks(newText));
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === 0) {
      rows.push({ op: 0, left: ops[i][1], right: ops[i][1] });
      i++;
      continue;
    }
    const dels: string[] = [];
    const inss: string[] = [];
    for (; i < ops.length && ops[i][0] !== 0; i++) (ops[i][0] === 1 ? dels : inss).push(ops[i][1]);
    const pairs = Math.min(dels.length, inss.length);
    for (let p = 0; p < pairs; p++) {
      const a = dels[p];
      const b = inss[p];
      if (whole(a) || whole(b)) rows.push({ op: 3, left: shown(a), right: shown(b) });
      else {
        const row: SplitRow = { op: 3, left: sideText(a, b, 1), right: sideText(a, b, 2) };
        const pairs = tableRowPairs(a, b);
        if (pairs) row.tableRows = pairs;
        rows.push(row);
      }
    }
    for (const a of dels.slice(pairs)) rows.push({ op: 1, left: shown(a) });
    for (const b of inss.slice(pairs)) rows.push({ op: 2, right: shown(b) });
  }
  return rows;
}

/** For each line of a block, its table row number (header 0, then the body rows), or null for
 *  a line that is not a table row (text around the table, the |---| rule). */
function tableRowOf(lines: string[]): (number | null)[] {
  const out: (number | null)[] = lines.map(() => null);
  const rule = lines.findIndex((l, i) => i > 0 && TABLE_RULE.test(l) && lines[i - 1].includes("|"));
  if (rule < 0) return out;
  let n = 0;
  out[rule - 1] = n++;
  for (let i = rule + 1; i < lines.length && lines[i].trim() && lines[i].includes("|"); i++) out[i] = n++;
  return out;
}

/** Table rows of the old and new block paired as the lines are (sideText pairs them the same
 *  way); null when either block has no table. */
function tableRowPairs(a: string, b: string): [number | null, number | null][] | null {
  const la = splitLines(a);
  const lb = splitLines(b);
  const ra = tableRowOf(la);
  const rb = tableRowOf(lb);
  if (!ra.some((r) => r !== null) || !rb.some((r) => r !== null)) return null;
  const out: [number | null, number | null][] = [];
  const add = (i: number | null, j: number | null) => {
    const x = i === null ? null : ra[i];
    const y = j === null ? null : rb[j];
    if (x !== null || y !== null) out.push([x, y]);
  };
  const ops = diff(la, lb);
  let i = 0;
  let j = 0;
  for (let k = 0; k < ops.length; ) {
    if (ops[k][0] === 0) {
      add(i++, j++);
      k++;
      continue;
    }
    let dels = 0;
    let inss = 0;
    for (; k < ops.length && ops[k][0] !== 0; k++) ops[k][0] === 1 ? dels++ : inss++;
    for (let p = 0; p < Math.max(dels, inss); p++) add(p < dels ? i + p : null, p < inss ? j + p : null);
    i += dels;
    j += inss;
  }
  return out;
}

/** One side of a changed block: lines compared first, then the words of the changed lines. */
function sideText(a: string, b: string, side: 1 | 2): string {
  const ops = diff(splitLines(a), splitLines(b));
  let out = "";
  for (let i = 0; i < ops.length; ) {
    if (ops[i][0] === 0) {
      out += ops[i++][1];
      continue;
    }
    let dels = "";
    let inss = "";
    for (; i < ops.length && ops[i][0] !== 0; i++) {
      if (ops[i][0] === 1) dels += ops[i][1];
      else inss += ops[i][1];
    }
    out += mergeWords(dels, inss, side);
  }
  return out;
}

/** Source lines for two columns: [old line, new line] per row; a side is null where it has
 *  no line (a line added or deleted). */
export function splitSourceRows(oldText: string, newText: string): [SourceRow | null, SourceRow | null][] {
  const rows = sourceRows(oldText, newText);
  const out: [SourceRow | null, SourceRow | null][] = [];
  for (let i = 0; i < rows.length; ) {
    if (rows[i].op === 0) {
      out.push([rows[i], rows[i]]);
      i++;
      continue;
    }
    const dels: SourceRow[] = [];
    const inss: SourceRow[] = [];
    for (; i < rows.length && rows[i].op !== 0; i++) (rows[i].op === 1 ? dels : inss).push(rows[i]);
    for (let p = 0; p < Math.max(dels.length, inss.length); p++) out.push([dels[p] ?? null, inss[p] ?? null]);
  }
  return out;
}
