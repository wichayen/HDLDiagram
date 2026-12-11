# EngDraw Obsidian Plugin

## Product & Technical Specification — v0.2

**Status:** Updated design baseline  
**Target platform:** Obsidian  
**Primary language:** TypeScript  
**Document purpose:** Define the product direction, initial DSL, architecture, and implementation plan for EngDraw.

---

## 1. Project Overview

EngDraw is an Obsidian plugin for creating engineering-oriented diagrams from text.

The initial product focuses on three diagram categories:

1. **System Block Diagram** — high-level systems, subsystems, and functional architecture.
2. **Circuit Block Diagram** — functional hardware and circuit architecture. This is not an electrical schematic or PCB design tool.
3. **FPGA Block Diagram** — FPGA-centric architecture showing IP blocks, interfaces, signals, buses, and interconnections.

All three categories use one common structural model and DSL. Profiles may influence default visual styling and validation, but must not create separate diagram engines.

The central interaction model is:

> Describe engineering structure in text, then render it as an engineering diagram.

EngDraw takes inspiration from Mermaid's text-to-diagram workflow and VHDL's structural component declarations, signal declarations, instances, and `port map` concepts. EngDraw is a **VHDL-inspired DSL**, not a VHDL implementation or compiler. It does not need to parse the complete VHDL language.

### 1.1 Product goals

- Create diagrams directly inside Obsidian Markdown notes.
- Make diagrams readable and maintainable as text.
- Explicitly model components, ports, signals, instances, and port mappings.
- Support System, Circuit, and FPGA Block Diagrams with one core.
- Support automatic and manually controlled layout.
- Provide an engineering-oriented visual style.
- Make the DSL straightforward for engineers and AI agents to generate and modify.
- Keep the diagram core independent of Obsidian so it can potentially be reused by other tools.

### 1.2 Non-goals for the initial version

The first version will not implement:

- Electrical schematic capture.
- PCB layout or routing.
- Transistor-, resistor-, or capacitor-level electrical design.
- Full VHDL parsing, elaboration, or code generation.
- Behavioral HDL constructs such as `process` or `generate`.
- Timing analysis, simulation, synthesis, or electrical rule checking.
- Built-in AI provider integration.
- A complete visual editor with drag-and-drop editing.

These may be considered later, but must not complicate the initial core.

---

## 2. Core Design Principles

### 2.1 Text-first

The DSL is the authoritative source of the diagram. The rendered SVG is generated from the DSL and must not become a separate source of truth.

### 2.2 VHDL-inspired structural syntax

EngDraw adopts familiar structural concepts:

- `component` declarations
- `port` declarations
- `signal` declarations
- Component instances
- `port map` associations
- `std_logic` and `std_logic_vector` signal types

The syntax should feel familiar to engineers who know VHDL while remaining a smaller, purpose-built diagram language.

### 2.3 Consistent scope termination

EngDraw uses `end;` to close DSL scopes consistently.

For example:

- `component ... is ... end;`
- `diagram ... { ... end; }` — the exact outer wrapper punctuation is part of EngDraw grammar and may be finalized in parser implementation.
- The body section is closed with `end;`.

This is an intentional EngDraw language rule. It is **not fully interchangeable with standard VHDL**: in standard VHDL, a component declaration is normally closed with `end component;`. EngDraw chooses the shorter generic terminator for consistency across its own scopes.

### 2.4 Separate structure from presentation

Hardware or functional structure must be represented independently from visual layout.

- A component declaration describes the ports exposed by a component.
- An instance creates a particular use of that component.
- A signal describes a named connection.
- A port map associates an instance port with a signal.
- Layout describes where instances appear and how the diagram is arranged.

Changing layout must not change the meaning of the diagram.

### 2.5 Visual-first initial implementation

The first priority is to make the DSL render correct, readable diagrams. Avoid adding semantic features before the basic visual model has been validated.

Initial scope deliberately excludes optional semantic attributes such as `role` and `protocol`. Reconsider them only after practical diagrams demonstrate a clear need.

### 2.6 AI-friendly syntax

The language should be:

- Predictable and consistent.
- Explicit rather than dependent on implicit inference.
- Easy to parse and validate.
- Easy to edit incrementally.
- Supported by clear diagnostics with line and column locations.

### 2.7 Extensible core

The parser, semantic model, layout engine, and renderer should be independent modules. Obsidian-specific code should act as an adapter around the core.

---

## 3. Diagram Profiles

A diagram begins with a `diagram` declaration and selects a profile.

```text
diagram "FPGA Board" {
    profile: fpga

    // Diagram content
    end;
}
```

Initial profiles:

| Profile | Purpose |
|---|---|
| `system` | System Block Diagram and functional architecture |
| `circuit` | Circuit Block Diagram and functional hardware architecture |
| `fpga` | FPGA Block Diagram, IP architecture, interfaces, and interconnects |

The profile selects default styling and may enable profile-specific validation later. All profiles share the same component, port, signal, instance, and layout model.

---

## 4. DSL Specification

The examples in this section define the proposed v0.2 syntax. The exact grammar, whitespace rules, comments, and error-recovery behavior must be finalized during implementation and documented in tests.

### 4.1 Component declaration

A component declaration defines a reusable component and its ports. Use the VHDL-inspired `component ... is` form.

```text
component ADC_Interface is
    port (
        adc_clk  : in  std_logic;
        adc_data : out std_logic_vector(11 downto 0)
    );
end;
```

Rules:

- Use the keyword `component`, not `block`, for component definitions.
- Use `is` after the component name.
- Declare ports inside `port (...)`.
- Use `in`, `out`, or `inout` for port direction.
- Use `end;` to close the component declaration in EngDraw.
- Component names identify reusable definitions.

The initial implementation should support user-defined components. Built-in component library support can be added incrementally. A built-in component name may resolve to a predefined visual symbol; custom components should default to a conventional rectangle.

### 4.2 Port declaration

A port describes a connection point exposed by a component.

Initial directions:

- `in`
- `out`
- `inout`

Initial digital types:

- `std_logic`
- `std_logic_vector(width/range)`

Examples:

```text
port (
    clk      : in  std_logic;
    ready    : out std_logic;
    data_in  : in  std_logic_vector(7 downto 0);
    data_out : out std_logic_vector(15 downto 0)
);
```

For `std_logic_vector`, support VHDL-style ranges such as:

- `std_logic_vector(7 downto 0)`
- `std_logic_vector(0 to 7)`

The first implementation should focus on these digital types. Do not imply that `std_logic` models analog electrical behavior. Analog/electrical modeling is outside the initial type system.

Additional port properties such as active polarity, side, role, or protocol may be considered later, but are not part of the initial DSL.

### 4.3 Signal declaration

Signals are named connections shared by component instances.

```text
signal adc_clk  : std_logic;
signal sys_clk  : std_logic;
signal adc_data : std_logic_vector(11 downto 0);
signal fir_data : std_logic_vector(15 downto 0);
```

Initial signal types are limited to:

- `std_logic`
- `std_logic_vector(...)`

A signal is a logical connection net. The renderer may draw one or more connected line segments to represent it.

The language must not silently merge signals with different names.

### 4.4 Component instances and port map

Instances are created in the `begin` section. The instance syntax follows the familiar VHDL form, without a `block` or `component` keyword before the component name.

```text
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

end;
```

Interpretation:

- `U_ADC` and `U_FIR` are instance names.
- `ADC_Interface` and `FIR_Filter` refer to component declarations.
- The name on the left side of `=>` is a port on the referenced component.
- The name on the right side of `=>` is a declared signal.
- Multiple instances can connect to the same signal by mapping to the same signal name.

### 4.5 Complete example

```text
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

    end;
}
```

This example illustrates syntax and structure. It is not intended to represent a complete electrically or functionally validated receiver design; for example, clock sources and downstream consumers would need to be added for a complete architecture.

### 4.6 Scope termination

Use `end;` consistently for EngDraw scopes, including component declarations and the `begin` body.

Do not require users to write `end component;` or `end architecture;` in EngDraw. This is a deliberate DSL simplification, not a claim of exact VHDL compatibility.

### 4.7 Port-map validation rules

The semantic validator must check:

1. The referenced component declaration exists.
2. Instance names are unique within the diagram scope.
3. Every mapped port exists in the referenced component.
4. Every mapped signal has been declared.
5. A port is not mapped more than once in the same instance.
6. Signal and port types are compatible.
7. Vector widths and ranges are compatible according to the finalized type rules.
8. Direction rules are valid.

Initial conservative direction rules:

- `out` ports drive a signal.
- `in` ports consume a signal.
- `inout` ports may both drive and consume a signal.
- Multiple output drivers on one signal should produce a validation warning or error according to the finalized MVP rule.
- An unconnected input port should produce a warning, not necessarily a fatal parse error.

The parser must distinguish syntax errors from semantic validation errors.

---

## 5. Component Library

EngDraw should support both custom component declarations and a gradually expanding built-in component library.

### 5.1 Custom components

Custom components are declared by the user with `component ... is ... end;`. Their default visual representation is a rectangle with labeled ports.

### 5.2 Built-in components

Built-in components may use predefined symbols associated with their component names. For example:

- `gate-and` → AND gate symbol
- `gate-or` → OR gate symbol
- `opamp` → operational amplifier symbol
- `mux` → multiplexer symbol
- `fpga` → FPGA-style block symbol

The normal user syntax should not require separate `type:` or `symbol:` attributes merely to select a standard built-in symbol. The component library resolves the visual representation from the component identity.

The initial implementation should not attempt to provide an exhaustive library. Start with a small set that validates the symbol, port, and connection rendering model. Expand based on real diagram needs.

### 5.3 Initial candidate categories

- Logic gates: AND, OR, NOT, NAND, NOR, XOR, XNOR, buffer.
- Sequential logic: D flip-flop, latch, register, counter.
- Digital functions: mux, demux, decoder, encoder, comparator, adder, FIFO, RAM, ROM.
- Circuit functions: op-amp, comparator, amplifier, filter, ADC, DAC.
- System components: CPU, MCU, FPGA, SoC, DSP, memory, sensor, actuator, oscillator, power supply, connector.
- Interfaces: UART, SPI, I2C, USB, Ethernet, PCIe, CAN, HDMI, GPIO, JTAG.
- FPGA/IP functions: AXI interconnect, AXI DMA, AXI FIFO, BRAM controller, DDR controller, PLL, reset controller, frame buffer, FFT, FIR filter, custom IP.

This list is a candidate library roadmap, not a requirement to implement every item in the MVP.

---

## 6. Layout Specification

EngDraw uses **Hybrid Layout**: automatic layout is the default, while users can manually position and lock selected instances.

Layout data is separate from component and signal declarations.

### 6.1 Layout declaration

```text
layout {
    mode: hybrid
    direction: left-to-right

    node U_ADC {
        position: 100, 150
        locked: true
    }

    node U_FIR {
        position: auto
    }
}
```

### 6.2 Layout behavior

| Setting | Behavior |
|---|---|
| `position: auto` | Position is calculated by the layout engine |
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

The exact behavior when locked nodes make a layout impossible must be documented and tested.

### 6.3 Direction

Initial layout directions:

- `left-to-right`
- `right-to-left`
- `top-to-bottom`
- `bottom-to-top`

### 6.4 Connection routing

Engineering style should use orthogonal routing by default.

Potential routing modes:

- `orthogonal`
- `straight`
- `polyline`

Orthogonal routing is preferred because it resembles conventional hardware architecture documentation.

---

## 7. Engineering Visual Style

The default appearance should resemble professional engineering documentation rather than a decorative infographic.

### 7.1 Visual requirements

- Clear component symbols and rectangular custom components.
- Consistent component spacing and alignment.
- Small corner radius or square corners for custom blocks.
- Visible port connection points.
- Signal names displayed near connection lines.
- Orthogonal connection routing by default.
- Bus connections visually distinguishable from single-bit signals.
- Profile-aware visual styling for system, circuit, and FPGA diagrams.
- Grid and snap-to-grid support in a future visual editor.
- Light and dark theme compatibility.

### 7.2 Component symbols

Where a built-in component has a recognized engineering symbol, use that symbol as its default visual representation. Custom components should use a consistent rectangular block.

The diagram must remain readable without color. Color must not be the only way to communicate meaning.

### 7.3 Rendering

Use SVG for rendering.

SVG is preferred because individual components, ports, labels, and connections can be represented as separate elements. This supports zooming and future interaction.

---

## 8. Technical Architecture

The core diagram engine must not depend on Obsidian APIs.

### 8.1 High-level pipeline

```text
Markdown code block: engdraw
          |
          v
     DSL Parser
          |
          v
 Semantic Validator
          |
          v
  Unified Diagram Model
          |
          v
    Layout Engine
          |
          v
    SVG Renderer
          |
          v
   Obsidian Preview
```

### 8.2 Proposed source structure

```text
engdraw/
├── src/
│   ├── main.ts
│   ├── obsidian/
│   │   ├── codeblock-processor.ts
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
│   │   └── connection-validator.ts
│   │
│   ├── model/
│   │   ├── diagram.ts
│   │   ├── component.ts
│   │   ├── port.ts
│   │   ├── signal.ts
│   │   ├── instance.ts
│   │   └── layout.ts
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
│   │   ├── symbol-library.ts
│   │   ├── port-renderer.ts
│   │   └── signal-renderer.ts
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
| Auto layout | ELK.js |
| Rendering | SVG |
| Build | esbuild |

Keep the parser and renderer testable without launching Obsidian.

### 8.4 Unified Diagram Model

The parser should produce a normalized model. The layout engine and renderer should consume this model rather than parsing DSL text themselves.

The model should represent at least:

- Diagram metadata and profile.
- Component declarations.
- Port definitions and directions.
- Signal declarations and types.
- Instances.
- Port-to-signal mappings.
- Built-in component/symbol references.
- Layout mode and direction.
- Explicit node positions and lock states.

The model should preserve identifiers and enough source-location information to report useful diagnostics.

---

## 9. Obsidian Integration

### 9.1 Markdown syntax

Users embed diagrams in notes using a fenced code block:

````markdown
```engdraw
diagram "FPGA Board" {
    profile: fpga

    // EngDraw DSL
    end;
}
```
````

### 9.2 Initial view behavior

- Reading View: render the diagram as SVG.
- Live Preview behavior: initially follow the safest supported Obsidian code-block processing approach; do not promise full inline editing until verified.
- Editing the source block updates the rendered diagram when Obsidian refreshes the preview.
- Parse and validation errors should be displayed clearly without crashing the note.

### 9.3 Plugin commands

Potential commands for later milestones:

- `EngDraw: Refresh Diagram`
- `EngDraw: Open Visual Editor`
- `EngDraw: Export Diagram`

The first MVP only needs code-block rendering and useful error output.

---

## 10. AI Compatibility

AI integration is a product goal, but not a dependency of the first MVP.

The DSL should be designed so an AI agent can generate and modify it reliably.

Requirements:

- Explicit declarations.
- Stable and predictable syntax.
- Clear validation messages.
- No unnecessary implicit behavior.
- A concise language reference with valid examples.
- A small set of canonical examples that can be supplied to an AI agent.

Future AI capabilities may include:

- Generate a diagram from a natural-language description.
- Add or remove component instances and mappings.
- Explain an existing diagram.
- Detect missing or inconsistent connections.
- Suggest layout improvements.

AI must edit the DSL source rather than directly manipulating rendered SVG as the source of truth.

---

## 11. Development Roadmap

### Phase 1 — Core text-to-diagram MVP

- Create the Obsidian plugin scaffold.
- Register the `engdraw` code block processor.
- Finalize the minimum DSL grammar.
- Parse diagram, component, port, signal, instance, and port map declarations.
- Implement the `end;` scope-termination rule.
- Build the unified diagram model.
- Validate component references and basic port mappings.
- Render custom components, ports, and signal connections as SVG.
- Provide clear syntax and validation errors.

**Exit criterion:** A user can write a complete FPGA-oriented example in a Markdown note and see a correct basic block diagram.

### Phase 2 — Engineering diagram support

- Improve port placement.
- Add vector width and signal-type validation.
- Add bus visual treatment.
- Add clock and reset visual treatments only if needed by the rendered examples.
- Add orthogonal connection routing.
- Add system, circuit, and FPGA profile styling.
- Introduce a small initial set of built-in component symbols.
- Improve grouping and larger diagrams.

**Exit criterion:** EngDraw can represent practical System, Circuit, and FPGA Block Diagrams clearly.

### Phase 3 — Hybrid layout and visual editing

- Integrate automatic layout.
- Persist explicit positions.
- Support locked nodes.
- Add zoom and pan.
- Add drag-and-drop positioning.
- Add grid and snap-to-grid.
- Ensure visual changes update layout source without modifying structural declarations.

**Exit criterion:** Users can combine text editing and visual positioning without losing structural information.

### Phase 4 — AI and extensibility

- Publish a stable DSL reference.
- Provide AI-oriented examples and validation output.
- Support AI-assisted generation and modification.
- Consider a standalone core library or CLI.
- Evaluate additional profiles and semantic attributes only after the core is stable.

---

## 12. MVP Acceptance Criteria

The first release is acceptable when all of the following work:

1. An Obsidian note can contain a fenced `engdraw` code block.
2. The plugin recognizes and parses a valid diagram.
3. A diagram can select `system`, `circuit`, or `fpga` profile.
4. A component declaration can declare multiple ports using `component ... is` and `port (...)`.
5. Component declarations can be closed using `end;`.
6. A diagram can declare named `std_logic` and `std_logic_vector` signals.
7. Multiple instances can refer to the same component declaration.
8. An instance can map its ports to declared signals using `port map`.
9. The parser accepts the chosen `end;` convention consistently.
10. Shared signals are rendered as shared connections.
11. Unknown components, ports, or signals produce understandable errors.
12. Basic direction and vector-width mismatches are detected.
13. Custom components render as readable blocks.
14. The diagram renders as SVG in Reading View.
15. Invalid DSL does not crash Obsidian.
16. The core parser and validator can be tested independently from Obsidian.

---

## 13. Open Design Decisions

The following details should be resolved during implementation rather than silently assumed:

- Exact grammar implementation and error-recovery behavior.
- Exact punctuation and closure rules for the outer `diagram` wrapper.
- Whether component declarations are local to a diagram or can be reused from external files.
- How built-in component names are registered and how users may extend the library.
- Which built-in symbols are included in the first usable release.
- Whether hierarchical component instances are included in the MVP or deferred.
- Exact rules for multiple drivers and unconnected ports.
- Whether signal branching is drawn as a shared junction or as visually separate branches.
- Whether vector compatibility is based on width only or exact index range.
- Whether layout coordinates are stored in pixels or abstract diagram units.
- Whether a visual editor modifies the original DSL directly or uses a structured editing layer.

For the initial implementation, prefer the simplest approach that preserves a clear path to future compatibility.

---

## 14. Final Product Direction

EngDraw is an **engineering-focused, text-first diagramming plugin for Obsidian**.

Its distinguishing idea is to combine:

- Mermaid-like text-based diagram authoring.
- VHDL-inspired component declarations, instances, and port mapping.
- Familiar digital signal types such as `std_logic` and `std_logic_vector`.
- One common model for System, Circuit, and FPGA Block Diagrams.
- Built-in engineering symbols alongside custom components.
- Hybrid automatic and manual layout.
- Engineering-oriented SVG rendering.
- An AI-friendly language that can be generated and maintained by humans or AI agents.

The first objective is not to build a general-purpose drawing application. It is to make structured engineering diagrams easy to write, validate, render, and maintain inside technical documentation.
