// A note's headings, read line by line as Obsidian reads them: ATX headings ("## Title")
// outside front matter, fenced code, math ($$) and comment (%%) blocks.

export interface Heading {
  level: number;
  /** The text as written, without the '#' marks (as Obsidian's metadata cache has it). */
  text: string;
  /** 0-based line. */
  line: number;
  /** Offsets of the text in the note. */
  from: number;
  to: number;
}

export interface Scan {
  headings: Heading[];
  /** Ranges whose text is not Markdown (front matter, code, math, comments): no links there. */
  skip: [number, number][];
}

/** '#' marks of an ATX heading line and the space after them. */
export const ATX = /^ {0,3}(#{1,6})(?:[ \t]+|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The heading on a line: its level, and where its text starts and ends in the line; null when
 *  the line is not a heading or the heading is empty. */
export function headingOnLine(line: string): { level: number; start: number; end: number } | null {
  const m = ATX.exec(line);
  if (!m) return null;
  const start = m[0].length;
  // A closing run of '#' is not part of the text ("## Title ##").
  const body = line.slice(start).replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trimEnd();
  if (!body) return null;
  return { level: m[1].length, start, end: start + body.length };
}

export function scan(text: string): Scan {
  const headings: Heading[] = [];
  const skip: [number, number][] = [];
  const lines = text.split("\n");
  let pos = 0;
  let close: ((line: string) => boolean) | null = null;
  let blockFrom = 0;
  const open = (from: number, end: (line: string) => boolean) => {
    blockFrom = from;
    close = end;
  };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const from = pos;
    pos += raw.length + 1;
    if (close) {
      if ((close as (l: string) => boolean)(line)) {
        skip.push([blockFrom, from + line.length]);
        close = null;
      }
      continue;
    }
    const t = line.trim();
    if (i === 0 && /^---[ \t]*$/.test(line)) {
      open(from, (l) => /^(?:---|\.\.\.)[ \t]*$/.test(l));
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const end = new RegExp("^ {0,3}" + (fence[1][0] === "`" ? "`" : "~") + "{" + fence[1].length + ",}[ \\t]*$");
      open(from, (l) => end.test(l));
      continue;
    }
    for (const mark of ["$$", "%%"]) {
      if (!t.startsWith(mark)) continue;
      if (t.length >= 4 && t.endsWith(mark)) skip.push([from, from + line.length]);
      else open(from, (l) => l.trim().endsWith(mark));
      break;
    }
    if (close || t.startsWith("$$") || t.startsWith("%%")) continue;
    const h = headingOnLine(line);
    if (h) headings.push({ level: h.level, text: line.slice(h.start, h.end), line: i, from: from + h.start, to: from + h.end });
  }
  if (close) skip.push([blockFrom, text.length]);
  return { headings, skip };
}
