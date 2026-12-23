// Live Preview: the block id at the end of a numbered caption ("Figure 1.2: Title ^fig-k3x9a2")
// is hidden until the cursor is on its line. Only the display changes, never the note, and any
// other "^" is left as it is.
import type { EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { captionIdStart } from "./captions";
import { scanDoc } from "./renameFilter";

/** The ranges to hide among the lines from `from` to `to`. */
export function hiddenIds(state: EditorState, from: number, to: number, labels: string[]): [number, number][] {
  const out: [number, number][] = [];
  for (let pos = from; pos <= to; ) {
    const line = state.doc.lineAt(pos);
    pos = line.to + 1;
    const start = captionIdStart(line.text, labels);
    if (start === null) continue;
    if (state.selection.ranges.some((r) => r.from <= line.to && r.to >= line.from)) continue;
    if (scanDoc(state.doc).skip.some(([a, b]) => line.from >= a && line.from < b)) continue; // code
    out.push([line.from + start, line.to]);
  }
  return out;
}

/** `labels` gives the caption labels, or none when ids are to be shown (source mode, setting off). */
export function hideCaptionIds(labels: (state: EditorState) => string[]) {
  const build = (view: EditorView): DecorationSet => {
    const words = labels(view.state);
    if (!words.length) return Decoration.none;
    const ranges = view.visibleRanges.flatMap((r) => hiddenIds(view.state, r.from, r.to, words));
    // Two visible parts of one line would give it twice.
    const unique = new Map(ranges.map((r) => [r[0], r]));
    return Decoration.set(
      [...unique.values()].map(([a, b]) => Decoration.replace({}).range(a, b)),
      true,
    );
  };
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      // On every update: switching between Live Preview and source mode is one too.
      update(update: ViewUpdate) {
        this.decorations = build(update.view);
      }
    },
    { decorations: (v) => v.decorations },
  );
}
