// Links to headings of the same note, as Obsidian writes them:
//   [[#Heading]]  [[#Heading|shown text]]  [[#Parent#Heading]]  [text](#Heading)  [text](#heading-id)
// A link finds its heading by text, ignoring case, punctuation and heading numbers ("1.2 "),
// so it keeps working after Number headings and matches the ids of the HTML export.
import type { EditorState, Text } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";

export interface Heading {
  level: number;
  text: string;
  line: number; // 0-based
}

/** Length of the leading '---' front matter (0 when there is none). */
export function frontMatterEnd(t: string): number {
  const m = /^---\r?\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(t);
  return m ? m[0].length : 0;
}

const cache = new WeakMap<Text, Heading[]>();

/** The note's headings, from the Markdown syntax tree (so '#' inside code is not one). */
export function noteHeadings(state: EditorState): Heading[] {
  const known = cache.get(state.doc);
  if (known) return known;
  const fmEnd = frontMatterEnd(state.doc.sliceString(0, 20000));
  const tree = ensureSyntaxTree(state, state.doc.length, 500);
  const out: Heading[] = [];
  tree?.iterate({
    enter: (n) => {
      const m = /^(?:ATXHeading|SetextHeading)(\d)$/.exec(n.name);
      if (!m) return !/^(FencedCode|CodeBlock|HTMLBlock)$/.test(n.name);
      if (n.from < fmEnd) return false; // the front matter's closing '---' reads as a heading underline
      const line = state.doc.lineAt(n.from);
      let t = n.name.startsWith("ATX") ? line.text.replace(/^\s*#+\s*/, "").replace(/\s+#+\s*$/, "") : line.text.trim();
      // The text as it reads: no emphasis, code or link markup.
      t = t
        .replace(/!?\[\[([^\]|]*)\|?([^\]]*)\]\]/g, (_m, a: string, b: string) => b || a)
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|\*|_|~~|==|`)(?=\S)(.+?)\1/g, "$2");
      out.push({ level: +m[1], text: t || "(empty heading)", line: line.number - 1 });
      return false;
    },
  });
  if (tree && tree.length >= state.doc.length) cache.set(state.doc, out);
  return out;
}

/** Text compared by links: lower case, words only (so "My Heading", "my-heading" and
 *  "my%20heading" are the same). */
export function linkKey(s: string): string {
  let t = s;
  try {
    t = decodeURIComponent(s);
  } catch {
    // not URL-encoded
  }
  return t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const NUMBERED = /^\d+(?: \d+)* /; // "1 2 " left of a numbered heading's key

/** The heading part of a same-note link ("#A#B" → "B"), or null for a link to another note. */
export function headingOf(href: string): string | null {
  if (!href.startsWith("#")) return null;
  const parts = href.slice(1).split("#").filter((p) => p.trim());
  return parts.length ? parts[parts.length - 1] : null;
}

/** Index of the heading that `href` (a same-note link) points to, among headings with these
 *  texts, or -1. An exact match wins; otherwise heading numbers are ignored on both sides. */
export function findHeadingIndex(texts: string[], href: string): number {
  const target = headingOf(href);
  if (target === null) return -1;
  const key = linkKey(target);
  const keys = texts.map(linkKey);
  const exact = keys.indexOf(key);
  if (exact >= 0 || !key) return exact;
  const bare = key.replace(NUMBERED, "");
  return keys.findIndex((k) => k.replace(NUMBERED, "") === bare);
}

export function findHeading(list: Heading[], href: string): Heading | undefined {
  const i = findHeadingIndex(
    list.map((h) => h.text),
    href,
  );
  return i >= 0 ? list[i] : undefined;
}

/** A heading's text made safe inside [[...]]: Obsidian drops | # [ ] ^ there too. */
export const linkText = (heading: string) => heading.replace(/[|#[\]^]+/g, " ").replace(/\s+/g, " ").trim();
