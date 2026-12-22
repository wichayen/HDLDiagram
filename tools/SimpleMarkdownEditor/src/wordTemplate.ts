// A Word template for Export as Word (Settings…): a .docx whose styles (fonts, sizes and spacing of
// Normal, the headings and the rest), lists (numbered headings) and page (size, margins, grid) the
// exported document takes. Only those parts of the file are kept (in localStorage), not its text.
import { unzipSync } from "fflate";

export interface WordTemplate {
  /** The file's name, to show in Settings. */
  name: string;
  /** word/styles.xml and word/numbering.xml ("" when it has none). */
  styles: string;
  numbering: string;
  /** The last section's page, in twips; 0 where the file does not say. */
  page: { width: number; height: number; landscape: boolean; top: number; right: number; bottom: number; left: number; header: number; footer: number };
  /** Its document grid (East Asian line pitch), or null. */
  grid: { type: string; linePitch: number; charSpace: number } | null;
  /** Its headings number themselves (Heading 1 is in a list). */
  numberedHeadings: boolean;
  /** It has a Title style (the note's name goes on top in it). */
  hasTitle: boolean;
  /** Its Normal text: font (Latin, East Asian) and size in points, to lay tables out as Word will. */
  normal?: { font: string; eastAsia: string; size: number };
}

const KEY = "md-word-template";

export function loadTemplate(): WordTemplate | null {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? "null") as WordTemplate | null;
    return t && typeof t.styles === "string" && t.styles ? t : null;
  } catch {
    return null;
  }
}

/** Keep `t` as the template (null: none, the built-in look). */
export function saveTemplate(t: WordTemplate | null) {
  if (t) localStorage.setItem(KEY, JSON.stringify(t));
  else localStorage.removeItem(KEY);
}

/** The template's parts from a .docx (or .dotx) file's bytes. */
export function readTemplate(name: string, bytes: Uint8Array): WordTemplate {
  const wanted = new Set(["word/styles.xml", "word/numbering.xml", "word/document.xml"]);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => wanted.has(f.name) });
  } catch {
    throw new Error("This is not a Word file (.docx).");
  }
  const text = (n: string) => (files[n] ? new TextDecoder().decode(files[n]) : "");
  const styles = text("word/styles.xml");
  if (!styles) throw new Error("This file has no Word styles (word/styles.xml).");
  // Only the page settings are read from the document itself.
  const sections = text("word/document.xml").match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g) ?? [];
  const sect = sections[sections.length - 1] ?? "";
  const tag = (t: string) => new RegExp(`<w:${t}\\b[^>]*>`).exec(sect)?.[0] ?? "";
  const num = (el: string, a: string) => Number(new RegExp(`w:${a}="(-?\\d+)"`).exec(el)?.[1] ?? 0) || 0;
  const pgSz = tag("pgSz");
  const pgMar = tag("pgMar");
  const docGrid = tag("docGrid");
  const heading1 = /<w:style\b[^>]*w:styleId="Heading1"[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? "";
  return {
    name,
    styles,
    numbering: text("word/numbering.xml"),
    page: {
      width: num(pgSz, "w"),
      height: num(pgSz, "h"),
      landscape: /w:orient="landscape"/.test(pgSz),
      top: num(pgMar, "top"),
      right: num(pgMar, "right"),
      bottom: num(pgMar, "bottom"),
      left: num(pgMar, "left"),
      header: num(pgMar, "header"),
      footer: num(pgMar, "footer"),
    },
    grid: docGrid ? { type: /w:type="([^"]+)"/.exec(docGrid)?.[1] ?? "default", linePitch: num(docGrid, "linePitch"), charSpace: num(docGrid, "charSpace") } : null,
    numberedHeadings: /<w:numPr>/.test(heading1) && !!text("word/numbering.xml"),
    hasTitle: /w:styleId="Title"/.test(styles),
    normal: normalText(styles),
  };
}

/** The Normal style's font and size (or the document defaults'). */
function normalText(styles: string): WordTemplate["normal"] {
  const normal = /<w:style\b[^>]*w:styleId="Normal"[\s\S]*?<\/w:style>/.exec(styles)?.[0] ?? "";
  const defaults = /<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/.exec(styles)?.[0] ?? "";
  const attr = (xml: string, re: RegExp) => re.exec(xml)?.[1];
  const fonts = (xml: string) => /<w:rFonts\b[^>]*>/.exec(xml)?.[0] ?? "";
  const font = attr(fonts(normal), /w:ascii="([^"]+)"/) ?? attr(fonts(defaults), /w:ascii="([^"]+)"/) ?? "Century";
  const eastAsia = attr(fonts(normal), /w:eastAsia="([^"]+)"/) ?? attr(fonts(defaults), /w:eastAsia="([^"]+)"/) ?? font;
  const sz = Number(attr(normal, /<w:sz w:val="(\d+)"/) ?? attr(defaults, /<w:sz w:val="(\d+)"/) ?? 21);
  return { font, eastAsia, size: sz / 2 };
}

/** The width of the text on the page in CSS pixels (1 px = 15 twips): the template's, or A4
 *  with 1 inch margins. */
export function pageTextWidth(t: WordTemplate | null = loadTemplate()): number {
  const p = t?.page;
  if (!p || !p.width) return 601;
  const w = (p.landscape && p.height > p.width ? p.height : p.width) - (p.left || 1440) - (p.right || 1440);
  return Math.max(200, Math.round(w / 15));
}
