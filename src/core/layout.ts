// Layout engine: ELK.js layered layout with orthogonal routing + hybrid explicit positions.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { NodeShape, PlacedPort, Side, shapeFor, sidesFor, textWidth } from "./geometry";
import { LayoutDirection, PortDecl, RoutingMode, SignalDecl } from "./model";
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
}

export interface TerminalNodeGeom {
  kind: "terminal";
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  signal: SignalDecl;
  /** Side of the terminal where the wire attaches. */
  side: Side;
  /** "in": signal enters the diagram here; "out": signal leaves. */
  flow: "in" | "out";
}

export type NodeGeom = InstanceNodeGeom | TerminalNodeGeom;

export interface NetGeom {
  signal: SignalDecl;
  /** Each wire is a polyline from one attachment point to another. */
  wires: Point[][];
  /** Branch points where wire paths split. */
  junctions: Point[];
  /** True when the net is named by an off-diagram terminal (no separate wire label needed). */
  hasTerminal: boolean;
}

export interface LayoutResult {
  width: number;
  height: number;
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

export async function layoutDiagram(rd: ResolvedDiagram): Promise<LayoutResult> {
  const { diagram } = rd;
  const dir = diagram.layout.direction;
  const sides = sidesFor(dir);
  const instOrder = new Map(rd.instances.map((ri, i) => [ri.inst.name, i]));
  const netBySignal = new Map(rd.nets.map((n) => [n.signal.name, n]));

  // ---- choose a side for every port ----
  const sideOf = (ri: ResolvedInstance) => (p: PortDecl): Side => {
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
  let rankOf: Map<string, number> | undefined;
  let pass!: Awaited<ReturnType<typeof runPass>>;
  for (let i = 0; i < 2; i++) {
    const ranks = rankOf;
    const shapes = new Map<string, NodeShape>();
    for (const ri of rd.instances) {
      const rank = ranks ? (p: PortDecl) => ranks.get(portId(ri.inst.name, p.name)) ?? Infinity : undefined;
      shapes.set(ri.inst.name, shapeFor(ri.comp, ri.inst.name, dir, sideOf(ri), rank));
    }
    pass = await runPass(rd, shapes, sides, dir);
    rankOf = neighbourRanks(pass.out, shapes);
  }
  const { out, shapes, terminals, edgeNet } = pass;
  const routing = diagram.layout.routing;

  // ---- collect node positions ----
  const pos = new Map<string, Point>();
  for (const c of out.children ?? []) pos.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 });
  return finish(rd, out, shapes, terminals, edgeNet, pos, routing);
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

async function runPass(
  rd: ResolvedDiagram,
  shapes: Map<string, NodeShape>,
  sides: { input: Side; output: Side },
  dir: LayoutDirection,
) {
  const { diagram } = rd;
  const sideOfEndpoint = (inst: string, port: string): Side =>
    shapes.get(inst)!.ports.find((pp) => pp.port.name === port)!.side;

  // ---- build ELK graph ----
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
  const addEdge = (net: Net, src: string, dst: string) => {
    const id = `e${eid++}`;
    edges.push({ id, sources: [src], targets: [dst] });
    edgeNet.set(id, net.signal.name);
  };
  const addTerminal = (net: Net, flow: "in" | "out"): string => {
    const id = `term::${net.signal.name}::${terminals.length}`;
    const width = Math.max(48, textWidth(terminalText(net.signal)) + 26);
    // Inbound terminals feed the input side of instances, so their wire leaves from the output side.
    const side = flow === "in" ? sides.output : sides.input;
    terminals.push({ kind: "terminal", id, x: 0, y: 0, width, height: TERM_H, signal: net.signal, side, flow });
    const px = side === "EAST" ? width : side === "WEST" ? 0 : width / 2;
    const py = side === "SOUTH" ? TERM_H : side === "NORTH" ? 0 : TERM_H / 2;
    // Model order matters (cycle breaking): inbound connectors first, outbound connectors last.
    (flow === "in" ? inTerms : children).push({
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
      if (side === sides.output) addEdge(net, ids[0], addTerminal(net, "out"));
      else addEdge(net, addTerminal(net, "in"), ids[0]);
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
  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": ELK_DIR[dir],
      "elk.edgeRouting": routing === "polyline" ? "POLYLINE" : "ORTHOGONAL",
      "elk.padding": `[top=${PAD},left=${PAD},bottom=${PAD},right=${PAD}]`,
      "elk.spacing.nodeNode": "40",
      "elk.layered.spacing.nodeNodeBetweenLayers": "70",
      "elk.spacing.edgeNode": "24",
      "elk.spacing.edgeEdge": "20",
      "elk.layered.spacing.edgeEdgeBetweenLayers": "20",
      "elk.layered.spacing.edgeNodeBetweenLayers": "30",
      "elk.layered.mergeEdges": "true",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.semiInteractive": "true",
      // Respect declaration order: earlier instances go upstream when breaking feedback loops.
      "elk.layered.cycleBreaking.strategy": "MODEL_ORDER",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: [...inTerms, ...children],
    edges,
  };

  const out = await elk.layout(graph);
  return { out, shapes, terminals, edgeNet };
}

function finish(
  rd: ResolvedDiagram,
  out: ElkNode,
  shapes: Map<string, NodeShape>,
  terminals: TerminalNodeGeom[],
  edgeNet: Map<string, string>,
  pos: Map<string, Point>,
  routing: RoutingMode,
): LayoutResult {
  const { diagram } = rd;

  // Hybrid / manual layout: explicit positions override the automatic result (spec §6.2).
  let overridden = false;
  if (diagram.layout.mode !== "auto") {
    for (const n of diagram.layout.nodes) {
      if (n.position !== "auto" && pos.has(n.instance)) {
        pos.set(n.instance, { x: n.position.x, y: n.position.y });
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
    nodes.push({ kind: "instance", id: ri.inst.name, x: at.x, y: at.y, shape: s, ri, ports });
  }
  for (const t of terminals) {
    const at = pos.get(t.id)!;
    t.x = at.x;
    t.y = at.y;
    const px = t.side === "EAST" ? t.width : t.side === "WEST" ? 0 : t.width / 2;
    const py = t.side === "SOUTH" ? t.height : t.side === "NORTH" ? 0 : t.height / 2;
    portAbs.set(`${t.id}::p`, { p: { x: t.x + px, y: t.y + py }, side: t.side });
    nodes.push(t);
  }

  // ---- wires ----
  const wiresByNet = new Map<string, Point[][]>();
  let lanes = 0;
  for (const e of out.edges ?? []) {
    const net = edgeNet.get(e.id)!;
    let pts: Point[];
    const a = portAbs.get(e.sources[0])!;
    const b = portAbs.get(e.targets[0])!;
    if (routing === "straight") {
      pts = [a.p, b.p];
    } else if (overridden) {
      // Spread the vertical runs into lanes so parallel wires do not overlap.
      const total = out.edges?.length ?? 1;
      const lane = (lanes++ - (total - 1) / 2) * 18;
      pts = routeOrthogonal(a.p, a.side, b.p, b.side, lane);
    } else {
      const sec = e.sections?.[0];
      pts = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] : [a.p, b.p];
    }
    const list = wiresByNet.get(net) ?? [];
    list.push(pts.map((p) => ({ x: p.x, y: p.y })));
    wiresByNet.set(net, list);
  }

  const nets: NetGeom[] = rd.nets
    .filter((n) => wiresByNet.has(n.signal.name))
    .map((n) => {
      const wires = wiresByNet.get(n.signal.name)!;
      const hasTerminal = terminals.some((t) => t.signal.name === n.signal.name);
      return { signal: n.signal, wires, junctions: findJunctions(wires), hasTerminal };
    });

  // ---- bounds (explicit positions may move nodes anywhere) ----
  let maxX = out.width ?? 0;
  let maxY = out.height ?? 0;
  let minX = 0;
  let minY = 0;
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

  // Shift everything so the top-left is at (0,0).
  if (minX < 0 || minY < 0) {
    const dx = -minX;
    const dy = -minY;
    for (const n of nodes) {
      n.x += dx;
      n.y += dy;
      if (n.kind === "instance") for (const p of n.ports) (p.ax += dx), (p.ay += dy);
    }
    for (const n of nets) {
      for (const w of n.wires) for (const p of w) (p.x += dx), (p.y += dy);
      for (const j of n.junctions) (j.x += dx), (j.y += dy);
    }
    maxX += dx;
    maxY += dy;
  }

  return { width: Math.ceil(maxX), height: Math.ceil(maxY), nodes, nets };
}

/** Text shown inside a terminal: signal name, plus width for vectors. */
export function terminalText(s: SignalDecl): string {
  const t = s.type;
  return t.kind === "std_logic_vector" && t.range ? `${s.name} [${t.range.left}:${t.range.right}]` : s.name;
}

/** Simple orthogonal route used when explicit positions override ELK's result. */
export function routeOrthogonal(a: Point, sa: Side, b: Point, sb: Side, lane = 0): Point[] {
  const STUB = 16;
  const out = (p: Point, s: Side): Point => ({
    x: p.x + (s === "EAST" ? STUB : s === "WEST" ? -STUB : 0),
    y: p.y + (s === "SOUTH" ? STUB : s === "NORTH" ? -STUB : 0),
  });
  const a1 = out(a, sa);
  const b1 = out(b, sb);
  const horizontal = sa === "EAST" || sa === "WEST";
  // Flip lane order for descending runs so parallel wires nest instead of crossing.
  const mx = (a1.x + b1.x) / 2 + (b1.y > a1.y ? -lane : lane);
  const my = (a1.y + b1.y) / 2 + (b1.x > a1.x ? -lane : lane);
  const mid = horizontal
    ? [{ x: mx, y: a1.y }, { x: mx, y: b1.y }]
    : [{ x: a1.x, y: my }, { x: b1.x, y: my }];
  return [a, a1, ...mid, b1, b];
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
