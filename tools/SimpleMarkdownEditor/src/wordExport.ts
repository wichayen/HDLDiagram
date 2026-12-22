// Export as Word (.docx): the note as the reading view shows it, turned into a Word document by
// docx's HTML reader (docx/html). Diagrams go in as PNG pictures (Word draws SVGs without their
// CSS); tables are fitted to the page. The text's look comes from Word export settings… (wordSettings.ts).
import { AlignmentType, Document, type DocumentGridType, HeadingLevel, Packer, PageOrientation, Paragraph, TextRun } from "docx";
import { type HtmlImage, htmlToContent } from "docx/html";
import { resolvedWordSettings } from "./wordSettings";
import { loadTemplate, pageTextWidth } from "./wordTemplate";

export { pageTextWidth };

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

/** The SVG drawn as a PNG, sharp when zoomed or printed (3× its size, up to 8000 px wide), or
 *  null where the browser will not draw it. */
async function png(svgText: string, width: number, height: number): Promise<Uint8Array | null> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`;
  try {
    await img.decode();
    const c = document.createElement("canvas");
    const scale = Math.max(1, Math.min(3, 8000 / width, 8000 / height));
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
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
    // A PNG only: Word draws SVGs itself, but without most of their CSS (colours come out black)
    // and without HTML labels. The SVG only where no PNG could be made.
    const picture = await png(text, width, height);
    images[name] = picture ?? { data: new TextEncoder().encode(text) };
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

/**
 * Column widths that fit `page`: each column at least its `least` (so Word need not widen it for
 * a long word), as `asked` when that fits; else the rest of the page shared in proportion to how
 * much more each asked for; when even the least do not fit, those, scaled down.
 */
export function share(asked: number[], least: number[], page: number): number[] {
  const wanted = asked.map((w, i) => Math.max(w, least[i] ?? 0)); // never narrower than its longest word
  const total = wanted.reduce((a, b) => a + b, 0);
  if (total <= page) return wanted.map((w) => Math.round(w));
  const min = wanted.map((w, i) => Math.min(w, least[i] ?? 0));
  const minSum = min.reduce((a, b) => a + b, 0);
  if (minSum >= page) return min.map((m) => Math.max(16, Math.floor((m * page) / minSum)));
  const more = wanted.map((w, i) => w - min[i]);
  const moreSum = more.reduce((a, b) => a + b, 0) || 1;
  return min.map((m, i) => Math.floor(m + ((page - minSum) * more[i]) / moreSum));
}

/**
 * Tables made to fit the page: their columns' widths as laid out (or as set by dragging, stored
 * in the note), scaled down together when the table is wider than the page. Run while `box` is
 * laid out.
 */
export function fitTables(box: HTMLElement) {
  for (const table of [...box.querySelectorAll<HTMLTableElement>("table")]) {
    const row = table.rows[0];
    if (!row) continue;
    const stored = [...table.querySelectorAll<HTMLTableColElement>(":scope > colgroup.wt-cols > col")].map((c) => parseFloat(c.style.width) || 0);
    const wanted = stored.length === row.cells.length && stored.every((w) => w > 0) ? stored : [...row.cells].map((c) => c.getBoundingClientRect().width);
    if (!wanted.reduce((a, b) => a + b, 0)) continue;
    // Each column's narrowest (its longest word, as the browser lays it out at its smallest).
    table.querySelector(":scope > colgroup")?.remove();
    table.removeAttribute("style");
    table.classList.remove("wt-sized");
    table.classList.add("word-measure");
    // (+16: Word pads its cells more than the screen does.)
    const least = [...row.cells].map((c) => Math.ceil(c.getBoundingClientRect().width) + 16);
    const widths = share(wanted, least, pageTextWidth());
    const cols = document.createElement("colgroup");
    for (const w of widths) {
      const col = document.createElement("col");
      col.setAttribute("width", String(w));
      cols.appendChild(col);
    }
    table.prepend(cols);
    table.classList.remove("word-measure");
    table.setAttribute("width", String(widths.reduce((x, y) => x + y, 0)));
    for (const cell of table.querySelectorAll<HTMLElement>("th, td")) cell.style.removeProperty("width");
    const wrap = table.closest(".wt-scroll");
    if (wrap) wrap.replaceWith(table); // the screen's sideways scrolling box
  }
  // Word joins tables that follow each other into one: an empty line between them.
  for (const table of box.querySelectorAll("table")) {
    if (table.nextElementSibling?.tagName === "TABLE") table.after(document.createElement("p"));
  }
}

/** CSS variables for the page the note is laid out on before it goes to Word: Word's text font
 *  and size, so tables are measured as Word will lay them out. */
export function wordStageVars(): Record<string, string> {
  const tpl = loadTemplate();
  const w = resolvedWordSettings();
  const n = tpl?.normal;
  const font = n ? `"${n.font}", "${n.eastAsia}"` : `"${w.textFont}"`;
  const size = n ? n.size : w.textSize;
  return {
    "--font-text": `${font}, var(--font-sans)`,
    "--font-text-size": `${px(size)}px`,
    "--font-monospace": `"${w.codeFont}", monospace`,
  };
}

/** pt → CSS px (docx/html reads CSS sizes in px: 1pt = 4/3 px). */
const px = (pt: number) => Math.round((pt * 4) / 3 * 100) / 100;

/** The CSS docx/html reads. With a template only what the template cannot say (code, tables,
 *  quotes, callouts); the text and the headings are its styles'. */
function stylesheet(w: ReturnType<typeof resolvedWordSettings>, template: boolean): string {
  const after = template ? 0 : px(w.paraAfter);
  const space = template ? "" : `p, li { margin: 0 0 ${after}px 0; }\nli { margin-bottom: 2px; }\n`;
  return `${space}
code { font-family: "${w.codeFont}"; font-size: ${px(w.codeSize)}px; background: #f2f2f2; }
pre { font-family: "${w.codeFont}"; font-size: ${px(w.codeSize)}px; line-height: 1.2; background: #f5f5f5; padding: 6px 10px; margin: 0 0 ${after}px 0; }
pre code { background: transparent; }
blockquote { margin: 0 0 ${after}px 0; padding-left: 12px; border-left: 3px solid #7f6df2; color: #444444; }
.callout { margin: 0 0 ${after}px 0; padding: 4px 12px; border-left: 3px solid #448aff; background: #eef4ff; }
.callout-title { font-weight: bold; }
mark { background: #fff3a3; }
table { border-collapse: collapse; table-layout: fixed; margin: 0 0 ${after}px 0; }
th, td { border: 1px solid #bfbfbf; padding: 3px 6px; vertical-align: top; ${template ? "" : "line-height: 1.2;"} }
th { background: #f2f2f2; font-weight: bold; }
hr { border: 0; border-top: 1px solid #bfbfbf; }
`;
}

const HEADING_NUMBER = /^\s*\d+(\.\d+)*\.?\s+/;

/** The note's own heading numbers taken off (Number headings writes them in the text), where the
 *  template numbers its headings itself: only when every heading has one. */
function dropHeadingNumbers(box: HTMLElement) {
  const hs = [...box.querySelectorAll("h1, h2, h3, h4, h5, h6")];
  if (!hs.length || !hs.every((h) => HEADING_NUMBER.test(h.textContent ?? ""))) return;
  for (const h of hs) {
    const walk = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent?.trim()) continue;
      n.textContent = n.textContent.replace(HEADING_NUMBER, "");
      break;
    }
  }
}

/** The Word file of the rendered note in `box`, as base64: with the Word export settings, or the
 *  template's styles and page when one is chosen. */
export async function buildDocx(box: HTMLElement, title: string, images: Record<string, HtmlImage>): Promise<string> {
  // Parts that are for the screen only.
  for (const el of box.querySelectorAll(".callout-icon, .callout-fold, .hdl-toolbar, .heading-collapse-indicator, button")) el.remove();
  const tpl = loadTemplate();
  const w = resolvedWordSettings();
  if (tpl?.numberedHeadings) dropHeadingNumbers(box);
  const warnings: string[] = [];
  const content = htmlToContent(box.innerHTML, {
    stylesheet: stylesheet(w, !!tpl),
    images,
    maxImageWidth: pageTextWidth(tpl),
    onWarning: (x) => warnings.push(x.message),
  });
  if (warnings.length) console.warn("Export as Word:", warnings);

  const halfPoints = (pt: number) => Math.round(pt * 2); // Word counts half points
  const font = { ascii: w.textFont, hAnsi: w.textFont, cs: w.customFont ? w.textFont : "Leelawadee UI", eastAsia: w.customFont ? w.textFont : "Yu Gothic" };
  const heading = (i: number) => ({
    run: { size: halfPoints(w.headings[i]), bold: true, color: "000000", font },
    paragraph: { spacing: { before: 240, after: 120, line: 240 } },
  });
  const titleLine = !tpl || tpl.hasTitle ? [new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.LEFT, children: [new TextRun(title)] })] : [];
  const p = tpl?.page;
  const doc = new Document({
    creator: "SimpleMarkdownEditor",
    title,
    ...(tpl
      ? { externalStyles: tpl.styles, ...(tpl.numbering ? { externalNumbering: tpl.numbering } : {}) }
      : {
          styles: {
            default: {
              document: { run: { font, size: halfPoints(w.textSize) }, paragraph: { spacing: { line: Math.round(w.lineSpacing * 240) } } },
              title: { run: { font, size: halfPoints(w.textSize * 2), bold: true }, paragraph: { spacing: { after: 240 } } },
              heading1: heading(0),
              heading2: heading(1),
              heading3: heading(2),
              heading4: heading(3),
              heading5: heading(4),
              heading6: heading(5),
            },
          },
        }),
    sections: [
      {
        properties:
          p && p.width
            ? {
                page: {
                  size: { width: p.width, height: p.height, ...(p.landscape ? { orientation: PageOrientation.LANDSCAPE } : {}) },
                  margin: { top: p.top, right: p.right, bottom: p.bottom, left: p.left, header: p.header, footer: p.footer },
                },
                ...(tpl?.grid?.linePitch ? { grid: { type: tpl.grid.type as (typeof DocumentGridType)[keyof typeof DocumentGridType], linePitch: tpl.grid.linePitch, charSpace: tpl.grid.charSpace } } : {}),
              }
            : {},
        children: [...titleLine, ...content],
      },
    ],
  });
  return Packer.toBase64String(doc);
}
