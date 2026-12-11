// Standard Component Library (spec §5). MVP shortlist only.
import { ComponentDecl, PortDecl, PortDirection, SymbolKind, TypeRef } from "./model";

const NOLOC = { line: 0, col: 0 };
const SL: TypeRef = { kind: "std_logic" };
const VEC: TypeRef = { kind: "std_logic_vector" }; // unconstrained: any width
const BUS: TypeRef = { kind: "bus" };
const ANA: TypeRef = { kind: "analog" };

const p = (name: string, dir: PortDirection, type: TypeRef): PortDecl => ({ name, dir, type, loc: NOLOC });

function entry(
  name: string,
  group: string,
  category: string,
  symbol: SymbolKind,
  description: string,
  ports: PortDecl[],
): ComponentDecl {
  return { name, ports, loc: NOLOC, builtin: { group, category, symbol, description } };
}

const DL = "Digital Logic";
const CE = "Circuit & Electronic";
const SF = "System & FPGA";

const gate2 = (kind: SymbolKind, label: string) =>
  entry(`gate-${kind}`, DL, "Logic gates", kind, `2-input ${label} gate`, [
    p("a", "in", SL),
    p("b", "in", SL),
    p("y", "out", SL),
  ]);

const ENTRIES: ComponentDecl[] = [
  gate2("and", "AND"),
  gate2("or", "OR"),
  gate2("nand", "NAND"),
  gate2("nor", "NOR"),
  gate2("xor", "XOR"),
  gate2("xnor", "XNOR"),
  entry("gate-not", DL, "Logic gates", "not", "Inverter", [p("a", "in", SL), p("y", "out", SL)]),
  entry("gate-buf", DL, "Logic gates", "buf", "Buffer", [p("a", "in", SL), p("y", "out", SL)]),
  entry("dff", DL, "Sequential", "dff", "D flip-flop", [p("d", "in", SL), p("clk", "in", SL), p("q", "out", SL)]),
  entry("mux", DL, "Digital functions", "mux", "2:1 multiplexer", [
    p("in0", "in", SL),
    p("in1", "in", SL),
    p("sel", "in", SL),
    p("y", "out", SL),
  ]),

  entry("opamp", CE, "Analog functions", "opamp", "Operational amplifier", [
    p("in_p", "in", ANA),
    p("in_n", "in", ANA),
    p("out", "out", ANA),
  ]),
  entry("adc", CE, "Data conversion", "adc", "Analog-to-digital converter", [
    p("ain", "in", ANA),
    p("clk", "in", SL),
    p("dout", "out", VEC),
  ]),
  entry("dac", CE, "Data conversion", "dac", "Digital-to-analog converter", [
    p("din", "in", VEC),
    p("clk", "in", SL),
    p("aout", "out", ANA),
  ]),
  entry("amplifier", CE, "Analog functions", "amplifier", "Amplifier / gain stage (LNA, PGA, buffer amp)", [
    p("in", "in", ANA),
    p("out", "out", ANA),
  ]),
  entry("comparator", CE, "Analog functions", "comparator", "Comparator with digital output", [
    p("in_p", "in", ANA),
    p("in_n", "in", ANA),
    p("out", "out", SL),
  ]),
  entry("filter-lp", CE, "Analog functions", "filter-lp", "Low-pass filter", [p("in", "in", ANA), p("out", "out", ANA)]),
  entry("filter-hp", CE, "Analog functions", "filter-hp", "High-pass filter", [p("in", "in", ANA), p("out", "out", ANA)]),
  entry("filter-bp", CE, "Analog functions", "filter-bp", "Band-pass filter", [p("in", "in", ANA), p("out", "out", ANA)]),
  entry("summer", CE, "Analog functions", "summer", "Summing junction", [
    p("a", "in", ANA),
    p("b", "in", ANA),
    p("y", "out", ANA),
  ]),
  entry("switch", CE, "Analog functions", "switch", "Analog switch with digital control", [
    p("in", "in", ANA),
    p("ctrl", "in", SL),
    p("out", "out", ANA),
  ]),
  entry("mixer", CE, "RF & timing", "mixer", "Frequency mixer", [
    p("rf", "in", ANA),
    p("lo", "in", ANA),
    p("if", "out", ANA),
  ]),
  entry("oscillator", CE, "RF & timing", "oscillator", "Oscillator / clock source", [p("out", "out", ANA)]),
  entry("antenna", CE, "RF & timing", "antenna", "Antenna", [p("rf", "inout", ANA)]),
  entry("sensor", CE, "Sensors", "sensor", "Sensor / transducer (physical quantity in, signal out)", [
    p("out", "out", ANA),
  ]),
  entry("battery", CE, "Power", "battery", "Battery / power source", [p("vout", "out", ANA)]),
  entry("regulator", CE, "Power", "regulator", "Linear regulator (LDO)", [
    p("vin", "in", ANA),
    p("en", "in", SL),
    p("vout", "out", ANA),
    p("pgood", "out", SL),
  ]),
  entry("dcdc", CE, "Power", "dcdc", "DC/DC switching converter", [
    p("vin", "in", ANA),
    p("en", "in", SL),
    p("vout", "out", ANA),
  ]),

  entry("cpu", SF, "Processing", "block", "Processor", [
    p("clk", "in", SL),
    p("reset_n", "in", SL),
    p("irq", "in", SL),
    p("data", "inout", BUS),
    p("addr", "out", BUS),
  ]),
  entry("fpga", SF, "Processing", "block", "FPGA device", [
    p("clk", "in", SL),
    p("reset_n", "in", SL),
    p("adc_in", "in", VEC),
    p("gpio", "inout", BUS),
    p("mem", "inout", BUS),
    p("host", "inout", BUS),
  ]),
  entry("memory", SF, "Memory", "block", "Memory device", [
    p("clk", "in", SL),
    p("addr", "in", BUS),
    p("data", "inout", BUS),
  ]),
  entry("axi-dma", SF, "FPGA IP", "block", "AXI DMA engine", [
    p("clk", "in", SL),
    p("reset_n", "in", SL),
    p("s_axis", "in", BUS),
    p("s_axi_lite", "inout", BUS),
    p("m_axi", "inout", BUS),
    p("irq", "out", SL),
  ]),
  entry("pll", SF, "FPGA IP", "block", "Phase-locked loop", [
    p("clk_in", "in", SL),
    p("reset", "in", SL),
    p("clk_out0", "out", SL),
    p("clk_out1", "out", SL),
    p("locked", "out", SL),
  ]),
];

const REGISTRY = new Map(ENTRIES.map((e) => [e.name, e]));

export function lookupBuiltin(name: string): ComponentDecl | undefined {
  return REGISTRY.get(name);
}

/** Library names that carry an icon (usable with `symbol:`). */
export function iconNames(): string[] {
  return ENTRIES.filter((e) => e.builtin!.symbol !== "block").map((e) => e.name);
}

/**
 * Icon for `symbol: <name>`: a library name with an icon (e.g. `amplifier`, `gate-and`),
 * or a bare symbol kind (e.g. `and`, `opamp`).
 */
export function resolveIcon(name: string): SymbolKind | undefined {
  const n = name.toLowerCase();
  const byName = REGISTRY.get(n)?.builtin?.symbol;
  if (byName && byName !== "block") return byName;
  const byKind = ENTRIES.find((e) => e.builtin!.symbol === n)?.builtin?.symbol;
  return byKind && byKind !== "block" ? byKind : undefined;
}

export function listBuiltins(): ComponentDecl[] {
  return [...ENTRIES];
}
