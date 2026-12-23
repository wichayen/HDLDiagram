// Centered text. Markdown has none of its own, so it is written as HTML, as Obsidian and GitHub
// show it:
//   <div align="center">
//
//   **Text** with Markdown in it
//
//   </div>
// The blank lines let the Markdown inside be read as Markdown. Live Preview shows the lines in
// between centered, and the tags only while the cursor is in the block.
import { type EditorState, type Range, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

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

/** Live Preview: the lines of a centered block centered. Its tag lines (with the blank line next
 *  to each) are hidden unless the cursor is in the block, when they show faint, to be edited. */
function build(state: EditorState): DecorationSet {
  const doc = state.doc;
  const sel = state.selection.ranges.map((r) => [doc.lineAt(r.from).number, doc.lineAt(r.to).number]);
  const blank = (n: number) => !doc.line(n).text.trim();
  const out: Range<Decoration>[] = [];
  for (const b of centerBlocks(doc)) {
    const editing = sel.some(([a, z]) => a <= b.close && z >= b.open);
    const openEnd = !editing && b.open + 1 < b.close && blank(b.open + 1) ? b.open + 1 : b.open;
    const closeStart = !editing && b.close - 1 > openEnd && blank(b.close - 1) ? b.close - 1 : b.close;
    if (!editing) out.push(Decoration.replace({ block: true }).range(doc.line(b.open).from, doc.line(openEnd).to));
    for (let n = openEnd + 1; n < closeStart; n++) out.push(Decoration.line({ class: "cm-lp-center" }).range(doc.line(n).from));
    if (editing) {
      out.push(Decoration.line({ class: "cm-lp-center-tag" }).range(doc.line(b.open).from));
      out.push(Decoration.line({ class: "cm-lp-center-tag" }).range(doc.line(b.close).from));
    } else out.push(Decoration.replace({ block: true }).range(doc.line(closeStart).from, doc.line(b.close).to));
  }
  return Decoration.set(out, true);
}

// A state field: decorations that hide whole lines may not come from a view plugin.
export const centerLines = StateField.define<DecorationSet>({
  create: build,
  update: (deco, tr) => (tr.docChanged || tr.selection ? build(tr.state) : deco),
  provide: (f) => EditorView.decorations.from(f),
});
