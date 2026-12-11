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
  type: TypeRef;
  loc: SourceLoc;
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

export type Profile = "system" | "circuit" | "fpga";
export type LayoutDirection = "left-to-right" | "right-to-left" | "top-to-bottom" | "bottom-to-top";
export type LayoutMode = "auto" | "hybrid" | "manual";
export type RoutingMode = "orthogonal" | "straight" | "polyline";

export interface LayoutNodeSpec {
  instance: string;
  position: "auto" | { x: number; y: number };
  locked: boolean;
  loc: SourceLoc;
}

export interface LayoutSpec {
  mode: LayoutMode;
  direction: LayoutDirection;
  routing: RoutingMode;
  nodes: LayoutNodeSpec[];
}

export interface Diagram {
  title: string;
  profile: Profile;
  components: ComponentDecl[];
  signals: SignalDecl[];
  instances: Instance[];
  layout: LayoutSpec;
  loc: SourceLoc;
}

export function defaultLayout(): LayoutSpec {
  return { mode: "hybrid", direction: "left-to-right", routing: "orthogonal", nodes: [] };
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
