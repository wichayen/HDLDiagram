// Wire-name placement, shared by the renderer (which draws the labels) and the layout
// (which asks for more room between blocks when a name has nowhere to go).
import { textWidth } from "./geometry";
import type { LayoutResult, NetGeom, Point } from "./layout";
import type { DiagramStyle } from "./model";

/** One wire name to draw. */
export interface NetLabel {
  net: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  text: string;
  /** schematic: a name at a wire end (smaller text). */
  end: boolean;
  /** No free spot was found, so the label covers a block, terminal or another label. */
  crowded: boolean;
}

/** Axis-aligned rectangle (x1, y1) - (x2, y2). */
interface Rect {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/**
 * Space for wire labels: the blocks and terminals of the drawing plus the labels already placed.
 * A label is only put where it covers none of them.
 */
class LabelSpace {
  private taken: Rect[];
  constructor(nodes: LayoutResult["nodes"]) {
    this.taken = nodes.map((n) => {
      const w = n.kind === "instance" ? n.shape.width : n.width;
      const h = n.kind === "instance" ? n.shape.height : n.height;
      return { x1: n.x - 2, y1: n.y - 2, x2: n.x + w + 2, y2: n.y + h + 2 };
    });
  }
  free(r: Rect): boolean {
    return !this.taken.some((t) => r.x1 < t.x2 && t.x1 < r.x2 && r.y1 < t.y2 && t.y1 < r.y2);
  }
  take(r: Rect) {
    this.taken.push(r);
  }
}

/** Text box of a label drawn at (x, y) with the given anchor. */
function labelRect(x: number, y: number, anchor: "start" | "middle" | "end", width: number): Rect {
  const x1 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  return { x1: x1 - 1, y1: y - 9, x2: x1 + width + 1, y2: y + 2 };
}

/** The wire's text: its name, with the range for a ranged vector. */
function fullText(n: NetGeom): string {
  const t = n.signal.type;
  return t.kind === "std_logic_vector" && t.range ? `${n.signal.name} [${t.range.left}:${t.range.right}]` : n.signal.name;
}

/**
 * Where every wire name goes; nets with a diagram port are named by it. Simple style draws no
 * names, only the bit range of vector wires ("[7:0]").
 */
export function placeNetLabels(g: LayoutResult, style: DiagramStyle): NetLabel[] {
  const space = new LabelSpace(g.nodes);
  const out: NetLabel[] = [];
  for (const n of g.nets) {
    if (n.hasTerminal) continue;
    if (style === "simple") {
      const t = n.signal.type;
      if (t.kind !== "std_logic_vector" || !t.range) continue;
      const l = midLabel(n, space, `[${t.range.left}:${t.range.right}]`);
      if (l) out.push(l);
      continue;
    }
    if (style === "schematic") out.push(...endLabels(n, space));
    else {
      const l = midLabel(n, space);
      if (l) out.push(l);
    }
  }
  return out;
}

/** Nets whose name found no free spot. */
export function crowdedNets(g: LayoutResult, style: DiagramStyle): Set<string> {
  return new Set(placeNetLabels(g, style).filter((l) => l.crowded).map((l) => l.net));
}

/**
 * One label per net, on a wire segment where it covers no block, terminal or other label.
 * Long horizontal runs that hold the whole text are preferred; then vertical runs; the label goes
 * above (or right of) the wire, else below (or left of) it.
 */
function midLabel(n: NetGeom, space: LabelSpace, text = fullText(n)): NetLabel | undefined {
  const width = textWidth(text);
  const off = n.signal.type.kind === "bus" ? 9 : n.signal.type.kind === "std_logic_vector" ? 7 : 5;
  type Cand = { x: number; y: number; anchor: "start" | "middle" | "end"; score: number };
  const cands: Cand[] = [];
  for (const w of n.wires) {
    for (let i = 0; i < w.length - 1; i++) {
      const a = w[i];
      const b = w[i + 1];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dx < 1 && dy < 1) continue;
      if (dx >= dy) {
        const fits = dx >= width + 12;
        const lo = Math.min(a.x, b.x);
        // Centre, slid along the run, or (short run) hanging off either end of it.
        const spots: [number, "start" | "middle" | "end"][] = fits
          ? [0.5, 0.3, 0.7, 0.15, 0.85].map((t) => [lo + dx * t, "middle"])
          : [
              [lo + dx / 2, "middle"],
              [lo + 4, "start"],
              [lo + dx - 4, "end"],
            ];
        spots.forEach(([x, anchor], k) => {
          const base = (fits ? 3000 : 1000) + dx - k * 5;
          cands.push({ x, y: a.y - off, anchor, score: base });
          cands.push({ x, y: a.y + off + 9, anchor, score: base - 20 });
        });
      } else {
        const base = (dy >= 24 ? 2000 : 500) + dy;
        const y = (a.y + b.y) / 2 + 4;
        cands.push({ x: a.x + off, y, anchor: "start", score: base });
        cands.push({ x: a.x - off, y, anchor: "end", score: base - 20 });
      }
    }
  }
  if (!cands.length) return undefined;
  cands.sort((p, q) => q.score - p.score);
  // Best free spot; when the net has none, the best spot overall (a name is better than none).
  const free = cands.find((k) => space.free(labelRect(k.x, k.y, k.anchor, width)));
  const c = free ?? cands[0];
  space.take(labelRect(c.x, c.y, c.anchor, width));
  return { net: n.signal.name, x: c.x, y: c.y, anchor: c.anchor, text, end: false, crowded: !free };
}

/**
 * schematic: name the net at every block connection, like net labels on a schematic,
 * instead of once in the middle. Each label sits just off the port, above (else below) the wire;
 * an end with no free room is left unnamed, as long as the net is named somewhere.
 */
function endLabels(n: NetGeom, space: LabelSpace): NetLabel[] {
  // Full text (with the range) where the wire starts at the driver; the name alone at the other ends.
  const full = fullText(n);
  const seen = new Set<string>();
  const out: NetLabel[] = [];
  let first: NetLabel | undefined;
  const at = (end: Point, next: Point, text: string) => {
    const k = `${Math.round(end.x)},${Math.round(end.y)}`;
    if (seen.has(k)) return;
    seen.add(k);
    const w = textWidth(text) * (10 / 11); // end labels are 10px; textWidth measures 11px
    const horizontal = Math.abs(next.y - end.y) < Math.abs(next.x - end.x);
    let options: { x: number; y: number; anchor: "start" | "end" }[];
    if (horizontal) {
      const right = next.x > end.x;
      const x = end.x + (right ? 6 : -6);
      const anchor = right ? "start" : "end";
      options = [
        { x, y: end.y - 4, anchor },
        { x, y: end.y + 13, anchor },
      ];
    } else {
      const y = end.y + (next.y > end.y ? 14 : -6);
      options = [
        { x: end.x + 4, y, anchor: "start" },
        { x: end.x - 4, y, anchor: "end" },
      ];
    }
    first ??= { net: n.signal.name, ...options[0], text, end: true, crowded: true };
    const c = options.find((p) => space.free(labelRect(p.x, p.y, p.anchor, w)));
    if (!c) return;
    space.take(labelRect(c.x, c.y, c.anchor, w));
    out.push({ net: n.signal.name, ...c, text, end: true, crowded: false });
  };
  for (const w of n.wires) {
    if (w.length < 2) continue;
    at(w[0], w[1], full);
    at(w[w.length - 1], w[w.length - 2], n.signal.name);
  }
  // No end had room: still name the net once.
  if (!out.length && first) out.push(first);
  return out;
}
