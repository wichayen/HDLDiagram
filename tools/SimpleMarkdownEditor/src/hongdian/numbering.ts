// Heading numbers: "# 1 Title", "## 1.1 Part", "### 1.1.1 Detail". Numbering starts at the
// highest heading level in the note, including a single top heading. Numbers already there (from
// an earlier run, or typed) are replaced, so running it again after editing renumbers.
import type { Heading } from "./headings";
import type { Edit } from "./links";

const NUMBER = /^\d+(?:\.\d+)*\.?[ \t]+/;

/** The edits that number (or, with `remove`, un-number) the headings, and each heading's text
 *  after them. */
export function numberEdits(headings: Heading[], remove = false): { edits: Edit[]; after: string[] } {
  const edits: Edit[] = [];
  const after: string[] = [];
  if (!headings.length) return { edits, after };
  const top = Math.min(...headings.map((h) => h.level));
  const counters: number[] = [];
  for (const h of headings) {
    const old = NUMBER.exec(h.text)?.[0] ?? "";
    let insert = "";
    if (!remove && h.level >= top) {
      const depth = h.level - top;
      counters.length = depth + 1;
      for (let i = 0; i < depth; i++) counters[i] ??= 0; // a skipped level counts as 0 (1.0.1)
      counters[depth] = (counters[depth] ?? 0) + 1;
      insert = counters.join(".") + " ";
    }
    after.push(insert + h.text.slice(old.length));
    if (old !== insert) edits.push({ from: h.from, to: h.from + old.length, insert });
  }
  return { edits, after };
}
