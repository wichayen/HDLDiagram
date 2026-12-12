// Finding an hdldiagram code block in a note and replacing its code, for the Edit button.
export interface BlockRef {
  /** Line of the opening fence (0-based). */
  start: number;
  /** Code between the fences, as the editor shows it. */
  source: string;
}

interface Scanned extends BlockRef {
  /** Line of the closing fence, or the line count when there is none. */
  end: number;
  prefix: string;
}

const OPEN = /^([ \t>]*)(`{3,}|~{3,})[ \t]*hdldiagram\b/i;

/** Reads the hdldiagram block whose opening fence is on line `start`. */
function scan(lines: string[], start: number): Scanned | null {
  const m = OPEN.exec(lines[start] ?? "");
  if (!m) return null;
  const [, prefix, marker] = m;
  // Callouts and lists repeat the prefix on every line; a blank quoted line may drop its space.
  const bare = prefix.trimEnd();
  const strip = (l: string) => (l.startsWith(prefix) ? l.slice(prefix.length) : bare && l.startsWith(bare) ? l.slice(bare.length) : l);
  const close = new RegExp(`^\\${marker[0]}{${marker.length},}[ \\t]*$`);
  let end = start + 1;
  while (end < lines.length && !close.test(strip(lines[end]))) end++;
  return { start, end, prefix, source: lines.slice(start + 1, end).map(strip).join("\n") };
}

/**
 * Finds the block in lines [from, to] of the note (Obsidian's section for the rendered block).
 * A section can hold several blocks (a callout): the one whose code matches `source` wins.
 */
export function findBlock(text: string, from: number, to: number, source: string): BlockRef | null {
  const lines = text.split(/\r?\n/);
  const found: Scanned[] = [];
  for (let i = from; i <= to && i < lines.length; i++) {
    const b = scan(lines, i);
    if (b) {
      found.push(b);
      i = b.end;
    }
  }
  const want = source.replace(/\s+$/, "");
  const b = found.find((x) => x.source.replace(/\s+$/, "") === want) ?? found[0];
  return b ? { start: b.start, source: b.source } : null;
}

/**
 * Replaces the code of `block` in the note text with `next`. Throws when the block is no
 * longer where it was, or its code changed since the editor read it (edited elsewhere).
 */
export function replaceBlock(text: string, block: BlockRef, next: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const b = scan(lines, block.start);
  if (!b || b.source !== block.source) {
    throw new Error("The diagram changed in the note since the editor opened it. Copy your code, close the editor and open it again.");
  }
  const body = next === "" ? [] : next.split("\n").map((l) => (l ? b.prefix + l : b.prefix.trimEnd()));
  return [...lines.slice(0, b.start + 1), ...body, ...lines.slice(b.end)].join(eol);
}
