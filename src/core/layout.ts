// Layout engine: ELK.js layered layout with orthogonal routing + hybrid explicit positions.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { NODE_GAP, Neighbour, NodeShape, PlacedPort, Side, shapeFor, sidesFor, textWidth } from "./geometry";
import { crowdedNets } from "./labels";
import { BlockColor, DiagramStyle, LayoutDirection, LayoutNodeSpec, PortDecl, RoutingMode, TypedSignal } from "./model";
import { Net, ResolvedDiagram, ResolvedInstance } from "./validator";

export interface Point {
  x: number;
  y: number;
}

export interface AbsPort extends PlacedPort {
  ax: number; // absolute x
  ay: number; // absolute y
  connected: boolean;
}

export interface InstanceNodeGeom {
  kind: "instance";
  id: string;
  x: number;
  y: number;
  shape: NodeShape;
  ri: ResolvedInstance;
  ports: AbsPort[];
  /** Display label (style: simple); instance name with underscores as spaces unless overridden. */
  label: string;
  /** Title of a classic / schematic / rtl block: the layout label, else the instance name. */
  title: string;
  /** Layout comment shown inside the block ('Note: ...' in simple style). */
  comment?: string;
  /** Light fill colour from the layout block. */
  color?: BlockColor;
  /** The group this instance belongs to, if any. */
  group?: string;
}

/** What an attachment point does on its net: drives it, consumes it, or both (inout). */
export type EndRole = "source" | "sink" | "both";

export interface TerminalNodeGeom {
  kind: "terminal";
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  signal: TypedSignal;
  /** Side of the terminal where the wire attaches. */
  side: Side;
  /** "in": signal enters the diagram here; "out": signal leaves. */
  flow: "in" | "out";
  /** layout `SIGNAL ( color => ... )`: outline and text in the signal's colour. */
  color?: BlockColor;
}

export type NodeGeom = InstanceNodeGeom | TerminalNodeGeom;

export interface NetGeom {
  signal: TypedSignal;
  /** Each wire is a polyline from one attachment point to another. */
  wires: Point[][];
  /** Role of the first and last point of each wire (parallel to `wires`). */
  ends: [EndRole, EndRole][];
  /** Branch points where wire paths split. */
  junctions: Point[];
  /** True when the net is named by an off-diagram terminal (no separate wire label needed). */
  hasTerminal: boolean;
  /** layout `SIGNAL ( color => ... )`: wires, arrows and labels in a dark tone of this colour. */
  color?: BlockColor;
}

/** A group frame as drawn. */
export interface GroupGeom {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Where member positions are counted from (the group's `position`). */
  origin: Point;
  label: string;
  comment?: string;
  color?: BlockColor;
}

/** A free text box (`note NAME is "..."`), drawn over everything; it takes no part in the layout. */
export interface NoteGeom {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  lines: string[];
  color?: BlockColor;
}

/** Note text: 12px italic lines, padded inside the note's (frameless) box. */
export const NOTE_LINE = 15;
export const NOTE_PAD = 8;

export interface LayoutResult {
  width: number;
  height: number;
  /** Group frames, drawn behind the blocks. */
  groups: GroupGeom[];
  /** Free text boxes, drawn on top. */
  notes: NoteGeom[];
  /** Shift added to every coordinate so the drawing starts at (0,0): drawing = layout position + offset. */
  offset: Point;
  nodes: NodeGeom[];
  nets: NetGeom[];
}

const elk = new ELK();
const PAD = 24;
const TERM_H = 22;

const ELK_DIR: Record<string, string> = {
  "left-to-right": "RIGHT",
  "right-to-left": "LEFT",
  "top-to-bottom": "DOWN",
  "bottom-to-top": "UP",
};

const portId = (inst: string, port: string) => `${inst}::${port}`;

/** Wanted position across the flow: a row number (1 = first) or a region part. */
type OrderHint = number | "first" | "mid" | "last";

/** ELK ordering constraints derived from `column`, `row` and `region` (spec §6.6). */
interface Placement {
  /** ELK partition per instance (lower = earlier along the flow); undefined when unused. */
  partition?: Map<string, number>;
  /** Wanted order within a layer, for constrained instances only. */
  order: Map<string, OrderHint>;
}

/** Constraints for the main graph (groups as single nodes) and for the inside of each group. */
interface Placements {
  main: Placement;
  groups: Map<string, Placement>;
}

function placementsFor(rd: ResolvedDiagram): Placements {
  const groupOf = new Map<string, string>();
  for (const g of rd.diagram.layout.groups) for (const m of g.members) groupOf.set(m, g.name);
  const mainNames: string[] = [];
  for (const ri of rd.instances) {
    const n = groupOf.get(ri.inst.name) ?? ri.inst.name;
    if (!mainNames.includes(n)) mainNames.push(n);
  }
  const main = placementFor(rd, mainNames, (i) => groupOf.get(i) ?? i);
  const groups = new Map<string, Placement>();
  for (const g of rd.diagram.layout.groups) {
    const set = new Set(g.members);
    const names = rd.instances.map((ri) => ri.inst.name).filter((n) => set.has(n));
    groups.set(g.name, placementFor(rd, names, (i) => (set.has(i) ? i : undefined)));
  }
  return { main, groups };
}

/**
 * Turn coarse placement hints into ELK constraints.
 *
 * Along the flow, every instance gets an ELK partition: its natural layer (longest path from
 * the sources), unless `column` or a region overrides it. Values are doubled (room for future in-between bands); regions map to
 * the first (`left`), middle (`center`) and last (`right`) column.
 * Across the flow, ELK 0.9 ignores position ids, so the wanted order is applied by reordering
 * the model and forcing model order (see `orderChildren`).
 */
function placementFor(rd: ResolvedDiagram, names: string[], nodeOf: (inst: string) => string | undefined): Placement {
  const { layout } = rd.diagram;
  const dir = layout.direction;
  const vertical = dir === "top-to-bottom" || dir === "bottom-to-top";
  const reversed = dir === "right-to-left" || dir === "bottom-to-top";
  const specs = new Map(layout.nodes.map((n) => [n.instance, n]));

  const flowPart = (n: LayoutNodeSpec): "start" | "mid" | "end" | undefined => {
    const v = vertical ? n.region?.v : n.region?.h;
    if (!v) return undefined;
    if (v === "center" || v === "middle") return "mid";
    const atScreenStart = v === "left" || v === "top";
    return atScreenStart !== reversed ? "start" : "end";
  };
  const crossPart = (n: LayoutNodeSpec): "first" | "mid" | "last" | undefined => {
    const v = vertical ? n.region?.h : n.region?.v;
    if (!v) return undefined;
    if (v === "center" || v === "middle") return "mid";
    return v === "left" || v === "top" ? "first" : "last";
  };

  // ---- across the flow ----
  const order = new Map<string, OrderHint>();
  for (const name of names) {
    const n = specs.get(name);
    const hint = n ? n.row ?? crossPart(n) : undefined;
    if (hint !== undefined) order.set(name, hint);
  }

  // ---- along the flow ----
  const anyFlowHint = names.some((name) => {
    const n = specs.get(name);
    return n && (n.column !== undefined || flowPart(n) !== undefined);
  });
  if (!anyFlowHint) return { order };

  const layer = naturalLayers(rd, names, nodeOf);
  const maxCol = Math.max(1, ...layer.values(), ...names.map((n) => specs.get(n)?.column ?? 0));
  const partition = new Map<string, number>();
  for (const name of names) {
    const n = specs.get(name);
    const f = n ? flowPart(n) : undefined;
    // Regions join the first / middle / last column rather than adding a new one.
    let v = 2 * layer.get(name)!;
    if (n?.column !== undefined) v = 2 * n.column;
    else if (f === "start") v = 2;
    else if (f === "end") v = 2 * maxCol;
    else if (f === "mid") v = 2 * Math.ceil((1 + maxCol) / 2);
    partition.set(name, v);
  }
  return { partition, order };
}

/**
 * Longest-path layer (1 = sources) per node of one layout graph; feedback edges found by DFS in
 * model order are ignored. nodeOf maps an instance to its node in that graph (its group in the
 * main graph), or undefined when the instance is not in the graph.
 */
function naturalLayers(rd: ResolvedDiagram, names: string[], nodeOf: (inst: string) => string | undefined): Map<string, number> {
  const succs = new Map<string, Set<string>>(names.map((n) => [n, new Set<string>()]));
  for (const net of rd.nets) {
    let drivers = net.endpoints.filter((e) => e.port.dir === "out");
    if (drivers.length === 0) drivers = net.endpoints.filter((e) => e.port.dir === "inout").slice(0, 1);
    for (const d of drivers) {
      const a = nodeOf(d.instance);
      if (a === undefined) continue;
      for (const e of net.endpoints) {
        const b = nodeOf(e.instance);
        if (b !== undefined && b !== a && !drivers.includes(e)) succs.get(a)?.add(b);
      }
    }
  }
  // Drop back edges so the graph is acyclic.
  const state = new Map<string, 1 | 2>(); // 1 = on stack, 2 = done
  const dag = new Map<string, string[]>(names.map((n) => [n, []]));
  const visit = (n: string) => {
    state.set(n, 1);
    for (const s of succs.get(n)!) {
      if (state.get(s) === 1) continue; // back edge
      dag.get(n)!.push(s);
      if (!state.has(s)) visit(s);
    }
    state.set(n, 2);
  };
  for (const n of names) if (!state.has(n)) visit(n);

  const layer = new Map<string, number>(names.map((n) => [n, 1]));
  // Relax in topological order (reverse DFS finish order of the DAG).
  const topo: string[] = [];
  const seen = new Set<string>();
  const fin = (n: string) => {
    seen.add(n);
    for (const s of dag.get(n)!) if (!seen.has(s)) fin(s);
    topo.push(n);
  };
  for (const n of names) if (!seen.has(n)) fin(n);
  for (const n of topo.reverse()) {
    for (const s of dag.get(n)!) layer.set(s, Math.max(layer.get(s)!, layer.get(n)! + 1));
  }
  return layer;
}

/**
 * Model order for the next ELK pass when rows/regions constrain the order within layers.
 * Layers are read from the previous pass (nodes overlapping along the flow axis share a layer);
 * constrained nodes move to their wanted slot, the rest keep ELK's crossing-minimised order.
 */
function orderChildren(prev: ElkNode, order: Map<string, OrderHint>, dir: LayoutDirection): string[] {
  const vertical = dir === "top-to-bottom" || dir === "bottom-to-top";
  const flipFlow = dir === "right-to-left" || dir === "bottom-to-top";
  const nodes = (prev.children ?? []).map((c) => {
    const x = c.x ?? 0;
    const y = c.y ?? 0;
    const w = c.width ?? 0;
    const h = c.height ?? 0;
    let [f0, f1] = vertical ? [y, y + h] : [x, x + w];
    if (flipFlow) [f0, f1] = [-f1, -f0];
    return { id: c.id, f0, f1, cross: vertical ? x : y };
  });
  nodes.sort((a, b) => a.f0 - b.f0);
  const layers: (typeof nodes)[] = [];
  let end = -Infinity;
  for (const n of nodes) {
    if (n.f0 >= end) layers.push([]);
    layers[layers.length - 1].push(n);
    end = Math.max(end, n.f1);
  }
  const out: string[] = [];
  for (const l of layers) {
    l.sort((a, b) => a.cross - b.cross);
    const keyed = l.map((n, i) => {
      const h = order.get(n.id);
      let key = i;
      // Into slot h: before whatever sits there now when moving up, after it when moving down.
      if (typeof h === "number") key = h - 1 < i ? h - 1.5 : h - 0.5;
      else if (h === "first") key = -1;
      else if (h === "last") key = l.length;
      else if (h === "mid") key = (l.length - 1) / 2 - 0.25;
      return { id: n.id, key, i };
    });
    keyed.sort((a, b) => a.key - b.key || a.i - b.i);
    out.push(...keyed.map((k) => k.id));
  }
  return out;
}

export async function layoutDiagram(rd: ResolvedDiagram): Promise<LayoutResult> {
  const { diagram } = rd;
  const dir = diagram.layout.direction;
  const sides = sidesFor(dir);
  const instOrder = new Map(rd.instances.map((ri, i) => [ri.inst.name, i]));
  const netBySignal = new Map(rd.nets.map((n) => [n.signal.name, n]));

  // ---- choose a side for every port ----
  // `U.port ( side => top );` wins; the last entry for a port applies.
  const SCREEN: Record<string, Side> = { top: "NORTH", bottom: "SOUTH", left: "WEST", right: "EAST" };
  const chosen = new Map(diagram.layout.ports.map((s) => [`${s.instance}.${s.port}`, SCREEN[s.side]]));
  const sideOf = (ri: ResolvedInstance) => (p: PortDecl): Side => {
    const pick = chosen.get(`${ri.inst.name}.${p.name}`);
    if (pick) return pick;
    if (p.dir === "in") return sides.input;
    if (p.dir === "out") return sides.output;
    // inout: face the rest of the net.
    const sig = ri.connections.get(p.name);
    const net = sig ? netBySignal.get(sig) : undefined;
    if (!net) return sides.output;
    const others = net.endpoints.filter((e) => e.instance !== ri.inst.name);
    if (others.some((e) => e.port.dir === "out")) return sides.input;
    if (others.some((e) => e.port.dir === "in")) return sides.output;
    // All inout: earlier instance faces forward, later ones face back.
    const me = instOrder.get(ri.inst.name) ?? 0;
    const first = Math.min(...net.endpoints.map((e) => instOrder.get(e.instance) ?? 0));
    return me === first ? sides.output : sides.input;
  };

  // Two passes: the first layout tells us where each port's neighbours are; the second
  // reorders ports on each side to follow them, which removes most wire crossings.
  // Simple style takes a third pass: block heights depend on neighbour sizes, which settle after pass 2.
  const isSimple = diagram.layout.style === "simple";
  const placement = placementsFor(rd);
  const sizeOf = new Map(diagram.layout.nodes.filter((n) => n.size).map((n) => [n.instance, n.size!]));
  // ports => declared: that block keeps the component's port order (no reordering by wires).
  const declaredOrder = new Set(diagram.layout.nodes.filter((n) => n.ports === "declared").map((n) => n.instance));
  let rankOf: Map<string, number> | undefined;
  let nbOf: Map<string, Neighbour> | undefined;
  let pass!: Awaited<ReturnType<typeof runPass>>;
  let prevOut: RawPass | undefined;
  for (let i = 0; i < (isSimple ? 3 : 2); i++) {
    const ranks = rankOf;
    const nbs = nbOf;
    const shapes = new Map<string, NodeShape>();
    for (const ri of rd.instances) {
      const rank = ranks && !declaredOrder.has(ri.inst.name) ? (p: PortDecl) => ranks.get(portId(ri.inst.name, p.name)) ?? Infinity : undefined;
      // A port carries a bus when its signal is one (an 'any' port takes the signal's type).
      const isBus = (p: PortDecl) => (p.type.kind === "any" ? netBySignal.get(ri.connections.get(p.name) ?? "")?.signal.type.kind === "bus" : p.type.kind === "bus");
      const simple = isSimple
        ? {
            label: displayLabel(rd, ri),
            neighbour: nbs ? (p: PortDecl) => nbs.get(portId(ri.inst.name, p.name)) : undefined,
            isBus: (p: PortDecl) => netBySignal.get(ri.connections.get(p.name) ?? "")?.signal.type.kind === "bus",
            comment: displayComment(diagram, ri.inst.name),
          }
        : undefined;
      const size = sizeOf.get(ri.inst.name);
      shapes.set(ri.inst.name, shapeFor(ri.comp, ri.inst.name, dir, sideOf(ri), rank, simple, size, displayTitle(diagram, ri.inst.name), displayComment(diagram, ri.inst.name), isBus));
    }
    prevOut = pass?.raw;
    pass = await runPass(rd, shapes, sides, dir, placement, prevOut);
    rankOf = neighbourRanks(pass.out, shapes);
    if (isSimple) nbOf = neighbourNodes(pass.out, shapes);
  }
  const { shapes } = pass;
  const routing = diagram.layout.routing;

  const placed = (p: typeof pass) => {
    const pos = new Map<string, Point>();
    for (const c of p.out.children ?? []) pos.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 });
    return finish(rd, p.out, p.shapes, p.terminals, p.edgeNet, pos, routing, p.groups);
  };
  let result = placed(pass);

  // A wire name with nowhere to go (a long name between close blocks) would cover a block.
  // Lay out once more, asking ELK for room for just those names, and keep it if it helps.
  // Not when every block has a position: the person placed them all, so ELK's spacing is moot.
  const style = diagram.layout.style;
  const given = new Set(diagram.layout.nodes.filter((n) => n.position !== "auto").map((n) => n.instance));
  const placedByHand = diagram.layout.mode !== "auto" && rd.instances.every((ri) => given.has(ri.inst.name));
  const crowded = placedByHand ? new Set<string>() : crowdedNets(result, style);
  if (crowded.size) {
    const retry = placed(await runPass(rd, shapes, sides, dir, placement, prevOut, { style, nets: crowded }));
    if (crowdedNets(retry, style).size < crowded.size) result = retry;
  }
  return result;
}

/**
 * For each instance port, the node at the other end of its (first) wire and that node's
 * extent along the port's side. Only used when the port's net reaches a single other node.
 */
function neighbourNodes(out: ElkNode, shapes: Map<string, NodeShape>): Map<string, Neighbour> {
  const nodeOfPort = new Map<string, ElkNode>();
  for (const c of out.children ?? []) for (const p of c.ports ?? []) nodeOfPort.set(p.id, c);
  const sideById = new Map<string, Side>();
  for (const [inst, s] of shapes) for (const pp of s.ports) sideById.set(portId(inst, pp.port.name), pp.side);

  const others = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    const nb = nodeOfPort.get(b);
    if (!nb) return;
    const set = others.get(a) ?? new Set<string>();
    set.add(nb.id);
    others.set(a, set);
  };
  for (const e of out.edges ?? []) {
    link(e.sources[0], e.targets[0]);
    link(e.targets[0], e.sources[0]);
  }
  const res = new Map<string, Neighbour>();
  for (const [pid, set] of others) {
    const side = sideById.get(pid);
    if (!side || set.size !== 1) continue; // fan-out: no single neighbour to align with
    const id = [...set][0];
    const node = (out.children ?? []).find((c) => c.id === id)!;
    const extent = side === "WEST" || side === "EAST" ? node.height ?? 0 : node.width ?? 0;
    res.set(pid, { id, extent });
  }
  return res;
}

/** Mean neighbour coordinate for every instance port, along the axis its side runs on. */
function neighbourRanks(out: ElkNode, shapes: Map<string, NodeShape>): Map<string, number> {
  const abs = new Map<string, Point>();
  for (const c of out.children ?? []) {
    for (const p of c.ports ?? []) abs.set(p.id, { x: (c.x ?? 0) + (p.x ?? 0), y: (c.y ?? 0) + (p.y ?? 0) });
  }
  const sideById = new Map<string, Side>();
  for (const [inst, s] of shapes) for (const pp of s.ports) sideById.set(portId(inst, pp.port.name), pp.side);

  const acc = new Map<string, { sum: number; n: number }>();
  const add = (pid: string, other: string) => {
    const side = sideById.get(pid);
    const q = abs.get(other);
    if (!side || !q) return;
    const v = side === "WEST" || side === "EAST" ? q.y : q.x;
    const a = acc.get(pid) ?? { sum: 0, n: 0 };
    a.sum += v;
    a.n++;
    acc.set(pid, a);
  };
  for (const e of out.edges ?? []) {
    add(e.sources[0], e.targets[0]);
    add(e.targets[0], e.sources[0]);
  }
  return new Map([...acc].map(([k, a]) => [k, a.sum / a.n]));
}

/** ELK results of one pass: the main graph and each group's own layout. */
interface RawPass {
  main: ElkNode;
  subs: Map<string, ElkNode>;
}

/** A group's frame as laid out (before hand positions): `origin` is where member positions count from. */
export interface GroupBox {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Padding inside a group frame, and the height of its title band. */
const GROUP_PAD = 16;
export function groupTitleH(comment: string | undefined): number {
  return 20 + (comment ? comment.split("\n").length * 13 : 0);
}

async function runPass(
  rd: ResolvedDiagram,
  shapes: Map<string, NodeShape>,
  sides: { input: Side; output: Side },
  dir: LayoutDirection,
  placement: Placements,
  /** Previous pass result; needed to apply in-layer order hints. */
  prev?: RawPass,
  /** Nets whose wire name needs room between the blocks, and the style that draws the names. */
  labelRoom?: { style: DiagramStyle; nets: Set<string> },
) {
  const { diagram } = rd;
  const gap = wireGap(rd);
  const sideOfEndpoint = (inst: string, port: string): Side =>
    shapes.get(inst)!.ports.find((pp) => pp.port.name === port)!.side;

  // ---- build the flat graph: every instance, terminal and wire ----
  const children: ElkNode[] = [];
  const inTerms: ElkNode[] = [];
  const edges: ElkExtendedEdge[] = [];
  const terminals: TerminalNodeGeom[] = [];
  const edgeNet = new Map<string, string>();

  for (const ri of rd.instances) {
    const s = shapes.get(ri.inst.name)!;
    children.push({
      id: ri.inst.name,
      width: s.width,
      height: s.height,
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
      ports: s.ports.map((pp) => ({
        id: portId(ri.inst.name, pp.port.name),
        x: pp.x,
        y: pp.y,
        width: 0,
        height: 0,
        layoutOptions: { "elk.port.side": pp.side },
      })),
    });
  }

  let eid = 0;
  const labelled = new Set<string>();
  const addEdge = (net: Net, src: string, dst: string) => {
    const id = `e${eid++}`;
    const name = net.signal.name;
    // An edge label the size of the wire's name makes ELK leave room for it between the blocks:
    // once per net, or on every wire in schematic (it names both ends).
    const schematic = labelRoom?.style === "schematic";
    if (labelRoom?.nets.has(name) && (schematic || !labelled.has(name))) {
      labelled.add(name);
      const full = textWidth(terminalText(net.signal));
      const width = schematic ? full + textWidth(name) + 24 : full + 16;
      edges.push({ id, sources: [src], targets: [dst], labels: [{ id: `${id}::label`, text: name, width, height: 14 }] });
    } else {
      edges.push({ id, sources: [src], targets: [dst] });
    }
    edgeNet.set(id, net.signal.name);
  };
  /**
   * place: where the terminal goes ("in": before the blocks, "out": after them);
   * flow: which way the signal runs (drawn arrowheads and pentagon), the same unless a port
   * was moved to the other side (an 'in' port on the right still receives).
   */
  const addTerminal = (net: Net, place: "in" | "out", flow: "in" | "out" = place): string => {
    const id = `term::${net.signal.name}::${terminals.length}`;
    const width = Math.max(48, textWidth(terminalText(net.signal)) + 26);
    // Inbound terminals feed the input side of instances, so their wire leaves from the output side.
    const side = place === "in" ? sides.output : sides.input;
    terminals.push({ kind: "terminal", id, x: 0, y: 0, width, height: TERM_H, signal: net.signal, side, flow, color: signalColor(rd, net.signal.name) });
    const px = side === "EAST" ? width : side === "WEST" ? 0 : width / 2;
    const py = side === "SOUTH" ? TERM_H : side === "NORTH" ? 0 : TERM_H / 2;
    // Model order matters (cycle breaking): inbound connectors first, outbound connectors last.
    (place === "in" ? inTerms : children).push({
      id,
      width,
      height: TERM_H,
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
      ports: [{ id: `${id}::p`, x: px, y: py, width: 0, height: 0, layoutOptions: { "elk.port.side": side } }],
    });
    return `${id}::p`;
  };

  for (const net of rd.nets) {
    const eps = net.endpoints;
    if (eps.length === 0) continue;
    const ids = eps.map((e) => portId(e.instance, e.port.name));

    if (eps.length === 1) {
      // Dangling signal: show it as an off-diagram terminal.
      const side = sideOfEndpoint(eps[0].instance, eps[0].port.name);
      const dir = eps[0].port.dir;
      const place = side === sides.output ? "out" : "in";
      // The signal enters at an 'in' port and leaves at an 'out' one, wherever they sit; inout by side.
      const flow = dir === "in" ? "in" : dir === "out" ? "out" : place;
      if (place === "out") addEdge(net, ids[0], addTerminal(net, place, flow));
      else addEdge(net, addTerminal(net, place, flow), ids[0]);
      continue;
    }

    const hasDriver = eps.some((e) => e.port.dir !== "in");
    if (!hasDriver) {
      // Only consumers (e.g. an external clock): feed them from an inbound terminal.
      const t = addTerminal(net, "in");
      ids.forEach((id) => addEdge(net, t, id));
      continue;
    }

    // Prefer a source endpoint that sits on the output side.
    let srcIdx = eps.findIndex((e) => e.port.dir === "out");
    if (srcIdx < 0) srcIdx = eps.findIndex((e) => sideOfEndpoint(e.instance, e.port.name) === sides.output);
    if (srcIdx < 0) srcIdx = 0;
    ids.forEach((id, i) => {
      if (i !== srcIdx) addEdge(net, ids[srcIdx], id);
    });
  }

  const routing = diagram.layout.routing;
  const groups = diagram.layout.groups;
  if (!groups.length) {
    const out = await layoutGraph([...inTerms, ...children], edges, placement.main, prev?.main, dir, routing, undefined, false, gap);
    return { out, shapes, terminals, edgeNet, raw: { main: out, subs: new Map<string, ElkNode>() }, groups: [] as GroupBox[] };
  }

  // ---- groups ----
  // Each group is laid out on its own first, with a stand-in node for every wire that leaves it.
  // In the main graph the group is one node, with a port where each of those wires crosses its
  // frame. Then the two are put together again: members at the group's place, and each wire that
  // leaves a group made of its route inside the group and its route outside.
  const groupOf = new Map<string, string>();
  for (const g of groups) for (const m of g.members) groupOf.set(m, g.name);
  const groupOfPort = (pid: string) => (pid.startsWith("term::") ? undefined : groupOf.get(pid.split("::")[0]));
  const internal = new Map<string, ElkExtendedEdge[]>(groups.map((g) => [g.name, []]));
  const external: ElkExtendedEdge[] = [];
  /** Per group: member ports with a wire leaving the group, and the frame side it leaves by. */
  const exits = new Map<string, Map<string, "in" | "out">>(groups.map((g) => [g.name, new Map()]));
  for (const e of edges) {
    const gs = groupOfPort(e.sources[0]);
    const gt = groupOfPort(e.targets[0]);
    if (gs !== undefined && gs === gt) {
      internal.get(gs)!.push(e);
      continue;
    }
    external.push(e);
    for (const [pid, g, isSource] of [[e.sources[0], gs, true], [e.targets[0], gt, false]] as const) {
      if (g === undefined || exits.get(g)!.has(pid)) continue;
      const [inst, port] = pid.split("::");
      const side = sideOfEndpoint(inst, port);
      exits.get(g)!.set(pid, side === sides.output ? "out" : side === sides.input ? "in" : isSource ? "out" : "in");
    }
  }
  const nodeById = new Map(children.map((c) => [c.id, c]));
  const specOf = (name: string) => diagram.layout.nodes.find((n) => n.instance === name);
  const exitId = (g: string, pid: string) => `term::${g}>${pid}`;

  const subs = new Map<string, ElkNode>();
  const groupNodes = new Map<string, ElkNode>();
  for (const g of groups) {
    const ins: ElkNode[] = [];
    const outs: ElkNode[] = [];
    const subEdges = [...internal.get(g.name)!];
    for (const [pid, place] of exits.get(g.name)!) {
      const id = exitId(g.name, pid);
      // A 1px stand-in at the frame: before the members for wires coming in, after them for wires going out.
      const side = place === "in" ? sides.output : sides.input;
      const px = side === "EAST" ? 1 : side === "WEST" ? 0 : 0.5;
      const py = side === "SOUTH" ? 1 : side === "NORTH" ? 0 : 0.5;
      (place === "in" ? ins : outs).push({
        id,
        width: 1,
        height: 1,
        layoutOptions: { "elk.portConstraints": "FIXED_POS" },
        ports: [{ id: `${id}::p`, x: px, y: py, width: 0, height: 0, layoutOptions: { "elk.port.side": side } }],
      });
      subEdges.push(
        place === "in"
          ? { id: `${id}::e`, sources: [`${id}::p`], targets: [pid] }
          : { id: `${id}::e`, sources: [pid], targets: [`${id}::p`] },
      );
    }
    const members = rd.instances.filter((ri) => groupOf.get(ri.inst.name) === g.name).map((ri) => nodeById.get(ri.inst.name)!);
    const top = GROUP_PAD + groupTitleH(specOf(g.name)?.comment);
    const sub = await layoutGraph([...ins, ...members, ...outs], subEdges, placement.groups.get(g.name)!, prev?.subs.get(g.name), dir, routing, {
      top,
      side: GROUP_PAD,
    }, true, gap);
    subs.set(g.name, sub);
    const size = specOf(g.name)?.size;
    const width = Math.max(sub.width ?? 0, size?.w ?? 0);
    const height = Math.max(sub.height ?? 0, size?.h ?? 0);
    // Frame ports: where each stand-in sits, moved out to the frame.
    const ports = (sub.children ?? [])
      .filter((c) => c.id.startsWith(`term::${g.name}>`))
      .map((c) => {
        const pid = c.id.slice(`term::${g.name}>`.length);
        const fside = exits.get(g.name)!.get(pid) === "in" ? sides.input : sides.output;
        const p = c.ports![0];
        const ax = (c.x ?? 0) + (p.x ?? 0);
        const ay = (c.y ?? 0) + (p.y ?? 0);
        const x = fside === "WEST" ? 0 : fside === "EAST" ? width : ax;
        const y = fside === "NORTH" ? 0 : fside === "SOUTH" ? height : ay;
        return { id: `${g.name}::${pid}`, x, y, width: 0, height: 0, layoutOptions: { "elk.port.side": fside } };
      });
    groupNodes.set(g.name, { id: g.name, width, height, layoutOptions: { "elk.portConstraints": "FIXED_POS" }, ports });
  }

  // Main graph: groups in place of their members (at the first member's place in model order).
  const mainKids: ElkNode[] = [...inTerms];
  const added = new Set<string>();
  for (const c of children) {
    const g = groupOf.get(c.id);
    if (g === undefined) mainKids.push(c);
    else if (!added.has(g)) {
      added.add(g);
      mainKids.push(groupNodes.get(g)!);
    }
  }
  const toFrame = (pid: string) => {
    const g = groupOfPort(pid);
    return g === undefined ? pid : `${g}::${pid}`;
  };
  const mainEdges: ElkExtendedEdge[] = external.map((e) => ({ ...e, sources: [toFrame(e.sources[0])], targets: [toFrame(e.targets[0])] }));
  const main = await layoutGraph(mainKids, mainEdges, placement.main, prev?.main, dir, routing, undefined, false, gap);

  // ---- put it together ----
  const flatKids: ElkNode[] = [];
  const boxes: GroupBox[] = [];
  const origin = new Map<string, Point>();
  for (const c of main.children ?? []) {
    const sub = subs.get(c.id);
    if (!sub) {
      flatKids.push(c);
      continue;
    }
    const o = { x: c.x ?? 0, y: c.y ?? 0 };
    origin.set(c.id, o);
    boxes.push({ name: c.id, x: o.x, y: o.y, width: c.width ?? 0, height: c.height ?? 0 });
    for (const m of sub.children ?? []) {
      if (!m.id.startsWith("term::")) flatKids.push({ ...m, x: o.x + (m.x ?? 0), y: o.y + (m.y ?? 0) });
    }
  }
  const path = (e: ElkExtendedEdge | undefined, o: Point = { x: 0, y: 0 }): Point[] | undefined => {
    const s = e?.sections?.[0];
    return s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint].map((p) => ({ x: p.x + o.x, y: p.y + o.y })) : undefined;
  };
  const subEdge = new Map<string, ElkExtendedEdge>();
  const subEdgeGroup = new Map<string, string>();
  for (const [g, sub] of subs) {
    for (const e of sub.edges ?? []) {
      subEdge.set(e.id, e);
      subEdgeGroup.set(e.id, g);
    }
  }
  const mainEdge = new Map((main.edges ?? []).map((e) => [e.id, e]));
  /** Route inside group g between member port pid and the frame, from the member outwards. */
  const inside = (g: string, pid: string): Point[] | undefined => {
    const p = path(subEdge.get(`${exitId(g, pid)}::e`), origin.get(g));
    return p && exits.get(g)!.get(pid) === "in" ? p.reverse() : p;
  };
  const flatEdges: ElkExtendedEdge[] = edges.map((e) => {
    let pts: Point[] | undefined;
    const ie = subEdge.get(e.id);
    if (ie) pts = path(ie, origin.get(subEdgeGroup.get(e.id)!));
    else {
      pts = path(mainEdge.get(e.id));
      const gs = groupOfPort(e.sources[0]);
      const gt = groupOfPort(e.targets[0]);
      if (pts && gs !== undefined) {
        const a = inside(gs, e.sources[0]);
        pts = a ? [...a, ...pts] : undefined;
      }
      if (pts && gt !== undefined) {
        const b = inside(gt, e.targets[0]);
        pts = b ? [...pts, ...b.reverse()] : undefined;
      }
    }
    const sections = pts
      ? [{ id: `${e.id}::s`, startPoint: pts[0], endPoint: pts[pts.length - 1], bendPoints: pts.slice(1, -1) }]
      : undefined;
    return { id: e.id, sources: e.sources, targets: e.targets, sections };
  });
  const out: ElkNode = { ...main, children: flatKids, edges: flatEdges };
  return { out, shapes, terminals, edgeNet, raw: { main, subs }, groups: boxes };
}

/** Distance between parallel wires; wider when the diagram has buses (12 thick), so they do not touch. */
const WIRE_GAP = 20;
const BUS_WIRE_GAP = 28;
const wireGap = (rd: ResolvedDiagram) => (rd.nets.some((n) => n.signal.type.kind === "bus") ? BUS_WIRE_GAP : WIRE_GAP);

/**
 * ELK layered layout of one graph (the whole diagram, the main graph around groups, or one group),
 * with the `column` / `row` / `region` constraints of its nodes.
 */
async function layoutGraph(
  kids: ElkNode[],
  edges: ElkExtendedEdge[],
  placement: Placement,
  prev: ElkNode | undefined,
  dir: LayoutDirection,
  routing: RoutingMode,
  pad: { top: number; side: number } = { top: PAD, side: PAD },
  /** Inside a group: keep unconnected members in one layout, so model order (and `row`) still applies. */
  oneComponent = false,
  /** Distance between parallel wires (wireGap). */
  gap = WIRE_GAP,
): Promise<ElkNode> {
  const { partition, order } = placement;
  const PART = "elk.partitioning.partition";
  for (const k of kids) {
    const part = partition?.get(k.id);
    if (part !== undefined) k.layoutOptions = { ...k.layoutOptions, [PART]: String(part) };
  }
  // Partitioning needs every node in a partition: terminals join the band of the node they touch.
  if (partition) {
    const nodeOfPort = (pid: string) => pid.split("::")[0];
    for (const t of kids) {
      if (!t.id.startsWith("term::")) continue;
      const pid = `${t.id}::p`;
      const parts = edges
        .filter((e) => e.sources[0] === pid || e.targets[0] === pid)
        .map((e) => partition.get(nodeOfPort(e.sources[0] === pid ? e.targets[0] : e.sources[0])))
        .filter((v): v is number => v !== undefined);
      const inbound = edges.some((e) => e.sources[0] === pid);
      const v = parts.length ? (inbound ? Math.min(...parts) : Math.max(...parts)) : 0;
      t.layoutOptions = { ...t.layoutOptions, [PART]: String(v) };
    }
  }

  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": ELK_DIR[dir],
      "elk.edgeRouting": routing === "polyline" ? "POLYLINE" : "ORTHOGONAL",
      "elk.padding": `[top=${pad.top},left=${pad.side},bottom=${pad.side},right=${pad.side}]`,
      "elk.spacing.nodeNode": String(NODE_GAP),
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": String(gap),
      "elk.layered.spacing.edgeEdgeBetweenLayers": String(gap),
      "elk.layered.spacing.edgeNodeBetweenLayers": "30",
      "elk.layered.mergeEdges": "true",
      // Edge labels only reserve room; the renderer places the wire names itself.
      "elk.edgeLabels.placement": "CENTER",
      "elk.edgeLabels.inline": "false",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.semiInteractive": "true",
      // Respect declaration order: earlier instances go upstream when breaking feedback loops.
      "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      // Partitions only order nodes within one connected component; lay out all as one.
      ...(partition ? { "elk.partitioning.activate": "true" } : {}),
      ...(partition || oneComponent ? { "elk.separateConnectedComponents": "false" } : {}),
    },
    children: kids,
    edges,
  };

  // Model order drives in-layer order (forced when rows/regions ask for it) and, with partitioning,
  // must follow the partitions or ELK 0.9 fails on edges that run against them.
  let ordered = kids;
  const forceOrder = order.size > 0 && prev !== undefined;
  if (forceOrder) {
    const rankById = new Map(orderChildren(prev, order, dir).map((id, i) => [id, i]));
    // A group's exit stand-ins follow the member they lead to, or their old order would fight the new one.
    for (const k of ordered) {
      const at = k.id.indexOf(">");
      if (!k.id.startsWith("term::") || at < 0) continue;
      const r = rankById.get(k.id.slice(at + 1).split("::")[0]);
      if (r !== undefined) rankById.set(k.id, r - 0.5);
    }
    ordered = ordered
      .map((k, i) => ({ k, i, r: rankById.get(k.id) ?? Infinity }))
      .sort((a, b) => a.r - b.r || a.i - b.i)
      .map((x) => x.k);
    graph.layoutOptions!["elk.layered.crossingMinimization.forceNodeModelOrder"] = "true";
  }
  if (partition) {
    const partOf = (k: ElkNode) => Number(k.layoutOptions?.[PART] ?? 0);
    ordered = ordered
      .map((k, i) => ({ k, i }))
      .sort((a, b) => partOf(a.k) - partOf(b.k) || a.i - b.i)
      .map((x) => x.k);
  }
  graph.children = ordered;
  return elk.layout(graph);
}

function finish(
  rd: ResolvedDiagram,
  out: ElkNode,
  shapes: Map<string, NodeShape>,
  terminals: TerminalNodeGeom[],
  edgeNet: Map<string, string>,
  pos: Map<string, Point>,
  routing: RoutingMode,
  boxes: GroupBox[] = [],
): LayoutResult {
  const { diagram } = rd;
  const groupSpecs = diagram.layout.groups;
  const groupOf = new Map<string, string>();
  for (const g of groupSpecs) for (const m of g.members) groupOf.set(m, g.name);
  /** Group origins: the laid-out frame corner, or the group's own position. */
  const origin = new Map(boxes.map((b) => [b.name, { x: b.x, y: b.y }]));
  /** Groups whose members were placed one by one: their frame fits the members again. */
  const refit = new Set<string>();

  // Hybrid / manual layout: explicit positions override the automatic result (spec §6.2).
  let overridden = false;
  const moved = new Set<string>();
  /** Terminal positions given in the layout block, keyed by signal name. */
  const termPos = new Map<string, Point>();
  if (diagram.layout.mode !== "auto") {
    // A group's position moves the group and its members together.
    for (const n of diagram.layout.nodes) {
      const o = origin.get(n.instance);
      if (n.position === "auto" || !o) continue;
      const dx = n.position.x - o.x;
      const dy = n.position.y - o.y;
      origin.set(n.instance, { x: n.position.x, y: n.position.y });
      for (const m of groupSpecs.find((g) => g.name === n.instance)!.members) {
        const p = pos.get(m)!;
        pos.set(m, { x: p.x + dx, y: p.y + dy });
        moved.add(m);
      }
      overridden = true;
    }
    for (const n of diagram.layout.nodes) {
      if (n.position === "auto" || origin.has(n.instance)) continue;
      if (pos.has(n.instance)) {
        // A member's position counts from its group's origin.
        const g = groupOf.get(n.instance);
        const o = g !== undefined ? origin.get(g) ?? { x: 0, y: 0 } : { x: 0, y: 0 };
        if (g !== undefined) refit.add(g);
        pos.set(n.instance, { x: o.x + n.position.x, y: o.y + n.position.y });
        moved.add(n.instance);
        overridden = true;
      } else if (terminals.some((t) => t.signal.name === n.instance)) {
        termPos.set(n.instance, { x: n.position.x, y: n.position.y });
        overridden = true;
      }
    }
  }

  // ---- build geometry ----
  const nodes: NodeGeom[] = [];
  const portAbs = new Map<string, { p: Point; side: Side }>();
  for (const ri of rd.instances) {
    const s = shapes.get(ri.inst.name)!;
    const at = pos.get(ri.inst.name)!;
    const ports: AbsPort[] = s.ports.map((pp) => {
      const abs = { x: at.x + pp.x, y: at.y + pp.y };
      portAbs.set(portId(ri.inst.name, pp.port.name), { p: abs, side: pp.side });
      return { ...pp, ax: abs.x, ay: abs.y, connected: ri.connections.has(pp.port.name) };
    });
    nodes.push({ kind: "instance", id: ri.inst.name, x: at.x, y: at.y, shape: s, ri, ports, label: displayLabel(rd, ri), title: displayTitle(diagram, ri.inst.name), comment: displayComment(diagram, ri.inst.name), color: diagram.layout.nodes.find((x) => x.instance === ri.inst.name)?.color, group: groupOf.get(ri.inst.name) });
  }
  // Wires of each terminal (ELK edges), to place terminals next to the block they connect to.
  const termEdges = new Map<string, string[]>();
  for (const e of out.edges ?? []) {
    for (const [mine, other] of [[e.sources[0], e.targets[0]], [e.targets[0], e.sources[0]]]) {
      if (!mine.startsWith("term::")) continue;
      const id = mine.slice(0, -"::p".length);
      termEdges.set(id, [...(termEdges.get(id) ?? []), other]);
    }
  }
  const instanceOfPort = new Map<string, string>();
  for (const ri of rd.instances) for (const p of ri.comp.ports) instanceOfPort.set(portId(ri.inst.name, p.name), ri.inst.name);
  const TERM_GAP = 48;
  for (const t of terminals) {
    let at = pos.get(t.id)!;
    const given = termPos.get(t.signal.name);
    const others = termEdges.get(t.id) ?? [];
    if (given) {
      at = given;
      // Placed by hand: attach on the side facing the ports it connects to, so the wire leaves
      // from the inner side (a terminal moved to the right of its blocks points back at them).
      const ps = others.map((o) => portAbs.get(o)?.p).filter((p): p is Point => p !== undefined);
      if (ps.length) {
        const mx = ps.reduce((s, p) => s + p.x, 0) / ps.length;
        const my = ps.reduce((s, p) => s + p.y, 0) / ps.length;
        if (mx < at.x) t.side = "WEST";
        else if (mx > at.x + t.width) t.side = "EAST";
        else t.side = my < at.y ? "NORTH" : "SOUTH";
      }
    } else if (others.length === 1 && moved.has(instanceOfPort.get(others[0]) ?? "")) {
      // Its block was moved: keep the terminal beside the port it connects to.
      const port = portAbs.get(others[0])!;
      const dx = port.side === "EAST" ? TERM_GAP : port.side === "WEST" ? -TERM_GAP - t.width : -t.width / 2;
      const dy = port.side === "SOUTH" ? TERM_GAP : port.side === "NORTH" ? -TERM_GAP - t.height : -t.height / 2;
      at = { x: port.p.x + dx, y: port.p.y + dy };
    }
    t.x = at.x;
    t.y = at.y;
    const px = t.side === "EAST" ? t.width : t.side === "WEST" ? 0 : t.width / 2;
    const py = t.side === "SOUTH" ? t.height : t.side === "NORTH" ? 0 : t.height / 2;
    portAbs.set(`${t.id}::p`, { p: { x: t.x + px, y: t.y + py }, side: t.side });
    nodes.push(t);
  }

  // ---- wires ----
  const wiresByNet = new Map<string, Point[][]>();
  const endsByNet = new Map<string, [EndRole, EndRole][]>();
  const roleOf = new Map<string, EndRole>();
  const toRole = (d: PortDecl["dir"]): EndRole => (d === "out" ? "source" : d === "in" ? "sink" : "both");
  for (const ri of rd.instances) for (const p of ri.comp.ports) roleOf.set(portId(ri.inst.name, p.name), toRole(p.dir));
  for (const t of terminals) roleOf.set(`${t.id}::p`, t.flow === "in" ? "source" : "sink");
  let lanes = 0;
  // Blocks and terminals the override router must keep wires out of.
  const obstacles: Box[] = nodes.map((n) =>
    n.kind === "instance"
      ? { x: n.x, y: n.y, w: n.shape.width, h: n.shape.height }
      : { x: n.x, y: n.y, w: n.width, h: n.height },
  );
  const edgeList = out.edges ?? [];
  const routes: Route[] = [];
  const busNets = new Set(rd.nets.filter((n) => n.signal.type.kind === "bus").map((n) => n.signal.name));
  const wideNet = (net: string) => busNets.has(net);
  /** Segments of every wire routed so far, so later wires keep off other nets' runs. */
  const occupied: Seg[] = [];
  // A net's wires all leave one port. With several, they share one trunk (the run across the gap,
  // found on the wire to the farthest block), as ELK draws them: no crossing among them, whatever
  // order the blocks were declared in.
  const edgesOf = new Map<string, ElkExtendedEdge[]>();
  for (const e of edgeList) {
    const net = edgeNet.get(e.id)!;
    edgesOf.set(net, [...(edgesOf.get(net) ?? []), e]);
  }
  const trunkOf = new Map<string, number | null>();
  for (const e of edgeList) {
    const net = edgeNet.get(e.id)!;
    let pts: Point[];
    const a = portAbs.get(e.sources[0])!;
    const b = portAbs.get(e.targets[0])!;
    if (routing === "straight") {
      pts = [a.p, b.p];
    } else if (overridden) {
      // Spread the vertical runs into lanes so parallel wires do not overlap.
      const total = edgeList.length || 1;
      const lane = (lanes++ - (total - 1) / 2) * (wireGap(rd) - 2);
      const others = occupied.filter((g) => g.net !== net);
      const group = edgesOf.get(net)!;
      let shared: Point[] | undefined;
      if (group.length > 1) {
        if (!trunkOf.has(net)) {
          // The wire to the farthest block (across the trunk) sets where the trunk runs.
          const across = (x: ElkExtendedEdge) => {
            const q = portAbs.get(x.targets[0])!.p;
            return a.side === "EAST" || a.side === "WEST" ? Math.abs(q.y - a.p.y) : Math.abs(q.x - a.p.x);
          };
          const far = group.reduce((m, x) => (across(x) > across(m) ? x : m));
          const fb = portAbs.get(far.targets[0])!;
          const routed = trunkAt(routeOrthogonal(a.p, a.side, fb.p, fb.side, lane, obstacles, others, wideNet(net)), a.side);
          // Best mid-gap, between the port's stub and the nearest block it feeds, so every branch
          // is long enough for its arrowhead; side-steps when another net runs there already.
          const horiz = a.side === "EAST" || a.side === "WEST";
          const sign = a.side === "EAST" || a.side === "SOUTH" ? 1 : -1;
          const along = (p: Point) => (horiz ? p.x : p.y);
          const from = along(a.p) + sign * 20;
          const nearest = Math.min(...group.map((x) => sign * (along(portAbs.get(x.targets[0])!.p) - from))) - 20;
          const step = wireGap(rd);
          const tries = nearest >= 2 * step ? [0, -1, 1, -2, 2].map((k) => from + sign * (nearest / 2 + k * step)) : [];
          const clean = (t: number) =>
            sign * (t - from) >= 0 && sign * (t - from) <= nearest && routeFaults(viaTrunk(a.p, a.side, fb.p, fb.side, t), obstacles, others, wideNet(net)) < 3000;
          trunkOf.set(net, tries.find(clean) ?? routed);
        }
        const t = trunkOf.get(net);
        if (t != null) {
          const via = viaTrunk(a.p, a.side, b.p, b.side, t);
          if (routeFaults(via, obstacles, others, wideNet(net)) < 3000) shared = via;
        }
      }
      pts = shared ?? routeOrthogonal(a.p, a.side, b.p, b.side, lane, obstacles, others, wideNet(net));
      for (let i = 0; i < pts.length - 1; i++) occupied.push({ net, a: pts[i], b: pts[i + 1], wide: wideNet(net) });
    } else {
      const sec = e.sections?.[0];
      pts = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] : [a.p, b.p];
    }
    routes.push({ net, pts, wide: wideNet(net) });
  }
  // Ports a few pixels off line would leave a small step in the wire: nudge a block to line them up.
  if (routing !== "straight") {
    const ownerOf = (pid: string) => (pid.startsWith("term::") ? pid.slice(0, -"::p".length) : instanceOfPort.get(pid) ?? "");
    straightenJogs(nodes, obstacles, portAbs, edgeList.map((e) => [e.sources[0], e.targets[0]]), routes, ownerOf);
    smoothJogs(routes, obstacles);
  }
  // Repair pass. ELK occasionally routes a wire through a block or along another net's wire
  // (e.g. two inout buses between facing ports), and the override router places wires one at a
  // time, so an early wire can block a later one. Reroute just the faulty wires against all the
  // others; a few passes let an early wire move out of the way of a later one.
  if (routing !== "straight") {
    const segsOf = (skip: number) => otherSegs(routes, skip);
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      routes.forEach((r, k) => {
        const others = segsOf(k);
        const now = routeFaults(r.pts, obstacles, others, r.wide);
        if (now < 3000) return;
        const e = edgeList[k];
        const a = portAbs.get(e.sources[0])!;
        const b = portAbs.get(e.targets[0])!;
        // A port inside another block (blocks placed on top of each other): no route avoids it.
        const inside = (p: Point) => obstacles.some((o) => p.x > o.x + 1 && p.x < o.x + o.w - 1 && p.y > o.y + 1 && p.y < o.y + o.h - 1);
        if (inside(a.p) || inside(b.p)) return;
        const alt = routeOrthogonal(a.p, a.side, b.p, b.side, 0, obstacles, others, r.wide);
        if (routeFaults(alt, obstacles, others, r.wide) < now) {
          r.pts = alt;
          changed = true;
        }
      });
      if (!changed) break;
    }
    // Rerouted wires can carry small steps of their own.
    smoothJogs(routes, obstacles);
  }
  routes.forEach((r, k) => {
    const e = edgeList[k];
    const net = r.net;
    const pts = tidyRoute(r.pts);
    const list = wiresByNet.get(net) ?? [];
    list.push(pts.map((p) => ({ x: p.x, y: p.y })));
    wiresByNet.set(net, list);
    const ends = endsByNet.get(net) ?? [];
    ends.push([roleOf.get(e.sources[0]) ?? "both", roleOf.get(e.targets[0]) ?? "both"]);
    endsByNet.set(net, ends);
  });

  const nets: NetGeom[] = rd.nets
    .filter((n) => wiresByNet.has(n.signal.name))
    .map((n) => {
      const wires = wiresByNet.get(n.signal.name)!;
      const hasTerminal = terminals.some((t) => t.signal.name === n.signal.name);
      const ends = endsByNet.get(n.signal.name)!;
      return { signal: n.signal, wires, ends, junctions: findJunctions(wires), hasTerminal, color: signalColor(rd, n.signal.name) };
    });

  // ---- group frames ----
  const groups: GroupGeom[] = groupSpecs.flatMap((g) => {
    const box = boxes.find((b) => b.name === g.name);
    if (!box) return [];
    const spec = diagram.layout.nodes.find((n) => n.instance === g.name);
    const o = origin.get(g.name)!;
    let x = box.x + (o.x - box.x);
    let y = box.y + (o.y - box.y);
    let width = box.width;
    let height = box.height;
    if (refit.has(g.name)) {
      // Fit the members as placed, with the same padding and title band as the automatic frame.
      const ms = nodes.filter((n): n is InstanceNodeGeom => n.kind === "instance" && groupOf.get(n.id) === g.name);
      const top = GROUP_PAD + groupTitleH(spec?.comment);
      const x0 = Math.min(...ms.map((n) => n.x)) - GROUP_PAD;
      const y0 = Math.min(...ms.map((n) => n.y)) - top;
      x = x0;
      y = y0;
      width = Math.max(Math.max(...ms.map((n) => n.x + n.shape.width)) + GROUP_PAD - x0, spec?.size?.w ?? 0);
      height = Math.max(Math.max(...ms.map((n) => n.y + n.shape.height)) + GROUP_PAD - y0, spec?.size?.h ?? 0);
    }
    return [{ id: g.name, x, y, width, height, origin: { ...o }, label: spec?.label ?? g.name, comment: spec?.comment, color: spec?.color }];
  });

  // ---- bounds ----
  // Automatic layout: ELK's extent. With explicit positions nodes may be anywhere, and ELK's
  // extent no longer says where they are: fit what is drawn (no empty band above or below).
  let maxX = overridden ? -Infinity : out.width ?? 0;
  let maxY = overridden ? -Infinity : out.height ?? 0;
  let minX = overridden ? Infinity : 0;
  let minY = overridden ? Infinity : 0;
  const grow = (x: number, y: number) => {
    maxX = Math.max(maxX, x + PAD);
    maxY = Math.max(maxY, y + PAD);
    minX = Math.min(minX, x - PAD);
    minY = Math.min(minY, y - PAD);
  };
  for (const n of nodes) {
    const w = n.kind === "instance" ? n.shape.width : n.width;
    const h = n.kind === "instance" ? n.shape.height : n.height;
    grow(n.x, n.y - 20); // room for labels above symbols
    grow(n.x + w, n.y + h);
  }
  for (const n of nets) for (const w of n.wires) for (const p of w) grow(p.x, p.y);
  for (const g of groups) {
    grow(g.x, g.y);
    grow(g.x + g.width, g.y + g.height);
  }

  if (!Number.isFinite(minX)) minX = minY = maxX = maxY = 0;

  // ---- notes ----
  // At their own position (layout coordinates, in every mode: a note moves nothing), or in a row
  // below the drawing.
  const notes: NoteGeom[] = [];
  let rowX = minX + PAD;
  const rowY = maxY;
  for (const spec of diagram.layout.notes) {
    const set = diagram.layout.nodes.find((n) => n.instance === spec.name);
    const lines = spec.text.split("\n");
    const width = Math.max(set?.size?.w ?? 0, Math.max(40, ...lines.map((l) => textWidth(l))) + 2 * NOTE_PAD);
    const height = Math.max(set?.size?.h ?? 0, lines.length * NOTE_LINE + 2 * NOTE_PAD - 3);
    let x: number;
    let y: number;
    if (set && set.position !== "auto") ({ x, y } = set.position);
    else {
      x = rowX;
      y = rowY;
      rowX += width + 16;
    }
    notes.push({ id: spec.name, x, y, width, height, lines, color: set?.color });
  }
  for (const n of notes) {
    grow(n.x, n.y);
    grow(n.x + n.width, n.y + n.height);
  }

  // Shift everything so the top-left is at (0,0).
  const offset = { x: 0, y: 0 };
  if (minX !== 0 || minY !== 0) {
    const dx = -minX;
    const dy = -minY;
    offset.x = dx;
    offset.y = dy;
    for (const n of nodes) {
      n.x += dx;
      n.y += dy;
      if (n.kind === "instance") {
        for (const p of n.ports) {
          p.ax += dx;
          p.ay += dy;
        }
      }
    }
    for (const g of groups) {
      g.x += dx;
      g.y += dy;
      g.origin.x += dx;
      g.origin.y += dy;
    }
    for (const n of notes) {
      n.x += dx;
      n.y += dy;
    }
    for (const n of nets) {
      for (const p of n.wires.flat()) {
        p.x += dx;
        p.y += dy;
      }
      for (const j of n.junctions) {
        j.x += dx;
        j.y += dy;
      }
    }
    maxX += dx;
    maxY += dy;
  }

  return { width: Math.ceil(maxX), height: Math.ceil(maxY), offset, groups, notes, nodes, nets };
}

/** Label from `layout { X { label: "..." } }`, else the instance name with `_` shown as spaces. */
/** Title of a classic / schematic / rtl block: the layout label if given, else the instance name. */
function displayTitle(diagram: ResolvedDiagram["diagram"], inst: string): string {
  return diagram.layout.nodes.find((n) => n.instance === inst)?.label ?? inst;
}

/** The layout comment of an instance, if any. */
function displayComment(diagram: ResolvedDiagram["diagram"], inst: string): string | undefined {
  return diagram.layout.nodes.find((n) => n.instance === inst)?.comment;
}

export function displayLabel(rd: ResolvedDiagram, ri: ResolvedInstance): string {
  const spec = rd.diagram.layout.nodes.find((n) => n.instance === ri.inst.name);
  return spec?.label ?? ri.inst.name.replace(/_/g, " ");
}

/** Text shown inside a terminal: signal name, plus width for vectors. */
export function terminalText(s: TypedSignal): string {
  const t = s.type;
  return t.kind === "std_logic_vector" && t.range ? `${s.name} [${t.range.left}:${t.range.right}]` : s.name;
}

/** Largest step (px) between two facing ports that is straightened by nudging a block. */
const JOG = 12;

/**
 * Offset between two ports that face each other across a gap (EAST to WEST, or SOUTH to NORTH):
 * how far the second port must move across the wire for the wire to run straight.
 * undefined when the ports do not face each other.
 */
function facingOffset(a: { p: Point; side: Side }, b: { p: Point; side: Side }): { dx: number; dy: number } | undefined {
  if ((a.side === "EAST" && b.side === "WEST" && b.p.x > a.p.x) || (a.side === "WEST" && b.side === "EAST" && b.p.x < a.p.x))
    return { dx: 0, dy: a.p.y - b.p.y };
  if ((a.side === "SOUTH" && b.side === "NORTH" && b.p.y > a.p.y) || (a.side === "NORTH" && b.side === "SOUTH" && b.p.y < a.p.y))
    return { dx: a.p.x - b.p.x, dy: 0 };
  return undefined;
}

/**
 * Line up ports that are only a few pixels apart, so their wire runs straight instead of making a
 * small step. A block (or diagram port) is nudged across the wire when that makes fewer such steps
 * on its connections and does not push it into another block. The ends of the wires at the nudged
 * block move with it; other wires keep their route.
 */
function straightenJogs(
  nodes: NodeGeom[],
  obstacles: Box[],
  portAbs: Map<string, { p: Point; side: Side }>,
  edges: [string, string][],
  routes: { net: string; pts: Point[] }[],
  ownerOf: (pid: string) => string,
) {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const edgesOf = new Map<string, number[]>();
  edges.forEach(([a, b], k) => {
    for (const o of [ownerOf(a), ownerOf(b)]) edgesOf.set(o, [...(edgesOf.get(o) ?? []), k]);
  });
  /** A small step: facing ports, off line by more than nothing and at most JOG. */
  const stepOf = (k: number, shift?: { node: string; dx: number; dy: number }) => {
    const [ia, ib] = edges[k];
    const move = (pid: string) => {
      const q = portAbs.get(pid)!;
      return shift && ownerOf(pid) === shift.node ? { p: { x: q.p.x + shift.dx, y: q.p.y + shift.dy }, side: q.side } : q;
    };
    const off = facingOffset(move(ia), move(ib));
    if (!off) return 0;
    const d = Math.abs(off.dx) + Math.abs(off.dy);
    return d > 0.5 && d <= JOG ? 1 : 0;
  };
  const steps = (node: string, shift?: { node: string; dx: number; dy: number }) =>
    (edgesOf.get(node) ?? []).reduce((sum, k) => sum + stepOf(k, shift), 0);

  // Smallest steps first: they are the surest to be unintended.
  const order = edges
    .map((_, k) => k)
    .filter((k) => stepOf(k))
    .sort((p, q) => {
      const size = (k: number) => {
        const o = facingOffset(portAbs.get(edges[k][0])!, portAbs.get(edges[k][1])!)!;
        return Math.abs(o.dx) + Math.abs(o.dy);
      };
      return size(p) - size(q);
    });
  for (const k of order) {
    if (!stepOf(k)) continue; // already lined up by an earlier nudge
    const [ia, ib] = edges[k];
    const off = facingOffset(portAbs.get(ia)!, portAbs.get(ib)!)!;
    // Move the second end onto the first, or the first onto the second.
    for (const [pid, sign] of [[ib, 1], [ia, -1]] as const) {
      const node = ownerOf(pid);
      const i = index.get(node);
      if (i === undefined) continue;
      const shift = { node, dx: off.dx * sign, dy: off.dy * sign };
      if (steps(node, shift) >= steps(node)) continue;
      const o = obstacles[i];
      const box = { x: o.x + shift.dx, y: o.y + shift.dy, w: o.w, h: o.h };
      const M = 6;
      const clash = obstacles.some(
        (q, j) =>
          j !== i &&
          box.x < q.x + q.w + M && q.x < box.x + box.w + M && box.y < q.y + q.h + M && q.y < box.y + box.h + M &&
          // Already touching before: not this nudge's fault.
          !(o.x < q.x + q.w + M && q.x < o.x + o.w + M && o.y < q.y + q.h + M && q.y < o.y + o.h + M),
      );
      if (clash) continue;
      applyShift(nodes[i], obstacles, i, portAbs, edges, routes, ownerOf, shift);
      break;
    }
  }
}

/**
 * Remove small steps inside wires: where a short run (at most JOG) joins two parallel runs, move
 * one of those runs onto the other's line. Ends at ports stay put; a change is kept only if the
 * wire still avoids blocks and other nets' wires.
 */
function smoothJogs(routes: Route[], obstacles: Box[]) {
  const segsOf = (skip: number) => otherSegs(routes, skip);
  routes.forEach((r, k) => {
    let pts = tidyRoute(r.pts);
    let others: Seg[] | undefined;
    for (let guard = 0; guard < 8; guard++) {
      let changed = false;
      for (let i = 1; i + 2 < pts.length; i++) {
        const [a, b, c, d] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]];
        const short = Math.abs(c.x - b.x) + Math.abs(c.y - b.y);
        const horiz = (p: Point, q: Point) => Math.abs(p.y - q.y) < 0.01;
        const vert = (p: Point, q: Point) => Math.abs(p.x - q.x) < 0.01;
        const parallel = (horiz(a, b) && horiz(c, d)) || (vert(a, b) && vert(c, d));
        if (!parallel || short < 0.5 || short > JOG) continue;
        const along = horiz(a, b);
        // Put run a-b on c-d's line (unless a is the port end), or run c-d on a-b's line.
        const tries: Point[][] = [];
        if (i - 1 > 0) {
          const q = pts.map((p) => ({ ...p }));
          for (const j of [i - 1, i]) q[j] = along ? { x: q[j].x, y: c.y } : { x: c.x, y: q[j].y };
          tries.push(q);
        }
        if (i + 2 < pts.length - 1) {
          const q = pts.map((p) => ({ ...p }));
          for (const j of [i + 1, i + 2]) q[j] = along ? { x: q[j].x, y: b.y } : { x: b.x, y: q[j].y };
          tries.push(q);
        }
        others ??= segsOf(k);
        const before = routeFaults(pts, obstacles, others, r.wide);
        for (const q of tries) {
          const t = tidyRoute(q);
          const ok = t.every((p, j) => j === 0 || Math.abs(p.x - t[j - 1].x) < 0.01 || Math.abs(p.y - t[j - 1].y) < 0.01);
          if (ok && routeFaults(t, obstacles, others, r.wide) <= before) {
            pts = t;
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
      if (!changed) break;
    }
    r.pts = pts;
  });
}

/** Move a node, its ports, and the ends of its wires. */
function applyShift(
  n: NodeGeom,
  obstacles: Box[],
  i: number,
  portAbs: Map<string, { p: Point; side: Side }>,
  edges: [string, string][],
  routes: { net: string; pts: Point[] }[],
  ownerOf: (pid: string) => string,
  shift: { node: string; dx: number; dy: number },
) {
  const { dx, dy } = shift;
  n.x += dx;
  n.y += dy;
  if (n.kind === "instance") {
    for (const p of n.ports) {
      p.ax += dx;
      p.ay += dy;
    }
  }
  obstacles[i] = { ...obstacles[i], x: obstacles[i].x + dx, y: obstacles[i].y + dy };
  for (const [pid, q] of portAbs) if (ownerOf(pid) === shift.node) portAbs.set(pid, { p: { x: q.p.x + dx, y: q.p.y + dy }, side: q.side });
  edges.forEach(([ia, ib], k) => {
    const atStart = ownerOf(ia) === shift.node;
    const atEnd = ownerOf(ib) === shift.node;
    if (!atStart && !atEnd) return;
    const a = portAbs.get(ia)!;
    const b = portAbs.get(ib)!;
    const off = facingOffset(a, b);
    if (off && Math.abs(off.dx) + Math.abs(off.dy) < 0.5) {
      routes[k].pts = [a.p, b.p]; // lined up: one straight run
      return;
    }
    let pts = routes[k].pts.map((p) => ({ ...p }));
    if (atEnd) pts.reverse();
    // Move the end, and the points in line with it along the stub, across by the shift; the
    // next run (at a right angle) just gets longer or shorter. A wire that is one straight
    // run gets a bend in its middle instead.
    const alongX = Math.abs(pts[1].y - pts[0].y) < 0.5; // stub runs along x: shift it in y
    const inLine = (p: Point) => (alongX ? Math.abs(p.y - pts[0].y) < 0.5 : Math.abs(p.x - pts[0].x) < 0.5);
    let m = 0;
    while (m < pts.length && inLine(pts[m])) m++;
    if (m >= pts.length) {
      const far = pts[pts.length - 1];
      const mid = alongX ? { x: (pts[0].x + far.x) / 2, y: 0 } : { x: 0, y: (pts[0].y + far.y) / 2 };
      pts = alongX
        ? [pts[0], { x: mid.x, y: pts[0].y }, { x: mid.x, y: far.y }, far]
        : [pts[0], { x: pts[0].x, y: mid.y }, { x: far.x, y: mid.y }, far];
      m = 2;
    }
    for (let j = 0; j < m; j++) pts[j] = { x: pts[j].x + dx, y: pts[j].y + dy };
    if (atEnd) pts.reverse();
    routes[k].pts = pts;
  });
}

/** Drop repeated points and points in the middle of a straight run. */
export function tidyRoute(pts: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.01 && Math.abs(last.y - p.y) < 0.01) continue;
    const prev = out[out.length - 2];
    if (prev && last) {
      const sameX = Math.abs(prev.x - last.x) < 0.01 && Math.abs(last.x - p.x) < 0.01;
      const sameY = Math.abs(prev.y - last.y) < 0.01 && Math.abs(last.y - p.y) < 0.01;
      // Collinear and still going the same way (a reversal keeps its corner).
      const onward = (last.x - prev.x) * (p.x - last.x) + (last.y - prev.y) * (p.y - last.y) > 0;
      if ((sameX || sameY) && onward) out.pop();
    }
    out.push(p);
  }
  return out;
}

/** A wire segment of a net, for keeping other nets off it. */
export interface Seg {
  net: string;
  a: Point;
  b: Point;
  /** A bus wire (12 thick): another bus keeps further away from it. */
  wide?: boolean;
}

/** One wire of a net as routed. */
interface Route {
  net: string;
  pts: Point[];
  wide?: boolean;
}

/** The segments of every other net's wires than route `skip`'s. */
const otherSegs = (routes: Route[], skip: number): Seg[] =>
  routes.flatMap((r, k) => (k === skip || r.net === routes[skip].net ? [] : r.pts.slice(1).map((p, i) => ({ net: r.net, a: r.pts[i], b: p, wide: r.wide }))));

/** Parallel runs closer than this read as one line: 8, or 20 between two buses (12 thick each). */
const NEAR = 8;
const BUS_NEAR = 20;
const nearOf = (wide: boolean | undefined, g: Seg) => (wide && g.wide ? BUS_NEAR : NEAR);

/** Axis-aligned box a wire should not pass through. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a route's first run across its port's direction lies (x for a port on the left or right
 *  side, y for one on the top or bottom): a net's trunk. null when the route has no such run. */
function trunkAt(pts: Point[], side: Side): number | null {
  const horizontal = side === "EAST" || side === "WEST";
  for (let i = 1; i < pts.length; i++) {
    const [p, q] = [pts[i - 1], pts[i]];
    if (horizontal && Math.abs(p.x - q.x) < 0.5 && Math.abs(p.y - q.y) > 0.5) return p.x;
    if (!horizontal && Math.abs(p.y - q.y) < 0.5 && Math.abs(p.x - q.x) > 0.5) return p.y;
  }
  return null;
}

/** A wire from `a` out to the trunk `t`, along it, and in to `b` (through b's stub). */
function viaTrunk(a: Point, sa: Side, b: Point, sb: Side, t: number): Point[] {
  const STUB = 20;
  const b1 = { x: b.x + (sb === "EAST" ? STUB : sb === "WEST" ? -STUB : 0), y: b.y + (sb === "SOUTH" ? STUB : sb === "NORTH" ? -STUB : 0) };
  const pts = sa === "EAST" || sa === "WEST" ? [a, { x: t, y: a.y }, { x: t, y: b1.y }, b1, b] : [a, { x: a.x, y: t }, { x: b1.x, y: t }, b1, b];
  return tidyRoute(pts);
}

/**
 * Orthogonal route used when explicit positions override ELK's result.
 *
 * Tries a small set of shapes and keeps the cheapest: a run across the gap between the ports
 * (at the preferred lane, at either stub, or beside any block), or a detour along a channel above,
 * below or beside the blocks. A route through a block (`obstacles`) or one that doubles back on
 * itself costs far more than any detour, so it is only used when nothing else exists.
 */
export function routeOrthogonal(
  a: Point,
  sa: Side,
  b: Point,
  sb: Side,
  lane = 0,
  obstacles: Box[] = [],
  occupied: Seg[] = [],
  /** The wire is a bus: other buses keep BUS_NEAR away. */
  wide = false,
): Point[] {
  // Long enough for a bus arrowhead (17) to sit on the straight piece at the port.
  const STUB = 20;
  const GAP = 14; // distance kept from a block edge by detours
  const out = (p: Point, s: Side, len = STUB): Point => ({
    x: p.x + (s === "EAST" ? len : s === "WEST" ? -len : 0),
    y: p.y + (s === "SOUTH" ? len : s === "NORTH" ? -len : 0),
  });
  const a1 = out(a, sa);
  const b1 = out(b, sb);
  const horizontal = sa === "EAST" || sa === "WEST";
  // Flip lane order for descending runs so parallel wires nest instead of crossing.
  // The lane offset spreads parallel runs, but never past either stub: a run outside the gap
  // between the ports would make the wire double back on itself.
  const within = (v: number, p: number, q: number) => Math.min(Math.max(v, Math.min(p, q)), Math.max(p, q));
  const mx = within((a1.x + b1.x) / 2 + (b1.y > a1.y ? -lane : lane), a1.x, b1.x);
  const my = within((a1.y + b1.y) / 2 + (b1.x > a1.x ? -lane : lane), a1.y, b1.y);

  // Channel positions: the preferred lane, the stubs, and both sides of every block.
  const xs = new Set([mx, a1.x, b1.x, (a1.x + b1.x) / 2]);
  const ys = new Set([my, a1.y, b1.y, (a1.y + b1.y) / 2, Math.max(a1.y, b1.y) + 3 * STUB, Math.min(a1.y, b1.y) - 3 * STUB]);
  for (const o of obstacles) {
    xs.add(o.x - GAP).add(o.x + o.w + GAP);
    ys.add(o.y - GAP).add(o.y + o.h + GAP);
  }
  // Side-steps next to the lane and the stubs, so a run can move off another net's wire there.
  const steps = wide ? [-2 * BUS_NEAR, -BUS_NEAR - 6, BUS_NEAR + 6, 2 * BUS_NEAR] : [-20, -10, 10, 20];
  if (occupied.length) {
    for (const v of [mx, a1.x, b1.x]) for (const d of steps) xs.add(v + d);
    for (const v of [my, a1.y, b1.y]) for (const d of steps) ys.add(v + d);
  }
  const candidates: { pts: Point[]; pref: number }[] = [];
  if (horizontal) {
    for (const x of xs) candidates.push({ pts: [a, a1, { x, y: a1.y }, { x, y: b1.y }, b1, b], pref: Math.abs(x - mx) });
    for (const y of ys) candidates.push({ pts: [a, a1, { x: a1.x, y }, { x: b1.x, y }, b1, b], pref: Math.abs(y - my) });
  } else {
    for (const y of ys) candidates.push({ pts: [a, a1, { x: a1.x, y }, { x: b1.x, y }, b1, b], pref: Math.abs(y - my) });
    for (const x of xs) candidates.push({ pts: [a, a1, { x, y: a1.y }, { x, y: b1.y }, b1, b], pref: Math.abs(x - mx) });
  }
  const simpleCount = candidates.length;
  // Detours with one more turn: out to a channel, along it, across, and in (only if needed).
  const simpleOk = candidates.some((c) => routeCost(c.pts, obstacles, occupied, false, Infinity, wide) < 3000);
  if (!simpleOk) {
    for (const x of xs) {
      for (const y of ys) {
        const pts = horizontal
          ? [a, a1, { x: a1.x, y }, { x, y }, { x, y: b1.y }, b1, b]
          : [a, a1, { x, y: a1.y }, { x, y }, { x: b1.x, y }, b1, b];
        candidates.push({ pts, pref: Math.abs(x - mx) + Math.abs(y - my) });
      }
    }
  }

  // Ports side by side on one block share the first turn at the stub; when another net's wire
  // is there, try longer stubs so the turn moves off it.
  const clean = (c: { pts: Point[] }) => routeCost(c.pts, obstacles, occupied, true, Infinity, wide) < 3000;
  if (occupied.length && !candidates.some(clean)) {
    // Only the cheapest few routes are worth retrying with longer stubs.
    const base = candidates
      .slice(0, simpleCount)
      .concat(
        candidates
          .slice(simpleCount)
          .map((c) => ({ c, k: routeCost(c.pts, obstacles, occupied, false, Infinity, wide) + c.pref * 0.2 }))
          .sort((p, q) => p.k - q.k)
          .slice(0, 24)
          .map((e) => e.c),
      );
    for (const [la, lb] of [[28, STUB], [40, STUB], [STUB, 28], [STUB, 40]]) {
      const a2 = out(a, sa, la);
      const b2 = out(b, sb, lb);
      for (let i = 0; i < base.length; i++) {
        const p = base[i].pts;
        // Same shape with the stub ends moved, and the next point kept in line with each.
        const shift = (pt: Point, old: Point, now: Point, side: Side): Point =>
          side === "EAST" || side === "WEST"
            ? Math.abs(pt.x - old.x) < 0.01 ? { x: now.x, y: pt.y } : pt
            : Math.abs(pt.y - old.y) < 0.01 ? { x: pt.x, y: now.y } : pt;
        const n = p.length;
        const q = p.map((pt, k) => {
          if (k === 1) return a2;
          if (k === n - 2) return b2;
          if (k === 2) return shift(pt, a1, a2, sa);
          if (k === n - 3) return shift(pt, b1, b2, sb);
          return pt;
        });
        const straight = q.every((pt, k) => k === 0 || Math.abs(pt.x - q[k - 1].x) < 0.01 || Math.abs(pt.y - q[k - 1].y) < 0.01);
        if (straight) candidates.push({ pts: q, pref: base[i].pref + la + lb });
      }
    }
  }

  let best: Point[] = candidates[0].pts;
  let bestCost = Infinity;
  const pick = (list: { pts: Point[]; pref: number }[]) => {
    for (const c of list) {
      const cost = routeCost(c.pts, obstacles, occupied, false, bestCost - c.pref * 0.2, wide) + c.pref * 0.2;
      if (cost < bestCost) {
        bestCost = cost;
        best = c.pts;
      }
    }
  };
  pick(candidates);

  // Still along another net's wire (e.g. both took the channel beside one block): try runs
  // just beside the lines it shares.
  const shared = occupied.filter((g) => best.some((p, i) => i > 0 && collinearOverlap(best[i - 1], p, g.a, g.b, nearOf(wide, g)) > 4));
  if (shared.length) {
    const nx = new Set<number>();
    const ny = new Set<number>();
    for (const g of shared) {
      const vertical = Math.abs(g.a.x - g.b.x) < 0.6;
      for (const d of steps) (vertical ? nx : ny).add((vertical ? g.a.x : g.a.y) + d);
    }
    const more: { pts: Point[]; pref: number }[] = [];
    const run = (x: number, y: number) =>
      more.push({
        pts: horizontal
          ? [a, a1, { x: a1.x, y }, { x, y }, { x, y: b1.y }, b1, b]
          : [a, a1, { x, y: a1.y }, { x, y }, { x: b1.x, y }, b1, b],
        pref: Math.abs(x - mx) + Math.abs(y - my),
      });
    for (const x of nx) {
      more.push({ pts: [a, a1, { x, y: a1.y }, { x, y: b1.y }, b1, b], pref: Math.abs(x - mx) });
      for (const y of ys) run(x, y);
    }
    for (const y of ny) {
      more.push({ pts: [a, a1, { x: a1.x, y }, { x: b1.x, y }, b1, b], pref: Math.abs(y - my) });
      for (const x of xs) run(x, y);
    }
    pick(more);
  }
  return best;
}

/**
 * Penalty for a route's faults alone: passing through a block, running along another net's wire,
 * doubling back. 0 for a clean route; 3000 or more means at least one fault.
 */
export function routeFaults(pts: Point[], obstacles: Box[], occupied: Seg[], wide = false): number {
  return routeCost(pts, obstacles, occupied, true, Infinity, wide);
}

/**
 * Length, plus penalties: per bend, per crossing of another net, per run along another net's wire,
 * per reversal (doubling back), per block crossed. `faultsOnly` counts only the last three.
 */
function routeCost(pts: Point[], obstacles: Box[], occupied: Seg[] = [], faultsOnly = false, limit = Infinity, wide = false): number {
  let cost = 0;
  let prev: { x: number; y: number } | null = null;
  for (let i = 0; i < pts.length - 1; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    const len = Math.abs(q.x - p.x) + Math.abs(q.y - p.y);
    if (len < 0.5) continue;
    if (!faultsOnly) cost += len;
    const dir = { x: Math.sign(q.x - p.x), y: Math.sign(q.y - p.y) };
    if (prev) {
      if (prev.x === -dir.x && prev.y === -dir.y) cost += 5000;
      else if (!faultsOnly && (prev.x !== dir.x || prev.y !== dir.y)) cost += 30;
    }
    prev = dir;
    // The first and last segments leave the ports' own blocks: leave out the bit at the port.
    const END = 6;
    const s0 = i === 0 ? { x: p.x + dir.x * END, y: p.y + dir.y * END } : p;
    const s1 = i === pts.length - 2 ? { x: q.x - dir.x * END, y: q.y - dir.y * END } : q;
    if ((i === 0 || i === pts.length - 2) && len <= END * (i === 0 && i === pts.length - 2 ? 2 : 1)) continue;
    for (const o of obstacles) if (segmentHitsBox(s0, s1, o)) cost += 100000;
    // Already worse than the best route so far: the exact figure no longer matters.
    if (cost > limit) return cost;
    for (const g of occupied) {
      const shared = collinearOverlap(s0, s1, g.a, g.b, nearOf(wide, g));
      if (shared > 1) cost += 3000;
      else if (!faultsOnly && segmentsCross(s0, s1, g.a, g.b)) cost += 40;
    }
  }
  return cost;
}

/** Length two axis-parallel segments share on one line (0 if they are not on the same line). */
function collinearOverlap(p: Point, q: Point, r: Point, t: Point, near = NEAR): number {
  const h1 = Math.abs(p.y - q.y) < 0.6;
  const h2 = Math.abs(r.y - t.y) < 0.6;
  const v1 = Math.abs(p.x - q.x) < 0.6;
  const v2 = Math.abs(r.x - t.x) < 0.6;
  // Runs closer than `near` read as one line.
  if (h1 && h2 && Math.abs(p.y - r.y) < near) {
    return Math.min(Math.max(p.x, q.x), Math.max(r.x, t.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, t.x));
  }
  if (v1 && v2 && Math.abs(p.x - r.x) < near) {
    return Math.min(Math.max(p.y, q.y), Math.max(r.y, t.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, t.y));
  }
  return 0;
}

/** True when a horizontal and a vertical segment cross (not at their ends). */
function segmentsCross(p: Point, q: Point, r: Point, t: Point): boolean {
  const [h, v] = Math.abs(p.y - q.y) < 0.6 ? [[p, q], [r, t]] : [[r, t], [p, q]];
  if (Math.abs(h[0].y - h[1].y) >= 0.6 || Math.abs(v[0].x - v[1].x) >= 0.6) return false;
  const x = v[0].x;
  const y = h[0].y;
  return x > Math.min(h[0].x, h[1].x) + 1 && x < Math.max(h[0].x, h[1].x) - 1 && y > Math.min(v[0].y, v[1].y) + 1 && y < Math.max(v[0].y, v[1].y) - 1;
}

function segmentHitsBox(p: Point, q: Point, o: Box): boolean {
  const m = 4; // a wire may run along an edge, not inside
  const x1 = Math.min(p.x, q.x);
  const x2 = Math.max(p.x, q.x);
  const y1 = Math.min(p.y, q.y);
  const y2 = Math.max(p.y, q.y);
  return x2 > o.x - m && x1 < o.x + o.w + m && y2 > o.y - m && y1 < o.y + o.h + m;
}

/**
 * Branch points of a net. All wires of a net start at the same attachment point, so for each
 * pair of wires we walk their common prefix and mark the point where they separate.
 */
export function findJunctions(wires: Point[][]): Point[] {
  if (wires.length < 2) return [];
  const res = new Map<string, Point>();
  for (let i = 0; i < wires.length; i++) {
    for (let j = i + 1; j < wires.length; j++) {
      const p = divergence(wires[i], wires[j]);
      // Copy: the point must not alias a wire vertex (both get translated later).
      if (p) res.set(`${Math.round(p.x)},${Math.round(p.y)}`, { x: p.x, y: p.y });
    }
  }
  return [...res.values()];
}

const EPS = 0.5;
const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;

function divergence(w1: Point[], w2: Point[]): Point | undefined {
  if (w1.length < 2 || w2.length < 2 || !same(w1[0], w2[0])) return undefined;
  let cur = w1[0];
  let i = 1; // next vertex index on w1
  let j = 1;
  while (i < w1.length && j < w2.length) {
    const a = w1[i];
    const b = w2[j];
    const da = { x: Math.sign(Math.round(a.x - cur.x)), y: Math.sign(Math.round(a.y - cur.y)) };
    const db = { x: Math.sign(Math.round(b.x - cur.x)), y: Math.sign(Math.round(b.y - cur.y)) };
    if (da.x === 0 && da.y === 0) {
      i++;
      continue;
    }
    if (db.x === 0 && db.y === 0) {
      j++;
      continue;
    }
    if (da.x !== db.x || da.y !== db.y) break; // directions differ: they split at `cur`
    const la = Math.abs(a.x - cur.x) + Math.abs(a.y - cur.y);
    const lb = Math.abs(b.x - cur.x) + Math.abs(b.y - cur.y);
    if (Math.abs(la - lb) < EPS) {
      cur = a;
      i++;
      j++;
    } else if (la < lb) {
      cur = a;
      i++;
    } else {
      cur = b;
      j++;
    }
  }
  if (i >= w1.length || j >= w2.length) return undefined; // one wire ends on the other's path
  return same(cur, w1[0]) ? undefined : cur;
}

/** Colour set for a signal in the layout block (`SIGNAL ( color => red );`), if any. */
function signalColor(rd: ResolvedDiagram, name: string): BlockColor | undefined {
  if (rd.instances.some((i) => i.inst.name === name)) return undefined; // an instance's colour
  return rd.diagram.layout.nodes.find((x) => x.instance === name)?.color;
}
