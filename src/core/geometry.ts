// Node sizing and port placement shared by layout and renderer.
import { ComponentDecl, LayoutDirection, PortDecl, SymbolKind } from "./model";

export type Side = "WEST" | "EAST" | "NORTH" | "SOUTH";

export const FONT_W = 7.2; // approx. width of a 12px monospace character
export const TITLE_W = 8.0; // approx. width of a 13px bold monospace character
export const ROW = 22; // vertical pitch between ports on a block
/** Pitch of a bus port: its arrowhead (28 wide) needs more than ROW, or neighbouring heads overlap. */
export const BUS_ROW = 34;
export const HEADER = 42; // block header height (instance + component name)
const HEADER_BASE = HEADER;
export const TITLE_LINE_H = 15; // line height of a 13px block title
export const COMMENT_LINE_H = 13; // line height of an 11px block comment
export const NOTE_LINE_H = 15; // line height of a 12px simple-style note
export const NOTE_FONT_W = 7.2; // approx. width of a 12px sans-serif character

/** Lines of a simple-style note: 'Note: ' before the first. */
export const noteLines = (comment: string): string[] => comment.split("\n").map((l, i) => (i ? l : `Note: ${l}`));

/**
 * Approximate drawn width: Thai vowel and tone marks above or below take no room;
 * Japanese and other full-width characters take about two.
 */
export function textWidth(s: string, charW = FONT_W): number {
  let n = 0;
  for (const c of s) {
    if (/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/.test(c)) continue;
    n += /[\u2E80-\u9FFF\uF900-\uFAFF\uFF01-\uFF60\uFFE0-\uFFE6]/.test(c) ? 1.8 : 1;
  }
  return n * charW;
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
  /** Library icon drawn inside the block, with its size in the block. */
  icon?: { kind: SymbolKind; w: number; h: number };
  /**
   * Blocks with ports mainly left and right: y of the header (below a band for top port
   * names, 0 without). Unset when ports are mainly top and bottom (title in the middle).
   */
  headerTop?: number;
  /** Header height of a classic block (taller for a label of several lines); HEADER if unset. */
  header?: number;
}

const ICON_MAX_W = 56;
const ICON_MAX_H = 40;

/** Icon kind for a component: its `symbol:` or its library symbol (none for plain blocks). */
export function iconOf(comp: ComponentDecl): SymbolKind | undefined {
  const k = comp.icon ?? comp.builtin?.symbol;
  return k && k !== "block" && SYMBOL_SIZE[k] ? k : undefined;
}

/** Icon size after scaling the native symbol to fit the icon box (never enlarged). */
export function iconBox(kind: SymbolKind): { kind: SymbolKind; w: number; h: number } {
  const s = SYMBOL_SIZE[kind]!;
  const k = Math.min(1, ICON_MAX_W / s.w, ICON_MAX_H / s.h);
  return { kind, w: s.w * k, h: s.h * k };
}

/** Native drawing size of each library symbol (the renderer scales it into an icon). */
export const SYMBOL_SIZE: Partial<Record<SymbolKind, { w: number; h: number }>> = {
  and: { w: 64, h: 44 },
  or: { w: 64, h: 44 },
  nand: { w: 64, h: 44 },
  nor: { w: 64, h: 44 },
  xor: { w: 64, h: 44 },
  xnor: { w: 64, h: 44 },
  not: { w: 56, h: 32 },
  buf: { w: 56, h: 32 },
  dff: { w: 72, h: 72 },
  mux: { w: 52, h: 84 },
  opamp: { w: 76, h: 64 },
  adc: { w: 96, h: 64 },
  dac: { w: 96, h: 64 },

  // ---- Circuit & Electronic library ----
  amplifier: { w: 64, h: 48 },
  comparator: { w: 76, h: 64 },
  "filter-lp": { w: 68, h: 52 },
  "filter-hp": { w: 68, h: 52 },
  "filter-bp": { w: 68, h: 52 },
  mixer: { w: 56, h: 56 },
  summer: { w: 56, h: 56 },
  oscillator: { w: 56, h: 56 },
  switch: { w: 68, h: 48 },
  regulator: { w: 96, h: 64 },
  dcdc: { w: 96, h: 64 },
  battery: { w: 48, h: 56 },
  sensor: { w: 72, h: 48 },
  antenna: { w: 44, h: 60 },
};

/** Band for the names of top or bottom ports on a block whose ports are mainly left and right. */
const SIDE_BAND = 18;

export const SIMPLE_FONT_W = 8.4; // approx. width of a 14px sans-serif character
export const SIMPLE_LINE_H = 17; // line height of a 14px label

/**
 * Port pitch in simple style. Block arrows get roughly one neighbouring block height
 * (min box height + node spacing) so arrows between blocks can run straight; thin lines
 * stay close together so a pair of wires reads as a group.
 */
function simplePitch(p: PortDecl, side?: Side, isBus?: (p: PortDecl) => boolean): number {
  // An `any` port is as wide as the signal on it.
  const base = (p.type.kind === "any" ? isBus?.(p) : p.type.kind === "bus") ? 48 : 22;
  // Top and bottom ports carry their name side by side: leave room for it.
  return side === "NORTH" || side === "SOUTH" ? Math.max(base, textWidth(p.name) + 12) : base;
}

/** Space a port name takes inside a simple block: beside west/east ports, a row under/over north/south. */
export const SIMPLE_NAME_ROW = 18;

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
  icon?: { w: number; h: number },
  isBus?: (p: PortDecl) => boolean,
  comment?: string,
): NodeShape {
  const lines = label.split("\n");
  const notes = comment ? noteLines(comment) : [];
  const textW = Math.max(
    ...lines.map((l) => textWidth(l, SIMPLE_FONT_W)),
    ...notes.map((l) => textWidth(l, NOTE_FONT_W)),
    icon?.w ?? 0,
  );
  // Label lines after the first, then the note below the label.
  const extraH = (lines.length - 1) * SIMPLE_LINE_H + (notes.length ? 4 + notes.length * NOTE_LINE_H : 0);

  /**
   * Group consecutive ports by neighbour and compute each group's centre along the side.
   * Adjacent groups are spaced so their neighbours (centred on them) do not overlap;
   * a side with a single group never grows because of its neighbour.
   */
  const layoutSide = (ps: PortDecl[], side: Side) => {
    const gs: { ports: PortDecl[]; inner: number; ext: number; centre: number }[] = [];
    let lastId: string | undefined;
    for (const p of ps) {
      const nb = neighbourOf?.(p);
      const cur = gs[gs.length - 1];
      if (cur && nb && nb.id === lastId) cur.ports.push(p);
      else gs.push({ ports: [p], inner: 0, ext: nb?.extent ?? 0, centre: 0 });
      lastId = nb?.id;
    }
    for (const g of gs) g.inner = g.ports.reduce((s, p) => s + simplePitch(p, side, isBus), 0);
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
  // Port names sit inside the box, beside the label: west/east names widen it on both sides
  // (the label stays centred), north/south names add a row above or below the label.
  const nameW = (ps: PortDecl[]) => (ps.length ? Math.max(...ps.map((p) => textWidth(p.name))) + 12 : 0);
  const sideW = Math.max(nameW(bySide.WEST), nameW(bySide.EAST));
  const rows = (bySide.NORTH.length ? SIMPLE_NAME_ROW : 0) + (bySide.SOUTH.length ? SIMPLE_NAME_ROW : 0);
  const width = Math.max(
    96,
    minSize?.w ?? 0,
    textW + 48 + 2 * sideW,
    layoutSide(bySide.NORTH, "NORTH").length + 24,
    layoutSide(bySide.SOUTH, "SOUTH").length + 24,
  );
  const height = Math.max(
    60 + rows + extraH,
    icon ? icon.h + 44 + rows + extraH : 0, // icon above the label
    minSize?.h ?? 0,
    layoutSide(bySide.WEST, "WEST").length + 24,
    layoutSide(bySide.EAST, "EAST").length + 24,
  );
  const ports: PlacedPort[] = [];
  const place = (ps: PortDecl[], side: Side, length: number, at: (pos: number) => [number, number]) => {
    const { gs, length: used } = layoutSide(ps, side);
    const offset = (length - used) / 2;
    for (const g of gs) {
      let q = offset + g.centre - g.inner / 2;
      for (const p of g.ports) {
        const pitch = simplePitch(p, side, isBus);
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
    neighbour?: (p: PortDecl) => Neighbour | undefined;
    /** Whether the signal on an `any` port is a bus (sets its pitch). */
    isBus?: (p: PortDecl) => boolean;
    /** Note shown below the label. */
    comment?: string;
  },
  /** Minimum block size from `layout { X { size: ... } }`. */
  minSize?: { w: number; h: number },
  /** Block title: the layout `label` (lines split at '\n'), else the instance name. */
  title: string = instanceName,
  /** Layout comment, shown inside the block below the header (and below the icon). */
  comment?: string,
  /** Whether a port carries a bus (wider pitch on the left and right sides). Default: its type. */
  isBus: (p: PortDecl) => boolean = (p) => p.type.kind === "bus",
): NodeShape {
  // Every component is a rectangular block; library symbols appear as an icon inside it.
  const kind = iconOf(comp);
  const icon = kind ? iconBox(kind) : undefined;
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

  if (simple) return { ...simpleBlock(bySide, simple.label, simple.neighbour, minSize, icon, simple.isBus, simple.comment), icon };

  const commentLines = comment ? comment.split("\n") : [];
  const commentW = Math.max(0, ...commentLines.map((l) => textWidth(l)));
  const commentH = commentLines.length * COMMENT_LINE_H;
  /** Icon and comment stacked in the body. */
  const contentH = (icon ? icon.h : 0) + (icon && commentH ? 6 : 0) + commentH;

  const titleLines = title.split("\n");
  const titleW = Math.max(...titleLines.map((l) => textWidth(l, TITLE_W)), textWidth(comp.name)) + 24;
  const HEADER = HEADER_BASE + (titleLines.length - 1) * TITLE_LINE_H;
  const maxLabel = (ps: PortDecl[]) => Math.max(0, ...ps.map((p) => textWidth(p.name)));
  const pitch = (p: PortDecl) => (isBus(p) ? BUS_ROW : ROW);
  const pitches = (ps: PortDecl[]) => ps.reduce((s, p) => s + pitch(p), 0);
  const horizontal = bySide.WEST.length + bySide.EAST.length >= bySide.NORTH.length + bySide.SOUTH.length;

  let width: number;
  let height: number;
  // Mainly left/right ports: names of top and bottom ports get a band above and below.
  const top = bySide.NORTH.length ? SIDE_BAND : 0;
  const bottom = bySide.SOUTH.length ? SIDE_BAND : 0;
  if (horizontal || bySide.NORTH.length + bySide.SOUTH.length === 0) {
    // The icon sits between the west and east port labels, below the header.
    const iconW = Math.max(icon ? icon.w + 20 : 0, commentW ? commentW + 20 : 0);
    width = Math.max(120, titleW, maxLabel(bySide.WEST) + maxLabel(bySide.EAST) + 40 + iconW);
    const portsH = Math.max(pitches(bySide.WEST), pitches(bySide.EAST), ROW);
    height = top + bottom + Math.max(HEADER + portsH + 8, contentH ? HEADER + contentH + 14 : 0);
  } else {
    const cols = Math.max(bySide.NORTH.length, bySide.SOUTH.length, 1);
    const colW = Math.max(56, maxLabel([...bySide.NORTH, ...bySide.SOUTH]) + 16);
    width = Math.max(120, titleW, cols * colW, icon ? icon.w + 24 : 0, commentW + 24);
    // Title, icon and comment are stacked in the middle, between the north and south port labels.
    height = HEADER + 2 * 28 + (icon ? icon.h + 8 : 0) + (commentH ? commentH + 6 : 0);
  }
  // Also make room for any vertical ports on a mostly-horizontal block.
  const vCols = Math.max(bySide.NORTH.length, bySide.SOUTH.length);
  if (vCols > 0) width = Math.max(width, vCols * 64);
  if (minSize) {
    width = Math.max(width, minSize.w);
    height = Math.max(height, minSize.h);
  }

  const ports: PlacedPort[] = [];
  const vertical = bySide.NORTH.length + bySide.SOUTH.length > 0 && !horizontal;
  const below = vertical ? 0 : top;
  const placeV = (ps: PortDecl[], side: Side, x: number) => {
    let q = below + HEADER + 2;
    for (const p of ps) {
      const h = pitch(p);
      ports.push({ port: p, side, x, y: q + h / 2 });
      q += h;
    }
  };
  const placeH = (ps: PortDecl[], side: Side, y: number) =>
    ps.forEach((p, i) => ports.push({ port: p, side, x: ((i + 1) * width) / (ps.length + 1), y }));

  if (vertical) {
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
  return { symbol: "block", width, height, ports, icon, headerTop: vertical ? undefined : top, header: HEADER };
}
