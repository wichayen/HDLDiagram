// Recursive-descent parser: HDLDiagram source -> Diagram model (syntax only).
import { Token, tokenize } from "./lexer";
import { BLOCK_COLORS, BlockColor, GroupSpec, NoteSpec,
  ComponentDecl,
  Diagnostic,
  Diagram,
  DiagramStyle,
  Instance,
  LayoutDirection,
  LayoutMode,
  LayoutNodeSpec,
  PortSideSpec,
  PortAssoc,
  PortDecl,
  Region,
  RoutingMode,
  LayoutSpec,
  SIZE_PRESETS,
  SignalDecl,
  SourceLoc,
  STYLES,
  TypeRef,
  defaultLayout,
} from "./model";

class SyntaxError_ extends Error {
  constructor(message: string, public loc: SourceLoc) {
    super(message);
  }
}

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
  /** A whole number; with `fraction`, a decimal is accepted and rounded (layout coordinates). */
  private expectNumber(what: string, fraction = false): number {
    const t = this.peek();
    if (t.kind !== "number") throw new SyntaxError_(`Expected ${what} but found ${this.describe(t)}.`, t.loc);
    if (!fraction && t.value.includes(".")) throw new SyntaxError_(`Expected a whole number for ${what}, found ${t.value}.`, t.loc);
    this.next();
    return Math.round(parseFloat(t.value));
  }
  /** Skip tokens until after the next ';' (or a stop keyword), for error recovery. */
  private synchronize(stopKeywords: string[]) {
    while (this.peek().kind !== "eof") {
      if (stopKeywords.some((k) => this.isKw(k))) return;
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
  /** VHDL architecture style: diagram "T" is <declarations> begin <instances> end diagram; [layout is ... end layout;] */
  parseDiagram(): Diagram {
    const start = this.expectKw("diagram");
    const titleTok = this.peek();
    if (titleTok.kind !== "string" && titleTok.kind !== "ident") {
      throw new SyntaxError_(`Expected a diagram name, e.g. diagram "My System" is ... end diagram;`, titleTok.loc);
    }
    this.next();

    const d: Diagram = {
      title: titleTok.value,
      components: [],
      signals: [],
      instances: [],
      layout: defaultLayout(),
      loc: start.loc,
    };
    if (!this.isKw("is")) {
      throw new SyntaxError_(
        `Expected 'is' after the diagram name, e.g. diagram "${titleTok.value}" is ... begin ... end diagram;`,
        this.peek().loc,
      );
    }
    this.next();
    this.parseVhdlDiagram(d);
    const trailing = this.peek();
    if (trailing.kind !== "eof") {
      throw new SyntaxError_(`Unexpected ${this.describe(trailing)} after the end of the diagram.`, trailing.loc);
    }
    return d;
  }

  /** `is <declarations> begin <instances> end [diagram] [name] ; [layout ...]` */
  private parseVhdlDiagram(d: Diagram) {
    let layoutSeen = false;
    const takeLayout = () => {
      const t = this.peek();
      const l = this.parseVhdlLayout();
      if (layoutSeen) throw new SyntaxError_(`Only one layout block is allowed.`, t.loc);
      layoutSeen = true;
      d.layout = l;
    };

    const DECL = ["component", "signal", "layout", "begin"];
    while (!this.isKw("begin") && this.peek().kind !== "eof") {
      try {
        if (this.isKw("profile")) {
          throw new SyntaxError_(
            `'profile' was removed. Write the look as a style in the layout block: layout is style : rtl; end layout;`,
            this.peek().loc,
          );
        } else if (this.isKw("component")) d.components.push(this.parseComponent());
        else if (this.isKw("signal")) d.signals.push(...this.parseSignal());
        else if (this.isKw("layout")) takeLayout();
        else {
          const t = this.peek();
          throw new SyntaxError_(
            `Unexpected ${this.describe(t)}. Before 'begin', expected 'component', 'signal' or 'layout'.`,
            t.loc,
          );
        }
      } catch (e) {
        this.record(e);
        this.synchronize(DECL);
      }
    }
    this.expectKw("begin");
    while (!this.isKw("end") && this.peek().kind !== "eof") {
      try {
        d.instances.push(this.parseInstance());
      } catch (e) {
        this.record(e);
        this.synchronize(["end"]);
      }
    }
    this.parseEndOf("diagram");
    if (this.isKw("layout")) takeLayout();
  }

  /** `end [kind] [name] ;` — VHDL lets the closing keyword and name be repeated. */
  private parseEndOf(kind: string) {
    this.expectKw("end");
    if (this.isKw(kind)) this.next();
    const t = this.peek();
    if (t.kind === "ident" || t.kind === "string") this.next();
    this.expectPunct(";", `Close with 'end ${kind};'.`);
  }

  private parseComponent(): ComponentDecl {
    const start = this.expectKw("component");
    const name = this.expectIdent("component name");
    if (this.isKw("is")) this.next(); // optional, as in VHDL
    const ports: PortDecl[] = [];
    let symbolRef: ComponentDecl["symbolRef"];
    const parseSymbol = () => {
      if (symbolRef) throw new SyntaxError_(`'symbol' is given more than once.`, this.peek().loc);
      this.next();
      this.expectPunct(":", "Write symbol : <library name>; e.g. symbol : amplifier;");
      const t = this.expectIdent("library symbol name");
      symbolRef = { name: t.value, loc: t.loc };
      this.expectPunct(";", "End the line with ';': symbol : " + t.value + ";");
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
    // `end;`, `end component;` or `end component Name;`
    this.parseEndOf("component");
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
    // No type written (`x : in;` or the last port before ')') means any.
    const type: TypeRef = this.isPunct(";") || this.isPunct(")") ? { kind: "any" } : this.parseType();
    return names.map((n) => ({ name: n.value, dir, type, loc: n.loc }));
  }

  private parseType(): TypeRef {
    const t = this.expectIdent("type");
    const v = t.value.toLowerCase();
    if (v === "std_logic") return { kind: "std_logic" };
    if (v === "any") return { kind: "any" };
    if (v === "flow") {
      throw new SyntaxError_(
        `'flow' was removed. Use bus: its arrowheads follow the port directions (out -> in is a one-way arrow).`,
        t.loc,
      );
    }
    if (v === "bus") {
      if (this.isPunct("(")) throw new SyntaxError_(`Type 'bus' takes no width or range.`, this.peek().loc);
      return { kind: "bus" };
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
    throw new SyntaxError_(`Unknown type '${t.value}'. Use std_logic, std_logic_vector(...), bus or any.`, t.loc);
  }

  private parseSignal(): SignalDecl[] {
    this.expectKw("signal");
    const names = [this.expectIdent("signal name")];
    while (this.isPunct(",")) {
      this.next();
      names.push(this.expectIdent("signal name"));
    }
    // `signal x;` leaves the type to the connected ports.
    let type: TypeRef | undefined;
    if (!this.isPunct(";")) {
      this.expectPunct(":", "Write signal x : <type>; or signal x; to take the type from the ports.");
      type = this.parseType();
      // `signal x : any;` is the same as `signal x;`: the ports decide.
      if (type.kind === "any") type = undefined;
    }
    this.expectPunct(";");
    return names.map((n) => ({ name: n.value, type, loc: n.loc }));
  }

  private parseInstance(): Instance {
    const name = this.expectIdent("instance name");
    this.expectPunct(":");
    if (this.isKw("component")) this.next(); // VHDL: U1 : component X port map (...)
    if (this.isKw("entity")) {
      throw new SyntaxError_(
        "Direct entity instantiation is not used. Write U1 : FIR_Filter port map (...);",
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

  /** Diagram-wide layout setting (`style`, `mode`, `direction`, `routing`); the ':' is already consumed. */
  private parseLayoutSetting(layout: LayoutSpec, key: Token) {
    const k = key.value.toLowerCase();
    const v = this.expectIdent(`value for '${key.value}'`);
    const val = v.value.toLowerCase();
    if (k === "profile") {
      // Removed in 0.4: the looks are styles now.
      const to = val === "circuit" ? "style : schematic" : val === "fpga" ? "style : rtl" : "style : classic (the default)";
      throw new SyntaxError_(`'profile' was removed. Use ${to}; styles are ${STYLES.join(", ")}.`, key.loc);
    } else if (k === "style") {
      if (!STYLES.includes(val as DiagramStyle)) {
        throw new SyntaxError_(`Unknown style '${v.value}'. Use one of: ${STYLES.join(", ")}.`, v.loc);
      }
      layout.style = val as DiagramStyle;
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
        `Unknown layout setting '${key.value}'. Settings are style, mode, direction and routing; ` +
          `for an instance write ${key.value} ( ... );`,
        key.loc,
      );
    }
  }

  /**
   * VHDL-form layout block:
   *   layout [of <name>] is
   *       style : simple;
   *       MCU ( size => (200, 260), row => 1 );
   *   end [layout];
   */
  private parseVhdlLayout(): LayoutSpec {
    this.expectKw("layout");
    if (this.isKw("of")) {
      this.next();
      const t = this.peek();
      if (t.kind !== "string" && t.kind !== "ident") throw new SyntaxError_(`Expected the diagram name after 'of'.`, t.loc);
      this.next();
    }
    if (this.isPunct("{")) throw new SyntaxError_(`Write 'layout is ... end layout;'.`, this.peek().loc);
    this.expectKw("is");
    const layout = defaultLayout();
    while (!this.isKw("end") && this.peek().kind !== "eof") {
      try {
        const key = this.expectIdent("layout setting or instance name");
        if (this.isKw("group", key) && this.peek().kind === "ident" && this.isKw("is", this.peek(1))) {
          layout.groups.push(this.parseGroup());
        } else if (this.isKw("note", key) && this.peek().kind === "ident" && this.isKw("is", this.peek(1))) {
          layout.notes.push(this.parseNote());
        } else if (this.isPunct(".")) {
          this.next();
          layout.ports.push(this.parsePortSide(key));
        } else if (this.isPunct("(")) {
          const spec = this.parseNodeAssocs(key);
          // Several lines for one instance (position on one, label on another) add up;
          // a later value replaces an earlier one.
          const prev = layout.nodes.find((n) => n.instance === spec.instance);
          if (prev) {
            if (spec.position !== "auto") prev.position = spec.position;
            if (spec.locked) prev.locked = true;
            if (spec.label !== undefined) prev.label = spec.label;
            if (spec.comment !== undefined) prev.comment = spec.comment;
            if (spec.color !== undefined) prev.color = spec.color;
            if (spec.column !== undefined) prev.column = spec.column;
            if (spec.row !== undefined) prev.row = spec.row;
            if (spec.region !== undefined) prev.region = spec.region;
            if (spec.size !== undefined) prev.size = spec.size;
            if (spec.ports !== undefined) prev.ports = spec.ports;
          } else layout.nodes.push(spec);
        } else if (this.isPunct(":")) {
          this.next();
          this.parseLayoutSetting(layout, key);
        } else {
          throw new SyntaxError_(
            `Expected ':' or '(' after '${key.value}'. Write 'style : simple;' or '${key.value} ( row => 1 );'.`,
            this.peek().loc,
          );
        }
        this.expectPunct(";");
      } catch (e) {
        this.record(e);
        this.synchronize(["end"]);
      }
    }
    this.parseEndOf("layout");
    return layout;
  }

  /** `group NAME is A, B, C`, after 'group'. */
  private parseGroup(): GroupSpec {
    const name = this.expectIdent("group name");
    this.expectKw("is");
    const members = [this.expectIdent("instance name").value];
    while (this.isPunct(",")) {
      this.next();
      members.push(this.expectIdent("instance name").value);
    }
    return { name: name.value, members, loc: name.loc };
  }

  /** `note NAME is "text"`, after 'note'. */
  private parseNote(): NoteSpec {
    const name = this.expectIdent("note name");
    this.expectKw("is");
    const s = this.peek();
    if (s.kind !== "string") throw new SyntaxError_(`Expected the note's text in quotes, e.g. note ${name.value} is "Clock domain: 50 MHz";`, s.loc);
    this.next();
    return { name: name.value, text: s.value.replace(/\\n/g, "\n"), loc: name.loc };
  }

  /** `INST.PORT ( side => top )`, after the dot. */
  private parsePortSide(inst: Token): PortSideSpec {
    const port = this.expectIdent("port name");
    this.expectPunct("(", `Write ${inst.value}.${port.value} ( side => top );`);
    const key = this.expectIdent("port setting (side)");
    if (key.value.toLowerCase() !== "side") {
      throw new SyntaxError_(`Unknown port setting '${key.value}'. Use side => top, bottom, left or right.`, key.loc);
    }
    this.expectPunct("=>", "Write side => top, as in a port map.");
    const v = this.expectIdent("side (top, bottom, left or right)");
    const side = v.value.toLowerCase();
    if (side !== "top" && side !== "bottom" && side !== "left" && side !== "right") {
      throw new SyntaxError_(`Unknown side '${v.value}'. Use top, bottom, left or right.`, v.loc);
    }
    this.expectPunct(")");
    return { instance: inst.value, port: port.value, side, loc: inst.loc };
  }

  /** `NAME ( key => value, ... )` */
  private parseNodeAssocs(inst: Token): LayoutNodeSpec {
    this.expectPunct("(");
    const node: LayoutNodeSpec = { instance: inst.value, position: "auto", locked: false, loc: inst.loc };
    if (!this.isPunct(")")) {
      do {
        if (this.isPunct(",")) this.next();
        const key = this.expectIdent("instance setting (row, column, region, size, label, comment, color, position, locked, ports)");
        this.expectPunct("=>", `Write ${key.value} => <value>, as in a port map.`);
        this.parseNodeSetting(node, key);
      } while (this.isPunct(","));
    }
    this.expectPunct(")", "Separate settings with ','.");
    return node;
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

  /**
   * Value of one instance setting, after its '=>'.
   * Pairs are written `(x, y)`.
   */
  private parseNodeSetting(node: LayoutNodeSpec, key: Token) {
    const k = key.value.toLowerCase();
    const pair = (what: string, example: string): [number, number] => {
      this.expectPunct("(", `Write ${k} => ${example}.`);
      const a = this.expectNumber(`${what} (first value)`, true);
      this.expectPunct(",", `Write ${k} => ${example}.`);
      const b = this.expectNumber(`${what} (second value)`, true);
      this.expectPunct(")");
      return [a, b];
    };
    if (k === "position") {
      if (this.isKw("auto")) {
        this.next();
        node.position = "auto";
      } else {
        const [x, y] = pair("coordinate", "(100, 150)");
        node.position = { x, y };
      }
    } else if (k === "label") {
      const s = this.peek();
      if (s.kind !== "string") throw new SyntaxError_(`Expected a quoted label, e.g. label => "Motor Drive".`, s.loc);
      this.next();
      // '\n' in the text starts a new line.
      node.label = s.value.replace(/\\n/g, "\n");
    } else if (k === "comment") {
      const s = this.peek();
      if (s.kind !== "string") throw new SyntaxError_(`Expected a quoted comment, e.g. comment => "SPI slave".`, s.loc);
      this.next();
      node.comment = s.value.replace(/\\n/g, "\n");
    } else if (k === "color" || k === "colour") {
      const t = this.peek();
      const v = t.kind === "ident" || t.kind === "string" ? String(t.value).toLowerCase() : "";
      const c = v === "grey" ? "gray" : v;
      if (!(BLOCK_COLORS as readonly string[]).includes(c)) {
        throw new SyntaxError_(`Unknown color '${v || t.value}'. Use ${BLOCK_COLORS.join(", ")}.`, t.loc);
      }
      this.next();
      node.color = c as BlockColor;
    } else if (k === "column" || k === "row") {
      const t = this.peek();
      const n = this.expectNumber(`${k} number`);
      if (n < 1) throw new SyntaxError_(`'${k}' starts at 1.`, t.loc);
      node[k] = n;
    } else if (k === "size") {
      if (this.peek().kind === "ident") {
        const v = this.next();
        const preset = SIZE_PRESETS[v.value.toLowerCase()];
        if (!preset) throw new SyntaxError_(`Unknown size '${v.value}'. Use small, medium, large or (W, H).`, v.loc);
        node.size = { ...preset };
      } else {
        const [w, h] = pair("size", "(160, 120)");
        node.size = { w, h };
      }
    } else if (k === "region") {
      node.region = this.parseRegion();
    } else if (k === "locked") {
      const v = this.expectIdent("true or false");
      const b = v.value.toLowerCase();
      if (b !== "true" && b !== "false") throw new SyntaxError_(`Expected true or false.`, v.loc);
      node.locked = b === "true";
    } else if (k === "ports") {
      const v = this.expectIdent("auto or declared");
      const o = v.value.toLowerCase();
      if (o !== "auto" && o !== "declared") throw new SyntaxError_(`Unknown port order '${v.value}'. Use declared (the component's order) or auto.`, v.loc);
      node.ports = o;
    } else {
      throw new SyntaxError_(
        `Unknown instance setting '${key.value}'. Use row, column, region, size, label, comment, color, position, locked or ports.`,
        key.loc,
      );
    }
  }
}
