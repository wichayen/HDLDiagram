// SVG renderer: LayoutResult -> SVG markup string (spec §7).
import { HEADER, NodeShape, SYMBOL_SIZE, Side, textWidth } from "./geometry";
import { EndRole, InstanceNodeGeom, LayoutResult, NetGeom, Point, TerminalNodeGeom, terminalText } from "./layout";
import { DiagramStyle, PortDecl, SymbolKind, TypeRef } from "./model";
import { SVG_CSS } from "./svgStyle";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const f = (n: number) => (Math.round(n * 10) / 10).toString();
const pts = (ps: Point[]) => ps.map((p) => `${f(p.x)},${f(p.y)}`).join(" ");

export function widthLabel(t: TypeRef): string {
  if (t.kind !== "std_logic_vector" || !t.range) return "";
  return `[${t.range.left}:${t.range.right}]`;
}

export function renderSvg(title: string, g: LayoutResult, style: DiagramStyle = "classic"): string {
  const simple = style === "simple";
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" class="hdl-svg hdl-style-${style}" ` +
      `viewBox="0 0 ${g.width} ${g.height}" width="${g.width}" height="${g.height}" ` +
      // data-offset lets editors turn drawing coordinates back into layout `position` values.
      `data-offset="${f(g.offset.x)},${f(g.offset.y)}" role="img" aria-label="${esc(title)}">`,
  );
  parts.push(`<title>${esc(title)}</title>`);
  // Self-contained styling: exports and copies of the SVG need no plugin stylesheet.
  parts.push(`<style>${SVG_CSS}</style>`);

  // rtl: dashed frame for the top-level module, titled with the diagram name.
  if (style === "rtl") parts.push(renderModuleFrame(title, g));

  // Wires first, nodes on top so pins sit over wire ends.
  parts.push(`<g class="hdl-nets">`);
  for (const n of g.nets) parts.push(renderNet(n, simple));
  parts.push(`</g>`);

  parts.push(`<g class="hdl-nodes">`);
  for (const n of g.nodes) {
    if (n.kind === "terminal") parts.push(renderTerminal(n));
    else parts.push(simple ? renderSimpleBlock(n) : renderInstance(n, style));
  }
  parts.push(`</g>`);

  // Simple style mirrors hand-drawn block diagrams: no signal names on the wires.
  if (!simple) {
    parts.push(`<g class="hdl-labels">`);
    for (const n of g.nets) parts.push(style === "schematic" ? renderNetEndLabels(n) : renderNetLabel(n));
    // rtl: width mark (slash + bit count) on every vector wire.
    if (style === "rtl") for (const n of g.nets) parts.push(renderWidthMarks(n));
    parts.push(`</g>`);
  }

  parts.push(`</svg>`);
  return parts.join("\n");
}

// ---------------- nets ----------------

function polyline(ps: Point[], cls: string): string {
  return `<polyline class="${cls}" points="${pts(ps)}"/>`;
}

/**
 * Bus arrowhead: open at the back, so the shaft edges run straight into the head outline
 * and no line crosses the shaft. A background fill hides the shaft end under the head.
 */
/** Half the bus outer stroke width (styles.css .hdl-bus-outer: 12). */
const BUS_HALF = 6;
/** Width of each visible bus edge: (outer 12 - inner 8.6) / 2; equals .hdl-bus-arrow stroke-width. */
const BUS_EDGE = 1.7;
/** Bus arrowhead length; the shaft is trimmed by exactly this so it ends at the head base. */
const BUS_HEAD_LEN = 17;

function busHead(from: Point, tip: Point, len: number, half: number, shaftHalf: number): string {
  const d = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / d;
  const uy = (tip.y - from.y) / d;
  const at = (back: number, side: number): Point => ({
    x: tip.x - ux * back - uy * side,
    y: tip.y - uy * back + ux * side,
  });
  // Outline starts on the centre line of each shaft edge and overlaps it a little,
  // so the edge and the outline join as one stroke (no step, no gap).
  const e = shaftHalf - BUS_EDGE / 2;
  const outline = [at(len + 3, e), at(len, e), at(len, half), tip, at(len, -half), at(len, -e), at(len + 3, -e)];
  // Background fill reaches 3 units back into the shaft core, so the shaft end and the head
  // base do not share an edge (two anti-aliased edges there leave a faint seam line).
  const c = shaftHalf - BUS_EDGE;
  const fill = [at(len + 3, c), at(len, c), at(len, half), tip, at(len, -half), at(len, -c), at(len + 3, -c)];
  return (
    `<polygon class="hdl-bus-head-fill" points="${pts(fill)}"/>` +
    polyline(outline, "hdl-bus-arrow")
  );
}

/** Arrowhead with its tip at `tip`, pointing away from `from`. */
function arrowHead(from: Point, tip: Point, len = 11, half = 8, cls = "hdl-bus-arrow"): string {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const d = Math.hypot(dx, dy) || 1;
  const ux = dx / d;
  const uy = dy / d;
  const bx = tip.x - ux * len;
  const by = tip.y - uy * len;
  const p1 = { x: bx - uy * half, y: by + ux * half };
  const p2 = { x: bx + uy * half, y: by - ux * half };
  return `<polygon class="${cls}" points="${pts([tip, p1, p2])}"/>`;
}

/** Shorten a wire's ends so arrowheads do not overlap the line body. */
function trimEnds(ps: Point[], by: number, start = true, end = true): Point[] {
  if (ps.length < 2) return ps;
  const move = (a: Point, b: Point) => {
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= by) return a;
    return { x: a.x + ((b.x - a.x) / d) * by, y: a.y + ((b.y - a.y) / d) * by };
  };
  const out = ps.slice();
  if (start) out[0] = move(ps[0], ps[1]);
  if (end) out[out.length - 1] = move(ps[ps.length - 1], ps[ps.length - 2]);
  return out;
}

/** True when an attachment point receives the signal (arrowheads point into receivers). */
const receives = (r: EndRole) => r !== "source";

function renderNet(n: NetGeom, simple: boolean): string {
  const kind = n.signal.type.kind === "analog" ? "std_logic" : n.signal.type.kind;
  const name = esc(n.signal.name);
  const o: string[] = [`<g class="hdl-net hdl-net-${kind}" data-signal="${name}">`];

  if (kind === "bus") {
    // Diagram Bus: hollow block arrow (wide stroke with a background-colored core).
    // Arrowheads follow port direction: one at each receiving end (in / inout), none at out.
    // All outer strokes first so overlapping branches merge cleanly.
    const trimmed = n.wires.map((w, i) => trimEnds(w, BUS_HEAD_LEN, receives(n.ends[i][0]), receives(n.ends[i][1])));
    for (const w of trimmed) o.push(polyline(w, "hdl-bus-outer"));
    for (const w of trimmed) o.push(polyline(w, "hdl-bus-inner"));
    const tips = new Set<string>();
    const head = (from: Point, tip: Point) => {
      const k = `${Math.round(tip.x)},${Math.round(tip.y)}`;
      if (tips.has(k)) return;
      tips.add(k);
      o.push(busHead(from, tip, BUS_HEAD_LEN, 14, BUS_HALF));
    };
    n.wires.forEach((w, i) => {
      if (receives(n.ends[i][0])) head(w[1], w[0]);
      if (receives(n.ends[i][1])) head(w[w.length - 2], w[w.length - 1]);
    });
  } else {
    const cls = kind === "std_logic_vector" ? "hdl-wire hdl-wire-vector" : "hdl-wire hdl-wire-single";
    for (const w of n.wires) o.push(polyline(w, cls));
    // Arrowheads follow port direction, as for bus: one at each receiving port (in / inout).
    const [len, half] = kind === "std_logic_vector" ? [11, 5.5] : [9, 4.5];
    n.wires.forEach((w, i) => {
      if (receives(n.ends[i][1])) o.push(arrowHead(w[w.length - 2], w[w.length - 1], len, half, "hdl-wire-arrow"));
      if (receives(n.ends[i][0])) o.push(arrowHead(w[1], w[0], len, half, "hdl-wire-arrow"));
    });
    for (const j of n.junctions) {
      o.push(`<circle class="hdl-junction" cx="${f(j.x)}" cy="${f(j.y)}" r="${kind === "std_logic_vector" ? 4 : 3}"/>`);
    }
  }
  o.push(`</g>`);
  return o.join("");
}

/** One label per net, on the longest segment of its first wire (horizontal segments preferred). */
function renderNetLabel(n: NetGeom): string {
  if (n.hasTerminal) return ""; // the terminal already names the signal
  const w = n.wires[0];
  if (!w || w.length < 2) return "";
  let best = 0;
  let bestLen = -1;
  for (let i = 0; i < w.length - 1; i++) {
    const dx = Math.abs(w[i + 1].x - w[i].x);
    const dy = Math.abs(w[i + 1].y - w[i].y);
    const len = dx >= dy ? dx * 1.5 : dy; // favour horizontal runs for readability
    if (len > bestLen) {
      bestLen = len;
      best = i;
    }
  }
  const a = w[best];
  const b = w[best + 1];
  const horizontal = Math.abs(b.y - a.y) < Math.abs(b.x - a.x);
  const text = n.signal.name + (n.signal.type.kind === "std_logic_vector" ? " " + widthLabel(n.signal.type) : "");
  const off = n.signal.type.kind === "bus" ? 9 : n.signal.type.kind === "std_logic_vector" ? 7 : 5;
  if (horizontal) {
    const x = (a.x + b.x) / 2;
    const y = a.y - off;
    return `<text class="hdl-net-label" x="${f(x)}" y="${f(y)}" text-anchor="middle">${esc(text)}</text>`;
  }
  const x = a.x + off;
  const y = (a.y + b.y) / 2 + 4;
  return `<text class="hdl-net-label" x="${f(x)}" y="${f(y)}" text-anchor="start">${esc(text)}</text>`;
}

/**
 * schematic: name the net at every block connection, like net labels on a schematic,
 * instead of once in the middle. Each label sits just off the port, above the wire.
 */
function renderNetEndLabels(n: NetGeom): string {
  if (n.hasTerminal) return "";
  // Full text (with the range) where the wire starts at the driver; the name alone at the other ends.
  const fullText = n.signal.name + (n.signal.type.kind === "std_logic_vector" ? " " + widthLabel(n.signal.type) : "");
  const seen = new Set<string>();
  const o: string[] = [];
  /** Boxes of labels already placed for this net: a label that would overlap one is left out. */
  const boxes: { x1: number; x2: number; y1: number; y2: number }[] = [];
  const at = (end: Point, next: Point, raw: string) => {
    const k = `${Math.round(end.x)},${Math.round(end.y)}`;
    if (seen.has(k)) return;
    seen.add(k);
    const w = textWidth(raw) * (10 / 11); // .hdl-net-end is 10px; textWidth measures 11px
    const horizontal = Math.abs(next.y - end.y) < Math.abs(next.x - end.x);
    let x: number;
    let y: number;
    let anchor: "start" | "end";
    if (horizontal) {
      const right = next.x > end.x;
      x = end.x + (right ? 6 : -6);
      y = end.y - 4;
      anchor = right ? "start" : "end";
    } else {
      x = end.x + 4;
      y = end.y + (next.y > end.y ? 14 : -6);
      anchor = "start";
    }
    const box = { x1: anchor === "start" ? x : x - w, x2: anchor === "start" ? x + w : x, y1: y - 9, y2: y + 2 };
    if (boxes.some((b) => box.x1 < b.x2 + 4 && b.x1 < box.x2 + 4 && box.y1 < b.y2 && b.y1 < box.y2)) return;
    boxes.push(box);
    o.push(`<text class="hdl-net-label hdl-net-end" x="${f(x)}" y="${f(y)}" text-anchor="${anchor}">${esc(raw)}</text>`);
  };
  for (const w of n.wires) {
    if (w.length < 2) continue;
    at(w[0], w[1], fullText);
    at(w[w.length - 1], w[w.length - 2], n.signal.name);
  }
  return o.join("");
}

/** rtl: bit-width mark (short slash with the width) on each wire of a ranged vector. */
function renderWidthMarks(n: NetGeom): string {
  const t = n.signal.type;
  if (t.kind !== "std_logic_vector" || !t.range) return "";
  const l = Number(t.range.left);
  const r = Number(t.range.right);
  if (!Number.isFinite(l) || !Number.isFinite(r)) return "";
  const width = Math.abs(l - r) + 1;
  const o: string[] = [];
  const seen = new Set<string>();
  for (const w of n.wires) {
    // Longest segment of the wire, so the mark has room and is not hidden under an arrowhead.
    let best = -1;
    let bestLen = 0;
    for (let i = 0; i < w.length - 1; i++) {
      const len = Math.abs(w[i + 1].x - w[i].x) + Math.abs(w[i + 1].y - w[i].y);
      if (len > bestLen) (bestLen = len), (best = i);
    }
    if (best < 0 || bestLen < 40) continue;
    const a = w[best];
    const b = w[best + 1];
    // A quarter along the segment: away from the centre, where the name label sits.
    const p = { x: a.x + (b.x - a.x) * 0.25, y: a.y + (b.y - a.y) * 0.25 };
    const k = `${Math.round(p.x / 8)},${Math.round(p.y / 8)}`;
    if (seen.has(k)) continue; // shared trunk of a branching net
    seen.add(k);
    const horizontal = Math.abs(b.y - a.y) < Math.abs(b.x - a.x);
    o.push(`<line class="hdl-width-mark" x1="${f(p.x - 4)}" y1="${f(p.y + 6)}" x2="${f(p.x + 4)}" y2="${f(p.y - 6)}"/>`);
    o.push(
      horizontal
        ? `<text class="hdl-width-text" x="${f(p.x)}" y="${f(p.y + 17)}" text-anchor="middle">${width}</text>`
        : `<text class="hdl-width-text" x="${f(p.x - 8)}" y="${f(p.y + 4)}" text-anchor="end">${width}</text>`,
    );
  }
  return o.join("");
}

/** rtl: dashed border of the top-level module with its name on the top edge. */
function renderModuleFrame(title: string, g: LayoutResult): string {
  const inset = 6;
  const tw = textWidth(title) + 12;
  return (
    `<g class="hdl-module-frame">` +
    `<rect class="hdl-module-border" x="${inset}" y="${inset}" width="${f(g.width - 2 * inset)}" height="${f(g.height - 2 * inset)}" rx="4"/>` +
    `<rect class="hdl-module-title-bg" x="16" y="0" width="${f(tw)}" height="13"/>` +
    `<text class="hdl-module-title" x="22" y="10">${esc(title)}</text>` +
    `</g>`
  );
}

/** Clock inputs get the edge-triggered clock mark (rtl style). */
const isClock = (p: { port: PortDecl }) =>
  p.port.dir === "in" && /^(clk|clock)(\d*|_.*)$|_(clk|clock)\d*$/i.test(p.port.name);

// ---------------- terminals ----------------

function renderTerminal(t: TerminalNodeGeom): string {
  // Pentagon "off-diagram connector": the point faces the direction of signal flow.
  const { x, y, width: w, height: h } = t;
  const tip = 9;
  const pointRight =
    (t.flow === "in" && t.side === "EAST") || (t.flow === "out" && t.side === "WEST") ? true : false;
  const horizontal = t.side === "EAST" || t.side === "WEST";
  let poly: Point[];
  if (horizontal && pointRight) {
    poly = [
      { x, y },
      { x: x + w - tip, y },
      { x: x + w, y: y + h / 2 },
      { x: x + w - tip, y: y + h },
      { x, y: y + h },
    ];
  } else if (horizontal) {
    poly = [
      { x: x + tip, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x: x + tip, y: y + h },
      { x, y: y + h / 2 },
    ];
  } else {
    poly = [
      { x, y },
      { x: x + w, y },
      { x: x + w, y: y + h },
      { x, y: y + h },
    ];
  }
  const cx = horizontal ? x + w / 2 + (pointRight ? -tip / 2 : tip / 2) : x + w / 2;
  return (
    `<g class="hdl-terminal hdl-terminal-${t.flow}" data-signal="${esc(t.signal.name)}" data-at="${f(x)},${f(y)}">` +
    `<polygon class="hdl-terminal-shape" points="${pts(poly)}"/>` +
    `<text class="hdl-terminal-label" x="${f(cx)}" y="${f(y + h / 2 + 4)}" text-anchor="middle">${esc(terminalText(t.signal))}</text>` +
    `</g>`
  );
}

// ---------------- instances ----------------

/** Style "simple": plain box with a centered label, no pins or port names. */
function renderSimpleBlock(n: InstanceNodeGeom): string {
  const { width: w, height: h, icon } = n.shape;
  const o = [
    `<g class="hdl-node hdl-simple-node" data-instance="${esc(n.id)}" transform="translate(${f(n.x)},${f(n.y)})">`,
    `<rect class="hdl-simple-block" x="0" y="0" width="${f(w)}" height="${f(h)}"/>`,
  ];
  let labelY = h / 2 + 5;
  if (icon) {
    // Icon above the label, the pair centred vertically.
    const top = (h - (icon.h + 8 + 14)) / 2;
    o.push(renderIcon(icon, w / 2, top + icon.h / 2));
    labelY = top + icon.h + 8 + 12;
  }
  o.push(`<text class="hdl-simple-label" x="${f(w / 2)}" y="${f(labelY)}" text-anchor="middle">${esc(n.label)}</text>`);
  o.push(`</g>`);
  return o.join("");
}

function renderInstance(n: InstanceNodeGeom, style: DiagramStyle): string {
  const o: string[] = [];
  const builtin = n.ri.comp.builtin;
  const cls = ["hdl-node", builtin ? "hdl-builtin" : "hdl-custom"];
  if (n.shape.icon) cls.push(`hdl-sym-${n.shape.icon.kind}`);
  if (builtin) cls.push(`hdl-lib-${n.ri.comp.name}`);
  o.push(`<g class="${cls.join(" ")}" data-instance="${esc(n.id)}" transform="translate(${f(n.x)},${f(n.y)})">`);
  o.push(renderBlock(n, style));

  for (const p of n.ports) {
    const px = p.ax - n.x;
    const py = p.ay - n.y;
    const cls = `hdl-pin${p.connected ? "" : " hdl-pin-unused"}`;
    o.push(
      style === "schematic"
        ? // Schematic pin: round dot on the block edge.
          `<circle class="${cls} hdl-pin-dot" cx="${f(px)}" cy="${f(py)}" r="2.6"/>`
        : `<rect class="${cls}" x="${f(px - 2.5)}" y="${f(py - 2.5)}" width="5" height="5"/>`,
    );
  }
  o.push(`</g>`);
  return o.join("");
}

function renderBlock(n: InstanceNodeGeom, style: DiagramStyle = "classic"): string {
  const { width: w, height: h } = n.shape;
  const o: string[] = [];
  const builtin = n.ri.comp.builtin;
  o.push(`<rect class="hdl-block" x="0" y="0" width="${f(w)}" height="${f(h)}" rx="2"/>`);
  const hasNorth = n.ports.some((p) => p.side === "NORTH");
  const icon = n.shape.icon;
  const titleY = hasNorth ? h / 2 - 6 - (icon ? icon.h / 2 + 4 : 0) : 18;
  if (icon) {
    if (hasNorth) {
      o.push(renderIcon(icon, w / 2, titleY + 23 + icon.h / 2));
    } else {
      // Centre the icon in the space left between the west and east port labels.
      const labelW = (s: Side) =>
        Math.max(0, ...n.ports.filter((p) => p.side === s).map((p) => textWidth(p.port.name) + 12));
      const left = labelW("WEST");
      const right = w - labelW("EAST");
      o.push(renderIcon(icon, (left + right) / 2, (HEADER - 6 + h) / 2));
    }
  }
  if (!hasNorth) o.push(`<line class="hdl-block-sep" x1="0" y1="${HEADER - 6}" x2="${f(w)}" y2="${HEADER - 6}"/>`);
  if (builtin) {
    // Library blocks get a corner tag so they read differently from custom blocks without color.
    o.push(`<path class="hdl-lib-tag" d="M ${f(w - 12)} 0 L ${f(w)} 0 L ${f(w)} 12 Z"/>`);
  }
  if (n.ri.comp.name === "fpga") {
    o.push(`<rect class="hdl-fpga-inner" x="4" y="4" width="${f(w - 8)}" height="${f(h - 8)}" rx="1"/>`);
  }
  o.push(`<text class="hdl-inst-name" x="${f(w / 2)}" y="${f(titleY)}" text-anchor="middle">${esc(n.id)}</text>`);
  o.push(
    `<text class="hdl-comp-name" x="${f(w / 2)}" y="${f(titleY + 15)}" text-anchor="middle">${esc(n.ri.comp.name)}</text>`,
  );

  for (const p of n.ports) {
    const px = p.ax - n.x;
    const py = p.ay - n.y;
    const label = esc(p.port.name);
    const c = `hdl-port-label${p.connected ? "" : " hdl-port-unused"}`;
    // rtl: clock inputs get the edge-triggered '>' mark inside the block; the label moves past it.
    const clock = style === "rtl" && isClock(p);
    const gap = clock ? 13 : 8;
    if (clock) {
      const m = 6;
      const tri =
        p.side === "WEST" ? [{ x: px, y: py - m }, { x: px + m + 2, y: py }, { x: px, y: py + m }]
        : p.side === "EAST" ? [{ x: px, y: py - m }, { x: px - m - 2, y: py }, { x: px, y: py + m }]
        : p.side === "NORTH" ? [{ x: px - m, y: py }, { x: px, y: py + m + 2 }, { x: px + m, y: py }]
        : [{ x: px - m, y: py }, { x: px, y: py - m - 2 }, { x: px + m, y: py }];
      o.push(`<polyline class="hdl-clock-mark" points="${pts(tri)}"/>`);
    }
    switch (p.side as Side) {
      case "WEST":
        o.push(`<text class="${c}" x="${f(px + gap)}" y="${f(py + 4)}" text-anchor="start">${label}</text>`);
        break;
      case "EAST":
        o.push(`<text class="${c}" x="${f(px - gap)}" y="${f(py + 4)}" text-anchor="end">${label}</text>`);
        break;
      case "NORTH":
        o.push(`<text class="${c}" x="${f(px)}" y="${f(py + 16 + (clock ? 5 : 0))}" text-anchor="middle">${label}</text>`);
        break;
      case "SOUTH":
        o.push(`<text class="${c}" x="${f(px)}" y="${f(py - 7 - (clock ? 5 : 0))}" text-anchor="middle">${label}</text>`);
        break;
    }
  }
  return o.join("");
}

/** Library icon scaled into the box given by `icon`, centred on (cx, cy). */
function renderIcon(icon: NonNullable<NodeShape["icon"]>, cx: number, cy: number): string {
  const native = SYMBOL_SIZE[icon.kind]!;
  const k = icon.w / native.w;
  return (
    `<g class="hdl-icon hdl-icon-${icon.kind}" transform="translate(${f(cx - icon.w / 2)},${f(cy - icon.h / 2)}) scale(${k.toFixed(3)})">` +
    symbolArt(icon.kind) +
    `</g>`
  );
}

/** Library symbol drawing in its native coordinates (see SYMBOL_SIZE); used as an icon. */
function symbolArt(symbol: SymbolKind): string {
  const { w, h } = SYMBOL_SIZE[symbol] ?? { w: 48, h: 48 };
  const o: string[] = [];
  const lead = (x1: number, y1: number, x2: number, y2: number) =>
    `<line class="hdl-lead" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}"/>`;
  const bubble = (cx: number, cy: number) => `<circle class="hdl-sym" cx="${f(cx)}" cy="${f(cy)}" r="4"/>`;
  const pinText = (x: number, y: number, s: string, anchor = "start") =>
    `<text class="hdl-pin-text" x="${f(x)}" y="${f(y)}" text-anchor="${anchor}">${esc(s)}</text>`;

  switch (symbol) {
    case "and":
    case "nand": {
      // Body from x=10..50, flat back, semicircular front.
      o.push(lead(0, 12, 10, 12), lead(0, 32, 10, 32));
      o.push(`<path class="hdl-sym" d="M 10 2 L 30 2 A 20 20 0 0 1 30 42 L 10 42 Z"/>`);
      if (symbol === "nand") o.push(bubble(54, 22), lead(58, 22, 64, 22));
      else o.push(lead(50, 22, 64, 22));
      break;
    }
    case "or":
    case "nor":
    case "xor":
    case "xnor": {
      const x0 = symbol.startsWith("x") ? 14 : 10;
      o.push(lead(0, 12, x0 + 5, 12), lead(0, 32, x0 + 5, 32));
      o.push(
        `<path class="hdl-sym" d="M ${x0} 2 Q ${x0 + 12} 22 ${x0} 42 Q ${x0 + 26} 42 50 22 Q ${x0 + 26} 2 ${x0} 2 Z"/>`,
      );
      if (symbol.startsWith("x")) o.push(`<path class="hdl-sym-open" d="M 8 2 Q 20 22 8 42"/>`);
      if (symbol === "nor" || symbol === "xnor") o.push(bubble(54, 22), lead(58, 22, 64, 22));
      else o.push(lead(50, 22, 64, 22));
      break;
    }
    case "not":
    case "buf": {
      o.push(lead(0, 16, 10, 16));
      o.push(`<path class="hdl-sym" d="M 10 2 L 40 16 L 10 30 Z"/>`);
      if (symbol === "not") o.push(bubble(44, 16), lead(48, 16, 56, 16));
      else o.push(lead(40, 16, 56, 16));
      break;
    }
    case "dff": {
      o.push(`<rect class="hdl-sym" x="0" y="0" width="${w}" height="${h}" rx="1"/>`);
      o.push(`<path class="hdl-sym-open" d="M 0 45 L 9 52 L 0 59"/>`);
            o.push(`<text class="hdl-comp-name" x="${w / 2}" y="${h - 4}" text-anchor="middle">DFF</text>`);
      break;
    }
    case "mux": {
      o.push(`<path class="hdl-sym" d="M 0 0 L ${w} 18 L ${w} ${h - 18} L 0 ${h} Z"/>`);
      o.push(pinText(5, 30, "0"), pinText(5, 62, "1"));
      o.push(`<text class="hdl-comp-name" x="${w / 2 + 2}" y="${h / 2 + 4}" text-anchor="middle">MUX</text>`);
      break;
    }
    case "opamp": {
      o.push(lead(0, 20, 8, 20), lead(0, 44, 8, 44));
      o.push(`<path class="hdl-sym" d="M 8 2 L 66 32 L 8 62 Z"/>`);
      o.push(lead(66, 32, w, 32));
      o.push(pinText(12, 24, "−"), pinText(12, 48, "+"));
      break;
    }
    case "adc":
    case "dac": {
      // Converter symbol: box with a diagonal split and A/D labels.
      o.push(`<rect class="hdl-sym" x="0" y="0" width="${w}" height="${h}" rx="1"/>`);
      o.push(`<line class="hdl-sym-open" x1="${w}" y1="0" x2="0" y2="${h}"/>`);
      const [a, b] = symbol === "adc" ? ["A", "D"] : ["D", "A"];
      o.push(`<text class="hdl-conv-letter" x="${w * 0.3}" y="${h * 0.42}" text-anchor="middle">${a}</text>`);
      o.push(`<text class="hdl-conv-letter" x="${w * 0.72}" y="${h * 0.82}" text-anchor="middle">${b}</text>`);
      // Clock wedge on the clk pin instead of pin text, keeping the A/D letters legible.
      o.push(`<path class="hdl-sym-open" d="M 0 40 L 7 46 L 0 52"/>`);
      break;
    }
    // ---------------- Circuit & Electronic library ----------------
    case "amplifier": {
      o.push(lead(0, 24, 8, 24), lead(56, 24, w, 24));
      o.push(`<path class="hdl-sym" d="M 8 4 L 56 24 L 8 44 Z"/>`);
      break;
    }
    case "comparator": {
      o.push(lead(0, 20, 8, 20), lead(0, 44, 8, 44));
      o.push(`<path class="hdl-sym" d="M 8 2 L 66 32 L 8 62 Z"/>`);
      o.push(lead(66, 32, w, 32));
      o.push(pinText(12, 24, "−"), pinText(12, 48, "+"));
      // Hysteresis glyph marks a comparator (vs. a linear op-amp).
      o.push(`<path class="hdl-sym-thin" d="M 26 38 L 38 38 L 38 26 L 46 26 M 30 38 L 30 26 L 42 26"/>`);
      break;
    }
    case "filter-lp":
    case "filter-hp":
    case "filter-bp": {
      // Box with three stacked sine waves; struck-through waves mark the stop band (IEC 60617 style).
      o.push(lead(0, 26, 6, 26), lead(62, 26, w, 26));
      o.push(`<rect class="hdl-sym" x="6" y="2" width="56" height="48" rx="1"/>`);
      const wave = (y: number) =>
        `<path class="hdl-sym-thin" d="M 18 ${y} q 4 -6 8 0 t 8 0 t 8 0 t 8 0"/>`;
      o.push(wave(14), wave(26), wave(38));
      const strike = (y: number) =>
        `<line class="hdl-sym-thin" x1="24" y1="${y + 4}" x2="44" y2="${y - 4}"/>`;
      // Rows from top: high, mid, low frequency.
      if (symbol === "filter-lp") o.push(strike(14));
      if (symbol === "filter-hp") o.push(strike(38));
      if (symbol === "filter-bp") o.push(strike(14), strike(38));
      break;
    }
    case "mixer": {
      o.push(lead(0, 28, 8, 28), lead(48, 28, w, 28), lead(28, 48, 28, h));
      o.push(`<circle class="hdl-sym" cx="28" cy="28" r="20"/>`);
      o.push(`<path class="hdl-sym-open" d="M 14 14 L 42 42 M 42 14 L 14 42"/>`);
      break;
    }
    case "summer": {
      o.push(lead(0, 28, 8, 28), lead(48, 28, w, 28), lead(28, 48, 28, h));
      o.push(`<circle class="hdl-sym" cx="28" cy="28" r="20"/>`);
      o.push(`<text class="hdl-conv-letter" x="28" y="34" text-anchor="middle">Σ</text>`);
      break;
    }
    case "oscillator": {
      o.push(lead(48, 28, w, 28));
      o.push(`<circle class="hdl-sym" cx="28" cy="28" r="20"/>`);
      o.push(`<path class="hdl-sym-open" d="M 14 28 q 3.5 -10 7 0 t 7 0 t 7 0 t 7 0"/>`);
      break;
    }
    case "switch": {
      o.push(lead(0, 22, 18, 22), lead(50, 22, w, 22));
      o.push(`<circle class="hdl-sym" cx="18" cy="22" r="2.5"/>`, `<circle class="hdl-sym" cx="50" cy="22" r="2.5"/>`);
      o.push(`<line class="hdl-lead" x1="20" y1="21" x2="48" y2="8"/>`);
      // Control actuation (dashed) down to the ctrl pin.
      o.push(`<line class="hdl-sym-dashed" x1="34" y1="15" x2="34" y2="${h}"/>`);
      break;
    }
    case "regulator": {
      o.push(`<rect class="hdl-sym" x="0" y="0" width="${w}" height="${h}" rx="1"/>`);
      o.push(`<text class="hdl-conv-letter" x="${w / 2}" y="${h / 2 + 5}" text-anchor="middle">LDO</text>`);
      break;
    }
    case "dcdc": {
      o.push(`<rect class="hdl-sym" x="0" y="0" width="${w}" height="${h}" rx="1"/>`);
      o.push(`<line class="hdl-sym-open" x1="${w}" y1="0" x2="0" y2="${h}"/>`);
      o.push(`<text class="hdl-pin-text" x="${w * 0.36}" y="${h * 0.36}" text-anchor="middle">DC</text>`);
      o.push(`<text class="hdl-pin-text" x="${w * 0.72}" y="${h * 0.82}" text-anchor="middle">DC</text>`);
      break;
    }
    case "battery": {
      o.push(lead(36, 28, w, 28));
      // Two cells: long plate (+) and short thick plate (-).
      o.push(`<line class="hdl-lead" x1="10" y1="10" x2="10" y2="46"/>`);
      o.push(`<line class="hdl-plate" x1="18" y1="18" x2="18" y2="38"/>`);
      o.push(`<line class="hdl-lead" x1="26" y1="10" x2="26" y2="46"/>`);
      o.push(`<line class="hdl-plate" x1="34" y1="18" x2="34" y2="38"/>`);
      o.push(lead(10, 28, 4, 28), lead(4, 28, 4, 52), lead(4, 52, 40, 52), lead(40, 52, 40, 28));
      o.push(pinText(6, 8, "+"));
      break;
    }
    case "sensor": {
      o.push(`<rect class="hdl-sym" x="10" y="4" width="52" height="40" rx="8"/>`);
      o.push(lead(62, 24, w, 24));
      // Stimulus arrow entering from the outside world.
      o.push(`<path class="hdl-sym-open" d="M 0 24 L 18 24 M 12 19 L 18 24 L 12 29"/>`);
      o.push(`<text class="hdl-pin-text" x="40" y="28" text-anchor="middle">SNS</text>`);
      break;
    }
    case "antenna": {
      o.push(lead(22, 60, 22, 14));
      o.push(`<path class="hdl-sym-open" d="M 6 2 L 22 20 L 38 2 Z"/>`);
      break;
    }
    default:
      o.push(`<rect class="hdl-block" x="0" y="0" width="${w}" height="${h}"/>`);
  }
  return o.join("");
}
