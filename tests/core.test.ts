// Core tests: parser, validator, library resolution, layout/render. Run with `npm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { listBuiltins, parse, renderHdlDiagram, validate } from "../src/core";
import { findJunctions, layoutDiagram } from "../src/core/layout";

/** Fan-in/fan-out diagram used by the placement tests: A, B -> C -> X, Y. */
const placed = (layout: string) => `diagram "P" {
  component S is port ( o : out flow ); end;
  component M is port ( a, b : in flow; x, y : out flow ); end;
  component D is port ( i : in flow ); end;
  signal f1, f2, f3, f4 : flow;
  begin
    A : S port map ( o => f1 );
    B : S port map ( o => f2 );
    C : M port map ( a => f1, b => f2, x => f3, y => f4 );
    X : D port map ( i => f3 );
    Y : D port map ( i => f4 );
  end;
  layout { style: simple ${layout} }
}`;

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
diagram "FPGA FM Receiver" {
    profile: fpga

    component ADC_Interface is
        port (
            adc_clk  : in  std_logic;
            adc_data : out std_logic_vector(11 downto 0)
        );
    end;

    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end;

    signal adc_clk  : std_logic;
    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);

    begin
        U_ADC : ADC_Interface
            port map ( adc_clk => adc_clk, adc_data => adc_data );
        U_FIR : FIR_Filter
            port map ( clk => sys_clk, data_in => adc_data, data_out => fir_data );
    end;
}`;

const errorsOf = (src: string) => {
  const p = parse(src);
  const all = [...p.diagnostics, ...(p.diagram ? validate(p.diagram).diagnostics : [])];
  return { errors: all.filter((d) => d.severity === "error"), warnings: all.filter((d) => d.severity === "warning") };
};

const wrap = (body: string, decls = "") => `diagram "T" {\n${decls}\nbegin\n${body}\nend;\n}`;

describe("parser", () => {
  it("parses the spec example into the model", () => {
    const { diagram, diagnostics } = parse(FM);
    assert.equal(diagnostics.length, 0);
    assert.ok(diagram);
    assert.equal(diagram.title, "FPGA FM Receiver");
    assert.equal(diagram.profile, "fpga");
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
      diagram "X" {
        // slash comment
        -- vhdl comment
        signal a, b : std_logic;
        signal v : std_logic_vector(0 to 7);
        signal s : bus;
        begin
        end;
      }`);
    assert.equal(diagnostics.length, 0);
    assert.deepEqual(diagram!.signals.map((s) => s.name), ["a", "b", "v", "s"]);
    assert.equal(diagram!.signals[3].type.kind, "bus");
  });

  it("lexes hyphenated built-in names and layout directions", () => {
    const { diagram, diagnostics } = parse(`
      diagram "X" {
        signal c : std_logic;
        begin
          U1 : axi-dma port map ( clk => c );
        end;
        layout { direction: top-to-bottom node U1 { position: 10, -20 locked: true } }
      }`);
    assert.equal(diagnostics.length, 0);
    assert.equal(diagram!.instances[0].component, "axi-dma");
    assert.equal(diagram!.layout.direction, "top-to-bottom");
    assert.deepEqual(diagram!.layout.nodes[0].position, { x: 10, y: -20 });
    assert.equal(diagram!.layout.nodes[0].locked, true);
  });

  it("rejects `end component;` with a targeted message and recovers", () => {
    const { diagnostics } = parse(`diagram "X" { component A is port ( a : in std_logic ); end component; }`);
    assert.equal(diagnostics.length, 1);
    assert.match(diagnostics[0].message, /end;/);
  });

  it("reports line and column for syntax errors", () => {
    const { diagnostics } = parse(`diagram "X" {\n  signal a std_logic;\n}`);
    assert.equal(diagnostics[0].loc.line, 2);
    assert.equal(diagnostics[0].loc.col, 12);
    assert.equal(diagnostics[0].phase, "syntax");
  });

  it("rejects a width on bus", () => {
    const { diagnostics } = parse(`diagram "X" { signal s : bus(7 downto 0); }`);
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
      wrap(`U1 : A port map ( zz => s, a => missing );`, `component A is port ( a : in std_logic ); end; signal s : std_logic;`),
    );
    const msgs = r2.errors.map((e) => e.message).join("\n");
    assert.match(msgs, /has no port 'zz'/);
    assert.match(msgs, /Signal 'missing' is not declared/);
  });

  it("detects vector width and type mismatches", () => {
    const decls = `
      component A is port ( v : in std_logic_vector(11 downto 0); b : inout bus ); end;
      signal w : std_logic_vector(15 downto 0);
      signal s : std_logic;`;
    const { errors } = errorsOf(wrap(`U1 : A port map ( v => w, b => s );`, decls));
    assert.equal(errors.length, 2);
    assert.match(errors[0].message, /12 vs 16 bits/);
    assert.match(errors[1].message, /port is bus but signal 's' is std_logic/);
  });

  it("rejects bus <-> std_logic_vector connections (spec §4.8 proposed rule)", () => {
    const { errors } = errorsOf(
      wrap(`U1 : A port map ( b => v );`, `component A is port ( b : inout bus ); end; signal v : std_logic_vector(7 downto 0);`),
    );
    assert.equal(errors.length, 1);
  });

  it("warns on multiple drivers, but not for bus", () => {
    const decls = `
      component D is port ( o : out std_logic; ob : out bus ); end;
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
    const decls = `component A is port ( a, b : in std_logic ); end; signal s : std_logic;`;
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
      wrap(`U1 : cpu port map ( foo => s );`, `component cpu is port ( foo : in std_logic ); end; signal s : std_logic;`),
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
    const r = await renderHdlDiagram(FM);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.match(r.svg!, /^<svg /);
    assert.match(r.svg!, /hdl-wire-vector/);
    assert.match(r.svg!, /adc_data \[11:0\]/);
    assert.match(r.svg!, /data-instance="U_FIR"/);
  });

  it("draws bus as a double line with an arrowhead at both ends", async () => {
    const r = await renderHdlDiagram(
      wrap(
        `U1 : A port map ( b => s ); U2 : B port map ( b => s );`,
        `component A is port ( b : out bus ); end; component B is port ( b : in bus ); end; signal s : bus;`,
      ),
    );
    assert.ok(r.svg);
    assert.match(r.svg!, /hdl-bus-outer/);
    assert.match(r.svg!, /hdl-bus-inner/);
    assert.equal((r.svg!.match(/hdl-bus-arrow/g) ?? []).length, 2);
  });

  it("produces only orthogonal wire segments", async () => {
    const r = await renderHdlDiagram(FM);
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
    const r = await renderHdlDiagram(`diagram "X" { this is not valid`);
    assert.equal(r.svg, undefined);
    assert.ok(r.diagnostics.length > 0);
  });

  it("escapes text in the SVG output", async () => {
    const r = await renderHdlDiagram(`diagram "<script>" { begin end; }`);
    assert.ok(r.svg);
    assert.ok(!r.svg!.includes("<script>"));
  });

  it("draws flow as a one-way block arrow (head at the receiver only)", async () => {
    const r = await renderHdlDiagram(
      wrap(
        `U1 : A port map ( o => f ); U2 : B port map ( i => f );`,
        `component A is port ( o : out flow ); end; component B is port ( i : in flow ); end; signal f : flow;`,
      ),
    );
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.equal((r.svg!.match(/hdl-flow-arrow/g) ?? []).length, 1);
  });

  it("rejects flow <-> bus connections", () => {
    const { errors } = errorsOf(
      wrap(`U1 : A port map ( o => b );`, `component A is port ( o : out flow ); end; signal b : bus;`),
    );
    assert.equal(errors.length, 1);
  });

  it("simple style renders label-only boxes with straight arrows and custom labels", async () => {
    const src = `diagram "S" {
      component A is port ( o : out flow ); end;
      component B is port ( i1 : in flow; i2 : in flow ); end;
      component C is port ( o : out flow ); end;
      signal f1, f2 : flow;
      begin
        SENSOR_ONE : A port map ( o => f1 );
        SENSOR_TWO : C port map ( o => f2 );
        CTRL : B port map ( i1 => f1, i2 => f2 );
      end;
      layout { style: simple node CTRL { label: "Arduino Uno" } }
    }`;
    const r = await renderHdlDiagram(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.match(r.svg!, /hdl-style-simple/);
    assert.match(r.svg!, />SENSOR ONE</);
    assert.match(r.svg!, />Arduino Uno</);
    assert.ok(!r.svg!.includes("hdl-port-label"), "simple style hides port names");
    assert.ok(!r.svg!.includes("hdl-net-label"), "simple style hides wire labels");
    // Both arrows should run straight into CTRL.
    for (const m of r.svg!.matchAll(/<polyline class="hdl-flow-outer" points="([^"]+)"/g)) {
      assert.equal(m[1].split(" ").length, 2, `bent arrow: ${m[1]}`);
    }
  });

  it("parses column, row, size and region", () => {
    const { diagram, diagnostics } = parse(
      placed(`node C { column: 2 row: 1 size: 200, 120 } node X { region: top-right } node Y { size: large }`),
    );
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    const [c, x, y] = diagram!.layout.nodes;
    assert.deepEqual([c.column, c.row, c.size], [2, 1, { w: 200, h: 120 }]);
    assert.deepEqual(x.region, { h: "right", v: "top" });
    assert.deepEqual(y.size, { w: 240, h: 170 });
  });

  it("accepts bare instance names in layout (and the older node form)", () => {
    const { diagram, diagnostics } = parse(placed(`C { row: 1 } node X { column: 2 } style { label: "S" }`));
    assert.equal(diagnostics.length, 0, JSON.stringify(diagnostics));
    assert.deepEqual(
      diagram!.layout.nodes.map((n) => n.instance),
      ["C", "X", "style"], // an instance may even be named like a setting
    );
    assert.equal(diagram!.layout.style, "simple");
    const bad = parse(placed(`C row: 1`));
    assert.ok(bad.diagnostics.some((d) => /For an instance, write C \{ \.\.\. \}/.test(d.message)));
  });

  it("rejects invalid placement values", () => {
    for (const bad of [`node A { region: top-bottom }`, `node A { column: 0 }`, `node A { size: huge }`]) {
      const { diagnostics } = parse(placed(bad));
      assert.ok(diagnostics.some((d) => d.severity === "error"), bad);
    }
  });

  it("row and region reorder blocks within a column", async () => {
    const auto = await positions(placed(""));
    assert.ok(auto.get("X")!.y < auto.get("Y")!.y);
    const rows = await positions(placed(`node Y { row: 1 }`));
    assert.ok(rows.get("Y")!.y < rows.get("X")!.y, "row: 1 moves Y to the top");
    const reg = await positions(placed(`node A { region: bottom }`));
    assert.ok(reg.get("A")!.y > reg.get("B")!.y, "region: bottom moves A down");
  });

  it("column and region move blocks along the flow", async () => {
    const col = await positions(placed(`node X { column: 1 }`));
    assert.equal(Math.round(col.get("X")!.x + col.get("X")!.w), Math.round(col.get("A")!.x + col.get("A")!.w));
    const right = await positions(placed(`node A { region: right }`));
    assert.ok(right.get("A")!.x > right.get("C")!.x, "region: right moves a source after its consumer");
  });

  it("size sets a minimum block size", async () => {
    const pos = await positions(placed(`node C { size: 220, 300 }`));
    assert.ok(pos.get("C")!.w >= 220 && pos.get("C")!.h >= 300);
  });

  it("symbol: borrows a library icon while ports stay user-defined", async () => {
    const src = `diagram "Sym" {
      component Pre_Amp is
        symbol: amplifier
        port ( mic : in std_logic; gain : in std_logic; line_out : out std_logic );
      end;
      signal a, g, b : std_logic;
      begin U1 : Pre_Amp port map ( mic => a, gain => g, line_out => b ); end;
    }`;
    const r = await renderHdlDiagram(src);
    assert.ok(r.svg, JSON.stringify(r.diagnostics));
    assert.equal(r.diagnostics.filter((d) => d.severity === "error").length, 0);
    assert.match(r.svg!, /hdl-icon-amplifier/);
    for (const p of ["mic", "gain", "line_out"]) assert.match(r.svg!, new RegExp(`>${p}<`));
  });

  it("rejects an unknown symbol and hints symbol: for wrong library port names", () => {
    const bad = errorsOf(`diagram "S" { component X is symbol: flux; port ( a : in std_logic ); end; }`);
    assert.ok(bad.errors.some((e) => /Unknown symbol 'flux'/.test(e.message)));
    const wrongPort = errorsOf(
      wrap(`U1 : amplifier port map ( vin => s );`, `signal s : std_logic;`),
    );
    assert.ok(wrongPort.errors.some((e) => /symbol: amplifier/.test(e.message)));
  });

  it("size applies to library blocks too", async () => {
    const src = `diagram "W" { signal a, b : std_logic; begin U1 : gate-not port map ( a => a, y => b ); end;
      layout { node U1 { size: 240, 170 } } }`;
    const r = await renderHdlDiagram(src);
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
      const r = await renderHdlDiagram(wrap(`U1 : ${c.name} port map ( ${map} );`, sigs));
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
