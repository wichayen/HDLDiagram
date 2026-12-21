// Core tests: parser, validator, library resolution, layout/render. Run with `npm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listBuiltins, parse, renderHdlDiagram, validate } from "../src/core";
import { crowdedNets } from "../src/core/labels";
import { LayoutResult, Point, findJunctions, layoutDiagram, routeOrthogonal } from "../src/core/layout";

/** Render, with the embedded <style> removed so class-name checks see only the drawing. */
const render = async (src: string) => {
  const r = await renderHdlDiagram(src);
  return { ...r, svg: r.svg?.replace(/<style>[\s\S]*?<\/style>/, "") };
};

/** Fan-in/fan-out diagram used by the placement tests: A, B -> C -> X, Y. */
const placed = (layout: string) => `diagram "P" is
  component S is port ( o : out bus ); end component;
  component M is port ( a, b : in bus; x, y : out bus ); end component;
  component D is port ( i : in bus ); end component;
  signal f1, f2, f3, f4;
begin
  A : S port map ( o => f1 );
  B : S port map ( o => f2 );
  C : M port map ( a => f1, b => f2, x => f3, y => f4 );
  X : D port map ( i => f3 );
  Y : D port map ( i => f4 );
end diagram;
layout is
  style : simple;
  ${layout}
end layout;`;

async function positions(src: string) {
  const p = parse(src);
  assert.ok(p.diagram, JSON.stringify(p.diagnostics));
  const g = await layoutDiagram(validate(p.diagram!).resolved);
  const out = new Map<string, { x: number; y: number; w: number; h: number }>();
  for (const n of g.nodes) {
    if (n.kind === "instance") out.set(n.id, { x: n.x, y: n.y, w: n.shape.width, h: n.shape.height });
  }
  return out;
}

const FM = `
diagram "FPGA FM Receiver" is
    component ADC_Interface is
        port (
            adc_clk  : in  std_logic;
            adc_data : out std_logic_vector(11 downto 0)
        );
    end component;

    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end component;

    signal adc_clk  : std_logic;
    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);
begin
    U_ADC : ADC_Interface
        port map ( adc_clk => adc_clk, adc_data => adc_data );
    U_FIR : FIR_Filter
        port map ( clk => sys_clk, data_in => adc_data, data_out => fir_data );
end diagram;

layout is
    style : rtl;
end layout;`;

const errorsOf = (src: string) => {
  const p = parse(src);
  const all = [...p.diagnostics, ...(p.diagram ? validate(p.diagram).diagnostics : [])];
  return { errors: all.filter((d) => d.severity === "error"), warnings: all.filter((d) => d.severity === "warning") };
};

const wrap = (body: string, decls = "") => `diagram "T" is\n${decls}\nbegin\n${body}\nend diagram;`;

describe("parser", () => {
  it("parses the spec example into the model", () => {
    const { diagram, diagnostics } = parse(FM);
    assert.equal(diagnostics.length, 0);
    assert.ok(diagram);
    assert.equal(diagram.title, "FPGA FM Receiver");
    assert.equal(diagram.layout.style, "rtl");
    assert.deepEqual(diagram.components.map((c) => c.name), ["ADC_Interface", "FIR_Filter"]);
    assert.equal(diagram.signals.length, 4);
    assert.deepEqual(diagram.signals[2].type, {
      kind: "std_logic_vector",
      range: { left: 11, right: 0, dir: "downto" },
    });
    assert.equal(diagram.instances[1].assocs.length, 3);
  });

  it("accepts bus type, multi-name signals, `to` ranges and both comment styles", () => {
    const { diagram, diagnostics } = parse(`
      diagram "X" is
        // slash comment
        -- vhdl comment
        signal a, b : std_logic;
        signal v : std_logic_vector(0 to 7);
        signal s : bus;
      begin
      end diagram;`);
    assert.equal(diagnostics.length, 0);
    assert.deepEqual(diagram!.signals.map((s) => s.name), ["a", "b", "v", "s"]);
    assert.equal(diagram!.signals[3].type!.kind, "bus");
  });

  it("lexes hyphenated built-in names and layout directions", () => {
    const { diagram, diagnostics } = parse(`
      diagram "X" is
        signal c : std_logic;
      begin
        U1 : axi-dma port map ( clk => c );
      end diagram;
      layout is
        direction : top-to-bottom;
        U1 ( position => (10, -20), locked => true );
      end layout;`);
    assert.equal(diagnostics.length, 0);
    assert.equal(diagram!.instances[0].component, "axi-dma");
    assert.equal(diagram!.layout.direction, "top-to-bottom");
    assert.deepEqual(diagram!.layout.nodes[0].position, { x: 10, y: -20 });
    assert.equal(diagram!.layout.nodes[0].locked, true);
  });

  it("accepts the VHDL forms of end, is and component instantiation", () => {
    const { diagram, diagnostics } = parse(`
      diagram Plain is
        component A port ( a : in std_logic ); end component A;
        component B is end;
        signal s : std_logic;
      begin
        U1 : component A port map ( a => s );
      end diagram Plain;`);
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    assert.equal(diagram!.title, "Plain");
    assert.deepEqual(diagram!.components.map((c) => c.name), ["A", "B"]);
    assert.equal(diagram!.instances[0].component, "A");
  });

  it("reads style (default classic) and points old 'profile' code to the matching style", () => {
    assert.equal(parse(`diagram "X" is begin end diagram;`).diagram!.layout.style, "classic");
    for (const st of ["simple", "schematic", "rtl"]) {
      assert.equal(parse(`diagram "X" is begin end diagram; layout is style : ${st}; end layout;`).diagram!.layout.style, st);
    }
    const msg = (src: string) => parse(src).diagnostics.map((d) => d.message).join("\n");
    assert.match(msg(`diagram "X" is profile : fpga; begin end diagram;`), /'profile' was removed/);
    assert.match(msg(`diagram "X" is begin end diagram; layout is profile : circuit; end layout;`), /Use style : schematic/);
    assert.match(msg(`diagram "X" is begin end diagram; layout is profile : fpga; end layout;`), /Use style : rtl/);
    assert.match(msg(`diagram "X" is begin end diagram; layout is style : asic; end layout;`), /Unknown style 'asic'.*classic, simple, schematic, rtl/);
  });

  it("accepts the layout block before begin or after end diagram, but only once", () => {
    const body = `component A is port ( a : in std_logic ); end component; signal s : std_logic;`;
    const lay = `layout of "X" is style : simple; U1 ( row => 2, label => "Hi" ); end layout;`;
    for (const src of [
      `diagram "X" is ${body} ${lay} begin U1 : A port map ( a => s ); end diagram;`,
      `diagram "X" is ${body} begin U1 : A port map ( a => s ); end diagram; ${lay}`,
    ]) {
      const { diagram, diagnostics } = parse(src);
      assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
      assert.equal(diagram!.layout.style, "simple");
      assert.deepEqual([diagram!.layout.nodes[0].row, diagram!.layout.nodes[0].label], [2, "Hi"]);
    }
    const twice = parse(`diagram "X" is ${lay} begin end diagram; ${lay}`);
    assert.ok(twice.diagnostics.some((d) => /Only one layout block/.test(d.message)));
  });

  it("gives targeted hints for common layout mistakes", () => {
    assert.match(parse(`diagram "X" { begin end; }`).diagnostics[0].message, /Expected 'is'/);
    const lay = parse(`diagram "X" is begin end diagram; layout is MCU row: 1; end layout;`);
    assert.ok(lay.diagnostics.some((d) => /Expected ':' or '\(' after 'MCU'/.test(d.message)), JSON.stringify(lay.diagnostics));
    const pair = parse(`diagram "X" is begin end diagram; layout is MCU ( size => 200, 260 ); end layout;`);
    assert.ok(pair.diagnostics.some((d) => /size => \(160, 120\)/.test(d.message)), JSON.stringify(pair.diagnostics));
  });

  it("reports line and column for syntax errors", () => {
    const { diagnostics } = parse(`diagram "X" is\n  signal a std_logic;\nbegin\nend diagram;`);
    assert.equal(diagnostics[0].loc.line, 2);
    assert.equal(diagnostics[0].loc.col, 12);
    assert.equal(diagnostics[0].phase, "syntax");
  });

  it("rejects a width on bus", () => {
    const { diagnostics } = parse(`diagram "X" is signal s : bus(7 downto 0); begin end diagram;`);
    assert.match(diagnostics[0].message, /bus' takes no width/);
  });
});

describe("validator", () => {
  it("accepts the spec example with only an unused-signal-free result", () => {
    const { errors } = errorsOf(FM);
    assert.equal(errors.length, 0);
  });

  it("reports unknown component, port and signal", () => {
    const { errors } = errorsOf(
      wrap(`U1 : Nope port map ( a => s );`, `signal s : std_logic;`) +
        "\n" ,
    );
    assert.match(errors[0].message, /Unknown component 'Nope'/);

    const r2 = errorsOf(
      wrap(`U1 : A port map ( zz => s, a => missing );`, `component A is port ( a : in std_logic ); end component; signal s : std_logic;`),
    );
    const msgs = r2.errors.map((e) => e.message).join("\n");
    assert.match(msgs, /has no port 'zz'/);
    assert.match(msgs, /Signal 'missing' is not declared/);
  });

  it("detects vector width and type mismatches", () => {
    const decls = `
      component A is port ( v : in std_logic_vector(11 downto 0); b : inout bus ); end component;
      signal w : std_logic_vector(15 downto 0);
      signal s : std_logic;`;
    const { errors } = errorsOf(wrap(`U1 : A port map ( v => w, b => s );`, decls));
    assert.equal(errors.length, 2);
    assert.match(errors[0].message, /12 vs 16 bits/);
    assert.match(errors[1].message, /port is bus but signal 's' is std_logic/);
  });

  it("rejects bus <-> std_logic_vector connections (spec §4.8 proposed rule)", () => {
    const { errors } = errorsOf(
      wrap(`U1 : A port map ( b => v );`, `component A is port ( b : inout bus ); end component; signal v : std_logic_vector(7 downto 0);`),
    );
    assert.equal(errors.length, 1);
  });

  it("warns on multiple drivers, but not for bus", () => {
    const decls = `
      component D is port ( o : out std_logic; ob : out bus ); end component;
      signal s : std_logic; signal b : bus;`;
    const { errors, warnings } = errorsOf(
      wrap(`U1 : D port map ( o => s, ob => b ); U2 : D port map ( o => s, ob => b );`, decls),
    );
    assert.equal(errors.length, 0);
    const drv = warnings.filter((w) => /multiple drivers/.test(w.message));
    assert.equal(drv.length, 1);
    assert.match(drv[0].message, /'s'/);
  });

  it("warns on unconnected inputs and duplicate mappings are errors", () => {
    const decls = `component A is port ( a, b : in std_logic ); end component; signal s : std_logic;`;
    const { errors, warnings } = errorsOf(wrap(`U1 : A port map ( a => s, a => s );`, decls));
    assert.match(errors[0].message, /mapped more than once/);
    assert.ok(warnings.some((w) => /U1\.b is not connected/.test(w.message)));
  });

  it("resolves built-in components without a declaration", () => {
    const { errors } = errorsOf(
      wrap(`U1 : gate-and port map ( a => x, b => y, z => q );`, `signal x, y, q : std_logic;`),
    );
    assert.match(errors[0].message, /no port 'z'.*a, b, y/);
  });

  it("lets a local declaration override a built-in, with a warning", () => {
    const { errors, warnings } = errorsOf(
      wrap(`U1 : cpu port map ( foo => s );`, `component cpu is port ( foo : in std_logic ); end component; signal s : std_logic;`),
    );
    assert.equal(errors.length, 0);
    assert.ok(warnings.some((w) => /overrides the built-in/.test(w.message)));
  });

  it("accepts any vector width on unconstrained library ports", () => {
    const { errors } = errorsOf(
      wrap(`U1 : adc port map ( ain => a, clk => c, dout => d );`, `signal a, c : std_logic; signal d : std_logic_vector(13 downto 0);`),
    );
    assert.equal(errors.length, 0);
  });
});

describe("layout and rendering", () => {
  it("renders the spec example to SVG with typed wires", async () => {
    const r = await render(FM);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.match(r.svg!, /^<svg /);
    assert.match(r.svg!, /hdl-wire-vector/);
    assert.match(r.svg!, /adc_data \[11:0\]/);
    assert.match(r.svg!, /data-instance="U_FIR"/);
  });

  it("draws bus as a hollow arrow with heads at inout ends", async () => {
    const r = await render(
      wrap(
        `U1 : A port map ( b => s ); U2 : B port map ( b => s );`,
        `component A is port ( b : inout bus ); end component; component B is port ( b : inout bus ); end component; signal s : bus;`,
      ),
    );
    assert.ok(r.svg);
    assert.match(r.svg!, /hdl-bus-outer/);
    assert.match(r.svg!, /hdl-bus-inner/);
    assert.equal((r.svg!.match(/hdl-bus-arrow/g) ?? []).length, 2);
  });

  it("produces only orthogonal wire segments", async () => {
    const r = await render(FM);
    for (const m of r.svg!.matchAll(/<polyline class="hdl-wire[^"]*" points="([^"]+)"/g)) {
      const pts = m[1].split(" ").map((s) => s.split(",").map(Number));
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[i + 1];
        assert.ok(Math.abs(x1 - x2) < 0.6 || Math.abs(y1 - y2) < 0.6, `diagonal segment in ${m[1]}`);
      }
    }
  });

  it("returns diagnostics instead of throwing for invalid input", async () => {
    const r = await render(`diagram "X" { this is not valid`);
    assert.equal(r.svg, undefined);
    assert.ok(r.diagnostics.length > 0);
  });

  it("escapes text in the SVG output", async () => {
    const r = await render(`diagram "<script>" is begin end diagram;`);
    assert.ok(r.svg);
    assert.ok(!r.svg!.includes("<script>"));
  });

  it("gives std_logic and vector wires arrowheads by port direction in classic style", async () => {
    const decls = `
      component A is port ( o : out std_logic; v : out std_logic_vector(3 downto 0); t : inout std_logic ); end component;
      component B is port ( i : in std_logic; v : in std_logic_vector(3 downto 0); t : inout std_logic ); end component;
      signal s, d, x;`;
    const r = await render(wrap(`U1 : A port map ( o => s, v => d, t => x ); U2 : B port map ( i => s, v => d, t => x );`, decls));
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    // s: 1 (out -> in), d: 1 (out -> in), x: 2 (inout <-> inout)
    assert.equal((r.svg!.match(/hdl-wire-arrow/g) ?? []).length, 4);
  });

  it("draws an out -> in bus as a one-way arrow (head at the receiver only)", async () => {
    const r = await render(
      wrap(
        `U1 : A port map ( o => f ); U2 : B port map ( i => f );`,
        `component A is port ( o : out bus ); end component; component B is port ( i : in bus ); end component; signal f;`,
      ),
    );
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.equal((r.svg!.match(/hdl-bus-arrow/g) ?? []).length, 1);
  });

  it("rejects bus <-> std_logic connections with a hint to drop the type", () => {
    const { errors } = errorsOf(
      wrap(`U1 : A port map ( o => b );`, `component A is port ( o : out bus ); end component; signal b : std_logic;`),
    );
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /leave the type out \(signal b;\)/);
  });

  it("reports flow as removed and points to bus", () => {
    for (const src of [
      `diagram "X" is signal f : flow; begin end diagram;`,
      `diagram "X" is component A is port ( o : out flow ); end component; begin end diagram;`,
    ]) {
      assert.match(parse(src).diagnostics[0].message, /'flow' was removed\. Use bus/);
    }
  });

  it("infers an untyped signal's type from its ports", async () => {
    const decls = `
      component A is port ( o : out bus; v : out std_logic_vector(7 downto 0) ); end component;
      component B is port ( i : in bus; w : in std_logic_vector(7 downto 0) ); end component;
      component C is port ( i : in std_logic ); end component;
      signal f, d;`;
    const body = `U1 : A port map ( o => f, v => d ); U2 : B port map ( i => f, w => d );`;
    const ok = errorsOf(wrap(body, decls));
    assert.equal(ok.errors.length, 0, JSON.stringify(ok.errors));
    const r = await render(wrap(body, decls));
    assert.equal((r.svg!.match(/hdl-bus-arrow/g) ?? []).length, 1);
    assert.match(r.svg!, /hdl-wire-vector/);
    // Ports that disagree: the first port decides, the other one is reported.
    const bad = errorsOf(wrap(`U1 : A port map ( o => f ); U3 : C port map ( i => f );`, decls));
    assert.ok(bad.errors.some((e) => /U3\.i: .*type taken from U1\.o.* is bus/.test(e.message)), JSON.stringify(bad.errors));
  });

  it("simple style renders label-only boxes with straight arrows and custom labels", async () => {
    const src = `diagram "S" is
      component A is port ( o : out bus ); end component;
      component B is port ( i1 : in bus; i2 : in bus ); end component;
      component C is port ( o : out bus ); end component;
      signal f1, f2;
    begin
      SENSOR_ONE : A port map ( o => f1 );
      SENSOR_TWO : C port map ( o => f2 );
      CTRL : B port map ( i1 => f1, i2 => f2 );
    end diagram;
    layout is
      style : simple;
      CTRL ( label => "Arduino Uno" );
    end layout;`;
    const r = await render(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.match(r.svg!, /hdl-style-simple/);
    assert.match(r.svg!, />SENSOR ONE</);
    assert.match(r.svg!, />Arduino Uno</);
    for (const name of ["o", "i1", "i2"]) assert.match(r.svg!, new RegExp(`data-port="${name}"[^>]*>${name}</text>`), `port name ${name}`);
    assert.ok(!r.svg!.includes("hdl-net-label"), "simple style hides wire labels");
    // An unconnected port still shows, greyed (the editor adds ports before wiring them).
    const u = await render(src.replace("CTRL : B port map ( i1 => f1, i2 => f2 );", "CTRL : B port map ( i1 => f1 ); SENSOR_TWO_B : C port map ( o => f2 );").replace("signal f1, f2;", "signal f1, f2, f3;"));
    assert.match(u.svg!, /class="hdl-port-label hdl-port-unused" data-port="i2"/);
    // Both arrows should run straight into CTRL.
    for (const m of r.svg!.matchAll(/<polyline class="hdl-bus-outer" points="([^"]+)"/g)) {
      assert.equal(m[1].split(" ").length, 2, `bent arrow: ${m[1]}`);
    }
  });

  it("any ports (or no type) connect to every signal type and leave it to the other ports", async () => {
    const src = `diagram "A" is
      component Src is port ( o : out bus; v : out std_logic_vector(7 downto 0) ); end component;
      component Hub is port ( a : in any; b : inout; c : in ); end component;
      signal s1, s2, s3; signal s4 : any;
    begin
      U1 : Src port map ( o => s1, v => s2 );
      U2 : Hub port map ( a => s1, b => s2, c => s3 );
      U3 : Hub port map ( a => s4 );
    end diagram;`;
    const { diagram, diagnostics } = parse(src);
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    assert.deepEqual(diagram!.components[1].ports.map((p) => p.type.kind), ["any", "any", "any"]);
    assert.equal(diagram!.signals[3].type, undefined); // signal x : any; = signal x;
    const v = validate(diagram!);
    assert.deepEqual(v.diagnostics.filter((d) => d.severity === "error"), []);
    const kinds = Object.fromEntries(v.resolved.nets.map((n) => [n.signal.name, n.signal.type.kind]));
    assert.deepEqual(kinds, { s1: "bus", s2: "std_logic_vector", s3: "std_logic", s4: "std_logic" });
    const r = await render(src);
    assert.match(r.svg!, /hdl-bus-outer/);
    assert.match(r.svg!, /hdl-wire-vector/);
  });

  it("puts ports on the side set in the layout block", async () => {
    const src = `diagram "S" is
      component C is port ( clk, rst : in std_logic; d : in bus; q : out bus; irq : out std_logic ); end component;
      component D is port ( o : out std_logic ); end component;
      signal clk, rst, irq, x, y;
    begin
      U1 : C port map ( clk => clk, rst => rst, d => x, q => y, irq => irq );
      U2 : D port map ( o => clk );
    end diagram;
    layout is
      U1.clk ( side => top );
      U1.irq ( side => bottom );
      U1.rst ( side => right );
      U1.rst ( side => top );
      U1.nope ( side => top );
      U9.clk ( side => top );
    end layout;`;
    const { diagram, diagnostics } = parse(src);
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    assert.equal(diagram!.layout.ports.length, 6);
    const v = validate(diagram!);
    const msgs = v.diagnostics.map((d) => d.message).join("\n");
    assert.match(msgs, /no port 'nope'/);
    assert.match(msgs, /unknown instance 'U9'/);
    assert.match(msgs, /'U1.rst' is set more than once/);
    const lay = await layoutDiagram(v.resolved);
    const u1 = lay.nodes.find((n: any) => n.id === "U1") as any;
    const side = (p: string) => u1.ports.find((x: any) => x.port.name === p).side;
    assert.deepEqual([side("clk"), side("rst"), side("irq"), side("d"), side("q")], ["NORTH", "NORTH", "SOUTH", "WEST", "EAST"]);
    assert.throws(() => { const r = parse(src.replace("side => top );\n      U1.irq", "side => up );\n      U1.irq")); if (r.diagnostics.length) throw new Error(r.diagnostics[0].message); }, /Unknown side 'up'/);
  });

  it("routes a fan-out net along one trunk, whatever order its blocks are declared in", async () => {
    // Hand-placed blocks: the override router draws the wires. One port feeds four blocks stacked
    // below each other; every wire runs down the same trunk, so none crosses another.
    const src = (order: string[]) => `diagram "F" is
      component M is port ( m : out bus ); end component;
      component S is port ( s : in bus ); end component;
      signal b : bus;
    begin
      U_M : M port map ( m => b );
    ${order.map((n) => `  ${n} : S port map ( s => b );`).join("\n")}
    end diagram;
    layout is mode : hybrid; U_M ( position => (0, 0) ); S1 ( position => (450, 0) ); S2 ( position => (460, 120) ); S3 ( position => (450, 240) ); S4 ( position => (455, 360) ); end layout;`;
    const trunks = new Set<number>();
    for (const order of [["S1", "S2", "S3", "S4"], ["S4", "S1", "S2", "S3"], ["S3", "S1", "S4", "S2"]]) {
      const g = await layoutOf(src(order));
      const net = g.nets.find((n) => n.signal.name === "b")!;
      for (const w of net.wires) {
        const v = w.findIndex((p, i) => i > 0 && Math.abs(p.x - w[i - 1].x) < 0.5 && Math.abs(p.y - w[i - 1].y) > 1);
        if (v > 0) trunks.add(Math.round(w[v].x));
        // The trunk sits mid-gap: each branch is long enough for its arrowhead (17).
        if (v > 0) assert.ok(w[w.length - 1].x - w[v].x >= 40, `branch ${w[w.length - 1].x - w[v].x} long`);
      }
    }
    assert.equal(trunks.size, 1, `one trunk for every wire and order, got ${[...trunks].join(", ")}`);
  });

  it("gives bus ports and parallel bus wires room for their arrows", async () => {
    // Neighbouring bus ports: arrowheads (28 wide) must not overlap, nor parallel bus wires touch.
    const src = (place: string) => `diagram "B" is
      component P is port ( p0, p1, s0, u0 : inout bus; sync : out std_logic ); end component;
      component Q is port ( a, b : inout bus ); end component;
      component M is port ( d : inout bus ); end component;
      signal w0, w1, w4, w5 : bus;
      signal sync : std_logic;
    begin
      U_P : P port map ( p0 => w0, p1 => w1, s0 => w4, u0 => w5, sync => sync );
      U_A : Q port map ( a => w0, b => w1 );
      U_M : M port map ( d => w4 );
      U_N : M port map ( d => w5 );
    end diagram;
    layout is ${place} end layout;`;
    const hand = "mode : hybrid; U_P ( position => (0, 100) ); U_A ( position => (420, 0) ); U_M ( position => (420, 320) ); U_N ( position => (420, 420) );";
    for (const place of ["", hand]) {
      const g = await layoutOf(src(place));
      const u = g.nodes.find((n) => n.id === "U_P");
      assert.ok(u?.kind === "instance");
      const y = (name: string) => u.shape.ports.find((p) => p.port.name === name)!.y;
      assert.ok(y("p1") - y("p0") >= 34 && y("u0") - y("s0") >= 34, "bus ports 34 apart");
      assert.ok(y("sync") - y("u0") < 34, "a std_logic port keeps its short pitch");
      // Parallel runs of different bus wires, overlapping along their length: at least 26 apart.
      type S = { net: string; v: boolean; c: number; lo: number; hi: number };
      const segs: S[] = [];
      for (const n of g.nets) {
        if (n.signal.type.kind !== "bus") continue;
        for (const w of n.wires) {
          for (let i = 0; i < w.length - 1; i++) {
            const [a, b] = [w[i], w[i + 1]];
            if (Math.abs(a.x - b.x) < 0.5) segs.push({ net: n.signal.name, v: true, c: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) });
            else if (Math.abs(a.y - b.y) < 0.5) segs.push({ net: n.signal.name, v: false, c: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) });
          }
        }
      }
      for (const p of segs) {
        for (const q of segs) {
          if (p.net >= q.net || p.v !== q.v || Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo) < 4) continue;
          assert.ok(Math.abs(p.c - q.c) >= 26, `${p.net}/${q.net} ${Math.abs(p.c - q.c)} apart (${place ? "hand-placed" : "auto"})`);
        }
      }
    }
  });

  it("keeps the declared port order with ports => declared", async () => {
    // o1..o3 cross over to c..a of K, whose own order is fixed: auto reorders U's ports to
    // follow the wires, declared keeps o1, o2, o3 from the top.
    const src = (extra: string) => `diagram "T" is
      component P is port ( o1, o2, o3 : out std_logic ); end component;
      component Q is port ( a, b, c : in std_logic ); end component;
      signal s1, s2, s3 : std_logic;
    begin
      U : P port map ( o1 => s1, o2 => s2, o3 => s3 );
      K : Q port map ( a => s3, b => s2, c => s1 );
    end diagram;
    layout is K ( ports => declared ); ${extra} end layout;`;
    const order = async (extra: string, inst = "U") => {
      const g = await layoutDiagram(validate(parse(src(extra)).diagram!).resolved);
      const n = g.nodes.find((x) => x.id === inst);
      assert.ok(n?.kind === "instance");
      return [...n.shape.ports].sort((a, b) => a.y - b.y).map((p) => p.port.name);
    };
    assert.deepEqual(await order("", "K"), ["a", "b", "c"]);
    assert.deepEqual(await order(""), ["o3", "o2", "o1"]);
    assert.deepEqual(await order("U ( ports => declared );"), ["o1", "o2", "o3"]);
    assert.deepEqual(await order("U ( ports => auto );"), ["o3", "o2", "o1"]);
    const bad = parse(src("U ( ports => sorted );"));
    assert.match(bad.diagnostics[0]?.message ?? "", /Unknown port order 'sorted'/);
  });

  it("keeps a terminal's direction when its port is moved to another side", async () => {
    const src = `diagram "T" is
      component C is port ( a, b, c : in std_logic; x, y : out std_logic ); end component;
      signal a, b, c, x, y : std_logic;
    begin
      U : C port map ( a => a, b => b, c => c, x => x, y => y );
    end diagram;
    layout is U.a ( side => right ); U.b ( side => top ); U.x ( side => left ); U.y ( side => bottom ); end layout;`;
    const r = await render(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    const flow = (s: string) => new RegExp(`hdl-terminal-(in|out)" data-signal="${s}"`).exec(r.svg!)?.[1];
    assert.deepEqual(["a", "b", "c", "x", "y"].map(flow), ["in", "in", "in", "out", "out"]);
    // One arrowhead per wire: at the receiving port for inputs, at the terminal for outputs.
    for (const s of ["a", "b", "c", "x", "y"]) {
      const g: string = new RegExp(`<g class="hdl-net[^"]*" data-signal="${s}">[\\s\\S]*?</g>`).exec(r.svg!)![0];
      assert.equal((g.match(/hdl-wire-arrow/g) ?? []).length, 1, s);
    }
  });

  it("turns a hand-placed terminal toward the ports it connects to", async () => {
    const src = `diagram "T" is
      component C is port ( a : in std_logic; q : out std_logic ); end component;
      signal a, q : std_logic;
    begin
      U : C port map ( a => a, q => q );
    end diagram;
    layout is
      U ( position => (100, 100) );
      a ( position => (400, 300) );
      q ( position => (-100, 300) );
    end layout;`;
    const { diagram, diagnostics } = parse(src);
    assert.equal(diagnostics.length, 0);
    const lay = await layoutDiagram(validate(diagram!).resolved);
    const side = (s: string) => (lay.nodes.find((n: any) => n.kind === "terminal" && n.signal.name === s) as any).side;
    // a sits right of the block: its wire leaves from its left side; q, left of it, from its right.
    assert.equal(side("a"), "WEST");
    assert.equal(side("q"), "EAST");
  });

  it("fits the drawing to blocks placed by position (no empty band)", async () => {
    const src = `diagram "T" is
      component A is port ( o : out std_logic ); end component;
      component B is port ( i : in std_logic ); end component;
      signal s : std_logic;
    begin
      U1 : A port map ( o => s );
      U2 : B port map ( i => s );
    end diagram;
    layout is U1 ( position => (400, 600) ); U2 ( position => (800, 600) ); end layout;`;
    const { diagram } = parse(src);
    const lay = await layoutDiagram(validate(diagram!).resolved);
    const top = Math.min(...lay.nodes.map((n: any) => n.y));
    const left = Math.min(...lay.nodes.map((n: any) => n.x));
    assert.ok(top <= 60 && left <= 40, `top ${top}, left ${left}`);
    assert.ok(lay.height < 200, `height ${lay.height}`);
    // drawing = layout position + offset, as the editor's drag expects.
    assert.equal(lay.nodes.find((n: any) => n.id === "U1")!.x - lay.offset.x, 400);
  });

  it("accepts Thai and Japanese names", async () => {
    const src = `diagram "ทดสอบ" is
      component ตัวกรอง is port ( เข้า : in bus; 出力 : out bus ); end component;
      component センサー is port ( 出力 : out bus ); end component;
      signal สัญญาณ, データ;
    begin
      U_เซนเซอร์ : センサー port map ( 出力 => สัญญาณ );
      フィルタ1 : ตัวกรอง port map ( เข้า => สัญญาณ, 出力 => データ );
    end diagram;
    layout is フィルタ1.เข้า ( side => top ); end layout;`;
    const r = await render(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.deepEqual(r.diagnostics.filter((d) => d.severity === "error"), []);
    assert.match(r.svg!, />フィルタ1</);
    assert.match(r.svg!, /data-port="เข้า"/);
  });

  it("adds up several layout lines for one instance (the last value wins)", () => {
    const src = `diagram "T" is
      component A is port ( o : out std_logic ); end component;
      signal s : std_logic;
    begin
      U-1 : A port map ( o => s );
    end diagram;
    layout is
      U-1 ( position => (110, 160) );
      U-1 ( label => "ロードセル", size => small );
      U-1 ( position => (200, 160) );
    end layout;`;
    const { diagram, diagnostics } = parse(src);
    assert.equal(diagnostics.length, 0);
    assert.equal(diagram!.layout.nodes.length, 1);
    const n = diagram!.layout.nodes[0];
    assert.deepEqual(n.position, { x: 200, y: 160 });
    assert.equal(n.label, "ロードセル");
    assert.ok(n.size);
  });

  it("breaks a label into lines at \\n", async () => {
    const one = (label: string) => `diagram "T" is
      component A is port ( o : out std_logic ); end component;
      signal s : std_logic;
    begin
      U1 : A port map ( o => s );
    end diagram;
    layout is style : simple; U1 ( label => "${label}" ); end layout;`;
    const r = await render(one("N-EMB-120\\nロードセル"));
    assert.ok(r.svg);
    assert.match(r.svg!, /<tspan[^>]*>N-EMB-120<\/tspan><tspan[^>]*dy="17"[^>]*>ロードセル<\/tspan>/);
    const { diagram } = parse(one("a\\nb\\nc"));
    assert.equal(diagram!.layout.nodes[0].label, "a\nb\nc");
    // Taller than a one-line label.
    const h = async (label: string) => (await layoutDiagram(validate(parse(one(label)).diagram!).resolved)).nodes[0];
    assert.ok(((await h("a\\nb\\nc")) as any).shape.height > ((await h("a")) as any).shape.height);
  });

  it("draws a comment inside the block, as 'Note: ...' in simple style", async () => {
    const src = (style: string) => `diagram "T" is
        component A is port ( o : out std_logic ); end component;
        signal s : std_logic;
      begin
        U1 : A port map ( o => s );
      end diagram;
      layout is style : ${style}; U1 ( comment => "SPI\\n1 kHz" ); end layout;`;
    for (const style of ["classic", "schematic", "rtl"]) {
      const r = await render(src(style));
      assert.match(r.svg!, /class="hdl-block-comment"[^>]*><tspan[^>]*>SPI<\/tspan><tspan[^>]*>1 kHz<\/tspan>/, style);
    }
    const r = await render(src("simple"));
    assert.match(r.svg!, /class="hdl-simple-note"[^>]*><tspan[^>]*>Note: SPI<\/tspan><tspan[^>]*>1 kHz<\/tspan>/);
  });

  it("shows only the bit range on vector wires in simple style", async () => {
    const r = await render(`diagram "T" is
        component A is port ( o : out std_logic_vector(7 downto 0) ); end component;
        component B is port ( i : in std_logic_vector(7 downto 0) ); end component;
        signal data_bus : std_logic_vector(7 downto 0);
      begin
        U1 : A port map ( o => data_bus );
        U2 : B port map ( i => data_bus );
      end diagram;
      layout is style : simple; end layout;`);
    assert.match(r.svg!, /class="hdl-net-label"[^>]*>\[7:0\]</);
    assert.doesNotMatch(r.svg!, />[^<]*data_bus/); // no visible signal name
  });

  it("shows the label as the block title in classic, schematic and rtl", async () => {
    for (const style of ["classic", "schematic", "rtl"]) {
      const r = await render(`diagram "T" is
        component A is port ( o : out std_logic ); end component;
        signal s : std_logic;
      begin
        U1 : A port map ( o => s );
      end diagram;
      layout is style : ${style}; U1 ( label => "MCU\\nロードセル" ); end layout;`);
      assert.match(r.svg!, /class="hdl-inst-name"[^>]*><tspan[^>]*>MCU<\/tspan><tspan[^>]*>ロードセル<\/tspan>/, style);
      assert.match(r.svg!, /class="hdl-comp-name"[^>]*>A</, style);
    }
  });

  it("parses column, row, size and region", () => {
    const { diagram, diagnostics } = parse(
      placed(`C ( column => 2, row => 1, size => (200, 120) ); X ( region => top-right ); Y ( size => large );`),
    );
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    const [c, x, y] = diagram!.layout.nodes;
    assert.deepEqual([c.column, c.row, c.size], [2, 1, { w: 200, h: 120 }]);
    assert.deepEqual(x.region, { h: "right", v: "top" });
    assert.deepEqual(y.size, { w: 240, h: 170 });
  });

  it("tells instance entries from settings by ( versus :", () => {
    const { diagram, diagnostics } = parse(placed(`C ( row => 1 ); style ( label => "S" ); X ();`));
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    assert.deepEqual(
      diagram!.layout.nodes.map((n) => n.instance),
      ["C", "style", "X"], // an instance may even be named like a setting
    );
    assert.equal(diagram!.layout.style, "simple");
  });

  it("rejects invalid placement values", () => {
    for (const bad of [`A ( region => top-bottom );`, `A ( column => 0 );`, `A ( size => huge );`, `A ( row: 1 );`, `A ( colour => 1 );`]) {
      const { diagnostics } = parse(placed(bad));
      assert.ok(diagnostics.some((d) => d.severity === "error"), bad);
    }
  });

  it("row and region reorder blocks within a column", async () => {
    const auto = await positions(placed(""));
    assert.ok(auto.get("X")!.y < auto.get("Y")!.y);
    const rows = await positions(placed(`Y ( row => 1 );`));
    assert.ok(rows.get("Y")!.y < rows.get("X")!.y, "row: 1 moves Y to the top");
    const reg = await positions(placed(`A ( region => bottom );`));
    assert.ok(reg.get("A")!.y > reg.get("B")!.y, "region: bottom moves A down");
  });

  it("column and region move blocks along the flow", async () => {
    const col = await positions(placed(`X ( column => 1 );`));
    assert.equal(Math.round(col.get("X")!.x + col.get("X")!.w), Math.round(col.get("A")!.x + col.get("A")!.w));
    const right = await positions(placed(`A ( region => right );`));
    assert.ok(right.get("A")!.x > right.get("C")!.x, "region: right moves a source after its consumer");
  });

  it("size sets a minimum block size", async () => {
    const pos = await positions(placed(`C ( size => (220, 300) );`));
    assert.ok(pos.get("C")!.w >= 220 && pos.get("C")!.h >= 300);
  });

  it("symbol borrows a library icon while ports stay user-defined", async () => {
    const src = `diagram "Sym" is
      component Pre_Amp is
        symbol : amplifier;
        port ( mic : in std_logic; gain : in std_logic; line_out : out std_logic );
      end component;
      signal a, g, b : std_logic;
    begin
      U1 : Pre_Amp port map ( mic => a, gain => g, line_out => b );
    end diagram;`;
    const r = await render(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.equal(r.diagnostics.filter((d) => d.severity === "error").length, 0);
    assert.match(r.svg!, /hdl-icon-amplifier/);
    for (const p of ["mic", "gain", "line_out"]) assert.match(r.svg!, new RegExp(`>${p}<`));
  });

  it("rejects an unknown symbol and hints symbol for wrong library port names", () => {
    const bad = errorsOf(`diagram "S" is component X is symbol : flux; port ( a : in std_logic ); end component; begin end diagram;`);
    assert.ok(bad.errors.some((e) => /Unknown symbol 'flux'/.test(e.message)));
    const wrongPort = errorsOf(
      wrap(`U1 : amplifier port map ( vin => s );`, `signal s : std_logic;`),
    );
    assert.ok(wrongPort.errors.some((e) => /symbol : amplifier;/.test(e.message)));
  });

  it("size applies to library blocks too", async () => {
    const src = `diagram "W" is signal a, b : std_logic; begin U1 : gate-not port map ( a => a, y => b ); end diagram;
      layout is U1 ( size => (240, 170) ); end layout;`;
    const r = await render(src);
    assert.match(r.svg!, /class="hdl-block" x="0" y="0" width="240" height="170"/);
  });

  it("renders every built-in library component as a block (with its icon when it has one)", async () => {
    for (const c of listBuiltins()) {
      const sigs = c.ports
        .map((p) => {
          const t =
            p.type.kind === "bus" ? "bus" : p.type.kind === "std_logic_vector" ? "std_logic_vector(7 downto 0)" : "std_logic";
          return `signal s_${p.name} : ${t};`;
        })
        .join("\n");
      const map = c.ports.map((p) => `${p.name} => s_${p.name}`).join(", ");
      const r = await render(wrap(`U1 : ${c.name} port map ( ${map} );`, sigs));
      assert.ok(r.svg, `${c.name}: ${JSON.stringify(r.diagnostics)}`);
      assert.match(r.svg!, /class="hdl-block"/, c.name);
      if (c.builtin!.symbol !== "block") assert.match(r.svg!, new RegExp(`hdl-icon-${c.builtin!.symbol}\\b`), c.name);
    }
  });

  it("finds the branch point of a fan-out net", () => {
    const j = findJunctions([
      [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 30, y: 20 }],
      [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: -20 }, { x: 30, y: -20 }],
    ]);
    assert.deepEqual(j, [{ x: 10, y: 0 }]);
  });
});

describe("diagram port (terminal) placement", () => {
  const MIC =
    `diagram "M" is\n` +
    `component P is port ( a : in std_logic; y : out std_logic ); end component;\n` +
    `component F is port ( x : in std_logic; y : out std_logic ); end component;\n` +
    `signal mic, pre, filtered : std_logic;\n` +
    `begin\nU_PRE : P port map ( a => mic, y => pre );\nU_AAF : F port map ( x => pre, y => filtered );\nend diagram;\n`;
  const withLayout = (hints: string) => `${MIC}layout is\n${hints}\nend layout;`;
  const terminalAt = (svg: string, name: string) => {
    const m = new RegExp(`data-signal="${name}" data-at="([-\\d.]+),([-\\d.]+)"`).exec(svg);
    assert.ok(m, `terminal ${name} not found`);
    return { x: Number(m![1]), y: Number(m![2]) };
  };
  const offset = (svg: string) => {
    const [x, y] = /data-offset="([-\d.]+),([-\d.]+)"/.exec(svg)!.slice(1).map(Number);
    return { x, y };
  };

  it("places a terminal at its position hint", async () => {
    const r = await render(withLayout(`filtered ( position => (500, 300) );`));
    assert.equal(r.diagnostics.length, 0, JSON.stringify(r.diagnostics));
    const at = terminalAt(r.svg!, "filtered");
    const o = offset(r.svg!);
    assert.deepEqual({ x: at.x - o.x, y: at.y - o.y }, { x: 500, y: 300 });
  });

  it("keeps a terminal beside its block when the block is moved", async () => {
    const r = await render(withLayout(`U_AAF ( position => (300, 400) );`));
    const at = terminalAt(r.svg!, "filtered");
    const node = /data-instance="U_AAF" transform="translate\(([-\d.]+),([-\d.]+)\)"/.exec(r.svg!)!;
    // To the right of the block, roughly level with it.
    assert.ok(at.x > Number(node[1]), `terminal x ${at.x} not right of block x ${node[1]}`);
    assert.ok(Math.abs(at.y - Number(node[2])) < 120, `terminal y ${at.y} far from block y ${node[2]}`);
  });

  it("warns about hints a terminal cannot use and signals that are not terminals", () => {
    const { diagram } = parse(withLayout(`filtered ( row => 2, position => (0, 0) ); pre ( position => (0, 0) );`));
    const msgs = validate(diagram!).diagnostics.map((d) => d.message);
    assert.ok(msgs.some((m) => /'filtered' is a diagram port: only position and color apply/.test(m)), msgs.join("\n"));
    assert.ok(msgs.some((m) => /'pre' is a signal: only color applies/.test(m)), msgs.join("\n"));
  });

  it("draws a signal in its layout colour (wire, terminal, label)", async () => {
    for (const style of ["classic", "simple", "schematic", "rtl"]) {
      const r = await render(withLayout(`style : ${style}; pre ( color => red ); filtered ( color => blue );`));
      assert.equal(r.diagnostics.length, 0, JSON.stringify(r.diagnostics));
      assert.match(r.svg!, /class="hdl-net hdl-net-[\w_]+ hdl-color hdl-color-red" data-signal="pre"/, style);
      assert.match(r.svg!, /class="hdl-net hdl-net-[\w_]+ hdl-color hdl-color-blue" data-signal="filtered"/, style);
      assert.match(r.svg!, /class="hdl-terminal hdl-terminal-\w+ hdl-color hdl-color-blue" data-signal="filtered"/, style);
      // Other wires keep the default colour.
      assert.match(r.svg!, /class="hdl-net hdl-net-[\w_]+" data-signal=/, style);
    }
  });

  it("accepts color on a signal without warnings and rejects unknown colours", () => {
    const ok = validate(parse(withLayout(`pre ( color => green );`)).diagram!).diagnostics;
    assert.equal(ok.length, 0, JSON.stringify(ok));
    const bad = parse(withLayout(`pre ( color => teal );`)).diagnostics.map((d) => d.message);
    assert.ok(bad.some((m) => /Unknown color 'teal'/.test(m)), bad.join("\n"));
  });
});

describe("styles schematic and rtl", () => {
  const SRC = (style: string) =>
    `diagram "P" is\n` +
    `component A is port ( clk : in std_logic; d : out std_logic_vector(7 downto 0) ); end component;\n` +
    `component B is port ( x : in std_logic_vector(7 downto 0) ); end component;\n` +
    `signal sys_clk : std_logic; signal bus8 : std_logic_vector(7 downto 0);\n` +
    `begin\nU1 : A port map ( clk => sys_clk, d => bus8 );\nU2 : B port map ( x => bus8 );\nend diagram;\n` +
    `layout is\n    style : ${style};\nend layout;`;

  it("classic keeps square pins and one label per net", async () => {
    const svg = (await render(SRC("classic"))).svg!;
    assert.match(svg, /<rect class="hdl-pin"/);
    assert.doesNotMatch(svg, /hdl-module-frame|hdl-clock-mark|hdl-width-mark|hdl-net-end/);
  });

  it("schematic draws round pins and names the net at its ends", async () => {
    const svg = (await render(SRC("schematic"))).svg!;
    assert.match(svg, /<circle class="hdl-pin hdl-pin-dot"/);
    assert.doesNotMatch(svg, /<rect class="hdl-pin"/);
    // Short wire: the range does not fit beside the next block, so the name alone is shown.
    assert.match(svg, /class="hdl-net-label hdl-net-end"[^>]*>bus8( \[7:0\])?</);
  });

  it("rtl adds the module frame, clock marks and width marks", async () => {
    const svg = (await render(SRC("rtl"))).svg!;
    assert.match(svg, /hdl-module-frame[\s\S]*>P<\/text>/);
    assert.equal((svg.match(/hdl-clock-mark/g) ?? []).length, 1);
    assert.match(svg, /class="hdl-width-text"[^>]*>8</);
  });
});

describe("standalone SVG", () => {
  it("embeds its own styles with fallback colours", async () => {
    const r = await renderHdlDiagram(wrap(`U1 : A port map ( o => s );`, `component A is port ( o : out std_logic ); end component; signal s;`));
    const style = /<style>([\s\S]*?)<\/style>/.exec(r.svg!);
    assert.ok(style, "no <style> in the SVG");
    assert.match(style![1], /\.hdl-svg \.hdl-block \{[^}]*fill: var\(--hdl-block-fill, var\(--background-secondary, #f6f8fa\)\)/);
    assert.doesNotMatch(style![1], /var\(--hdl-(fg|bg|muted|accent|block-fill|font)\)/, "a variable without a fallback");
  });
});

describe("override routing", () => {
  it("goes around a block in the way instead of through it", () => {
    // A terminal moved far left, feeding a port behind a block (the 'clk' of the signal chain example).
    const block = { x: 450, y: 44, w: 150, h: 96 };
    const w = routeOrthogonal({ x: 170, y: 195 }, "EAST", { x: 653, y: 121 }, "WEST", 0, [block]);
    for (let i = 1; i < w.length - 2; i++) {
      const [p, q] = [w[i], w[i + 1]];
      const hits = Math.max(p.x, q.x) > block.x && Math.min(p.x, q.x) < block.x + block.w && Math.max(p.y, q.y) > block.y && Math.min(p.y, q.y) < block.y + block.h;
      assert.ok(!hits, `segment ${JSON.stringify([p, q])} crosses the block: ${JSON.stringify(w)}`);
    }
  });

  it("never doubles back when ports are close, whatever the lane", () => {
    for (const lane of [-54, -18, 0, 18, 54]) {
      const w = routeOrthogonal({ x: 160, y: 225 }, "EAST", { x: 214, y: 99 }, "WEST", lane);
      for (let i = 0; i < w.length - 1; i++) assert.ok(w[i + 1].x >= w[i].x - 0.01, `lane ${lane}: ${JSON.stringify(w)}`);
    }
  });
});

/** Length two axis-parallel segments of different wires share (runs closer than 3px count as one line). */
const sharedLength = (p: Point, q: Point, r: Point, t: Point): number => {
  const hor = (u: Point, v: Point) => Math.abs(u.y - v.y) < 0.6;
  const ver = (u: Point, v: Point) => Math.abs(u.x - v.x) < 0.6;
  if (hor(p, q) && hor(r, t) && Math.abs(p.y - r.y) < 3)
    return Math.min(Math.max(p.x, q.x), Math.max(r.x, t.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, t.x));
  if (ver(p, q) && ver(r, t) && Math.abs(p.x - r.x) < 3)
    return Math.min(Math.max(p.y, q.y), Math.max(r.y, t.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, t.y));
  return 0;
};

/** Pairs of different nets whose wires run along each other. */
const overlappingNets = (g: LayoutResult): string[] => {
  const segs = g.nets.flatMap((n) => n.wires.flatMap((w) => w.slice(1).map((p, i) => ({ net: n.signal.name, a: w[i], b: p }))));
  const hits = new Set<string>();
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++)
      if (segs[i].net !== segs[j].net && sharedLength(segs[i].a, segs[i].b, segs[j].a, segs[j].b) > 4)
        hits.add([segs[i].net, segs[j].net].sort().join("/"));
  return [...hits];
};

const layoutOf = async (src: string) => {
  const p = parse(src);
  const v = validate(p.diagram!);
  assert.ok(v.resolved, JSON.stringify(v.diagnostics));
  return layoutDiagram(v.resolved!);
};

describe("layout simulation regressions", () => {
  it("finds room for long wire names between close blocks", async () => {
    const src = `diagram "L" is
  component A is port ( d : out std_logic_vector(11 downto 0) ); end component;
  component B is port ( d : in std_logic_vector(11 downto 0); q : out std_logic_vector(11 downto 0) ); end component;
  component C is port ( d : in std_logic_vector(11 downto 0) ); end component;
  signal echo_samples_long_name : std_logic_vector(11 downto 0);
  signal filtered_samples_out : std_logic_vector(11 downto 0);
begin
  U1 : A port map ( d => echo_samples_long_name );
  U2 : B port map ( d => echo_samples_long_name, q => filtered_samples_out );
  U3 : C port map ( d => filtered_samples_out );
end diagram;`;
    for (const style of ["classic", "rtl", "schematic"] as const) {
      const g = await layoutOf(src.replace("begin", `layout is style : ${style}; end layout;\nbegin`));
      assert.deepEqual([...crowdedNets(g, style)], [], style);
    }
  });

  it("keeps two inout buses between locked blocks on separate wires", async () => {
    const g = await layoutOf(`diagram "B" is
  component CPU is port ( data : inout bus; addr : inout bus ); end component;
  component RAM is port ( data : inout bus; addr : inout bus ); end component;
  signal data_bus, addr_bus : bus;
  layout is
    direction : top-to-bottom;
    U_CPU ( position => (40, 40), locked => true );
    U_RAM ( position => (380, 160), locked => true );
  end layout;
begin
  U_CPU : CPU port map ( data => data_bus, addr => addr_bus );
  U_RAM : RAM port map ( data => data_bus, addr => addr_bus );
end diagram;`);
    assert.deepEqual(overlappingNets(g), []);
  });

  it("moves a route off another net's wire at a shared stub", () => {
    // Another net already turns up at x=1072, right beside the port.
    const other = { net: "x", a: { x: 1072, y: 216 }, b: { x: 1072, y: 30 } };
    const w = routeOrthogonal({ x: 1056, y: 168 }, "EAST", { x: 702, y: 276 }, "WEST", 0, [], [other]);
    for (let i = 0; i < w.length - 1; i++) assert.ok(sharedLength(w[i], w[i + 1], other.a, other.b) <= 4, JSON.stringify(w));
    for (let i = 0; i < w.length - 1; i++) assert.ok(w[i].x === w[i + 1].x || w[i].y === w[i + 1].y, `diagonal: ${JSON.stringify(w)}`);
  });

  it("lays out overlapping placed blocks quickly", async () => {
    const insts = Array.from({ length: 12 }, (_, i) => `  U${i} : M port map ( a => s${i}, b => s${(i + 5) % 12}, x => s${(i + 1) % 12}, y => s${(i + 7) % 12} );`);
    const pos = Array.from({ length: 12 }, (_, i) => `    U${i} ( position => (${(i % 4) * 90}, ${Math.floor(i / 4) * 60}) );`);
    const t = Date.now();
    const g = await layoutOf(`diagram "O" is
  component M is port ( a, b : in bus; x, y : out bus ); end component;
  signal ${Array.from({ length: 12 }, (_, i) => `s${i}`).join(", ")} : bus;
  layout is
${pos.join("\n")}
  end layout;
begin
${insts.join("\n")}
end diagram;`);
    assert.ok(g.nets.length > 0);
    assert.ok(Date.now() - t < 3000, `took ${Date.now() - t} ms`);
  });

  it("ends a bus shaft at its arrowhead, also on short routed stubs", async () => {
    for (const y of [0, 14, 30]) {
      const { svg } = await render(`diagram "T" is
  component A is port ( d : inout bus ); end component;
  component B is port ( d : inout bus ); end component;
  signal s : bus;
  layout is U1 ( position => (0, 0) ); U2 ( position => (400, ${y}) ); end layout;
begin
  U1 : A port map ( d => s );
  U2 : B port map ( d => s );
end diagram;`);
      // Each head outline runs back, base, wing, tip, ...: shaft points must stay 16+ away from every tip.
      const heads = [...svg!.matchAll(/class="hdl-bus-arrow" points="([^"]+)"/g)].map((m) => m[1].split(" ").map((p) => p.split(",").map(Number)));
      assert.equal(heads.length, 2, `y=${y}`);
      const tipPts = heads.map((h) => h[3]); // outline: back, base, wing, tip, ...
      const shaft = [...svg!.matchAll(/class="hdl-bus-outer" points="([^"]+)"/g)].flatMap((m) => m[1].split(" ").map((p) => p.split(",").map(Number)));
      assert.ok(shaft.length >= 2);
      for (const [tx, ty] of tipPts)
        for (const [x, y2] of shaft) assert.ok(Math.hypot(x - tx, y2 - ty) >= 16, `y=${y}: shaft point ${x},${y2} at tip ${tx},${ty}`);
    }
  });

  it("draws a wire straight when its ports are only a few pixels off line", async () => {
    const twoBlocks = (y: number) => `diagram "J" is
  component A is port ( q : out std_logic ); end component;
  component B is port ( d : in std_logic; e : in std_logic ); end component;
  signal s : std_logic;
  layout is U1 ( position => (0, 0) ); U2 ( position => (300, ${y}) ); end layout;
begin
  U1 : A port map ( q => s );
  U2 : B port map ( d => s );
end diagram;`;
    // U2's d port sits a few pixels off U1's q port: the block is nudged and the wire runs straight.
    for (const y of [-8, -3, 4, 10]) {
      const g = await layoutOf(twoBlocks(y));
      const w = g.nets.find((n) => n.signal.name === "s")!.wires[0];
      assert.equal(w.length, 2, `y=${y}: ${JSON.stringify(w)}`);
      assert.equal(w[0].y, w[1].y);
    }
    // Far off line: a normal bend, and the block stays where it was put.
    const g = await layoutOf(twoBlocks(60));
    const u1 = g.nodes.find((n) => n.id === "U1")!;
    const u2 = g.nodes.find((n) => n.id === "U2")!;
    assert.equal(u2.y - u1.y, 60);
    assert.ok(g.nets[0].wires[0].length > 2);
  });
});

describe("groups", () => {
  /** Top-left of an instance block in the drawing. */
  const at = (svg: string, inst: string) => {
    const m = new RegExp(`data-instance="${inst}"[^>]*transform="translate\\(([-\\d.]+),([-\\d.]+)\\)`).exec(svg);
    assert.ok(m, `no block ${inst}`);
    return { x: Number(m[1]), y: Number(m[2]) };
  };
  /** Frame rectangle of a group. */
  const frame = (svg: string, g: string) => {
    const m = new RegExp(`data-group="${g}" data-origin="([-\\d.]+),([-\\d.]+)"><rect class="hdl-group-frame" x="([-\\d.]+)" y="([-\\d.]+)" width="([\\d.]+)" height="([\\d.]+)"`).exec(svg);
    assert.ok(m, `no frame ${g}`);
    const [ox, oy, x, y, w, h] = m.slice(1).map(Number);
    return { origin: { x: ox, y: oy }, x, y, w, h };
  };
  const inside = (svg: string, g: string, inst: string) => {
    const f = frame(svg, g);
    const p = at(svg, inst);
    return p.x > f.x && p.y > f.y && p.x < f.x + f.w && p.y < f.y + f.h;
  };

  it("draws a titled frame around the members and tags them", async () => {
    const r = await render(placed(`group SINKS is X, Y;\n  SINKS ( label => "Outputs", comment => "two sinks" );`));
    assert.deepEqual(r.diagnostics, []);
    assert.match(r.svg!, /class="hdl-group-label"[^>]*>Outputs</);
    assert.match(r.svg!, /class="hdl-group-comment"[^>]*><tspan[^>]*>two sinks</);
    assert.ok(inside(r.svg!, "SINKS", "X") && inside(r.svg!, "SINKS", "Y"));
    assert.ok(!inside(r.svg!, "SINKS", "C"));
    assert.match(r.svg!, /data-instance="X" data-group="SINKS"/);
  });

  it("moves the whole group with its position, and places members relative to it", async () => {
    const r = await render(placed(`group SINKS is X, Y;\n  SINKS ( position => (600, 40) );\n  Y ( position => (20, 200) );`));
    assert.deepEqual(r.diagnostics, []);
    const f = frame(r.svg!, "SINKS");
    const [ox, oy] = /data-offset="([-\d.]+),([-\d.]+)"/.exec(r.svg!)!.slice(1).map(Number);
    // data-origin is the group position in layout coordinates.
    assert.deepEqual(f.origin, { x: 600, y: 40 });
    const y = at(r.svg!, "Y");
    assert.deepEqual({ x: y.x - ox, y: y.y - oy }, { x: 620, y: 240 });
    assert.ok(inside(r.svg!, "SINKS", "X") && inside(r.svg!, "SINKS", "Y"), "frame fits the moved member");
  });

  it("orders members with row, and groups with row", async () => {
    const down = await render(placed(`group SINKS is X, Y;\n  X ( row => 2 );`));
    assert.ok(at(down.svg!, "Y").y < at(down.svg!, "X").y, "X moved below Y");
    const g = await render(placed(`group SRC is A;\n  group SRC2 is B;\n  SRC ( row => 2 );`));
    assert.ok(frame(g.svg!, "SRC2").y < frame(g.svg!, "SRC").y, "SRC moved below SRC2");
  });

  it("moves a block down with row in a plain diagram too", async () => {
    const r = await render(placed(`X ( row => 2 );`));
    assert.ok(at(r.svg!, "Y").y < at(r.svg!, "X").y);
  });

  it("checks group names and members", async () => {
    const r = await render(placed(`group G is X, NOPE;\n  group H is X, Y;\n  group C is A;`));
    const msgs = r.diagnostics.map((d) => d.message);
    assert.ok(msgs.some((m) => /unknown instance 'NOPE'/.test(m)));
    assert.ok(msgs.some((m) => /'X' is already in group 'G'/.test(m)));
    assert.ok(msgs.some((m) => /Group name 'C' is already used by an instance/.test(m)));
  });
});

describe("colours", () => {
  const src = (layout: string) => `diagram "C" is
    component A is port ( o : out std_logic ); end component;
    signal s1, s2 : std_logic;
begin
    U1 : A port map ( o => s1 );
    U2 : A port map ( o => s2 );
end diagram;

layout is
${layout}
end layout;`;

  it("tints a block in every style, and a group frame", async () => {
    for (const style of ["classic", "simple", "schematic", "rtl"]) {
      const r = await renderHdlDiagram(src(`    style : ${style};\n    group G is U2;\n    U1 ( color => blue );\n    G ( color => Grey );`));
      assert.deepEqual(r.diagnostics.filter((d) => d.severity === "error"), []);
      assert.match(r.svg!, /class="hdl-node[^"]* hdl-color hdl-color-blue" data-instance="U1"/, style);
      assert.match(r.svg!, /class="hdl-group hdl-color hdl-color-gray" data-group="G"/, style);
      assert.doesNotMatch(r.svg!, /hdl-color[^"]*" data-instance="U2"/, style);
    }
  });

  it("rejects an unknown colour and lists the choices", () => {
    const e = errorsOf(src("    U1 ( color => navy );")).errors;
    assert.equal(e.length, 1);
    assert.match(e[0].message, /Unknown color 'navy'\. Use red, orange, yellow, green, cyan, blue, purple, pink, gray\./);
  });
});

describe("notes", () => {
  const src = (layout: string) => `diagram "N" is
  component A is port ( o : out std_logic ); end component;
  component B is port ( i : in std_logic ); end component;
  signal s : std_logic;
begin
  U1 : A port map ( o => s );
  U2 : B port map ( i => s );
end diagram;
layout is
${layout}
end layout;`;
  /** Box of a note in the drawing. */
  const box = (svg: string, n: string) => {
    const m = new RegExp(`data-note="${n}" data-at="[^"]*"><rect class="hdl-note-box" x="([-\\d.]+)" y="([-\\d.]+)" width="([\\d.]+)" height="([\\d.]+)"`).exec(svg);
    assert.ok(m, `no note ${n}`);
    return { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) };
  };

  it("draws a placed note at its position and moves nothing", async () => {
    const plain = await render(src(""));
    const r = await render(src(`  note N1 is "Line one\\nLine two";\n  N1 ( position => (0, -100), color => blue );`));
    assert.deepEqual(r.diagnostics, []);
    assert.match(r.svg!, /class="hdl-note hdl-color hdl-color-blue"/);
    assert.match(r.svg!, /<tspan[^>]*>Line one<\/tspan><tspan[^>]*>Line two<\/tspan>/);
    // Blocks keep their place relative to each other; the note sits 100 above the layout origin.
    const [ox, oy] = /data-offset="([-\d.]+),([-\d.]+)"/.exec(r.svg!)!.slice(1).map(Number);
    const b = box(r.svg!, "N1");
    assert.deepEqual([b.x - ox, b.y - oy], [0, -100]);
    const blockAt = (svg: string) => /data-instance="U2"[^>]*transform="translate\(([-\d.]+)/.exec(svg)![1];
    const plainOff = Number(/data-offset="([-\d.]+)/.exec(plain.svg!)![1]);
    assert.equal(Number(blockAt(r.svg!)) - ox, Number(blockAt(plain.svg!)) - plainOff);
  });

  it("puts notes without a position in a row below the drawing", async () => {
    const r = await render(src(`  note A1 is "first";\n  note A2 is "second";`));
    const a = box(r.svg!, "A1");
    const b = box(r.svg!, "A2");
    assert.equal(a.y, b.y);
    assert.ok(b.x >= a.x + a.w, "side by side");
    const bottoms = [...r.svg!.matchAll(/translate\([-\d.]+,([-\d.]+)\)"[^>]*>\s*<rect class="hdl-block" x="0" y="0" width="[\d.]+" height="([\d.]+)"/g)].map((m) => Number(m[1]) + Number(m[2]));
    assert.equal(bottoms.length, 2);
    const blockBottom = Math.max(...bottoms);
    assert.ok(a.y >= blockBottom, "below the blocks");
  });

  it("checks names and settings", async () => {
    const e = validate(parse(src(`  note U1 is "x";\n  note N is "y";\n  N ( row => 1 );`)).diagram!).diagnostics;
    assert.ok(e.some((d) => d.severity === "error" && /Note name 'U1' is already used by an instance/.test(d.message)));
    assert.ok(e.some((d) => d.severity === "warning" && /'N' is a note: only position, size and color apply/.test(d.message)));
    const p = parse(src(`  note N is 42;`)).diagnostics;
    assert.ok(p.some((d) => /note's text in quotes/.test(d.message)));
  });
});

describe("decimal coordinates", () => {
  const src = (pos: string) => `diagram "D" is
  component A is port ( o : out std_logic ); end component;
  signal s : std_logic;
begin
  U1 : A port map ( o => s );
end diagram;
layout is
  U1 ( position => ${pos} );
end layout;`;

  it("rounds a decimal position", () => {
    const r = parse(src("(100.5, -40.2)"));
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(r.diagram!.layout.nodes[0].position, { x: 101, y: -40 });
  });

  it("still wants whole numbers in ranges", () => {
    const r = parse(src("(0, 0)").replace("std_logic;\nbegin", "std_logic_vector(7.5 downto 0);\nbegin"));
    assert.ok(r.diagnostics.some((d) => /whole number/.test(d.message)));
  });
});
