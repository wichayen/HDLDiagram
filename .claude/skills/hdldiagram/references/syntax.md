# HDLDiagram syntax reference

Contents: 1 Structure · 2 General rules · 3 Component · 4 Types and arrowheads · 5 Signal · 6 Instance and port map · 7 Library use · 8 Layout · 9 Styles · 10 Errors and fixes · 11 Cheat sheet

## 1. Structure

```vhdl
diagram "Title" is                   -- name: "string" or identifier
    component X is ... end component;  -- any number
    signal s : std_logic;            -- any number of lines
begin
    U1 : X port map ( ... );         -- instances and wiring
end diagram;

layout is                            -- optional, at most one
    style : schematic;
    U1 ( row => 1 );
end layout;
```

| Part | Required | Purpose |
|---|---|---|
| `diagram "..." is` | yes | Opens the diagram (like `architecture ... is`) |
| declarations (before `begin`) | no | `component`, `signal` |
| `begin ... end diagram;` | yes | Instances and port maps |
| `layout is ... end layout;` | no | After `end diagram;` (or among the declarations). Default: style `classic` |

Header form `layout of <name> is` is also accepted.

## 2. General rules

- Keywords are case-insensitive (`BEGIN` = `begin`); names are case-sensitive (`U1` ≠ `u1`).
- Close scopes VHDL-style: `end component;`, `end diagram;`, `end layout;`. Plain `end;` and `end component Foo;` also work.
- Every statement ends with `;`.
- Comments: `-- ...` and `// ...`.
- Names: letters, digits, `_` and `-` (`axi-dma`, `U_ADC1`). Letters may be ASCII, Thai or Japanese (kana, kanji): `ตัวกรอง`, `センサー1`, `U_เซนเซอร์`. Start with a letter or `_`.

## 3. Component

```vhdl
component Name is
    symbol : amplifier;              -- optional icon from the library (before or after port)
    port (
        p     : in  std_logic;
        a, b  : out std_logic_vector(7 downto 0);   -- several ports of one type
        axi   : inout bus                           -- NO ';' after the last port
    );
end component;
```

- Directions: `in`, `out`, `inout`.
- `is` after the name is optional.
- A component without ports is fine: `component Logo is end component;`.
- One-line form: `component Fan is port ( p, n : in std_logic ); end component;`
- Placement on the box (left-to-right): `in` on the left, `out` on the right, `inout` on the side nearer its peer. Move single ports with `INST.PORT ( side => top );` in the layout block (§8).
- The type may be left out: `x : in;` (or `x : inout )` for the last port) means `any` (§4).

## 4. Types and arrowheads

| Type | Meaning | Drawn as |
|---|---|---|
| `std_logic` | single wire | thin line |
| `std_logic_vector(a downto b)` / `(a to b)` | multi-bit value | thick line with `[a:b]` label |
| `bus` | interface / group of signals / data flow | large hollow block arrow |
| `any` (ports only; or no type: `x : in;`) | type left open, connects to every signal type | drawn as the connected signal's type |

Arrowheads follow port direction for every type, with nothing to configure:

| Source port → destination | Result |
|---|---|
| `out` → `in` | one-way arrow (textbook Sensor ⇒ MCU) |
| `inout` ↔ `inout` | heads at both ends (AXI, memory bus, I2C) |
| `out` → several `in` | branches, a head at every receiving end |

Choosing a type:
- real single wires (clock, reset, enable) → `std_logic`
- multi-bit data where width matters → `std_logic_vector`
- two-way interfaces (AXI, PCIe, memory bus) → `bus` on `inout` ports
- textbook flow arrows (Sensor ⇒ MCU ⇒ Display) → `bus` from `out` to `in`

Compatibility:
- Port and signal must be the same type (`bus` only with `bus`), except `any` ports, which take every type.
- An untyped signal takes the first typed port's type (`any` ports give none; only `any` ports → `std_logic`). `signal x : any;` = `signal x;`.
- An untyped signal takes the type of the first connected port; another port of a different type is an error.
- Vector widths must match.
- Library analog pins (e.g. `opamp.in_p`) take `std_logic`.
- Library vector pins without a width (e.g. `adc.dout`) accept any width.
- `flow` was removed; it now gives an error telling you to use `bus`.

## 5. Signal

```vhdl
signal name : type;
signal a, b, c : type;
signal name;                 -- untyped: type from the connected ports (std_logic if unconnected)
```

- Declared before `begin`, used in port maps.
- A signal connected to exactly one instance is drawn as a pentagon terminal at the diagram edge (good for external `clk`, `reset_n`, inputs and outputs).

## 6. Instance and port map

```vhdl
U_NAME : ComponentName port map (
    port1 => signal1,
    port2 => signal2
);
U2 : component ComponentName port map ( a => s );   -- VHDL 'component' prefix allowed
```

- Pairs separated by `,` (not `;`).
- Ports may be left unmapped; an unmapped `in` port of a user component gives a warning.
- `generic map` is not supported.

## 7. Library use

Library entries only provide an icon; every component is a rectangle with the icon inside.

1. Recommended: own component with `symbol : <name>;`. Your own port names, counts and directions. Library names (`amplifier`, `filter-lp`, `gate-and`) or short icon names (`and`, `opamp`) work. System & FPGA entries have no icon.
2. Shortcut: instantiate the library name directly, with the library's own port names: `U_LNA : amplifier port map ( in => rf_in, out => rf_amp );`. A wrong port name gives an error listing the valid ones. A user component with the same name as a library entry wins (with a warning).

See `library.md` for names and ports.

## 8. Layout

Two kinds of entry in one block:
- diagram settings: `name : value;`
- per instance: `INSTANCE ( key => value, ... );`
- per port: `INSTANCE.PORT ( side => top );`

```vhdl
layout is
    style     : classic;         -- classic (default) | simple | schematic | rtl
    mode      : hybrid;          -- auto | hybrid (default) | manual
    direction : left-to-right;   -- left-to-right | right-to-left | top-to-bottom | bottom-to-top
    routing   : orthogonal;      -- orthogonal (default) | straight | polyline

    U_ADC ( position => (100, 150), locked => true, label => "ADC 12-bit" );
    PRESSURE ( row => 1 );
    PSU      ( region => bottom-left );
    USB      ( column => 3 );
    MCU      ( size => (200, 260) );
    LCD      ( size => large );
    MCU.clk  ( side => top );    -- this port on the top edge
    MCU.irq  ( side => bottom );
end layout;
```

| Setting | Values | Meaning |
|---|---|---|
| `style` | `classic`, `simple`, `schematic`, `rtl` | how the diagram is drawn (see §9) |
| `mode` | `auto`, `hybrid`, `manual` | auto ignores `position`; hybrid/manual use it and auto-place the rest |
| `direction` | 4 directions | main flow direction |
| `routing` | `orthogonal`, `straight`, `polyline` | wire routing |

Per-instance keys:

| Key | Values | Meaning |
|---|---|---|
| `label` | `"text"` | box label: centred in simple style, the bold title (in place of the instance name, type below) in classic, schematic and rtl; `\n` starts a new line: `"N-EMB-120\nロードセル"` |
| `comment` | `"text"` | note inside the box: small italic text below the header in classic, schematic and rtl; `Note: text` below the label in simple; `\n` starts a new line |
| `color` | `red`, `orange`, `yellow`, `green`, `cyan`, `blue`, `purple`, `pink`, `gray` (`grey`) | light fill of the block in every style (a tint of the background: pastel in light themes, muted in dark ones); on a group, a lighter tint of the frame. Named colours only, no RGB |
| `column` | 1, 2, 3… | column along the flow (1 = first) |
| `row` | 1, 2, 3… | order within the column (1 = top in left-to-right) |
| `region` | `left`/`center`/`right` and/or `top`/`middle`/`bottom`, e.g. `top-left` | screen position: left = first column, right = last, top/bottom = ends of the column |
| `size` | `(W, H)` or `small`/`medium`/`large` | minimum size; grows for many ports |
| `position` | `(x, y)` or `auto` | absolute position (hybrid/manual) |
| `locked` | `true`/`false` | keep the position |
| `ports` | `auto`/`declared` | order of the ports on each side: `auto` (default) follows the wires to cut crossings; `declared` keeps the component's declaration order (e.g. a PLL's `c0`, `c1`, `c2` top to bottom) |

Bus ports sit further apart on a block than other ports (34 px instead of 22) and parallel bus wires keep about 28 px apart, so the hollow arrows never overlap: no dummy ports or spacing settings are needed. A signal feeding several blocks is drawn as one trunk with branches (junction dots), in auto layout and with hand-placed blocks alike, so the instance declaration order does not change the drawing.

Port sides: `INST.PORT ( side => top | bottom | left | right );` puts one port of one instance on that edge, as seen on screen (not relative to `direction`). Other ports follow their direction. Works in every style and for library parts. Unknown instance or port, or a port set twice (last wins), gives a warning. Typical use: clock/reset on top, interrupts or power at the bottom.

Signals take a `color` by name: `pre ( color => red );` draws the signal's wires, arrowheads, junctions, name and width labels (and its diagram port, if any) in a dark tone of that colour (mixed with the text colour: darker in light themes, lighter in dark ones), in every style. Same nine names as for blocks. Any other key on an internal signal gives a warning.

Diagram ports (the named terminals drawn for signals with one connection, or with consumers only) take a `position` by signal name: `filtered ( position => (500, 120) );`. Only `position` and `color` apply to them. Without one, a terminal follows its block when that block has a `position`. A terminal given a position connects on the side facing its blocks (placed right of them, it points back at them).

An instance may have several lines (`U1 ( position => (0, 0) );` and `U1 ( label => "Text" );`): their keys add up, and a later value replaces an earlier one.

Groups: `group NAME is A, B, C;` lays the listed instances out together inside a dashed, titled frame (every style; grey unless the group has a `color`). The group then takes settings by its name like an instance: `label` (frame title, default the name), `comment` (italic line under the title), `color` (frame tint), `column` / `row` / `region` (place the whole group), `size` (minimum frame size) and `position` (the group's origin). Member `row` / `column` / `region` order members inside the group. A member's `position` counts from the group's origin, so moving the group moves its members. Rules: an instance belongs to one group (a second one warns); unknown members warn; a group name may not be an instance or signal name (error); no nested groups. In the editor, dragging the frame writes the group's position and dragging a member writes its relative position; Ctrl/Shift+click blocks then right-click → Group… writes the group line.

```vhdl
layout is
    group POWER   is U_BATT, U_LDO;
    group SENSING is U_TEMP, U_HUM, U_ADC;
    POWER   ( label => "Power supply", position => (40, 300) );
    SENSING ( comment => "analog front end", row => 1 );
    U_LDO   ( position => (200, 40) );      -- relative to POWER
end layout;
```

Notes: `note NAME is "text";` is a free text box (sticky note) in the drawing, with `\n` for a new line (a string cannot hold `"`). It takes `position` (layout coordinates, in every mode: a note moves nothing), `size` (minimum box size) and `color` (tint; plain white with a grey border without one, `yellow` for a sticky note) by its name. It takes no part in the layout: blocks are not moved for it and wires may pass under it. Without a position, notes sit in a row below the drawing. A note name may not be an instance, signal or group name (error). In the editor, drag a note to place it; + Note or right-click empty space → Add note here…; right-click a note → Edit text…, Automatic position, Delete note, colours.

```vhdl
layout is
    note N_CLK is "Clock domain: 50 MHz\nAll blocks share sys_clk";
    N_CLK  ( position => (0, -80) );
    note N_TODO is "TODO: add DMA";      -- no position: below the drawing
    N_TODO ( color => blue );
end layout;
```

Rules: `column`/`row` override the matching part of `region`; `position` overrides column/row/region (warning); `region` is screen-based (left stays left even for right-to-left); pairs like `(W, H)` need parentheses.

Simple style: label = `label` or the instance name with `_` → space (`MOTOR_DRIVE` → "MOTOR DRIVE"); port names in small text inside the box, no wire names (vector wires show only their range, `[7:0]`); `comment` as `Note: ...` below the label; unconnected ports shown greyed; arrows kept straight where possible; library icons drawn above the label.

## 9. Styles

| Style | For | Look |
|---|---|---|
| `classic` (default) | system block diagrams | light grey blocks, instance name and type, port names, square pins, one signal name per wire |
| `simple` | textbook / overview diagrams | boxes with a centred label, port names inside, arrows; no wire names, `[a:b]` on vector wires |
| `schematic` | circuit / analog diagrams | classic drawn as a schematic: unfilled blocks, thin lines, round pins, net name at every block connection (range at the driver end) |
| `rtl` | FPGA / RTL diagrams | classic plus a dashed top-level module frame with the diagram title, `>` clock mark on `in` ports named `clk`/`clock`/`*_clk`/`clk_*`, bit-width slash on vector wires, light accent fill |

Styles only change presentation, never the language rules. `profile` was removed: `profile : circuit` is now `style : schematic`, `profile : fpga` is `style : rtl`, `profile : system` is the default; writing `profile` anywhere is an error.

## 10. Errors and fixes

| Message | Cause | Fix |
|---|---|---|
| `Expected 'is' after the diagram name` | old brace form `diagram "T" {` | use `diagram "T" is ... begin ... end diagram;` |
| `Remove the ';' after the last port declaration.` | `;` before `)` | delete it |
| `Signal 'x' is not declared.` | missing declaration | add `signal x;` |
| `Unknown component 'X'.` | not declared and not in the library | declare it or fix the name |
| `Component 'X' has no port 'p'.` | wrong port name | the message lists valid ports |
| `Type mismatch on U1.p ...` | type/width differs (may say "type taken from U2.q") | fix the signal or port type, or leave the signal untyped |
| `Port 'p' is mapped more than once` | duplicate pair | remove one |
| `Signal 'x' has multiple drivers` (warning) | several `out` drive a non-bus signal | check wiring |
| `Input port U1.p is not connected.` (warning) | unmapped `in` | connect it or accept |
| `Signal 'x' is declared but not connected.` (warning) | unused signal | remove or connect |
| `'generic map' is not supported yet` | generics | remove |
| `'profile' was removed` | old setting | use `style : schematic` (was circuit) or `style : rtl` (was fpga); drop `profile : system` |
| `'flow' was removed. Use bus...` | old type | use `bus` |
| `Expected ':' or '(' after 'X'` | malformed layout line | `style : simple;` or `X ( row => 1 );` |
| `Unknown region '...'` | misspelt or same axis twice (`top-bottom`) | combine left/center/right with top/middle/bottom |
| `Unknown symbol 'x'` | not a library icon | message lists valid symbols |
| `... has a position; column, row and region are ignored` (warning) | both given | use one |

## 11. Cheat sheet

```vhdl
diagram "T" is
    component C is port ( a : in T; b : out T; c : in any; d : inout ); end component;   -- any / no type: any
    component D is
        symbol : amplifier;
        port ( x : in T; y : out T );
    end component;
    signal s : std_logic;                 -- std_logic | std_logic_vector(7 downto 0) | bus
    signal f;                             -- untyped: from ports
begin
    U1 : C port map ( a => s1, b => s2 );
end diagram;

layout is
    style     : simple;                   -- classic | simple | schematic | rtl
    mode      : hybrid;                   -- auto | hybrid | manual
    direction : left-to-right;
    routing   : orthogonal;               -- orthogonal | straight | polyline
    U1 ( position => (100, 50), locked => true, label => "Text" );
    U2 ( column => 2, row => 1, region => top-left, size => (160, 120) );
    U1.a ( side => top );                 -- top | bottom | left | right
end layout;
```
