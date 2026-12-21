// Unified Diagram Model for HDLDiagram. No Obsidian dependencies.

export interface SourceLoc {
  line: number; // 1-based
  col: number; // 1-based
}

export type Severity = "error" | "warning";
export type Phase = "syntax" | "semantic" | "layout";

export interface Diagnostic {
  severity: Severity;
  phase: Phase;
  message: string;
  loc: SourceLoc;
}

/** Port and signal types (spec §4.3). `analog` is internal-only, used by library pins. */
export type TypeRef =
  | { kind: "std_logic" }
  | {
      kind: "std_logic_vector";
      /** Undefined for unconstrained library ports, which accept any width. */
      range?: { left: number; right: number; dir: "downto" | "to" };
    }
  | { kind: "bus" }
  /** Port type left open (`any`, or no type written): connects to every signal type. */
  | { kind: "any" }
  /** Analog pin of a library part; connects to std_logic signals. */
  | { kind: "analog" };

export type PortDirection = "in" | "out" | "inout";

export interface PortDecl {
  name: string;
  dir: PortDirection;
  type: TypeRef;
  loc: SourceLoc;
}

export type SymbolKind =
  | "block"
  | "and"
  | "or"
  | "nand"
  | "nor"
  | "xor"
  | "xnor"
  | "not"
  | "buf"
  | "dff"
  | "mux"
  | "opamp"
  | "adc"
  | "dac"
  | "amplifier"
  | "comparator"
  | "filter-lp"
  | "filter-hp"
  | "filter-bp"
  | "mixer"
  | "summer"
  | "oscillator"
  | "switch"
  | "regulator"
  | "dcdc"
  | "battery"
  | "sensor"
  | "antenna";

export interface ComponentDecl {
  name: string;
  ports: PortDecl[];
  loc: SourceLoc;
  /** `symbol: amplifier` in a local declaration: borrow a library icon, keep own ports. */
  symbolRef?: { name: string; loc: SourceLoc };
  /** Icon resolved from `symbolRef` by the validator. */
  icon?: SymbolKind;
  /** Set for Standard Component Library entries. */
  builtin?: {
    group: string;
    category: string;
    symbol: SymbolKind;
    description: string;
  };
}

export interface SignalDecl {
  name: string;
  /** Declared type; omitted (`signal x;`) when it is taken from the connected ports. */
  type?: TypeRef;
  loc: SourceLoc;
}

/** A signal after validation: its type is declared or inferred. */
export interface TypedSignal extends SignalDecl {
  type: TypeRef;
  /** True when the type came from the ports rather than the declaration. */
  inferred?: boolean;
}

export interface PortAssoc {
  port: string;
  signal: string;
  portLoc: SourceLoc;
  signalLoc: SourceLoc;
}

export interface Instance {
  name: string;
  component: string;
  assocs: PortAssoc[];
  loc: SourceLoc;
  componentLoc: SourceLoc;
}

/** Fill colours a block or group can take (drawn as a light tint of the theme background). */
export const BLOCK_COLORS = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink", "gray"] as const;
export type BlockColor = (typeof BLOCK_COLORS)[number];

export type LayoutDirection = "left-to-right" | "right-to-left" | "top-to-bottom" | "bottom-to-top";
export type LayoutMode = "auto" | "hybrid" | "manual";
export type PortOrder = "auto" | "declared";
export type RoutingMode = "orthogonal" | "straight" | "polyline";

export interface LayoutNodeSpec {
  instance: string;
  position: "auto" | { x: number; y: number };
  locked: boolean;
  /** Display text overriding the instance name (presentation only). */
  label?: string;
  /** Note shown inside the block ('Note: ...' in simple style); '\n' starts a new line. */
  comment?: string;
  /** Light fill colour of the block (or of a group's frame). */
  color?: BlockColor;
  /** Coarse placement along the flow direction (1 = first). Orders nodes; gaps are ignored. */
  column?: number;
  /** Order within a column, across the flow (1 = first, i.e. top in left-to-right). */
  row?: number;
  /** Named screen region; resolved to column/row ordering by the layout engine. */
  region?: Region;
  /** Order of the ports on each side: "auto" follows the wires (fewer crossings), "declared"
   *  keeps the component's declaration order. */
  ports?: PortOrder;
  /** Minimum width and height of a block (built-in symbols keep their fixed size). */
  size?: { w: number; h: number };
  loc: SourceLoc;
}

/** Screen region: horizontal and/or vertical part (`top-left`, `right`, `center`, ...). */
export interface Region {
  h?: "left" | "center" | "right";
  v?: "top" | "middle" | "bottom";
}

/** Presets for `size: small | medium | large` (minimum width, height). */
export const SIZE_PRESETS: Record<string, { w: number; h: number }> = {
  small: { w: 110, h: 64 },
  medium: { w: 170, h: 110 },
  large: { w: 240, h: 170 },
};

/**
 * How the diagram is drawn. `classic`: blocks with ports and names. `simple`: label-only boxes and arrows.
 * `schematic`: classic as a schematic (unfilled blocks, round pins, net names at each end).
 * `rtl`: classic for FPGA/RTL (module frame, clock marks, bit widths on vector wires).
 */
export type DiagramStyle = "classic" | "simple" | "schematic" | "rtl";
export const STYLES: DiagramStyle[] = ["classic", "simple", "schematic", "rtl"];

/** Side of the block a port sits on, as seen on screen (not relative to the flow direction). */
export type PortSide = "top" | "bottom" | "left" | "right";

/** `INST.PORT ( side => top );` in the layout block. */
export interface PortSideSpec {
  instance: string;
  port: string;
  side: PortSide;
  loc: SourceLoc;
}

export interface LayoutSpec {
  style: DiagramStyle;
  mode: LayoutMode;
  direction: LayoutDirection;
  routing: RoutingMode;
  nodes: LayoutNodeSpec[];
  /** Ports moved to a chosen side; the others follow their direction. */
  ports: PortSideSpec[];
  /** `group NAME is A, B, C;`: instances laid out together inside a titled frame. */
  groups: GroupSpec[];
  /** `note NAME is "text";`: a free text box, placed with `NAME ( position => (x, y) );`. */
  notes: NoteSpec[];
}

/** A free text box in the drawing; it takes no part in the layout. */
export interface NoteSpec {
  name: string;
  /** '\n' starts a new line. */
  text: string;
  loc: SourceLoc;
}

/**
 * A group of instances. Settings for the group itself use its name like an instance
 * (`NAME ( label => "...", position => (x, y) );`); member positions are relative to the group.
 */
export interface GroupSpec {
  name: string;
  members: string[];
  loc: SourceLoc;
}

export interface Diagram {
  title: string;
  components: ComponentDecl[];
  signals: SignalDecl[];
  instances: Instance[];
  layout: LayoutSpec;
  loc: SourceLoc;
}

export function defaultLayout(): LayoutSpec {
  return { style: "classic", mode: "hybrid", direction: "left-to-right", routing: "orthogonal", nodes: [], ports: [], groups: [], notes: [] };
}

/** Human-readable type text, e.g. `std_logic_vector(11 downto 0)`. */
export function typeToString(t: TypeRef): string {
  switch (t.kind) {
    case "std_logic_vector":
      return t.range
        ? `std_logic_vector(${t.range.left} ${t.range.dir} ${t.range.right})`
        : "std_logic_vector(<any>)";
    default:
      return t.kind;
  }
}

export function vectorWidth(t: TypeRef): number | undefined {
  if (t.kind !== "std_logic_vector" || !t.range) return undefined;
  return Math.abs(t.range.left - t.range.right) + 1;
}
