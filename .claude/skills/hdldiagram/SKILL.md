---
name: hdldiagram
description: Write, fix, explain and review HDLDiagram code: the VHDL-style ```hdldiagram code blocks the HDLDiagram Obsidian plugin renders as System, Circuit and FPGA block diagrams. Use this skill whenever the user wants a block diagram drawn in Obsidian with hdldiagram, asks to turn a system description, schematic idea, image or list of parts into an hdldiagram block, pastes hdldiagram code that shows a syntax/validation error, asks what a piece of hdldiagram syntax means, or wants layout changes (rows, columns, regions, size, style simple/schematic/rtl). Also use it for "block diagram in my vault/note", "diagram แบบ VHDL", or editing the hdldiagram-vault notes of this repo, even if the word hdldiagram is not said.
---

# HDLDiagram

HDLDiagram turns a VHDL-architecture-like description into a conceptual block diagram (not a schematic) inside Obsidian. A diagram is a fenced code block with the language `hdldiagram`. The plugin parses it, validates it, lays it out with ELK and draws an SVG; errors appear under the block with line:column.

The language is small and strict. Most mistakes come from writing real VHDL habits that this language does not have (`entity`, `architecture`, `generic map`, `;` between port-map pairs) or from older syntax (braces, `for ... use`, `flow` type, `profile`). Read `references/syntax.md` for the full grammar before writing anything non-trivial.

## Workflow

1. **Understand the system.** Identify the blocks (components), the connections (signals) and what kind each connection is: one wire (`std_logic`), a multi-bit value (`std_logic_vector(n downto 0)`), or an interface / data flow (`bus`). Ask only if the system itself is unclear; pick sensible names otherwise.
2. **Pick the look.** `style` sets the look: `classic` (default: instance names, types and port names), `simple` (textbook boxes with centred labels and small port names, no wire names; vector wires show `[a:b]`), `schematic` (round pins, net names at each end; for circuits), `rtl` (module frame, clock marks, bit widths on vector wires; for FPGA). There is no `profile` any more. Textbook "A ⇒ B ⇒ C" flow diagrams are usually `style : simple` with `bus` signals from `out` to `in` ports.
3. **Write the block** following the skeleton below.
4. **Validate it** with `scripts/check.mts` (see below) and fix every error. Treat warnings as hints: an unconnected `in` port or an unused signal is often a typo.
5. **Return the code block**, and when editing a note, edit it in place. Briefly say what each part is if the user is learning the syntax.

## Skeleton

```hdldiagram
diagram "Title" is
    component Sensor is
        port ( data : out bus );
    end component;

    component MCU is
        symbol : amplifier;                        -- optional icon from the library
        port (
            din  : in  bus;
            clk  : in  std_logic;
            dout : out std_logic_vector(7 downto 0)   -- no ';' after the last port
        );
    end component;

    signal s_data;                                 -- type optional: taken from the ports
    signal clk : std_logic;
    signal result : std_logic_vector(7 downto 0);
begin
    U_SENSOR : Sensor port map ( data => s_data );
    U_MCU    : MCU    port map ( din => s_data, clk => clk, dout => result );   -- pairs separated by ','
end diagram;

layout is                                          -- optional, after 'end diagram;'
    style   : simple;                              -- classic | simple
    U_MCU ( label => "ESP32", row => 1 );
end layout;
```

## Rules that matter most

- Structure is `diagram <"string" | name> is <declarations> begin <instances> end diagram;` then an optional single `layout is ... end layout;`. `end;` alone is also accepted for every block.
- Keywords are case-insensitive; names are case-sensitive. Comments: `--` or `//`. Names may contain `-` (e.g. `axi-dma`) and may use Thai or Japanese letters (`ตัวกรอง`, `センサー1`); keep the user's language for names when they write in it.
- Port list: `name : in|out|inout type;` with **no `;` after the last port**. Several names may share a line: `a, b : in std_logic`.
- Port map pairs use `=>` and are separated by `,`. Not every port must be mapped.
- Types: `std_logic`, `std_logic_vector(a downto b)` or `(a to b)`, `bus`, and for ports `any` (or no type: `x : in;`), which connects to every signal type and is drawn as the signal's type. There is no `flow` type any more. Otherwise a port and its signal must have the same type (and the same vector width).
- Arrowheads come from port directions, for every type: a head at each `in`/`inout` end, none at `out`. So `out → in` is a one-way arrow, `inout ↔ inout` has heads at both ends. Never try to "set" an arrow some other way.
- A signal connected to only one instance is drawn as a pentagon terminal at the diagram edge; use this for external inputs/outputs like `clk`, `reset_n`.
- `style`, `mode`, `direction`, `routing` live **only** in the layout block.
- Ports sit by direction (`in` input side, `out` output side). To put one elsewhere: `U_MCU.clk ( side => top );` in the layout block (`top`, `bottom`, `left`, `right`, as on screen). Good for clocks/resets on top and power or interrupts at the bottom.
- Related blocks (a power section, a sensor front end) can share a titled frame: `group POWER is U_BATT, U_LDO;` in the layout block, then `POWER ( label => "Power" );`. Member positions count from the group's position.
- Free comments: `note N1 is "Clock domain: 50 MHz\nshared sys_clk";` in the layout block draws free text (no frame; `color` sets the text colour); `N1 ( position => (x, y) );` places it anywhere (without it, notes sit below the drawing). Notes move nothing and take `position`, `size`, `color`.
- Colours: `U_MCU ( color => blue );` tints a block; `clk ( color => red );` (a signal name) draws that signal's wires, arrows and labels in a dark tone of the colour. Use them sparingly to mark important paths (clock, power, data bus). Names only: red, orange, yellow, green, cyan, blue, purple, pink, gray.
- In Obsidian every diagram has an **Edit** button (on hover; in the error box when the code does not render) that opens the visual editor and saves back into the note. Mention it when a user wants to drag blocks or wire things by hand.
- Library blocks: either borrow an icon with `symbol : <name>;` inside your own component (recommended, your own port names), or instantiate the library name directly with its fixed port names (`U1 : amplifier port map ( in => a, out => b );`). System & FPGA entries (`cpu`, `fpga`, `memory`, `axi-dma`, `pll`) have no icon, so they cannot be used as `symbol`. Names and ports: `references/library.md`.
- Not supported: `generic map`, `entity`/`architecture` keywords, braces `{}`, `for ... use` in layout.

## Keeping diagrams readable

Valid code can still draw a cluttered picture. The layout engine routes every connection, and `bus` arrows are wide, so:

- Give `bus` to the few connections that carry the story (data flow, interfaces). Distribution nets that reach many blocks (power rails, clocks, resets, enables) are better as `std_logic`, or left out of a textbook (`style : simple`) diagram entirely: one line from the regulator to the main controller says "powers the system" well enough.
- A signal fanning out to more than about three blocks turns into a tree of lines. If it is not the point of the diagram, drop or shorten it.
- Prefer a clear left-to-right chain; use `row`, `column` and `region` hints for side branches (power at the bottom, outputs on the right) rather than adding more wires.
- After validating, render a preview (below) and look at it when a browser is available. A diagram that only fits the note at under ~50% zoom is usually trying to show too much.

## Validating

The repo ships the real parser and validator, so check code instead of guessing:

```bash
# A Markdown note (checks every top-level ```hdldiagram block) or a bare .hdl text file
npx tsx .claude/skills/hdldiagram/scripts/check.mts "hdldiagram-vault/My Note.md"
# From stdin
cat diagram.hdl | npx tsx .claude/skills/hdldiagram/scripts/check.mts -
```

Run it from the repo root (`D:\hong\github\HDLDiagram`). It prints `OK` or each diagnostic as `block N line L:C severity: message`, and exits non-zero on errors. When the plugin repo is not available, validate by reading `references/syntax.md` carefully instead, and say the code was not machine-checked.

To see the picture, render a preview page: `npx tsx scripts/preview.mts "<note.md>" preview.html` and open it in a browser.

## Explaining code

When the user asks what something means, map it to the diagram: components are boxes, instances are placed boxes, signals are the lines between ports, the port direction decides where arrowheads go, the type decides line weight (thin / thick with `[a:b]` label / hollow block arrow for `bus`), and the layout block only changes placement and look, never connectivity.

## References

- `references/syntax.md`: full grammar, layout settings with all values, type rules, error messages and their fixes. Read before writing anything beyond the skeleton or when fixing an error.
- `references/library.md`: every built-in library name, its default ports and which can be used as `symbol`.
- `references/examples.md`: complete, validated examples (simple system, circuit chain, FPGA with buses, layout hints).
