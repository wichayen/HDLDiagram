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
  for (const p of comp.ports) bySide[sideOf(p)].push(p);
  if (rank) {
    // Stable sort: ports without a meaningful rank keep declaration order.
    for (const s of Object.keys(bySide) as Side[]) {
      bySide[s] = bySide[s]
        .map((p, i) => ({ p, i, r: rank(p) }))
        .sort((a, b) => a.r - b.r || a.i - b.i)
        .map((x) => x.p);
    }
  }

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
