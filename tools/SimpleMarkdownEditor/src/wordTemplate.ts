// A Word template for Export as Word: a .docx whose styles (fonts, sizes and spacing of
// Normal, the headings and the rest), lists (numbered headings) and page (size, margins, grid) the
// exported document takes. Only those parts of the file are kept (in localStorage), not its text.
import { unzipSync } from "fflate";

export interface WordTemplate {
  /** The file's name, to show in the export dialog. */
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
  };
}

/** The width of the text on the page in CSS pixels (1 px = 15 twips): the template's, or A4
 *  with 1 inch margins. */
export function pageTextWidth(t: WordTemplate | null = loadTemplate()): number {
  const p = t?.page;
  if (!p || !p.width) return 601;
  const w = (p.landscape && p.height > p.width ? p.height : p.width) - (p.left || 1440) - (p.right || 1440);
  return Math.max(200, Math.round(w / 15));
}

// ------------------------------------------------------------------ its text look, read and changed

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** The look of a template's text: what the export dialog shows, and what it changes. */
export interface TextLook {
  font: string;
  eastAsia: string;
  /** Points. */
  size: number;
  /** × single. */
  lineSpacing: number;
  /** Points. */
  paraAfter: number;
  /** H1 to H6, points. */
  headings: number[];
}

const kid = (el: Element | null | undefined, name: string) => (el ? [...el.children].find((c) => c.localName === name) ?? null : null);
const val = (el: Element | null, name: string) => el?.getAttributeNS(W, name) || el?.getAttribute(`w:${name}`) || "";

function styleDoc(xml: string): XMLDocument {
  const d = new DOMParser().parseFromString(xml, "application/xml");
  if (d.getElementsByTagName("parsererror").length) throw new Error("The template's styles could not be read.");
  return d;
}
const styles = (d: XMLDocument) => [...d.getElementsByTagNameNS(W, "style")];
const normalStyle = (d: XMLDocument) => {
  const all = styles(d).filter((s) => val(s, "type") === "paragraph");
  return all.find((s) => val(s, "default") === "1") ?? all.find((s) => val(s, "styleId") === "Normal") ?? null;
};
const headingStyle = (d: XMLDocument, n: number) =>
  styles(d).find((s) => val(s, "type") === "paragraph" && val(kid(s, "name"), "val").toLowerCase() === `heading ${n}`) ?? null;

/** A property of a style: its own, else its basedOn's, else the document defaults'. */
function lookUp(d: XMLDocument, style: Element | null, part: "rPr" | "pPr", get: (pr: Element) => string | null): string | null {
  const seen = new Set<Element>();
  for (let s = style; s && !seen.has(s); ) {
    seen.add(s);
    const pr = kid(s, part);
    const v = pr ? get(pr) : null;
    if (v) return v;
    const base = val(kid(s, "basedOn"), "val");
    s = base ? styles(d).find((x) => val(x, "styleId") === base) ?? null : null;
  }
  const defaults = d.getElementsByTagNameNS(W, "docDefaults")[0];
  const pr = kid(kid(defaults, part === "rPr" ? "rPrDefault" : "pPrDefault"), part);
  return pr ? get(pr) : null;
}

/** The template's text look: Normal's fonts, size and spacing and the headings' sizes. */
export function templateLook(xml: string): TextLook {
  const d = styleDoc(xml);
  const normal = normalStyle(d);
  const r = (style: Element | null, get: (pr: Element) => string | null) => lookUp(d, style, "rPr", get);
  // A theme font (asciiTheme) is not looked up in the theme: the next named one is used.
  const font = r(normal, (pr) => val(kid(pr, "rFonts"), "ascii") || null) ?? "Century";
  const eastAsia = r(normal, (pr) => val(kid(pr, "rFonts"), "eastAsia") || null) ?? font;
  const size = (st: Element | null) => Number(r(st, (pr) => val(kid(pr, "sz"), "val") || null) ?? 21) / 2;
  const spacing = (get: (sp: Element | null) => string) => lookUp(d, normal, "pPr", (pr) => get(kid(pr, "spacing")) || null);
  const lineRule = spacing((sp) => (sp ? val(sp, "lineRule") : ""));
  const line = Number(spacing((sp) => (sp ? val(sp, "line") : "")) ?? 240);
  const after = Number(spacing((sp) => (sp ? val(sp, "after") : "")) ?? 0);
  return {
    font,
    eastAsia,
    size: size(normal),
    lineSpacing: !lineRule || lineRule === "auto" ? Math.round((line / 240) * 100) / 100 : 1,
    paraAfter: after / 20,
    headings: [1, 2, 3, 4, 5, 6].map((n) => size(headingStyle(d, n) ?? normal)),
  };
}

// The order of the children Word expects (it may refuse a file whose order is wrong).
const ORDER: Record<string, string[]> = {
  style: ["name", "aliases", "basedOn", "next", "link", "autoRedefine", "hidden", "uiPriority", "semiHidden", "unhideWhenUsed", "qFormat", "locked", "personal", "personalCompose", "personalReply", "rsid", "pPr", "rPr", "tblPr", "trPr", "tcPr", "tblStylePr"],
  pPr: ["pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl", "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens", "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN", "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing", "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment", "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange"],
  rPr: ["rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike", "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden", "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect", "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath"],
};

/** `parent`'s child `name`, made where Word expects it when there is none. */
function ensure(parent: Element, name: string): Element {
  const have = kid(parent, name);
  if (have) return have;
  const order = ORDER[parent.localName] ?? [];
  const at = order.indexOf(name);
  const el = parent.ownerDocument.createElementNS(W, `w:${name}`);
  const next = [...parent.children].find((c) => order.indexOf(c.localName) > at);
  parent.insertBefore(el, next ?? null);
  return el;
}
const set = (el: Element, name: string, v: string) => el.setAttributeNS(W, `w:${name}`, v);
const unset = (el: Element, ...names: string[]) => {
  for (const n of names) {
    el.removeAttributeNS(W, n);
    el.removeAttribute(`w:${n}`);
  }
};

/** The template's styles with the parts of `look` that are given put in: Normal's fonts, size and
 *  spacing, the headings' sizes. */
export function patchStyles(xml: string, look: Partial<TextLook>): string {
  if (!Object.values(look).some((v) => v !== undefined)) return xml;
  const d = styleDoc(xml);
  const normal = normalStyle(d);
  const size = (style: Element, pt: number) => {
    const rPr = ensure(style, "rPr");
    set(ensure(rPr, "sz"), "val", String(Math.round(pt * 2)));
    set(ensure(rPr, "szCs"), "val", String(Math.round(pt * 2)));
  };
  if (normal) {
    if (look.font || look.eastAsia) {
      const f = ensure(ensure(normal, "rPr"), "rFonts");
      if (look.font) {
        set(f, "ascii", look.font);
        set(f, "hAnsi", look.font);
        unset(f, "asciiTheme", "hAnsiTheme");
      }
      if (look.eastAsia) {
        set(f, "eastAsia", look.eastAsia);
        unset(f, "eastAsiaTheme");
      }
    }
    if (look.size) size(normal, look.size);
    if (look.lineSpacing || look.paraAfter !== undefined) {
      const sp = ensure(ensure(normal, "pPr"), "spacing");
      if (look.lineSpacing) {
        set(sp, "line", String(Math.round(look.lineSpacing * 240)));
        set(sp, "lineRule", "auto");
      }
      if (look.paraAfter !== undefined) {
        set(sp, "after", String(Math.round(look.paraAfter * 20)));
        unset(sp, "afterLines", "afterAutospacing");
      }
    }
  }
  look.headings?.forEach((pt, i) => {
    const h = pt ? headingStyle(d, i + 1) : null;
    if (h) size(h, pt);
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${new XMLSerializer().serializeToString(d.documentElement)}`;
}
