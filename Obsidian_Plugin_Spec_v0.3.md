# HDLDiagram Obsidian Plugin

## Product & Technical Specification — v0.3

**Status:** Updated design baseline
**Target platform:** Obsidian
**Primary language:** TypeScript
**Document purpose:** Define the product direction, the HDLDiagram language, the Standard Component Library, architecture, and implementation plan for HDLDiagram.

---

## 0. Changes from v0.2

| Area | v0.2 | v0.3 |
|---|---|---|
| Naming | Plugin and language both called "EngDraw"; code fence `engdraw` | Plugin and language both called **HDLDiagram**; code fence `hdldiagram`; "EngDraw" retired (§1.1) |
| Signal types | `std_logic`, `std_logic_vector` | Adds **`bus`**, a visual-only Diagram Bus type (§4.3) |
| Signal rendering | Bus "visually distinguishable" (unspecified) | Fixed visual rules for each type: normal line / thick line + width label / hollow block arrow with arrowheads at receiving ports (§7.2) |
| Component library | Short candidate list | **Standard Component Library**: 3 groups, component definition = ports + symbol, MVP shortlist, built-in vs. custom resolution (§5) |
| Built-in usage | Implied | Built-in components can be instantiated **without** a local `component` declaration (§4.5, §5.4) |
| Name conflicts | Not addressed | Resolution rule for custom vs. built-in names (§5.5) |
| Validation | Types: `std_logic`, `std_logic_vector` | Adds `bus` compatibility and direction rules (§4.8) |
| Architecture | — | Adds `library/` module (§8.2) |
| Signal type | Required | Optional: `signal x;` takes its type from the connected ports (§4.4) |
| Profile | `profile: x` at the top of the diagram | `profile : x;` in the layout block; default `system` (§3) |
| Structure | `diagram "..." { ... }`, every scope closed with `end;` | **VHDL architecture style**: `diagram "..." is` / `begin` / `end diagram;`, `end component;`, `layout is ... end layout;` (§2.3, §4.1, §6.1) |
| Presentation style | — | **(Proposed)** `style : simple;` and per-instance `label` (§6.5) |
| Coarse placement | — | **(Proposed)** per-instance `column`, `row`, `region`, `size` (§6.6) |

Decisions marked **(Proposed)** were not finalized in the design discussion and should be confirmed before implementation.

---

## 1. Project Overview

HDLDiagram is an Obsidian plugin for creating engineering-oriented diagrams from text.

The initial product focuses on three diagram categories:

1. **System Block Diagram** — high-level systems, subsystems, and functional architecture.
2. **Circuit Block Diagram** — functional hardware and circuit architecture. This is not an electrical schematic or PCB design tool.
3. **FPGA Block Diagram** — FPGA-centric architecture showing IP blocks, interfaces, signals, buses, and interconnections.

All three categories use one common structural model and one language. Profiles may influence default visual styling and validation, but must not create separate diagram engines.

The central interaction model is:

> Describe engineering structure in text, then render it as an engineering diagram.

HDLDiagram takes inspiration from Mermaid's text-to-diagram workflow and from VHDL's structural concepts: component declarations, signal declarations, instances, and `port map`. The HDLDiagram language is a **VHDL-inspired DSL**, not a VHDL implementation or compiler. It does not parse the complete VHDL language.

### 1.1 Naming

**HDLDiagram** is the only product name. It is used for the plugin, the language, and the code fence:

| Usage | Name |
|---|---|
| Obsidian plugin / product | **HDLDiagram** |
| Domain-specific language (DSL) | **HDLDiagram** (write "HDLDiagram language" when the distinction matters) |
| Markdown code-fence identifier | `hdldiagram` |
| Command prefix | `HDLDiagram:` |

The former working name "EngDraw" is retired and must not be used.

Official description:

> **HDLDiagram** — a VHDL-inspired language for describing and visualizing engineering diagrams.

Documentation must always state that HDLDiagram is for **diagram description, not hardware synthesis**. The "HDL" in the name refers to the familiar structural style, not to synthesizable hardware description.

### 1.2 Product goals

- Create diagrams directly inside Obsidian Markdown notes.
- Make diagrams readable and maintainable as text.
- Explicitly model components, ports, signals, instances, and port mappings.
- Support System, Circuit, and FPGA Block Diagrams with one core.
- Provide a ready-to-use Standard Component Library with engineering symbols.
- Support automatic and manually controlled layout.
- Provide an engineering-oriented visual style.
- Make the DSL straightforward for engineers and AI agents to generate and modify.
- Keep the diagram core independent of Obsidian so it can be reused by other tools (e.g., a future CLI).

### 1.3 Non-goals for the initial version

The first version will not implement:

- Electrical schematic capture.
- PCB layout or routing.
- Transistor-, resistor-, or capacitor-level electrical design.
- Full VHDL parsing, elaboration, or code generation.
- Behavioral HDL constructs such as `process` or `generate`.
- Timing analysis, simulation, synthesis, or electrical rule checking.
- Bus protocol modeling (AXI, SPI, etc.) or bus grouping/splitting semantics.
- Built-in AI provider integration.
- A complete visual editor with drag-and-drop editing.

These may be considered later, but must not complicate the initial core.

---

## 2. Core Design Principles

### 2.1 Text-first

The HDLDiagram source is the authoritative source of the diagram. The rendered SVG is generated from it and must not become a separate source of truth.

### 2.2 VHDL-inspired structural syntax

HDLDiagram adopts familiar structural concepts:

- `component` declarations
- `port` declarations
- `signal` declarations
- Component instances
- `port map` associations
- `std_logic` and `std_logic_vector` types

It adds one diagram-specific type, `bus` (§4.3), which has no VHDL equivalent.

The syntax should feel familiar to engineers who know VHDL while remaining a smaller, purpose-built diagram language.

### 2.3 Consistent scope termination

HDLDiagram follows the shape of a VHDL `architecture`, so a VHDL engineer can read and write it without learning new delimiters:

- `diagram "..." is` … `begin` … `end diagram;` (like `architecture ... of ... is` … `begin` … `end architecture;`)
- `component ... is` … `end component;`
- `layout is` … `end layout;`

As in VHDL, the keyword and name after `end` are optional: `end;`, `end component;` and `end component Foo;` are all accepted. Every statement ends with `;`. There are no braces.

### 2.4 Separate structure from presentation

Structure must be represented independently from visual layout.

- A component declaration describes the ports exposed by a component.
- An instance creates a particular use of that component.
- A signal describes a named connection.
- A port map associates an instance port with a signal.
- Layout describes where instances appear and how the diagram is arranged.

Changing layout must not change the meaning of the diagram.

### 2.5 Visual-first initial implementation

The first priority is to render correct, readable diagrams. Avoid adding semantic features before the basic visual model has been validated.

Initial scope deliberately excludes optional semantic attributes such as `role` and `protocol`. The `bus` type follows this principle: it is a visual connection type, not a protocol or electrical model.

### 2.6 AI-friendly syntax

The language should be:

- Predictable and consistent.
- Explicit rather than dependent on implicit inference.
- Easy to parse and validate.
- Easy to edit incrementally.
- Supported by clear diagnostics with line and column locations.

### 2.7 Extensible core

The parser, semantic model, component library, layout engine, and renderer should be independent modules. Obsidian-specific code should act as an adapter around the core.

---

## 3. Diagram Profiles

A diagram selects a profile in its layout block. Without one, the profile is `system`.

```vhdl
diagram "FPGA Board" is
    // declarations
begin
    // instances
end diagram;

layout is
    profile : fpga;
end layout;
```

| Profile | Purpose |
|---|---|
| `system` | System Block Diagram and functional architecture |
| `circuit` | Circuit Block Diagram and functional hardware architecture |
| `fpga` | FPGA Block Diagram, IP architecture, interfaces, and interconnects |

The profile selects default styling and may enable profile-specific validation later. All profiles share the same component, port, signal, instance, library, and layout model. All Standard Component Library groups are available in every profile.

---

## 4. HDLDiagram DSL Specification

The examples in this section define the v0.3 syntax. The exact grammar, whitespace rules, comments, and error-recovery behavior must be finalized during implementation and documented in tests.

### 4.1 Diagram structure

```vhdl
diagram "<title>" is
    <component declarations>               -- optional, any order
    <signal declarations>                  -- optional, any order
begin
    <instances>
end diagram;

<layout block>                             -- optional, see §6
```

- The title is a string or an identifier.
- Component and signal declarations may appear in any order before `begin` (the declarative region).
- The layout block goes after `end diagram;` or in the declarative region; at most one per diagram.
- Comments use `--` (VHDL) or `//` to end of line.

### 4.2 Component declaration

A component declaration defines a custom, reusable component and its ports.

```vhdl
component ADC_Interface is
    port (
        adc_clk  : in  std_logic;
        adc_data : out std_logic_vector(11 downto 0)
    );
end component;
```

Rules:

- Use the keyword `component`, not `block`.
- `is` after the component name is optional, as in VHDL.
- Declare ports inside `port (...)`, separated by `;`, with no `;` after the last port.
- Use `in`, `out`, or `inout` for port direction.
- Close with `end component;` (or `end;`).

Custom components render as rectangles with labeled ports. Built-in components from the Standard Component Library do not need a declaration (§5.4).

### 4.3 Types

HDLDiagram supports three types for ports and signals:

| Type | Meaning | Width | Rendering (§7.2) |
|---|---|---|---|
| `std_logic` | Single-bit digital signal | 1 | Normal line |
| `std_logic_vector(range)` | Multi-bit digital signal | From range | Thick line with width label |
| `bus` | **Diagram Bus** — a visual connection representing a group of signals | Not specified | Hollow block arrow |
| `any` | **(Proposed, implemented)** Port type left open (also written by omitting the type: `x : in;`). Connects to every signal type; gives no type to untyped signals. Ports only (`signal x : any;` = `signal x;`) | Any | As the connected signal |

#### `std_logic_vector`

Supports VHDL-style ranges:

- `std_logic_vector(7 downto 0)`
- `std_logic_vector(0 to 7)`

The width is significant and is displayed on the connection.

#### `bus` — Diagram Bus

```text
signal data_bus : bus;
signal addr_bus : bus;
```

Rules:

- `bus` is a **visual type** only. It expresses "this connection is a bus" without stating width or internal structure.
- `bus` takes no width or range.
- `bus` is **not** tied to any protocol (AXI, SPI, PCIe, etc.). Protocol is a separate concept and is out of scope.
- `bus` is drawn as a **hollow block arrow**. Arrowheads follow the port directions: one at each receiving port (`in` or `inout`), none at an `out` port. So `out` → `in` is a one-way arrow (*Sensor ⇒ MCU*), and `inout` ↔ `inout` has arrowheads at both ends.
- **(Proposed)** This replaces the earlier rule "arrowheads at both ends, always" and the separate `flow` type, which was removed: the arrow is defined by the ports, not by a second type.
- The specification refers to it as a **Diagram Bus**, not an electrical bus, so it is not mistaken for a model of electrical behavior or bus protocol.
- MVP scope: `bus` does not group, split, or reference other signals. Grouped buses (combining or breaking out sub-signals) may be considered later.

Example of a one-way textbook arrow:

```vhdl
component Light_Sensor is port ( level : out bus ); end component;
component MCU          is port ( light : in  bus ); end component;
signal sensor_data;          -- untyped: bus, from the ports; drawn Sensor => MCU
```

Choosing between types:

- Use `std_logic_vector` when the bit width matters to the reader.
- Use `bus` when the reader only needs to see that a bus connection exists, typically in System and FPGA architecture diagrams.

Do not imply that any type models analog electrical behavior. Analog/electrical modeling is outside the type system.

Port properties such as active polarity, side, role, or protocol are not part of the initial DSL.

### 4.4 Signal declaration

Signals are named connections shared by component instances.

```text
signal adc_clk  : std_logic;
signal sys_clk  : std_logic;
signal adc_data : std_logic_vector(11 downto 0);
signal data_bus : bus;
```

The type may be omitted (`signal x;`). The signal then takes the type of the first port it connects to; other ports must match it, or an error names both ports. An untyped signal that connects to no port is `std_logic`.

```vhdl
signal motor_cmd;            -- type from the ports
```

A signal is a logical connection net. The renderer may draw one or more connected line segments to represent it.

The language must not silently merge signals with different names.

### 4.5 Component instances and port map

Instances are created in the `begin` section using the VHDL form. The optional `component` keyword is accepted (`U1 : component FIR_Filter port map (...)`); `entity` is not.

```vhdl
begin

    U_ADC : ADC_Interface
        port map (
            adc_clk  => adc_clk,
            adc_data => adc_data
        );

    U_FIR : FIR_Filter
        port map (
            clk      => sys_clk,
            data_in  => adc_data,
            data_out => fir_data
        );
end diagram;
```

Interpretation:

- `U_ADC` and `U_FIR` are instance names.
- `ADC_Interface` and `FIR_Filter` refer to a component, resolved as described in §5.5: either a local `component` declaration or a Standard Component Library entry.
- The name on the left of `=>` is a port on the referenced component.
- The name on the right of `=>` is a declared signal.
- Multiple instances connect to the same signal by mapping to the same signal name.

### 4.6 Complete example — custom components

```hdldiagram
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
        port map (
            adc_clk  => adc_clk,
            adc_data => adc_data
        );

    U_FIR : FIR_Filter
        port map (
            clk      => sys_clk,
            data_in  => adc_data,
            data_out => fir_data
        );

end diagram;

layout is
    profile : fpga;
end layout;
```

This example illustrates syntax and structure. It is not a complete, validated receiver design.

### 4.7 Complete example — Diagram Bus

```hdldiagram
diagram "CPU and Memory" is
    signal clk      : std_logic;
    signal reset_n  : std_logic;
    signal data_bus : bus;
    signal addr_bus : bus;

    component CPU is
        port (
            clk     : in    std_logic;
            reset_n : in    std_logic;
            data    : inout bus;
            addr    : out   bus
        );
    end component;

    component RAM is
        port (
            data : inout bus;
            addr : in    bus
        );
    end component;
begin
    U_CPU : CPU
        port map (
            clk     => clk,
            reset_n => reset_n,
            data    => data_bus,
            addr    => addr_bus
        );

    U_RAM : RAM
        port map (
            data => data_bus,
            addr => addr_bus
        );
end diagram;
```

`data_bus` connects two `inout` ports, so it has arrowheads at both ends. `addr` is `out` on the CPU and `in` on the RAM, so `addr_bus` is a one-way arrow into the RAM.

### 4.8 Port-map validation rules

The semantic validator must check:

1. The referenced component exists, either declared locally or in the Standard Component Library.
2. Instance names are unique within the diagram.
3. Every mapped port exists in the referenced component.
4. Every mapped signal has been declared.
5. A port is not mapped more than once in the same instance.
6. Signal and port types are compatible (see the table below).
7. Vector widths are compatible according to the finalized type rules.
8. Direction rules are valid.

Type compatibility:

| Port type ↓ / Signal type → | `std_logic` | `std_logic_vector` | `bus` |
|---|---|---|---|
| `std_logic` | ✔ | ✘ error | ✘ error |
| `std_logic_vector` | ✘ error | ✔ if widths match | ✘ error **(Proposed)** |
| `bus` | ✘ error | ✘ error **(Proposed)** | ✔ |

**(Proposed)** Mixing `bus` with `std_logic_vector` is an error in the MVP to keep the rules explicit. Relaxing it (e.g., allowing a vector to attach to a bus) can be revisited after real diagrams show a need.

Direction rules:

- `out` ports drive a signal.
- `in` ports consume a signal.
- `inout` ports may both drive and consume a signal.
- Multiple `out` drivers on one `std_logic` or `std_logic_vector` signal produce a validation warning or error according to the finalized MVP rule.
- **`bus` signals are exempt from driver checks.** Port directions on `bus` ports are accepted and kept in the model, but they do not affect bus rendering or multiple-driver validation.
- An unconnected input port produces a warning, not a fatal error.

The parser must distinguish syntax errors from semantic validation errors.

---

## 5. Standard Component Library

The Standard Component Library is a core part of the product, not an optional add-on. It lets users use common components without declaring them, and lets AI agents choose symbols that match the meaning of a component.

The library is specified **separately from the DSL grammar**: the grammar defines how components are referenced; the library defines which built-in components exist.

### 5.1 Built-in component definition

A library entry is a complete, ready-to-use definition, not just a name. Each entry provides:

| Property | Description |
|---|---|
| Component name | Standard identifier, e.g. `gate-and`, `mux`, `axi-dma` |
| Symbol | Visual symbol used to render the component |
| Default ports | Canonical port names, directions, and types |
| Port configuration | Adjustable width or port count where meaningful (§5.6) |
| Rendering | The renderer selects the symbol automatically from the component name |
| Group / category | Library group used for documentation and lookup |

Users do not need a `symbol` attribute to select a standard symbol. The library resolves the visual representation from the component identity.

### 5.2 Library groups

#### Group 1 — Digital Logic Library

| Category | Components |
|---|---|
| Logic gates | AND, OR, NOT, NAND, NOR, XOR, XNOR, buffer |
| Sequential | DFF, JKFF, latch, register, counter |
| Digital functions | MUX, DEMUX, decoder, encoder, comparator, adder |

#### Group 2 — Circuit & Electronic Library

| Category | Components |
|---|---|
| Analog functions | Op-amp, comparator, amplifier, filter |
| Data conversion | ADC, DAC |
| Passive & discrete | Resistor, capacitor, inductor, diode, transistor — **Future only** |

Passive and discrete components move the product toward electrical schematics and are not part of the MVP.

#### Group 3 — System & FPGA Library

| Category | Components |
|---|---|
| Processing | CPU, MCU, FPGA, SoC, DSP |
| Memory | Memory, RAM, ROM, FIFO |
| FPGA IP | AXI DMA, AXI Interconnect, BRAM, DDR controller, PLL |
| Interfaces | UART, SPI, I2C, USB, Ethernet, PCIe, HDMI |

### 5.3 MVP shortlist

The first usable release includes a small set that validates the symbol, port, and connection rendering model:

| Group | MVP components |
|---|---|
| Digital Logic | Logic gates, D flip-flop, MUX |
| Circuit & Electronic | Op-amp, ADC, DAC |
| System & FPGA | CPU, FPGA, memory, basic FPGA IP (e.g. AXI DMA, PLL) |

Future releases: passive/discrete electronic components, advanced FPGA IP, and additional communication interfaces.

**(Proposed)** Initial canonical names and default ports for the MVP set. Finalize these in the library implementation and document them in the language reference:

| Name | Symbol | Default ports |
|---|---|---|
| `gate-and`, `gate-or`, `gate-nand`, `gate-nor`, `gate-xor`, `gate-xnor` | Standard gate shape | `a : in std_logic`, `b : in std_logic`, `y : out std_logic` |
| `gate-not`, `gate-buf` | Triangle (with bubble for NOT) | `a : in std_logic`, `y : out std_logic` |
| `dff` | D flip-flop box with clock wedge | `d : in std_logic`, `clk : in std_logic`, `q : out std_logic` |
| `mux` | Trapezoid | `in0`, `in1 : in std_logic`, `sel : in std_logic`, `y : out std_logic` |
| `opamp` | Triangle with +/− inputs | `in_p : in`, `in_n : in`, `out : out` |
| `adc` | ADC block | `ain : in`, `clk : in std_logic`, `dout : out std_logic_vector` |
| `dac` | DAC block | `din : in std_logic_vector`, `clk : in std_logic`, `aout : out` |
| `cpu`, `fpga`, `memory` | Labeled block with category styling | Defined per entry; `bus` ports for data/address on `cpu` and `memory` |
| `axi-dma`, `pll` | IP block style | Defined per entry |

Analog ports on `opamp`, `adc`, and `dac` raise a type-system question because only digital types exist (§4.3). This is listed in §13.

### 5.4 Using built-in components

Built-in components are instantiated directly, without a local `component` declaration:

```hdldiagram
diagram "FPGA System" is
    signal clk      : std_logic;
    signal data_in  : std_logic_vector(31 downto 0);
begin

    U_FPGA : fpga
        port map (
            clk => clk
        );

    U_DMA : axi-dma
        port map (
            clk => clk
        );

end diagram;

layout is
    profile : fpga;
end layout;
```

Port names in the `port map` must match the library entry's default ports.

### 5.5 Name resolution and conflicts

When an instance references a component name:

1. If a local `component` declaration with that name exists, use it.
2. Otherwise, if the Standard Component Library has an entry with that name, use it.
3. Otherwise, report an "unknown component" error.

**(Proposed)** A local declaration whose name matches a built-in component overrides the built-in and produces a **warning** (not an error), so that a user can intentionally customize a component while being told about the conflict.

Naming conventions:

- Built-in names are lowercase and may contain hyphens (`gate-and`, `axi-dma`). The lexer must accept hyphens inside component reference identifiers.
- Custom component names follow VHDL-style identifiers (letters, digits, underscores, hyphens), e.g. `ADC_Interface`. Recommended style is PascalCase or Upper_Snake. Letters may also be Thai (U+0E00–0E7F) or Japanese (kana, kanji, half-width katakana), for component, instance, port and signal names alike: `ตัวกรอง`, `センサー1`.
- **(Proposed)** Component names are case-sensitive, so `CPU` (custom) and `cpu` (built-in) do not conflict. Confirm before implementation, because VHDL itself is case-insensitive.

### 5.6 Port configuration

Some built-ins need adjustable width or port count (e.g. a 4-input MUX, a 32-bit register).

**(Proposed)** Use a VHDL-familiar `generic map` on the instance:

```text
U_MUX : mux
    generic map (
        INPUTS => 4,
        WIDTH  => 8
    )
    port map (
        in0 => a, in1 => b, in2 => c, in3 => d,
        sel => sel,
        y   => y
    );
```

The MVP may ship built-ins with fixed default ports only and add `generic map` in Phase 2. The syntax must be confirmed before implementation.

### 5.7 Custom components

Custom components are declared with `component ... is ... end component;` and render as rectangles with labeled ports. Users can always use a custom component when no built-in fits.

#### 5.7.1 Borrowing a library icon: `symbol` **(Proposed)**

HDLDiagram targets conceptual block diagrams, so the library's main value is its **icon**, not its port list. A custom component can borrow an icon and keep its own ports:

```vhdl
component Pre_Amp is
    symbol : amplifier;
    port ( mic : in std_logic; gain : in std_logic; line_out : out std_logic );
end component;
```

Rules:

- `symbol : <name>;` takes a library name that has an icon (`amplifier`, `filter-lp`, `gate-and`, …) or a bare symbol kind (`and`, `opamp`, …). It may appear before or after the port clause.
- Port names, count, directions and types come from the declaration only. The library's default ports do not apply.
- Unknown names are an error that lists valid symbols. System & FPGA entries have no icon and are not valid here.
- When a library component is used directly with a wrong port name, the error suggests `symbol`.

This makes the "ports + symbol" library definition (§5.1) separable. Direct use (§5.4) keeps the default ports as a shortcut.

How users extend the library with their own reusable definitions (for example, a shared library file in the vault) is listed in §13.

---

## 6. Layout Specification

HDLDiagram uses **Hybrid Layout**: automatic layout is the default, and users can manually position and lock selected instances.

Layout data is separate from component and signal declarations.

### 6.1 Layout declaration

```vhdl
layout is                                  -- or: layout of "<title>" is
    mode      : hybrid;
    direction : left-to-right;

    U_ADC ( position => (100, 150), locked => true );
    U_FIR ( position => auto );
end layout;
```

The block holds two kinds of statement:

- Diagram settings: `name : value;` (`profile`, `style`, `mode`, `direction`, `routing`). `profile` lives here because it changes presentation only (§2.4).
- Instance settings: `INSTANCE ( key => value, ... );`, written like a port map. Pairs use parentheses: `(x, y)`, `(W, H)`.
- Port settings: `INSTANCE.PORT ( side => top | bottom | left | right );` puts that port of that instance on the given screen edge, overriding the side its direction would choose. Unknown instance or port, or a port set twice (last wins), is a warning.

The `:` versus `(` after the first name tells the two apart, so an instance may share a name with a setting.

### 6.2 Layout behavior

| Setting | Behavior |
|---|---|
| `position => auto` | Position is calculated by the layout engine |
| `position: x, y` | Explicit position in diagram coordinates |
| `locked: true` | Auto layout must preserve the node position |
| `locked: false` | The layout engine may reposition the node |

Expected hybrid behavior:

1. Automatically arrange all instances initially.
2. Allow the user to move an instance in a future visual editor.
3. Persist the manually selected position in the layout section.
4. Allow an instance to be locked.
5. Re-run auto layout without moving locked instances.
6. Arrange new or unlocked instances around preserved positions as far as the layout engine permits.

The behavior when locked nodes make a layout impossible must be documented and tested.

### 6.3 Direction

- `left-to-right`
- `right-to-left`
- `top-to-bottom`
- `bottom-to-top`

### 6.4 Connection routing

Engineering style uses orthogonal routing by default.

Routing modes:

- `orthogonal` (default)
- `straight`
- `polyline`

Diagram Bus connections must be routed with enough clearance for the block-arrow style and its arrowheads.

### 6.5 Presentation style **(Proposed)**

```vhdl
layout is
    style : simple;                        -- classic (default) | simple
    ARDUINO ( label => "Arduino Uno" );
end layout;
```

| Style | Blocks | Wires |
|---|---|---|
| `classic` (default) | Instance name, component type, pins and port names | Signal labels; arrowheads at `in`/`inout` ports |
| `simple` | Plain box with one centred label and port names inside the edge; unused ports greyed | No signal labels; arrowheads at `in`/`inout` ports |

Rules:

- `style` affects presentation only. Parsing, validation and connectivity do not change.
- The label is the instance's `label` if given, otherwise the instance name with `_` shown as a space.
- Library icons are drawn above the label in `simple` style (§7.3).
- In `simple` style, ports are grouped by neighbour block and spaced so neighbours can be connected by straight arrows where possible.

### 6.6 Coarse placement and size **(Proposed)**

Users say roughly where a block goes, without coordinates. Automatic layout still routes wires and sets spacing.

```vhdl
layout is
    PRESSURE ( row => 1 );
    PSU      ( region => bottom-left );
    USB      ( column => 3 );
    MCU      ( size => (200, 260) );       -- or small | medium | large
end layout;
```

| Setting | Values | Meaning |
|---|---|---|
| `column` | integer ≥ 1 | Column along the flow, counted from the automatic layout (natural longest-path layer) |
| `row` | integer ≥ 1 | Order within its column, across the flow (1 = top in left-to-right) |
| `region` | `left`, `center`, `right`, `top`, `middle`, `bottom`, or a pair such as `top-left` | Screen region. Along the flow it maps to the first / middle / last column; across the flow to first / middle / last in the column. Interpreted in screen terms for every direction. |
| `size` | `(W, H)` or `small` / `medium` / `large` | Minimum block size. Blocks still grow to fit their ports. |

Rules:

- `column` and `row` override the matching part of `region`.
- An explicit `position` (hybrid/manual mode) overrides `column`, `row` and `region` (warning).
- `size` applies to every block, including blocks with a library icon.
- Hints are ordering constraints, not coordinates. Blocks without hints keep their automatic column.

Implementation notes (ELK 0.9):

- Columns map to `elk.partitioning.partition`; `separateConnectedComponents` is off while partitioning is active, and model order follows partitions (ELK fails on partition-crossing edges otherwise).
- In-layer order is applied by reordering the model from the previous pass and setting `crossingMinimization.forceNodeModelOrder`. `positionId` and `inLayerPredOf` have no effect in this version.

---

## 7. Engineering Visual Style

The default appearance should resemble professional engineering documentation rather than a decorative infographic.

### 7.1 Visual requirements

- Recognized engineering symbols for built-in components; rectangular blocks for custom components.
- Consistent component spacing and alignment.
- Small corner radius or square corners for custom blocks.
- Visible port connection points.
- Signal names displayed near connection lines.
- Orthogonal connection routing by default.
- Distinct visual treatment for each signal type (§7.2).
- Profile-aware visual styling for system, circuit, and FPGA diagrams.
- Grid and snap-to-grid in a future visual editor.
- Light and dark theme compatibility.

### 7.2 Signal type rendering

| Type | Line style | Annotation |
|---|---|---|
| `std_logic` | Normal (thin) single line | Signal name |
| `std_logic_vector` | Thick single line | Signal name and **width label** (e.g. `[11:0]` or `12`) |
| `bus` | **Hollow block arrow** (wide double line) | Signal name |

**(Proposed)** Arrowheads follow port direction for **every** type, in every style: one arrowhead at each receiving port (`in` or `inout`), none at an `out` port. `out` → `in` is one-way; `inout` ↔ `inout` has arrowheads at both ends. `std_logic` and `std_logic_vector` use a small filled arrowhead; `bus` uses the hollow block-arrow head. In `style : simple` (§6.5), wire labels are hidden.

Rules:

- The three styles must be distinguishable without color (line weight and line count, not color alone).
- Arrowheads follow port direction for all types: `in` and `inout` ports receive an arrowhead, `out` ports do not.
- When a signal connects more than two instances, each receiving endpoint gets an arrowhead. Junction style follows the general branching decision in §13.
- The width-label format for `std_logic_vector` is finalized in the renderer and applied consistently.

### 7.3 Component symbols

Built-in components use the symbol defined in their library entry (§5.1). Custom components use a consistent rectangular block.

**(Proposed, implemented in the prototype)** Every component renders as the same rectangular block: instance name, component name and labeled ports. A library symbol, from the library entry or from `symbol:` (§5.7.1), is drawn as an **icon inside the block**, between the port labels. Standalone schematic shapes (gate outlines with leads) are not used, because diagrams are conceptual block diagrams rather than schematics. Icons work in every layout direction and in `style: simple` (icon above the label). Pin-name text inside symbols is omitted, since port names are user-defined.

The diagram must remain readable without color. Color must not be the only way to communicate meaning.

### 7.4 Rendering

Use SVG. Individual components, ports, labels, and connections are separate SVG elements, which supports zooming and future interaction.

---

## 8. Technical Architecture

The core diagram engine must not depend on Obsidian APIs.

### 8.1 High-level pipeline

```text
Markdown code block: hdldiagram
          |
          v
   HDLDiagram Parser
          |
          v
 Semantic Validator  <---  Standard Component Library
          |
          v
  Unified Diagram Model
          |
          v
    Layout Engine
          |
          v
    SVG Renderer     <---  Symbol definitions (library)
          |
          v
   Obsidian Preview
```

### 8.2 Proposed source structure

```text
hdldiagram/
├── src/
│   ├── main.ts
│   ├── obsidian/
│   │   ├── codeblock-processor.ts   // registers `hdldiagram`
│   │   └── plugin-settings.ts
│   │
│   ├── parser/
│   │   ├── lexer.ts
│   │   ├── parser.ts
│   │   ├── grammar.ts
│   │   └── diagnostics.ts
│   │
│   ├── validator/
│   │   ├── semantic-validator.ts
│   │   ├── type-checker.ts          // std_logic / vector / bus rules
│   │   └── connection-validator.ts
│   │
│   ├── model/
│   │   ├── diagram.ts
│   │   ├── component.ts
│   │   ├── port.ts
│   │   ├── signal.ts
│   │   ├── types.ts
│   │   ├── instance.ts
│   │   └── layout.ts
│   │
│   ├── library/
│   │   ├── registry.ts              // name resolution (§5.5)
│   │   ├── digital-logic.ts
│   │   ├── circuit-electronic.ts
│   │   └── system-fpga.ts
│   │
│   ├── layout/
│   │   ├── layout-engine.ts
│   │   ├── auto-layout.ts
│   │   ├── hybrid-layout.ts
│   │   └── connection-routing.ts
│   │
│   ├── renderer/
│   │   ├── svg-renderer.ts
│   │   ├── component-renderer.ts
│   │   ├── symbol-renderer.ts
│   │   ├── port-renderer.ts
│   │   └── signal-renderer.ts       // normal / thick / bus styles
│   │
│   └── styles/
│       └── engineering.css
│
├── manifest.json
├── package.json
├── tsconfig.json
└── README.md
```

This is a proposed organization, not a requirement to create every file before the first working prototype.

### 8.3 Technology choices

| Area | Initial recommendation |
|---|---|
| Language | TypeScript |
| Plugin API | Obsidian API |
| Parser | Peggy or Chevrotain; evaluate before choosing |
| Diagram model | Custom TypeScript interfaces |
| Component library | TypeScript data definitions (ports + SVG symbol) |
| Auto layout | ELK.js |
| Rendering | SVG |
| Build | esbuild |

Keep the parser, validator, library, and renderer testable without launching Obsidian.

### 8.4 Unified Diagram Model

The parser produces a normalized model. The layout engine and renderer consume this model and never parse source text themselves.

The model represents at least:

- Diagram metadata and profile.
- Component declarations (custom) and resolved library references (built-in).
- Port definitions, directions, and types.
- Signal declarations and types (`std_logic`, `std_logic_vector` with range, `bus`).
- Instances.
- Port-to-signal mappings.
- Symbol references for built-in components.
- Layout mode and direction.
- Explicit node positions and lock states.

The model preserves identifiers and source locations for diagnostics.

---

## 9. Obsidian Integration

### 9.1 Markdown syntax

Users embed diagrams in notes with a `hdldiagram` fenced code block:

````markdown
```hdldiagram
diagram "FPGA Board" is
    signal clk : std_logic;
begin
    U_FPGA : fpga
        port map (
            clk => clk
        );
end diagram;

layout is
    profile : fpga;
end layout;
```
````

### 9.2 Initial view behavior

- Reading View: render the diagram as SVG.
- Live Preview: follow the safest supported Obsidian code-block processing approach; do not promise inline editing until verified.
- Editing the source block updates the rendered diagram when Obsidian refreshes the preview.
- Parse and validation errors are displayed clearly without crashing the note.

### 9.3 Plugin commands

Potential commands for later milestones:

- `HDLDiagram: Refresh Diagram`
- `HDLDiagram: Open Visual Editor`
- `HDLDiagram: Export Diagram`
- `HDLDiagram: Insert Component from Library`

The first MVP only needs code-block rendering and useful error output.

---

## 10. AI Compatibility

AI integration is a product goal, but not a dependency of the first MVP.

HDLDiagram is designed so an AI agent can generate and modify it reliably:

- Explicit declarations.
- Stable and predictable syntax.
- Clear validation messages.
- No unnecessary implicit behavior.
- A concise language reference with valid examples.
- A machine-readable list of Standard Component Library entries (names, ports, descriptions) that can be supplied to an AI agent.
- A small set of canonical examples.

Future AI capabilities:

- Generate a diagram from a natural-language description.
- Add or remove instances and mappings.
- Explain an existing diagram.
- Detect missing or inconsistent connections.
- Suggest layout improvements.

AI must edit the HDLDiagram source, never the rendered SVG.

---

## 11. Development Roadmap

### Phase 1 — Core text-to-diagram MVP

- Create the Obsidian plugin scaffold.
- Register the `hdldiagram` code block processor.
- Finalize the minimum HDLDiagram grammar.
- Parse diagram, component, port, signal, instance, and port map declarations.
- Implement the VHDL-style scope rules (`is` / `begin` / `end [keyword] [name];`).
- Support `std_logic`, `std_logic_vector`, and `bus` types.
- Build the unified diagram model.
- Implement the library registry and name resolution; include a minimal set of built-ins (at least one gate, `mux`, `cpu`, `fpga`, `memory`).
- Validate component references, basic port mappings, and type compatibility.
- Render custom components, ports, and the three signal styles as SVG.
- Provide clear syntax and validation errors.

**Exit criterion:** A user can write a complete FPGA-oriented example, including a Diagram Bus and a built-in component, in a Markdown note and see a correct basic block diagram.

### Phase 2 — Engineering diagram support

- Complete the MVP library shortlist (§5.3) with symbols and canonical ports.
- Add `generic map` port configuration if confirmed (§5.6).
- Improve port placement.
- Add full vector width validation.
- Add orthogonal connection routing.
- Add system, circuit, and FPGA profile styling.
- Add clock and reset visual treatments only if needed by the rendered examples.
- Improve grouping and larger diagrams.

**Exit criterion:** HDLDiagram can represent practical System, Circuit, and FPGA Block Diagrams clearly.

### Phase 3 — Hybrid layout and visual editing

- Integrate automatic layout.
- Persist explicit positions.
- Support locked nodes.
- Add zoom and pan.
- Add drag-and-drop positioning.
- Add grid and snap-to-grid.
- Ensure visual changes update the layout source without modifying structural declarations.

**Exit criterion:** Users can combine text editing and visual positioning without losing structural information.

### Phase 4 — AI and extensibility

- Publish a stable HDLDiagram language reference and library reference.
- Provide AI-oriented examples and validation output.
- Support AI-assisted generation and modification.
- Extend the library (advanced FPGA IP, interfaces, passive/discrete components).
- Support user-defined library extensions.
- Consider a standalone core library or CLI.
- Evaluate grouped buses, additional profiles, and semantic attributes only after the core is stable.

---

## 12. MVP Acceptance Criteria

The first release is acceptable when all of the following work:

1. An Obsidian note can contain a fenced `hdldiagram` code block.
2. The plugin recognizes and parses a valid diagram.
3. A diagram can select the `system`, `circuit`, or `fpga` profile.
4. A component declaration can declare multiple ports using `component ... is` and `port (...)`, closed with `end component;`.
5. A diagram can declare `std_logic`, `std_logic_vector`, and `bus` signals.
6. Multiple instances can refer to the same component.
7. An instance can reference a built-in library component without a local declaration.
8. An instance can map its ports to declared signals using `port map`.
9. The parser accepts `end;`, `end <keyword>;` and `end <keyword> <name>;` consistently.
10. Shared signals are rendered as shared connections.
11. `std_logic`, `std_logic_vector`, and `bus` render with their distinct styles (§7.2), including the width label and the hollow block arrow with arrowheads at receiving ports.
12. Unknown components, ports, or signals produce understandable errors.
13. Basic direction, type, and vector-width mismatches are detected.
14. Custom components render as readable blocks; built-in components render with their symbols.
15. The diagram renders as SVG in Reading View.
16. Invalid source does not crash Obsidian.
17. The core parser, validator, and library can be tested independently from Obsidian.

---

## 13. Open Design Decisions

Resolve these during implementation rather than assuming silently:

**Language**

- Exact grammar implementation and error-recovery behavior.
- Case sensitivity of identifiers and component names (§5.5).
- Whether `bus` may connect to `std_logic_vector` ports or signals (§4.8, currently proposed as an error).
- Whether grouped buses (combining or splitting signals) are added after the MVP.
- How analog ports on `opamp`, `adc`, `dac` are typed, given that only digital types and `bus` exist (e.g. a future `analog` visual type, or untyped ports).

**Library**

- Final canonical names, ports, and symbols for the MVP shortlist (§5.3).
- `generic map` syntax and which built-ins are configurable (§5.6).
- Whether a local declaration that shadows a built-in is a warning or an error (§5.5).
- How users extend the library and share definitions across notes (e.g. a library file in the vault).
- Whether component declarations can be imported from external files.

**Validation and rendering**

- Exact rules for multiple drivers and unconnected ports.
- Whether vector compatibility is based on width only or exact index range.
- Width-label format for `std_logic_vector` (`[11:0]` vs. `12`).
- Whether signal branching is drawn as a shared junction or as separate branches, including for `bus`.
- Whether hierarchical component instances are included in the MVP or deferred.

**Layout and editing**

- Whether layout coordinates are stored in pixels or abstract diagram units.
- Whether a visual editor modifies the source directly or uses a structured editing layer.

For the initial implementation, prefer the simplest approach that preserves a clear path to future compatibility.

---

## 14. Final Product Direction

HDLDiagram is an **engineering-focused, text-first diagramming plugin for Obsidian** and the VHDL-inspired language it renders.

Its distinguishing idea is to combine:

- Mermaid-like text-based diagram authoring.
- VHDL-inspired component declarations, instances, and port mapping.
- Familiar digital types (`std_logic`, `std_logic_vector`) plus a visual Diagram Bus type (`bus`).
- One common model for System, Circuit, and FPGA Block Diagrams.
- A Standard Component Library of ready-to-use components with engineering symbols, alongside custom components.
- Hybrid automatic and manual layout.
- Engineering-oriented SVG rendering.
- An AI-friendly language that humans and AI agents can generate and maintain.

The first objective is not a general-purpose drawing application. It is to make structured engineering diagrams easy to write, validate, render, and maintain inside technical documentation.
