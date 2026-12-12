// Zoom toolbar for a rendered diagram: −, percentage (click = 100%), +, fit to width.
// Plain DOM only, so the plugin and the preview page share it.
// Default zoom comes from the CSS variable --hdl-zoom: "fit" or a percentage such as 100 or 50.

const STEPS = [25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400];

type Zoom = { mode: "fit" } | { mode: "percent"; value: number };

const SVG_NS = "http://www.w3.org/2000/svg";

/** Small icon: two bars with a double arrow between them (fit to width). */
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

/** Parse --hdl-zoom; anything unrecognised means 100%. */
export function parseZoom(raw: string): Zoom {
  const v = raw.trim().replace(/^["']|["']$/g, "").toLowerCase();
  if (v === "fit") return { mode: "fit" };
  const n = parseFloat(v);
  return Number.isFinite(n) && n > 0 ? { mode: "percent", value: n } : { mode: "percent", value: 100 };
}

/**
 * Wraps `canvas` (which holds the diagram SVG) in a frame and adds the toolbar.
 * Returns a cleanup function that stops the resize observer.
 */
export function attachZoom(canvas: HTMLElement): () => void {
  const svg = canvas.querySelector("svg");
  if (!svg) return () => undefined;
  const naturalW = parseFloat(svg.getAttribute("width") ?? "") || svg.viewBox.baseVal.width;
  const naturalH = parseFloat(svg.getAttribute("height") ?? "") || svg.viewBox.baseVal.height;
  if (!naturalW || !naturalH) return () => undefined;

  const frame = document.createElement("div");
  frame.className = "hdldiagram-frame";
  canvas.parentNode!.insertBefore(frame, canvas);
  frame.appendChild(canvas);

  const bar = document.createElement("div");
  bar.className = "hdldiagram-toolbar";
  const button = (label: string, title: string, content: string | Node) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "hdldiagram-zoom-btn";
    b.title = title;
    b.setAttribute("aria-label", title);
    if (typeof content === "string") b.textContent = content;
    else b.appendChild(content);
    b.dataset.action = label;
    bar.appendChild(b);
    return b;
  };
  const out = button("out", "Zoom out", "−");
  const pct = button("reset", "Reset to 100%", "100%");
  pct.classList.add("hdldiagram-zoom-pct");
  const inn = button("in", "Zoom in", "+");
  const fit = button("fit", "Fit to width", fitIcon());
  frame.appendChild(bar);
  // Obsidian's Live Preview opens a block's source on mousedown inside it: not from the toolbar.
  for (const type of ["mousedown", "pointerdown"]) bar.addEventListener(type, (e) => e.stopPropagation());

  let zoom: Zoom = parseZoom(getComputedStyle(canvas).getPropertyValue("--hdl-zoom"));

  /** Effective percentage right now (fit depends on the available width). */
  const current = (): number => {
    if (zoom.mode === "percent") return zoom.value;
    const avail = canvas.clientWidth || naturalW;
    return (avail / naturalW) * 100;
  };

  const apply = () => {
    const p = current();
    svg.style.width = `${(naturalW * p) / 100}px`;
    svg.style.height = `${(naturalH * p) / 100}px`;
    svg.style.maxWidth = "none";
    pct.textContent = `${Math.round(p)}%`;
    fit.classList.toggle("is-active", zoom.mode === "fit");
    canvas.dataset.zoom = zoom.mode === "fit" ? "fit" : String(Math.round(p));
  };

  const step = (dir: 1 | -1) => {
    const p = current();
    const next = dir > 0 ? STEPS.find((s) => s > p + 0.5) : [...STEPS].reverse().find((s) => s < p - 0.5);
    zoom = { mode: "percent", value: next ?? (dir > 0 ? STEPS[STEPS.length - 1] : STEPS[0]) };
    apply();
  };

  out.addEventListener("click", () => step(-1));
  inn.addEventListener("click", () => step(1));
  pct.addEventListener("click", () => {
    zoom = { mode: "percent", value: 100 };
    apply();
  });
  fit.addEventListener("click", () => {
    zoom = { mode: "fit" };
    apply();
  });

  // Fit follows the note width (pane resize, readable-line-length toggles, ...).
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => zoom.mode === "fit" && apply()) : undefined;
  ro?.observe(canvas);
  apply();
  return () => ro?.disconnect();
}
