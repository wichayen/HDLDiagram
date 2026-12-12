// Editor text edits (HDLDiagram_editor/static/diagram-edit.js): every result must still parse and validate.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { parse, validate } from "../src/core";

const require = createRequire(import.meta.url);
const E = require("../HDLDiagram_editor/static/diagram-edit.js");

const errorsOf = (t: string) => {
  const p = parse(t);
  return [...p.diagnostics, ...(p.diagram ? validate(p.diagram).diagnostics : [])].filter((d) => d.severity === "error").map((d) => d.message);
};
const valid = (t: string) => assert.deepEqual(errorsOf(t), [], t);

const base = `diagram "T" is
    component CPU is
        port (
            clk     : in  std_logic;   -- clock
            a, b    : in  std_logic_vector(7 downto 0);
            q       : out bus
        );
    end component CPU;
    component Empty is
    end component;
    signal clk : std_logic;
    signal x : bus;
begin
    U1 : CPU port map (
        clk => clk,
        q   => x
    );
    U2 : CPU port map ( clk => clk );
    U3 : adc port map ( clk => clk );
end diagram;

layout is
    U1 ( position => (0, 0) );
end layout;`;

describe("editor text edits", () => {
  it("starts from valid code", () => valid(base));

  it("adds ports, also to a component without a port clause", () => {
    const t = E.addPort(base, "CPU", { name: "rst", dir: "in", type: "std_logic" });
    valid(t);
    assert.match(t, /q\s+: out bus;\n\s+rst : in std_logic\n/);
    const u = E.addPort(base, "Empty", { name: "d", dir: "inout", type: "bus" });
    valid(u);
    assert.match(u, /component Empty is\n\s+port \( d : inout bus \);/);
    assert.throws(() => E.addPort(base, "CPU", { name: "clk", dir: "in", type: "std_logic" }), /already used/);
    assert.throws(() => E.addPort(base, "adc", { name: "z", dir: "in", type: "std_logic" }), /not declared/);
  });

  it("deletes a port from the declaration and every port map, keeping the comment", () => {
    const t = E.removePort(base, "CPU", "clk");
    valid(t);
    assert.equal((t.match(/clk =>/g) || []).length, 1); // only the library instance U3 keeps it
    for (const name of ["a", "b", "q"]) valid(E.removePort(base, "CPU", name));
    assert.match(E.removePort(base, "CPU", "b"), /^\s+a\s+: in\s+std_logic_vector/m);
    assert.match(E.removePort(base, "CPU", "q"), /-- clock/);
  });

  it("edits a port: rename follows into port maps, a grouped port is split out", () => {
    const t = E.editPort(base, "CPU", "clk", { name: "clock", dir: "in", type: "std_logic" });
    valid(t);
    assert.equal((t.match(/clock => clk/g) || []).length, 2);
    const u = E.editPort(base, "CPU", "b", { name: "b", dir: "out", type: "std_logic" });
    valid(u);
    assert.match(u, /a\s+: in\s+std_logic_vector/);
    assert.match(u, /b : out std_logic/);
  });

  it("connects ports: reuses a signal, or declares a typed one", () => {
    let r = E.connect(base, "U1", "q", "U2", "q");
    valid(r.text);
    assert.equal(r.signal, "x");
    assert.match(r.text, /U2 : CPU port map \( clk => clk, q => x \);/);
    r = E.connect(base, "U2", "a", "U1", "b");
    valid(r.text);
    assert.match(r.text, /signal a : std_logic_vector\(7 downto 0\);/);
    assert.match(r.text, /b => a\n/);
    r = E.connect(base, "U2", "q", "U1", "a"); // bus vs vector: leave the type to the ports
    assert.match(r.text, /signal q;/);
  });

  it("adds a component with an instance, and renames both kinds of names", () => {
    const t = E.addComponent(base, "Filter", "U_F");
    valid(t);
    assert.match(t, /end component;\n    component Filter is\n    end component;/);
    assert.match(t, /U_F : Filter port map \( \);/);
    const r = E.renameInstance(base, "U1", "U_CPU");
    valid(r);
    assert.match(r, /U_CPU \( position/);
    const c = E.renameComponent(base, "CPU", "Proc");
    valid(c);
    assert.match(c, /end component Proc;/);
    assert.equal((c.match(/: Proc port map/g) || []).length, 2);
    assert.throws(() => E.renameInstance(base, "U1", "U2"), /already used/);
  });

  it("removes an instance and its layout line", () => {
    const t = E.removeInstance(base, "U1");
    valid(t);
    assert.doesNotMatch(t, /\bU1\b/);
  });
});
