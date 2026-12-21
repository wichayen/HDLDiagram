// Links to headings, as Obsidian writes and resolves them:
//   [[#Heading]]  [[Note#Heading|shown]]  ![[Note#Parent#Heading]]  [shown](Note.md#Heading%20text)
// A link finds its heading as Obsidian does: same text, ignoring case and punctuation.

export interface Edit {
  from: number;
  to: number;
  insert: string;
}

/** Text compared by links, as Obsidian's stripHeading: punctuation is a space, spaces are
 *  collapsed, case is ignored; %20 in a [text](#...) link is a space. */
export function linkKey(s: string): string {
  let t = s;
  try {
    t = decodeURIComponent(s);
  } catch {
    // not URL-encoded
  }
  return t
    .replace(/[!"#$%&()*+,.:;<=>?@^`{|}~/[\]\\\r\n]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** A heading's text as Obsidian writes it in a [[link]] (its stripHeadingForLink). */
export const linkText = (heading: string) =>
  heading
    .replace(/[:#|^\\\r\n]|%%|\[\[|\]\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** A heading's text as Obsidian writes it in a [text](...) link: spaces as %20. */
export const mdTarget = (heading: string) => linkText(heading).replace(/[ ()]/g, (c) => encodeURIComponent(c));

export interface HeadingLink {
  /** The note part of the link: "" for a link to a heading of the same note. */
  path: string;
  /** Where one heading part of the link is ("#A#B" has two). */
  from: number;
  to: number;
  md: boolean;
  key: string;
}

const WIKI = /!?\[\[([^\]|#\n]*)((?:#[^\]|#\n]*)+)(?:\|[^\]\n]*)?\]\]/g;
const MD = /\]\(([^()\s#<>]*)((?:#[^()\s#]*)+)\)/g;

/** Every heading part of the links in `text`, outside the `skip` ranges. Block links (#^id)
 *  are not heading links. */
export function headingLinks(text: string, skip: [number, number][] = []): HeadingLink[] {
  const out: HeadingLink[] = [];
  const skipped = (p: number) => skip.some(([a, b]) => p >= a && p < b);
  for (const [re, md] of [
    [WIKI, false],
    [MD, true],
  ] as const) {
    for (const m of text.matchAll(re)) {
      if (skipped(m.index)) continue;
      let path = m[1].trim();
      if (md) {
        try {
          path = decodeURIComponent(path);
        } catch {
          // keep as written
        }
      }
      let at = m.index + m[0].indexOf("#");
      for (const part of m[2].split("#").slice(1)) {
        const from = at + 1;
        at = from + part.length;
        if (!part.trim() || part.startsWith("^")) continue;
        out.push({ path, from, to: at, md, key: linkKey(part) });
      }
    }
  }
  return out;
}

/** Edits that point the links to renamed headings at their new text. `renames` maps a heading's
 *  old link key to its new text; `pointsHere` says whether a link's note part names the note
 *  whose headings were renamed. */
export function renameLinks(text: string, renames: Map<string, string>, pointsHere: (path: string) => boolean, skip: [number, number][] = []): Edit[] {
  const edits: Edit[] = [];
  if (!renames.size) return edits;
  for (const link of headingLinks(text, skip)) {
    const heading = renames.get(link.key);
    if (heading === undefined || !pointsHere(link.path)) continue;
    const insert = link.md ? mdTarget(heading) : linkText(heading);
    if (text.slice(link.from, link.to) !== insert) edits.push({ from: link.from, to: link.to, insert });
  }
  return edits;
}

export function applyEdits(text: string, edits: Edit[]): string {
  let out = text;
  for (const e of [...edits].sort((a, b) => b.from - a.from)) out = out.slice(0, e.from) + e.insert + out.slice(e.to);
  return out;
}

/** Old link key → new text for headings whose text changed (`after[i]` null: the heading is
 *  gone). A rename is left out when links could not tell which heading they mean: the old text
 *  was shared by another heading, or the new text is. */
export function safeRenames(before: string[], after: (string | null)[]): Map<string, string> {
  const oldKeys = before.map(linkKey);
  const newKeys = after.map((t) => (t === null ? null : linkKey(t)));
  const out = new Map<string, string>();
  for (let i = 0; i < before.length; i++) {
    const text = after[i];
    const key = newKeys[i];
    if (text === null || !key || key === oldKeys[i]) continue;
    if (oldKeys.filter((k) => k === oldKeys[i]).length > 1) continue;
    if (newKeys.some((k, j) => j !== i && k === key)) continue;
    out.set(oldKeys[i], text);
  }
  return out;
}
