// Formatting toggles for the toolbar and keys: pressed once they add the Markdown, pressed
// again (cursor or selection inside formatted text) they take it off.
//   Inline: bold, italic, strikethrough, highlight, code, link. With no selection they act on
//   the word at the cursor, or insert an empty pair to type into.
//   Lines: heading 1-3, quote, bullet / numbered / task list, code block.
import { ChangeSpec, EditorSelection, EditorState, SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";

export type InlineKind = "bold" | "italic" | "strike" | "highlight" | "code";
export type LineKind = "h1" | "h2" | "h3" | "quote" | "bullet" | "numbered" | "task";

const MARK: Record<InlineKind, string> = { bold: "**", italic: "*", strike: "~~", highlight: "==", code: "`" };
const NODE: Record<Exclude<InlineKind, "highlight">, [node: string, mark: string]> = {
  bold: ["StrongEmphasis", "EmphasisMark"],
  italic: ["Emphasis", "EmphasisMark"],
  strike: ["Strikethrough", "StrikethroughMark"],
  code: ["InlineCode", "CodeMark"],
};

/** Formatted text around [from, to]: its range and the length of its opening and closing marks. */
interface Span {
  from: number;
  to: number;
  open: number;
  close: number;
}

/** The innermost node named `name` that holds [from, to], looking on both sides of `from`. */
function enclosing(state: EditorState, name: string, from: number, to: number): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(from, side); n; n = n.parent) {
      if (n.name === name && n.from <= from && n.to >= to) return n;
    }
  }
  return null;
}

function span(state: EditorState, kind: InlineKind, from: number, to: number): Span | null {
  if (kind === "highlight") {
    // ==text== is Obsidian's, not in the parser: look for it on the line.
    const line = state.doc.lineAt(from);
    if (to > line.to) return null;
    for (const m of line.text.matchAll(/==(?=\S)(.+?\S)==/g)) {
      const a = line.from + m.index;
      const b = a + m[0].length;
      if (a <= from && b >= to) return { from: a, to: b, open: 2, close: 2 };
    }
    return null;
  }
  const [name, mark] = NODE[kind];
  const n = enclosing(state, name, from, to);
  const marks = n?.getChildren(mark) ?? [];
  if (!n || marks.length < 2) return null;
  const first = marks[0];
  const last = marks[marks.length - 1];
  return { from: n.from, to: n.to, open: first.to - first.from, close: last.to - last.from };
}

/** Is the selection (main range) in this inline format? For the toolbar's lit buttons. */
export function inlineActive(state: EditorState, kind: InlineKind): boolean {
  const r = state.selection.main;
  return !!span(state, kind, r.from, r.to);
}

/** Leading list / quote / heading markup that inline formatting must go inside of. */
const LEAD = /^(\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|#{1,6}\s+)?)/;

/** Toggle an inline format on every selection. */
export function toggleInline(kind: InlineKind) {
  return (view: EditorView): boolean => {
    const state = view.state;
    const m = MARK[kind];
    view.dispatch(
      state.changeByRange((r) => {
        // Already formatted: take the marks off.
        const s = span(state, kind, r.from, r.to);
        if (s) {
          const cs = state.changes([
            { from: s.from, to: s.from + s.open },
            { from: s.to - s.close, to: s.to },
          ]);
          return { changes: cs, range: r.map(cs) };
        }
        if (r.empty) {
          // The word at the cursor, or an empty pair to type into.
          const word = state.wordAt(r.head);
          if (word) {
            return {
              changes: [
                { from: word.from, insert: m },
                { from: word.to, insert: m },
              ],
              range: EditorSelection.cursor(r.head + m.length),
            };
          }
          return { changes: { from: r.head, insert: m + m }, range: EditorSelection.cursor(r.head + m.length) };
        }
        // Wrap each line of the selection (Markdown formatting cannot cross lines), inside any
        // list / quote / heading markup and without the spaces at its ends.
        const changes: ChangeSpec[] = [];
        let first = -1;
        let last = -1;
        for (let p = r.from; p <= r.to; ) {
          const line = state.doc.lineAt(p);
          p = line.to + 1;
          let a = Math.max(r.from, line.from);
          let b = Math.min(r.to, line.to);
          if (a === line.from) a += LEAD.exec(line.text)![1].length;
          while (a < b && /\s/.test(state.sliceDoc(a, a + 1))) a++;
          while (b > a && /\s/.test(state.sliceDoc(b - 1, b))) b--;
          if (a >= b) continue;
          changes.push({ from: a, insert: m }, { from: b, insert: m });
          if (first < 0) first = a;
          last = b;
        }
        if (first < 0) return { range: r };
        const cs = state.changes(changes);
        // Select the text that was wrapped (not the new marks).
        return { changes: cs, range: EditorSelection.range(cs.mapPos(first, 1), cs.mapPos(last, -1)) };
      }),
    );
    return true;
  };
}

/** Link: inside one, keep its text and drop the link; otherwise [text](url) with "url" selected. */
export function toggleLink(view: EditorView): boolean {
  const state = view.state;
  const r = state.selection.main;
  const link = enclosing(state, "Link", r.from, r.to);
  const marks = link?.getChildren("LinkMark") ?? [];
  if (link && marks.length >= 2) {
    const text = state.sliceDoc(marks[0].to, marks[1].from);
    view.dispatch({ changes: { from: link.from, to: link.to, insert: text }, selection: { anchor: link.from, head: link.from + text.length } });
    return true;
  }
  const word = r.empty ? state.wordAt(r.head) : null;
  const from = word ? word.from : r.from;
  const to = word ? word.to : r.to;
  const text = state.sliceDoc(from, to);
  const at = from + text.length + 3;
  view.dispatch({ changes: { from, to, insert: `[${text}](url)` }, selection: { anchor: at, head: at + 3 } });
  return true;
}

export function linkActive(state: EditorState): boolean {
  const r = state.selection.main;
  return !!enclosing(state, "Link", r.from, r.to);
}

// ------------------------------------------------------------------ line formats

const HEADING = /^ {0,3}(#{1,6})[ \t]+/;
const QUOTE = /^(\s*)>[ \t]?/;
const LIST = /^(\s*)([-*+]|\d+[.)])[ \t]+(\[[ xX]\][ \t]+)?/;

function lineHas(text: string, kind: LineKind): boolean {
  const h = HEADING.exec(text);
  const l = LIST.exec(text);
  switch (kind) {
    case "h1":
    case "h2":
    case "h3":
      return !!h && h[1].length === +kind[1];
    case "quote":
      return QUOTE.test(text);
    case "task":
      return !!l?.[3];
    case "bullet":
      return !!l && !l[3] && /[-*+]/.test(l[2]);
    case "numbered":
      return !!l && !l[3] && /\d/.test(l[2]);
  }
}

/** The lines of the selection (a selection ending at a line start leaves that line out). */
function selectedLines(state: EditorState, r: SelectionRange) {
  const first = state.doc.lineAt(r.from).number;
  let last = state.doc.lineAt(r.to).number;
  if (last > first && state.doc.line(last).from === r.to) last--;
  const out = [];
  for (let n = first; n <= last; n++) out.push(state.doc.line(n));
  return out;
}

export function lineActive(state: EditorState, kind: LineKind): boolean {
  return lineHas(state.doc.lineAt(state.selection.main.head).text, kind);
}

/**
 * Toggle a line format on the selected lines: when they all have it, it comes off; otherwise
 * every line gets it (replacing another heading level, or another kind of list).
 */
export function toggleLine(kind: LineKind) {
  return (view: EditorView): boolean => {
    const state = view.state;
    const lines = state.selection.ranges.flatMap((r) => selectedLines(state, r));
    const seen = new Set<number>();
    const uniq = lines.filter((l) => !seen.has(l.number) && seen.add(l.number));
    const filled = uniq.filter((l) => l.text.trim() !== "");
    const target = filled.length ? filled : uniq; // blank lines inside a selection stay blank
    const off = target.every((l) => lineHas(l.text, kind));
    const changes: ChangeSpec[] = [];
    let n = 0;
    for (const l of target) {
      if (kind[0] === "h") {
        const h = HEADING.exec(l.text);
        const insert = off ? "" : "#".repeat(+kind[1]) + " ";
        changes.push({ from: l.from, to: l.from + (h ? h[0].length : 0), insert });
      } else if (kind === "quote") {
        const q = QUOTE.exec(l.text);
        if (off) changes.push({ from: l.from + q![1].length, to: l.from + q![0].length });
        else changes.push({ from: l.from, insert: "> " });
      } else {
        const m = LIST.exec(l.text);
        const indent = m ? m[1] : /^\s*/.exec(l.text)![0];
        const prefix = off ? "" : kind === "bullet" ? "- " : kind === "task" ? "- [ ] " : `${++n}. `;
        changes.push({ from: l.from + indent.length, to: l.from + (m ? m[0].length : indent.length), insert: prefix });
      }
    }
    view.dispatch({ changes });
    return true;
  };
}

/** Code block: inside one, its fences come off; otherwise fences go around the selected lines. */
export function toggleCodeBlock(view: EditorView): boolean {
  const state = view.state;
  const r = state.selection.main;
  const block = enclosing(state, "FencedCode", r.from, r.to);
  if (block) {
    const open = state.doc.lineAt(block.from);
    const close = state.doc.lineAt(block.to);
    const closed = close.number > open.number && /^\s*(`{3,}|~{3,})\s*$/.test(close.text);
    const changes: ChangeSpec[] = [{ from: open.from, to: Math.min(open.to + 1, state.doc.length) }];
    if (closed) changes.push({ from: close.from - 1, to: close.to });
    view.dispatch({ changes });
    return true;
  }
  const lines = selectedLines(state, r);
  const from = lines[0].from;
  const to = lines[lines.length - 1].to;
  if (r.empty && lines[0].text.trim() === "") {
    view.dispatch({ changes: { from, to, insert: "```\n\n```" }, selection: { anchor: from + 4 } });
  } else {
    view.dispatch({
      changes: [
        { from, insert: "```\n" },
        { from: to, insert: "\n```" },
      ],
    });
  }
  return true;
}

export function codeBlockActive(state: EditorState): boolean {
  const r = state.selection.main;
  return !!enclosing(state, "FencedCode", r.from, r.to);
}

/** Puts a block of lines on its own at the cursor: on an empty line it takes that line,
 *  otherwise it goes below the cursor's line; blank lines keep it apart from the text around.
 *  `select` is the part of `text` to select afterwards ([from, to] offsets in it). */
function insertBlock(view: EditorView, text: string, select: [number, number]) {
  const state = view.state;
  const line = state.doc.lineAt(state.selection.main.head);
  const empty = line.text.trim() === "";
  const at = empty ? line.from : line.to;
  const before = empty ? (line.number > 1 && state.doc.line(line.number - 1).text.trim() !== "" ? "\n" : "") : "\n\n";
  const next = line.number < state.doc.lines ? state.doc.line(line.number + 1).text : "";
  const after = next.trim() !== "" ? "\n" : "";
  const insert = before + text + after;
  const start = at + before.length;
  view.dispatch({
    changes: { from: at, to: empty ? line.to : at, insert },
    selection: { anchor: start + select[0], head: start + select[1] },
    scrollIntoView: true,
  });
}

/** Callout: the selected lines go into one (as Obsidian's "Insert callout"); with no selection
 *  an empty note callout comes in, its title selected to type over. */
export function insertCallout(view: EditorView): boolean {
  const state = view.state;
  const r = state.selection.main;
  if (!r.empty) {
    const lines = selectedLines(state, r);
    const from = lines[0].from;
    const to = lines[lines.length - 1].to;
    const body = lines.map((l) => "> " + l.text).join("\n");
    const insert = "> [!note] Title\n" + body;
    view.dispatch({ changes: { from, to, insert }, selection: { anchor: from + 10, head: from + 15 } });
    return true;
  }
  const text = "> [!note] Title\n> Text";
  insertBlock(view, text, [10, 15]);
  return true;
}

/** Table: two columns, a header and one row, the first header selected to type over. */
export function insertTable(view: EditorView): boolean {
  const text = "| Column 1 | Column 2 |\n| -------- | -------- |\n|          |          |";
  insertBlock(view, text, [2, 10]);
  return true;
}
