// Export as Word (.docx): the note as the reading view shows it, turned into a Word document by
// docx's HTML reader (docx/html). Diagrams go in as pictures (SVG, with a PNG for Word versions that
// cannot show SVG). Fonts, sizes and spacing come from Settings… (typography.ts).
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { type HtmlImage, htmlToContent } from "docx/html";
import { DEFAULTS, type Typography } from "./typography";

/** The width of the text on the page (A4, 1 inch margins), in CSS pixels: the stage is this wide. */
export const PAGE_TEXT_WIDTH = 601;

/** Font names from a Settings value ("A, B"): the first, for Word, which takes one per script. */
const firstFont = (names: string, fallback: string) => names.split(",")[0]?.trim().replace(/^["']|["']$/g, "") || fallback;

const SVG_PROPS = [
  "fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "stroke-linejoin",
  "opacity", "display", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline",
  "color", "background-color", "text-decoration", "white-space", "line-height", "text-align", "padding", "border",
];

/** A copy of an SVG that draws the same on its own: every element's look (from the page's CSS and
 *  its variables) written on it, and its size in pixels. */
function standalone(svg: SVGSVGElement): { text: string; width: number; height: number } {
  const r = svg.getBoundingClientRect();
  const width = Math.max(1, Math.round(r.width));
  const height = Math.max(1, Math.round(r.height));
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll("*")];
  const to = [copy, ...copy.querySelectorAll("*")];
  from.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const style = SVG_PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).join(";");
    (to[i] as Element).setAttribute("style", `${style};${(to[i] as Element).getAttribute("style") ?? ""}`);
  });
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.style.removeProperty("max-width");
  return { text: new XMLSerializer().serializeToString(copy), width, height };
}

/** The SVG drawn as a PNG at twice its size, or null where the browser will not (HTML labels). */
async function png(svgText: string, width: number, height: number): Promise<Uint8Array | null> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  try {
    await img.decode();
    const c = document.createElement("canvas");
    c.width = width * 2;
    c.height = height * 2;
    const g = c.getContext("2d")!;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/**
 * Diagrams in `box` (on the page, laid out) replaced by <img> of the pictures to put in the
 * document. Returns the pictures by their names.
 */
export async function diagramsToImages(box: HTMLElement): Promise<Record<string, HtmlImage>> {
  const images: Record<string, HtmlImage> = {};
  let n = 0;
  for (const svg of [...box.querySelectorAll<SVGSVGElement>(".diagram svg, svg.hdl-svg")]) {
    if (svg.parentElement?.closest("svg")) continue; // an SVG inside another one
    const { text, width, height } = standalone(svg);
    const name = `diagram-${++n}.svg`;
    const fallback = await png(text, width, height);
    images[name] = fallback ? { data: new TextEncoder().encode(text), fallback } : { data: new TextEncoder().encode(text) };
    const img = document.createElement("img");
    img.setAttribute("src", name);
    img.setAttribute("width", String(width));
    img.setAttribute("height", String(height));
    img.setAttribute("alt", "Diagram");
    const diagram = svg.closest(".diagram") ?? svg;
    const p = document.createElement("p");
    p.appendChild(img);
    diagram.replaceWith(p);
  }
  return images;
}

/** The CSS docx/html reads: the reading view's look in fixed values (Word has no CSS variables). */
function stylesheet(t: Typography): string {
  const size = t.textSize || DEFAULTS.textSize;
  const codeSize = t.codeSize || Math.round(size * 0.875 * 10) / 10;
  const after = (t.paraSpacing || DEFAULTS.paraSpacing) * size;
  const code = firstFont(t.codeFont, "Consolas");
  return `
p, li { margin: 0 0 ${after}px 0; }
li { margin-bottom: 2px; }
code { font-family: "${code}"; font-size: ${codeSize}px; background: #f2f2f2; }
pre { font-family: "${code}"; font-size: ${codeSize}px; line-height: 1.3; background: #f5f5f5; padding: 6px 10px; margin: 0 0 ${after}px 0; }
pre code { background: transparent; }
blockquote { margin: 0 0 ${after}px 0; padding-left: 12px; border-left: 3px solid #7f6df2; color: #444444; }
.callout { margin: 0 0 ${after}px 0; padding: 4px 12px; border-left: 3px solid #448aff; background: #eef4ff; }
.callout-title { font-weight: bold; }
mark { background: #fff3a3; }
table { border-collapse: collapse; margin: 0 0 ${after}px 0; }
th, td { border: 1px solid #bfbfbf; padding: 3px 6px; vertical-align: top; }
th { background: #f2f2f2; font-weight: bold; }
hr { border: 0; border-top: 1px solid #bfbfbf; }
`;
}

/** The Word file of the rendered note in `box`, as base64. */
export async function buildDocx(box: HTMLElement, title: string, t: Typography, images: Record<string, HtmlImage>): Promise<string> {
  // Parts that are for the screen only.
  for (const el of box.querySelectorAll(".callout-icon, .callout-fold, .hdl-toolbar, .heading-collapse-indicator, button")) el.remove();
  const warnings: string[] = [];
  const content = htmlToContent(box.innerHTML, {
    stylesheet: stylesheet(t),
    images,
    maxImageWidth: PAGE_TEXT_WIDTH,
    onWarning: (w) => warnings.push(w.message),
  });
  if (warnings.length) console.warn("Export as Word:", warnings);

  const size = t.textSize || DEFAULTS.textSize;
  const halfPoints = (px: number) => Math.round(px * 1.5); // 1px = 0.75pt; Word counts half points
  const text = firstFont(t.textFont, "Segoe UI");
  const font = { ascii: text, hAnsi: text, cs: t.textFont ? text : "Leelawadee UI", eastAsia: t.textFont ? text : "Yu Gothic" };
  const line = Math.round((t.lineHeight || DEFAULTS.lineHeight) * 240);
  const heading = (i: number) => ({
    run: { size: halfPoints(size * (t.headings[i] || DEFAULTS.headings[i])), bold: true, color: "000000", font },
    paragraph: { spacing: { before: 240, after: 120, line: 240 } },
  });
  const doc = new Document({
    creator: "SimpleMarkdownEditor",
    title,
    styles: {
      default: {
        document: { run: { font, size: halfPoints(size) }, paragraph: { spacing: { line } } },
        title: { run: { font, size: halfPoints(size * 2), bold: true }, paragraph: { spacing: { after: 240 } } },
        heading1: heading(0),
        heading2: heading(1),
        heading3: heading(2),
        heading4: heading(3),
        heading5: heading(4),
        heading6: heading(5),
      },
    },
    sections: [
      {
        children: [new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.LEFT, children: [new TextRun(title)] }), ...content],
      },
    ],
  });
  return Packer.toBase64String(doc);
}
