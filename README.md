# HDLDiagram

An Obsidian plugin that renders **engineering block diagrams** (system, circuit, FPGA) from a VHDL-inspired text language.

> **Status:** prototype v0.1 implementing Phase 1 of [the spec](Obsidian_Plugin_Spec_v0.3.md). HDLDiagram is for diagram description, not hardware synthesis.

````markdown
```hdldiagram
diagram "FPGA FM Receiver" {
    profile: fpga

    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end;

    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);

    begin
        U_FIR : FIR_Filter
            port map ( clk => sys_clk, data_in => adc_data, data_out => fir_data );
    end;
}
```
````

## Try the demo

```powershell
npm install
```

```powershell
npm run build; npm run install-demo
```

Then in Obsidian: **Open folder as vault** → select `demo-vault`. When prompted, choose **Trust author and enable plugins**, then open **HDLDiagram Showcase.md** in Reading View.

To preview without Obsidian (same rendering core), run `npm run preview` and open `preview.html` in a browser.

## Implemented (prototype v0.1)

| Area | Status |
|---|---|
| `hdldiagram` code block in Reading View / Live Preview | Done |
| `component ... is port (...); end;`, `signal`, `begin ... end;`, `port map` | Done |
| Types `std_logic`, `std_logic_vector(a downto/to b)`, `bus` | Done |
| Validation: unknown component/port/signal, duplicates, type and width mismatch, multiple drivers (bus exempt), unconnected inputs | Done |
| Diagnostics with line:column, syntax vs. semantic | Done |
| Standard Component Library: digital (`gate-*`, `dff`, `mux`), circuit (`amplifier`, `opamp`, `comparator`, `filter-lp/hp/bp`, `summer`, `switch`, `mixer`, `oscillator`, `antenna`, `sensor`, `adc`, `dac`, `battery`, `dcdc`, `regulator`), system/FPGA (`cpu`, `fpga`, `memory`, `axi-dma`, `pll`). See `demo-vault/Component Library.md` | Done |
| Signal styles: thin / thick + width label / double line with arrowheads at both ends | Done |
| ELK.js layered layout, orthogonal routing, junction dots, off-diagram terminals | Done |
| `layout { direction, mode, routing, node X { position, locked } }` | Done (explicit positions override auto layout; simple router) |
| Profiles `system` / `circuit` / `fpga` styling, light/dark theme | Done |
| `generic map`, visual editor, export | Not yet (Phase 2–3) |

### Prototype decisions (spec "Proposed" items)

- Local `component` with a built-in name overrides the built-in and emits a warning.
- Names are case-sensitive; keywords are case-insensitive.
- `bus` ↔ `std_logic_vector` connections are errors.
- Library analog pins (`opamp`, `adc.ain`, `dac.aout`) accept `std_logic` signals until an analog type is decided.
- Library vector pins are unconstrained (any width).
- Unconnected-input warnings apply to custom components only; unused built-in pins are drawn hollow.
- Gate/flip-flop/mux/op-amp/converter symbols are drawn for `left-to-right` only; other directions fall back to blocks.

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Watch build to `main.js` |
| `npm run build` | Type-check + production bundle |
| `npm test` | Core unit tests (parser, validator, layout, renderer) |
| `npm run preview` | Render the showcase note to `preview.html` |

Source layout: `src/core/` is Obsidian-independent (lexer, parser, model, library, validator, geometry, layout, renderer); `src/main.ts` is the Obsidian adapter.
