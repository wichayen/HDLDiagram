// Node sizing and port placement shared by layout and renderer.
import { ComponentDecl, LayoutDirection, PortDecl, SymbolKind } from "./model";

export type Side = "WEST" | "EAST" | "NORTH" | "SOUTH";

export const FONT_W = 7.2; // approx. width of a 12px monospace character
export const TITLE_W = 8.0; // approx. width of a 13px bold monospace character
export const ROW = 22; // vertical pitch between ports on a block
export const HEADER = 42; // block header height (instance + component name)

export function textWidth(s: string, charW = FONT_W): number {
  return s.length * charW;
}

export function sidesFor(dir: LayoutDirection): { input: Side; output: Side } {
  switch (dir) {
    case "right-to-left":
      return { input: "EAST", output: "WEST" };
    case "top-to-bottom":
      return { input: "NORTH", output: "SOUTH" };
    case "bottom-to-top":
      return { input: "SOUTH", output: "NORTH" };
    default:
      return { input: "WEST", output: "EAST" };
  }
}

export interface PlacedPort {
  port: PortDecl;
  side: Side;
  /** Relative to the node's top-left corner. */
  x: number;
  y: number;
}

export interface NodeShape {
  symbol: SymbolKind;
  width: number;
  height: number;
  ports: PlacedPort[];
}

/** Fixed pin positions for symbols, valid for left-to-right layouts only. */
const SYMBOL_SHAPES: Partial<Record<SymbolKind, { w: number; h: number; pins: Record<string, [number, number, Side]> }>> = {
  and: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  or: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  nand: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  nor: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  xor: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  xnor: { w: 64, h: 44, pins: { a: [0, 12, "WEST"], b: [0, 32, "WEST"], y: [64, 22, "EAST"] } },
  not: { w: 56, h: 32, pins: { a: [0, 16, "WEST"], y: [56, 16, "EAST"] } },
  buf: { w: 56, h: 32, pins: { a: [0, 16, "WEST"], y: [56, 16, "EAST"] } },
  dff: { w: 72, h: 72, pins: { d: [0, 22, "WEST"], clk: [0, 52, "WEST"], q: [72, 22, "EAST"] } },
  mux: { w: 52, h: 84, pins: { in0: [0, 26, "WEST"], in1: [0, 58, "WEST"], sel: [26, 84, "SOUTH"], y: [52, 42, "EAST"] } },
  opamp: { w: 76, h: 64, pins: { in_n: [0, 20, "WEST"], in_p: [0, 44, "WEST"], out: [76, 32, "EAST"] } },
  adc: { w: 96, h: 64, pins: { ain: [0, 22, "WEST"], clk: [0, 46, "WEST"], dout: [96, 32, "EAST"] } },
  dac: { w: 96, h: 64, pins: { din: [0, 22, "WEST"], clk: [0, 46, "WEST"], aout: [96, 32, "EAST"] } },

  // ---- Circuit & Electronic library ----
  amplifier: { w: 64, h: 48, pins: { in: [0, 24, "WEST"], out: [64, 24, "EAST"] } },
  comparator: { w: 76, h: 64, pins: { in_n: [0, 20, "WEST"], in_p: [0, 44, "WEST"], out: [76, 32, "EAST"] } },
  "filter-lp": { w: 68, h: 52, pins: { in: [0, 26, "WEST"], out: [68, 26, "EAST"] } },
  "filter-hp": { w: 68, h: 52, pins: { in: [0, 26, "WEST"], out: [68, 26, "EAST"] } },
  "filter-bp": { w: 68, h: 52, pins: { in: [0, 26, "WEST"], out: [68, 26, "EAST"] } },
  mixer: { w: 56, h: 56, pins: { rf: [0, 28, "WEST"], lo: [28, 56, "SOUTH"], if: [56, 28, "EAST"] } },
  summer: { w: 56, h: 56, pins: { a: [0, 28, "WEST"], b: [28, 56, "SOUTH"], y: [56, 28, "EAST"] } },
  oscillator: { w: 56, h: 56, pins: { out: [56, 28, "EAST"] } },
  switch: { w: 68, h: 48, pins: { in: [0, 22, "WEST"], ctrl: [34, 48, "SOUTH"], out: [68, 22, "EAST"] } },
  regulator: { w: 96, h: 64, pins: { vin: [0, 22, "WEST"], en: [0, 46, "WEST"], vout: [96, 22, "EAST"], pgood: [96, 46, "EAST"] } },
  dcdc: { w: 96, h: 64, pins: { vin: [0, 22, "WEST"], en: [0, 46, "WEST"], vout: [96, 32, "EAST"] } },
  battery: { w: 48, h: 56, pins: { vout: [48, 28, "EAST"] } },
  sensor: { w: 72, h: 48, pins: { out: [72, 24, "EAST"] } },
  antenna: { w: 44, h: 60, pins: { rf: [22, 60, "SOUTH"] } },
};

export const SIMPLE_FONT_W = 8.4; // approx. width of a 14px sans-serif character

/**
 * Port pitch in simple style. Block arrows get roughly one neighbouring block height
 * (min box height + node spacing) so arrows between blocks can run straight; thin lines
 * stay close together so a pair of wires reads as a group.
 */
function simplePitch(p: PortDecl): number {
  return p.type.kind === "flow" || p.type.kind === "bus" ? 48 : 22;
}

/** The node at the other end of a port's wire, and its extent along this port's side. */
export interface Neighbour {
  id: string;
  extent: number;
}

/** Gap ELK keeps between nodes in the same layer (must match "elk.spacing.nodeNode"). */
export const NODE_GAP = 40;

/**
 * Label-only box with ports centred along each side (style: simple).
 * Ports are grouped by the neighbour they connect to; each group gets at least the
 * neighbour's extent plus the node gap, so neighbours can line up with straight arrows.
 */
function simpleBlock(
  bySide: Record<Side, PortDecl[]>,
  label: string,
  neighbourOf?: (p: PortDecl) => Neighbour | undefined,
  minSize?: { w: number; h: number },
): NodeShape {
  const textW = label.length * SIMPLE_FONT_W;

  /**
   * Group consecutive ports by neighbour and compute each group's centre along the side.
   * Adjacent groups are spaced so their neighbours (centred on them) do not overlap;
   * a side with a single group never grows because of its neighbour.
   */
  const layoutSide = (ps: PortDecl[]) => {
    const gs: { ports: PortDecl[]; inner: number; ext: number; centre: number }[] = [];
    let lastId: string | undefined;
    for (const p of ps) {
      const nb = neighbourOf?.(p);
      const cur = gs[gs.length - 1];
      if (cur && nb && nb.id === lastId) cur.ports.push(p);
      else gs.push({ ports: [p], inner: 0, ext: nb?.extent ?? 0, centre: 0 });
      lastId = nb?.id;
    }
    for (const g of gs) g.inner = g.ports.reduce((s, p) => s + simplePitch(p), 0);
    gs.forEach((g, i) => {
      if (i === 0) {
        g.centre = g.inner / 2;
        return;
      }
      const prev = gs[i - 1];
      const byPorts = prev.inner / 2 + g.inner / 2;
      const byNeighbours = prev.ext && g.ext ? (prev.ext + g.ext) / 2 + NODE_GAP : 0;
      g.centre = prev.centre + Math.max(byPorts, byNeighbours);
    });
    const length = gs.length ? gs[gs.length - 1].centre + gs[gs.length - 1].inner / 2 : 0;
    return { gs, length };
  };
  const width = Math.max(
    96,
    minSize?.w ?? 0,
    textW + 48,
    layoutSide(bySide.NORTH).length + 24,
    layoutSide(bySide.SOUTH).length + 24,
  );
  const height = Math.max(
    60,
    minSize?.h ?? 0,
    layoutSide(bySide.WEST).length + 24,
    layoutSide(bySide.EAST).length + 24,
  );
  const ports: PlacedPort[] = [];
  const place = (ps: PortDecl[], side: Side, length: number, at: (pos: number) => [number, number]) => {
    const { gs, length: used } = layoutSide(ps);
    const offset = (length - used) / 2;
    for (const g of gs) {
      let q = offset + g.centre - g.inner / 2;
      for (const p of g.ports) {
        const pitch = simplePitch(p);
        const [x, y] = at(q + pitch / 2);
        ports.push({ port: p, side, x, y });
        q += pitch;
      }
    }
  };
  place(bySide.WEST, "WEST", height, (y) => [0, y]);
  place(bySide.EAST, "EAST", height, (y) => [width, y]);
  place(bySide.NORTH, "NORTH", width, (x) => [x, 0]);
  place(bySide.SOUTH, "SOUTH", width, (x) => [x, height]);
  return { symbol: "block", width, height, ports };
}

/**
 * Compute size and port positions for an instance.
 * @param sideOf chooses a side for each port (inout ports depend on the net).
 */
export function shapeFor(
  comp: ComponentDecl,
  instanceName: string,
  dir: LayoutDirection,
  sideOf: (p: PortDecl) => Side,
  /** Optional sort key for ports within a side (lower first); used to reduce wire crossings. */
  rank?: (p: PortDecl) => number,
  simple?: {
    label: string;
    connected: (p: PortDecl) => boolean;
    neighbour?: (p: PortDecl) => Neighbour | undefined;
  },
  /** Minimum block size from `layout { node X { size: ... } }`; ignored for fixed symbols. */
  minSize?: { w: number; h: number },
): NodeShape {
  const symbol = comp.builtin?.symbol ?? "block";
  const fixed = SYMBOL_SHAPES[symbol];
  if (fixed && dir === "left-to-right") {
    const ports = comp.ports.map((p) => {
      const [x, y, side] = fixed.pins[p.name];
      return { port: p, side, x, y };
    });
    return { symbol, width: fixed.w, height: fixed.h, ports };
  }

  // Rectangular block (custom components, block-style built-ins, and non-LTR fallback).
  const bySide: Record<Side, PortDecl[]> = { WEST: [], EAST: [], NORTH: [], SOUTH: [] };
  for (const p of comp.ports) {
    if (simple && !simple.connected(p)) continue; // simple style hides unused ports
    bySide[sideOf(p)].push(p);
  }
  if (rank) {
    // Stable sort: ports without a meaningful rank keep declaration order.
    for (const s of Object.keys(bySide) as Side[]) {
      bySide[s] = bySide[s]
        .map((p, i) => ({ p, i, r: rank(p) }))
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map((x) => x.p);
    }
  }

  if (simple) return simpleBlock(bySide, simple.label, simple.neighbour, minSize);

  const titleW = Math.max(textWidth(instanceName, TITLE_W), textWidth(comp.name)) + 24;
  const maxLabel = (ps: PortDecl[]) => Math.max(0, ...ps.map((p) => textWidth(p.name)));
  const horizontal = bySide.WEST.length + bySide.EAST.length >= bySide.NORTH.length + bySide.SOUTH.length;

  let width: number;
  let height: number;
  if (horizontal || bySide.NORTH.length + bySide.SOUTH.length === 0) {
    width = Math.max(120, titleW, maxLabel(bySide.WEST) + maxLabel(bySide.EAST) + 40);
    const rows = Math.max(bySide.WEST.length, bySide.EAST.length, 1);
    height = HEADER + rows * ROW + 8;
  } else {
    const cols = Math.max(bySide.NORTH.length, bySide.SOUTH.length, 1);
    const colW = Math.max(56, maxLabel([...bySide.NORTH, ...bySide.SOUTH]) + 16);
    width = Math.max(120, titleW, cols * colW);
    height = HEADER + 2 * 28;
  }
  // Also make room for any vertical ports on a mostly-horizontal block.
  const vCols = Math.max(bySide.NORTH.length, bySide.SOUTH.length);
  if (vCols > 0) width = Math.max(width, vCols * 64);
  if (minSize) {
    width = Math.max(width, minSize.w);
    height = Math.max(height, minSize.h);
  }

  const ports: PlacedPort[] = [];
  const placeV = (ps: PortDecl[], side: Side, x: number) =>
    ps.forEach((p, i) => ports.push({ port: p, side, x, y: HEADER + i * ROW + ROW / 2 + 2 }));
  const placeH = (ps: PortDecl[], side: Side, y: number) =>
    ps.forEach((p, i) => ports.push({ port: p, side, x: ((i + 1) * width) / (ps.length + 1), y }));

  if (bySide.NORTH.length + bySide.SOUTH.length > 0 && !horizontal) {
    // Vertical flow: ports on top/bottom; header sits in the middle.
    placeH(bySide.NORTH, "NORTH", 0);
    placeH(bySide.SOUTH, "SOUTH", height);
    placeV(bySide.WEST, "WEST", 0);
    placeV(bySide.EAST, "EAST", width);
  } else {
    placeV(bySide.WEST, "WEST", 0);
    placeV(bySide.EAST, "EAST", width);
    placeH(bySide.NORTH, "NORTH", 0);
    placeH(bySide.SOUTH, "SOUTH", height);
  }
  return { symbol: "block", width, height, ports };
}
