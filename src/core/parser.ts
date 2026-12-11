// Recursive-descent parser: HDLDiagram source -> Diagram model (syntax only).
import { Token, tokenize } from "./lexer";
import {
  ComponentDecl,
  Diagnostic,
  Diagram,
  Instance,
  LayoutDirection,
  LayoutMode,
  LayoutNodeSpec,
  PortAssoc,
  PortDecl,
  PortDirection,
  Profile,
  Region,
  RoutingMode,
  SIZE_PRESETS,
  SignalDecl,
  SourceLoc,
  TypeRef,
  defaultLayout,
} from "./model";

class SyntaxError_ extends Error {
  constructor(message: string, public loc: SourceLoc) {
    super(message);
  }
}

const PROFILES: Profile[] = ["system", "circuit", "fpga"];
const DIRECTIONS: LayoutDirection[] = ["left-to-right", "right-to-left", "top-to-bottom", "bottom-to-top"];
const MODES: LayoutMode[] = ["auto", "hybrid", "manual"];
const ROUTINGS: RoutingMode[] = ["orthogonal", "straight", "polyline"];

export interface ParseResult {
  diagram?: Diagram;
  diagnostics: Diagnostic[];
}

export function parse(src: string): ParseResult {
  const lex = tokenize(src);
  const p = new Parser(lex.tokens);
  const diagnostics = [...lex.diagnostics];
  let diagram: Diagram | undefined;
  try {
    diagram = p.parseDiagram();
  } catch (e) {
    if (e instanceof SyntaxError_) p.errors.push({ severity: "error", phase: "syntax", message: e.message, loc: e.loc });
    else throw e;
  }
  diagnostics.push(...p.errors);
  return { diagram, diagnostics };
}

class Parser {
  private pos = 0;
  errors: Diagnostic[] = [];

  constructor(private tokens: Token[]) {}

  // ---- token helpers ----
  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }
  private next(): Token {
    const t = this.peek();
    if (t.kind !== "eof") this.pos++;
    return t;
  }
  private describe(t: Token): string {
    if (t.kind === "eof") return "end of input";
    if (t.kind === "string") return `string "${t.value}"`;
    return `'${t.value}'`;
  }
  /** Keywords are case-insensitive, like VHDL. Names are case-sensitive. */
  private isKw(kw: string, t = this.peek()): boolean {
    return t.kind === "ident" && t.value.toLowerCase() === kw;
  }
  private isPunct(p: string, t = this.peek()): boolean {
    return t.kind === "punct" && t.value === p;
  }
  private expectKw(kw: string): Token {
    const t = this.peek();
    if (!this.isKw(kw)) throw new SyntaxError_(`Expected '${kw}' but found ${this.describe(t)}.`, t.loc);
    return this.next();
  }
  private expectPunct(p: string, hint?: string): Token {
    const t = this.peek();
    if (!this.isPunct(p)) {
      throw new SyntaxError_(`Expected '${p}' but found ${this.describe(t)}.${hint ? " " + hint : ""}`, t.loc);
    }
    return this.next();
  }
  private expectIdent(what: string): Token {
    const t = this.peek();
    if (t.kind !== "ident") throw new SyntaxError_(`Expected ${what} but found ${this.describe(t)}.`, t.loc);
    return this.next();
  }
  private expectNumber(what: string): number {
    const t = this.peek();
    if (t.kind !== "number") throw new SyntaxError_(`Expected ${what} but found ${this.describe(t)}.`, t.loc);
    this.next();
    return parseInt(t.value, 10);
  }
  private expectEnd() {
    this.expectKw("end");
    this.expectPunct(";", "HDLDiagram closes every scope with 'end;'.");
  }

  /** Skip tokens until after the next ';' (or a stop keyword), for error recovery. */
  private synchronize(stopKeywords: string[]) {
    while (this.peek().kind !== "eof") {
      if (stopKeywords.some((k) => this.isKw(k))) return;
      if (this.isPunct("}")) return;
      const t = this.next();
      if (t.kind === "punct" && t.value === ";") return;
    }
  }

  private record(e: unknown) {
    if (e instanceof SyntaxError_) {
      this.errors.push({ severity: "error", phase: "syntax", message: e.message, loc: e.loc });
    } else {
      throw e;
    }
  }

  // ---- grammar ----
  parseDiagram(): Diagram {
    const start = this.expectKw("diagram");
    const titleTok = this.peek();
    if (titleTok.kind !== "string") {
      throw new SyntaxError_(`Expected diagram title string, e.g. diagram "My System" { ... }.`, titleTok.loc);
    }
    this.next();
    this.expectPunct("{");

    const d: Diagram = {
      title: titleTok.value,
      profile: "system",
      components: [],
      signals: [],
      instances: [],
      layout: defaultLayout(),
      loc: start.loc,
    };

    const TOP = ["profile", "component", "signal", "begin", "layout"];
    while (!this.isPunct("}") && this.peek().kind !== "eof") {
      try {
        if (this.isKw("profile")) d.profile = this.parseProfile();
        else if (this.isKw("component")) d.components.push(this.parseComponent());
        else if (this.isKw("signal")) d.signals.push(...this.parseSignal());
        else if (this.isKw("begin")) d.instances.push(...this.parseBody());
        else if (this.isKw("layout")) d.layout = this.parseLayout();
        else {
          const t = this.peek();
          throw new SyntaxError_(
            `Unexpected ${this.describe(t)}. Expected 'profile', 'component', 'signal', 'begin' or 'layout'.`,
            t.loc,
          );
        }
      } catch (e) {
        this.record(e);
        this.synchronize(TOP);
      }
    }
    this.expectPunct("}", "The diagram block must be closed with '}'.");
    const trailing = this.peek();
    if (trailing.kind !== "eof") {
      throw new SyntaxError_(`Unexpected ${this.describe(trailing)} after the end of the diagram.`, trailing.loc);
    }
    return d;
  }

  private parseProfile(): Profile {
    this.expectKw("profile");
    this.expectPunct(":");
    const t = this.expectIdent("profile name");
    const v = t.value.toLowerCase() as Profile;
    if (!PROFILES.includes(v)) {
      throw new SyntaxError_(`Unknown profile '${t.value}'. Use one of: ${PROFILES.join(", ")}.`, t.loc);
    }
    if (this.isPunct(";")) this.next(); // optional
    return v;
  }

  private parseComponent(): ComponentDecl {
    const start = this.expectKw("component");
    const name = this.expectIdent("component name");
    this.expectKw("is");
    const ports: PortDecl[] = [];
    let symbolRef: ComponentDecl["symbolRef"];
    const parseSymbol = () => {
      if (symbolRef) throw new SyntaxError_(`'symbol' is given more than once.`, this.peek().loc);
      this.next();
      this.expectPunct(":", "Write symbol: <library name>, e.g. symbol: amplifier");
      const t = this.expectIdent("library symbol name");
      symbolRef = { name: t.value, loc: t.loc };
      if (this.isPunct(";")) this.next();
    };
    if (this.isKw("symbol")) parseSymbol();
    if (this.isKw("port")) {
      this.next();
      this.expectPunct("(");
      if (!this.isPunct(")")) {
        ports.push(...this.parsePortDecl());
        while (this.isPunct(";")) {
          this.next();
          if (this.isPunct(")")) {
            throw new SyntaxError_("Remove the ';' after the last port declaration.", this.peek().loc);
          }
          ports.push(...this.parsePortDecl());
        }
      }
      this.expectPunct(")");
      this.expectPunct(";");
    }
    if (this.isKw("symbol")) parseSymbol();
    if (this.isKw("end") && this.isKw("component", this.peek(1))) {
      // Report, then recover by consuming `end component [name] ;` so parsing continues cleanly.
      const loc = this.peek(1).loc;
      this.errors.push({
        severity: "error",
        phase: "syntax",
        message: "HDLDiagram uses 'end;' (not 'end component;') to close a component.",
        loc,
      });
      this.next();
      this.next();
      if (this.peek().kind === "ident") this.next();
      if (this.isPunct(";")) this.next();
      return { name: name.value, ports, loc: start.loc, symbolRef };
    }
    this.expectEnd();
    return { name: name.value, ports, loc: start.loc, symbolRef };
  }

  private parsePortDecl(): PortDecl[] {
    const names = [this.expectIdent("port name")];
    while (this.isPunct(",")) {
      this.next();
      names.push(this.expectIdent("port name"));
    }
    this.expectPunct(":");
    const dirTok = this.expectIdent("port direction (in, out, inout)");
    const dir = dirTok.value.toLowerCase();
    if (dir !== "in" && dir !== "out" && dir !== "inout") {
      throw new SyntaxError_(`Invalid port direction '${dirTok.value}'. Use in, out or inout.`, dirTok.loc);
    }
    const type = this.parseType();
    return names.map((n) => ({ name: n.value, dir: dir as PortDirection, type, loc: n.loc }));
  }

  private parseType(): TypeRef {
    const t = this.expectIdent("type");
    const v = t.value.toLowerCase();
    if (v === "std_logic") return { kind: "std_logic" };
    if (v === "bus" || v === "flow") {
      if (this.isPunct("(")) throw new SyntaxError_(`Type '${v}' takes no width or range.`, this.peek().loc);
      return { kind: v };
    }
    if (v === "std_logic_vector") {
      this.expectPunct("(", "std_logic_vector needs a range, e.g. std_logic_vector(7 downto 0).");
      const left = this.expectNumber("range bound");
      const dirTok = this.expectIdent("'downto' or 'to'");
      const dir = dirTok.value.toLowerCase();
      if (dir !== "downto" && dir !== "to") {
        throw new SyntaxError_(`Expected 'downto' or 'to' but found '${dirTok.value}'.`, dirTok.loc);
      }
      const right = this.expectNumber("range bound");
      this.expectPunct(")");
      return { kind: "std_logic_vector", range: { left, right, dir } };
    }
    throw new SyntaxError_(`Unknown type '${t.value}'. Use std_logic, std_logic_vector(...), bus or flow.`, t.loc);
  }

  private parseSignal(): SignalDecl[] {
    this.expectKw("signal");
    const names = [this.expectIdent("signal name")];
    while (this.isPunct(",")) {
      this.next();
      names.push(this.expectIdent("signal name"));
    }
    this.expectPunct(":");
    const type = this.parseType();
    this.expectPunct(";");
    return names.map((n) => ({ name: n.value, type, loc: n.loc }));
  }

  private parseBody(): Instance[] {
    this.expectKw("begin");
    const out: Instance[] = [];
    while (!this.isKw("end") && !this.isPunct("}") && this.peek().kind !== "eof") {
      try {
        out.push(this.parseInstance());
      } catch (e) {
        this.record(e);
        this.synchronize(["end"]);
      }
    }
    this.expectEnd();
    return out;
  }

  private parseInstance(): Instance {
    const name = this.expectIdent("instance name");
    this.expectPunct(":");
    if (this.isKw("component") || this.isKw("entity")) {
      throw new SyntaxError_(
        "Write the component name directly after ':' (e.g. U1 : FIR_Filter port map (...);).",
        this.peek().loc,
      );
    }
    const comp = this.expectIdent("component name");
    if (this.isKw("generic")) {
      throw new SyntaxError_("'generic map' is not supported yet (planned for Phase 2).", this.peek().loc);
    }
    this.expectKw("port");
    this.expectKw("map");
    this.expectPunct("(");
    const assocs: PortAssoc[] = [];
    if (!this.isPunct(")")) {
      assocs.push(this.parseAssoc());
      while (this.isPunct(",")) {
        this.next();
        assocs.push(this.parseAssoc());
      }
    }
    this.expectPunct(")", "Separate port map associations with ','.");
    this.expectPunct(";");
    return { name: name.value, component: comp.value, assocs, loc: name.loc, componentLoc: comp.loc };
  }

  private parseAssoc(): PortAssoc {
    const port = this.expectIdent("port name");
    this.expectPunct("=>", "Port map associations use 'port => signal'.");
    const sig = this.expectIdent("signal name");
    return { port: port.value, signal: sig.value, portLoc: port.loc, signalLoc: sig.loc };
  }

  private parseLayout() {
    this.expectKw("layout");
    this.expectPunct("{");
    const layout = defaultLayout();
    while (!this.isPunct("}") && this.peek().kind !== "eof") {
      const key = this.expectIdent("layout setting");
      const k = key.value.toLowerCase();
      // Per-instance settings: `PSU { ... }`, or the older `node PSU { ... }`.
      // Settings are always `key: value`, so a following '{' marks an instance name.
      if (this.isPunct("{")) {
        layout.nodes.push(this.parseLayoutNode(key, key.loc));
        continue;
      }
      if (k === "node" && this.peek().kind === "ident") {
        layout.nodes.push(this.parseLayoutNode(this.next(), key.loc));
        continue;
      }
      if (!this.isPunct(":")) {
        throw new SyntaxError_(
          `Expected ':' or '{' after '${key.value}'. For an instance, write ${key.value} { ... }.`,
          this.peek().loc,
        );
      }
      this.expectPunct(":");
      const v = this.expectIdent(`value for '${key.value}'`);
      const val = v.value.toLowerCase();
      if (k === "style") {
        if (val !== "classic" && val !== "simple") {
          throw new SyntaxError_(`Unknown style '${v.value}'. Use classic or simple.`, v.loc);
        }
        layout.style = val;
      } else if (k === "mode") {
        if (!MODES.includes(val as LayoutMode)) throw new SyntaxError_(`Unknown layout mode '${v.value}'.`, v.loc);
        layout.mode = val as LayoutMode;
      } else if (k === "direction") {
        if (!DIRECTIONS.includes(val as LayoutDirection)) {
          throw new SyntaxError_(`Unknown direction '${v.value}'. Use: ${DIRECTIONS.join(", ")}.`, v.loc);
        }
        layout.direction = val as LayoutDirection;
      } else if (k === "routing") {
        if (!ROUTINGS.includes(val as RoutingMode)) throw new SyntaxError_(`Unknown routing '${v.value}'.`, v.loc);
        layout.routing = val as RoutingMode;
      } else {
        throw new SyntaxError_(
          `Unknown layout setting '${key.value}'. For an instance, write ${key.value} { ... }.`,
          key.loc,
        );
      }
      if (this.isPunct(";")) this.next();
    }
    this.expectPunct("}");
    return layout;
  }

  /** `left`, `top`, `center`, `top-left`, `bottom-right`, `middle-left`, ... */
  private parseRegion(): Region {
    const t = this.expectIdent("region (e.g. left, top-right, center)");
    const parts = t.value.toLowerCase().split("-");
    const r: Region = {};
    const bad = () =>
      new SyntaxError_(
        `Unknown region '${t.value}'. Use left, center, right, top, middle, bottom or a pair such as top-left.`,
        t.loc,
      );
    if (parts.length > 2) throw bad();
    for (const p of parts) {
      if (p === "left" || p === "right") {
        if (r.h) throw bad();
        r.h = p;
      } else if (p === "top" || p === "bottom" || p === "middle") {
        if (r.v) throw bad();
        r.v = p;
      } else if (p === "center") {
        // "center" alone means the middle of the diagram; in a pair it fills the free axis.
        if (parts.length === 1) return { h: "center", v: "middle" };
        if (!r.h) r.h = "center";
        else if (!r.v) r.v = "middle";
        else throw bad();
      } else throw bad();
    }
    return r;
  }

  private parseLayoutNode(inst: Token, loc: SourceLoc): LayoutNodeSpec {
    this.expectPunct("{");
    const node: LayoutNodeSpec = { instance: inst.value, position: "auto", locked: false, loc };
    while (!this.isPunct("}") && this.peek().kind !== "eof") {
      const key = this.expectIdent("node setting");
      this.expectPunct(":");
      const k = key.value.toLowerCase();
      if (k === "position") {
        if (this.isKw("auto")) {
          this.next();
          node.position = "auto";
        } else {
          const x = this.expectNumber("x coordinate");
          this.expectPunct(",");
          const y = this.expectNumber("y coordinate");
          node.position = { x, y };
        }
      } else if (k === "label") {
        const s = this.peek();
        if (s.kind !== "string") throw new SyntaxError_(`Expected a quoted label, e.g. label: "Motor Drive".`, s.loc);
        this.next();
        node.label = s.value;
      } else if (k === "column" || k === "row") {
        const t = this.peek();
        const n = this.expectNumber(`${k} number`);
        if (n < 1) throw new SyntaxError_(`'${k}' starts at 1.`, t.loc);
        node[k] = n;
      } else if (k === "size") {
        if (this.peek().kind === "ident") {
          const v = this.next();
          const preset = SIZE_PRESETS[v.value.toLowerCase()];
          if (!preset) throw new SyntaxError_(`Unknown size '${v.value}'. Use small, medium, large or W, H.`, v.loc);
          node.size = { ...preset };
        } else {
          const w = this.expectNumber("width");
          this.expectPunct(",", "Write size as width, height (e.g. size: 160, 120).");
          const h = this.expectNumber("height");
          node.size = { w, h };
        }
      } else if (k === "region") {
        node.region = this.parseRegion();
      } else if (k === "locked") {
        const v = this.expectIdent("true or false");
        const b = v.value.toLowerCase();
        if (b !== "true" && b !== "false") throw new SyntaxError_(`Expected true or false.`, v.loc);
        node.locked = b === "true";
      } else {
        throw new SyntaxError_(`Unknown node setting '${key.value}'.`, key.loc);
      }
      if (this.isPunct(";")) this.next();
    }
    this.expectPunct("}");
    return node;
  }
}
