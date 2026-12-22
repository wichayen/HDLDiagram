// Toolbar of an hdldiagram block, as in the Obsidian plugin (src/zoom.ts there): Edit, −,
// percentage (click = 100%), +, fit to width. Shown on hover, bottom left.
// Default zoom: the CSS variable --hdl-zoom ("fit" or a percentage; app.css sets fit), else 100%.
// The zoom of each diagram is kept while the note is edited (blocks are redrawn on every change).

import { editButton } from "./livePreview";

const STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];

type Zoom = { mode: "fit" } | { mode: "percent"; value: number };

/** Zoom chosen per diagram, by its source (a redraw keeps it; edits to the code start afresh). */
const chosen = new Map<string, Zoom>();

const SVG_NS = "http://www.w3.org/2000/svg";

/** Two bars with a double arrow between them (fit to width). */
function fitIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "14");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ["M2 3v10", "M14 3v10", "M4.5 8h7", "M6.5 6l-2 2 2 2", "M9.5 6l2 2-2 2"]) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.4");
    svg.appendChild(p);
  }
  return svg;
}

/** --hdl-zoom; anything unrecognised means 100%. */
function parseZoom(raw: string): Zoom {
  const v = raw.trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (v === "fit") return { mode: "fit" };
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? { mode: "percent", value: n } : { mode: "percent", value: 100 };
}

/**
 * Adds the toolbar to a rendered hdldiagram block `dom` (which holds the SVG). Without a drawing
 * (errors) only the Edit button is added, always visible. `onResize` runs after a zoom change.
 */
export function hdlToolbar(dom: HTMLElement, src: string, failed: boolean, onEdit: () => void, onResize?: () => void): void {
  const svg = dom.querySelector<SVGSVGElement>("svg.hdl-svg");
  const naturalW = svg ? parseFloat(svg.getAttribute("width") ?? "") || svg.viewBox.baseVal.width : 0;
  const naturalH = svg ? parseFloat(svg.getAttribute("height") ?? "") || svg.viewBox.baseVal.height : 0;
  if (failed || !svg || !naturalW || !naturalH) {
    dom.appendChild(editButton(failed, onEdit));
    return;
  }

  // The drawing scrolls in its own box, so the toolbar stays put over it.
  const canvas = document.createElement("div");
  canvas.className = "hdl-canvas";
  svg.replaceWith(canvas);
  canvas.appendChild(svg);
  svg.classList.add("hdl-zoomed");

  const bar = document.createElement("div");
  bar.className = "hdl-toolbar";
  // Keep presses away from the block (which would open its source) and from CodeMirror.
  for (const type of ["mousedown", "pointerdown"]) bar.addEventListener(type, (e) => (e.stopPropagation(), e.preventDefault()));
  const button = (title: string, content: string | Node, cls = "") => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `hdl-zoom-btn ${cls}`.trim();
    b.title = title;
    b.setAttribute("aria-label", title);
    if (typeof content === "string") b.textContent = content;
    else b.appendChild(content);
    bar.appendChild(b);
    return b;
  };
  const edit = button("Edit this diagram in the HDLDiagram editor", "Edit", "hdl-edit-btn");
  const out = button("Zoom out", "−");
  const pct = button("Reset to 100%", "100%", "hdl-zoom-pct");
  const inn = button("Zoom in", "+");
  const fit = button("Fit to width", fitIcon());
  dom.appendChild(bar);

  let zoom: Zoom = chosen.get(src) ?? parseZoom(getComputedStyle(dom).getPropertyValue("--hdl-zoom"));

  /** Percentage right now (fit depends on the width there is). */
  const current = () => (zoom.mode === "percent" ? zoom.value : ((canvas.clientWidth || naturalW) / naturalW) * 100);

  const apply = () => {
    const p = current();
    svg.setAttribute("width", String((naturalW * p) / 100));
    svg.setAttribute("height", String((naturalH * p) / 100));
    pct.textContent = `${Math.round(p)}%`;
    fit.classList.toggle("is-active", zoom.mode === "fit");
  };
  const set = (z: Zoom) => {
    zoom = z;
    chosen.set(src, z);
    apply();
    onResize?.();
  };
  const step = (dir: 1 | -1) => {
    const p = current();
    const next = dir > 0 ? STEPS.find((s) => s > p + 0.5) : [...STEPS].reverse().find((s) => s < p - 0.5);
    set({ mode: "percent", value: next ?? (dir > 0 ? STEPS[STEPS.length - 1] : STEPS[0]) });
  };
  const on = (b: HTMLElement, run: () => void) =>
    b.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      run();
    });
  on(edit, onEdit);
  on(out, () => step(-1));
  on(inn, () => step(1));
  on(pct, () => set({ mode: "percent", value: 100 }));
  on(fit, () => set({ mode: "fit" }));

  // Fit follows the width of the note (window resize, outline shown or hidden, ...).
  new ResizeObserver(() => {
    if (zoom.mode === "fit") {
      apply();
      onResize?.();
    }
  }).observe(canvas);
  apply();
}
