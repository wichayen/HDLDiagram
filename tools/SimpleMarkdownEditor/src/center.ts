// Centered text. Markdown has none of its own, so it is written as HTML, as Obsidian and GitHub
// show it:
//   <div align="center">
//
//   **Text** with Markdown in it
//
//   </div>
// The blank lines let the Markdown inside be read as Markdown. Live Preview shows the lines in
// between centered, and the two tag lines faint.
import type { EditorState, Text } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const OPEN = /^[ \t]*<div[ \t]+align=["']?center["']?[ \t]*>[ \t]*$/i;
const CLOSE = /^[ \t]*<\/div>[ \t]*$/i;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

/** A centered block: its opening and closing tag lines (1-based). */
export interface CenterBlock {
  open: number;
  close: number;
}

const cache = new WeakMap<Text, CenterBlock[]>();

/** The note's centered blocks, outside code blocks. */
export function centerBlocks(doc: Text): CenterBlock[] {
  const known = cache.get(doc);
  if (known) return known;
  const out: CenterBlock[] = [];
  let fence: string | null = null;
  let open = 0;
  for (let n = 1; n <= doc.lines; n++) {
    const text = doc.line(n).text;
    const f = FENCE.exec(text)?.[1];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = null;
      continue;
    }
    if (f) fence = f;
    else if (!open && OPEN.test(text)) open = n;
    else if (open && CLOSE.test(text)) {
      out.push({ open, close: n });
      open = 0;
    }
  }
  cache.set(doc, out);
  return out;
}

/** The centered block the lines `from`..`to` (positions) are in, if any. */
export function centerAround(state: EditorState, from: number, to: number): CenterBlock | null {
  const a = state.doc.lineAt(from).number;
  const b = state.doc.lineAt(to).number;
  return centerBlocks(state.doc).find((c) => c.open <= a && b <= c.close) ?? null;
}

/** Centers the lines of the selection (whole lines: a block is centered, not part of a line), or
 *  takes the centering away when they are in a centered block. One step for Ctrl+Z. */
export function toggleCenter(view: EditorView) {
  const { state } = view;
  const r = state.selection.main;
  const block = centerAround(state, r.from, r.to);
  if (block) {
    // The tag lines go, with the blank line that kept the text apart from each.
    const doc = state.doc;
    const blank = (n: number) => n >= 1 && n <= doc.lines && !doc.line(n).text.trim();
    const openTo = blank(block.open + 1) && block.open + 1 < block.close ? doc.line(block.open + 1).to : doc.line(block.open).to;
    const closeFrom = blank(block.close - 1) && block.close - 1 > block.open + 1 ? doc.line(block.close - 1).from : doc.line(block.close).from;
    view.dispatch({
      changes: [
        { from: doc.line(block.open).from, to: Math.min(doc.length, openTo + 1) },
        { from: Math.max(0, closeFrom - 1), to: doc.line(block.close).to },
      ],
      userEvent: "input.center",
    });
    return;
  }
  const first = state.doc.lineAt(r.from);
  const last = state.doc.lineAt(r.to);
  // A selection that ends at the start of a line does not take that line.
  const end = r.to > r.from && r.to === last.from && last.number > first.number ? state.doc.line(last.number - 1) : last;
  const next = end.number < state.doc.lines ? state.doc.line(end.number + 1) : null;
  // A line of text right after </div> would be read as more HTML: a blank line keeps it apart.
  const after = next && next.text.trim() ? "\n" : "";
  const prev = first.number > 1 ? state.doc.line(first.number - 1) : null;
  const before = prev && prev.text.trim() ? "\n" : "";
  view.dispatch({
    changes: [
      { from: first.from, insert: `${before}<div align="center">\n\n` },
      { from: end.to, insert: `\n\n</div>${after}` },
    ],
    userEvent: "input.center",
  });
}

/** Live Preview: the lines of a centered block centered, its tag lines faint. */
export const centerLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const doc = view.state.doc;
      const top = doc.lineAt(view.viewport.from).number;
      const bottom = doc.lineAt(view.viewport.to).number;
      const out = [];
      for (const b of centerBlocks(doc)) {
        if (b.close < top || b.open > bottom) continue;
        for (let n = Math.max(b.open, top); n <= Math.min(b.close, bottom); n++) {
          const cls = n === b.open || n === b.close ? "cm-lp-center-tag" : "cm-lp-center";
          out.push(Decoration.line({ class: cls }).range(doc.line(n).from));
        }
      }
      return Decoration.set(out);
    }
  },
  { decorations: (v) => v.decorations },
);
