// While typing: when an edit changes a heading's text, the links to it in the same note get the
// new text in the same edit, so one Ctrl+Z undoes both. The renames ride along as an effect, for
// the links in other notes (see otherNotes.ts).
import { EditorState, StateEffect, type Text } from "@codemirror/state";
import { headingOnLine, scan, type Scan } from "./headings";
import { renameLinks, safeRenames } from "./links";

/** Old link key → new heading text, for headings renamed by a transaction. */
export const headingsRenamed = StateEffect.define<Map<string, string>>();

const cache = new WeakMap<Text, Scan>();
/** scan(), once per version of the text. */
export function scanDoc(doc: Text): Scan {
  let s = cache.get(doc);
  if (!s) cache.set(doc, (s = scan(doc.toString())));
  return s;
}

const HEADING_LINE = /^ {0,3}#{1,6}(?:[ \t]|$)/;

export interface RenameOptions {
  enabled: () => boolean;
  /** For a note's state: does a link's note part ("" for none) name this note? */
  pointsHere: (state: EditorState) => (path: string) => boolean;
}

export function headingRenameFilter(opts: RenameOptions) {
  return EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo") || !(tr.isUserEvent("input") || tr.isUserEvent("delete")) || !opts.enabled()) return tr;
    const old = tr.startState.doc;
    // Cheap check first: does the edit touch a line that looks like a heading?
    let touches = false;
    tr.changes.iterChangedRanges((from, to) => {
      for (let pos = from; !touches && pos <= to; ) {
        const line = old.lineAt(pos);
        touches = HEADING_LINE.test(line.text);
        pos = line.to + 1;
      }
    });
    if (!touches) return tr;
    const before = scanDoc(old).headings;
    const after = before.map((h) => {
      const line = old.line(h.line + 1);
      if (!tr.changes.touchesRange(line.from, line.to)) return h.text;
      // A deleted or joined heading lands on a line that is no heading: its links are left.
      const now = tr.newDoc.lineAt(tr.changes.mapPos(line.from, 1));
      const nh = headingOnLine(now.text);
      return nh ? now.text.slice(nh.start, nh.end) : null;
    });
    const renames = safeRenames(
      before.map((h) => h.text),
      after,
    );
    if (!renames.size) return tr;
    const changes = renameLinks(tr.newDoc.toString(), renames, opts.pointsHere(tr.startState), scanDoc(tr.newDoc).skip);
    return [tr, { changes, sequential: true, effects: headingsRenamed.of(renames) }];
  });
}
