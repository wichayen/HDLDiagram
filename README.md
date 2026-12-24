# HDLDiagram

An Obsidian plugin that renders **engineering block diagrams** (system, circuit, FPGA) from a VHDL-inspired text language.

> **Status:** prototype v0.1 implementing Phase 1 of [the spec](Obsidian_Plugin_Spec_v0.3.md). HDLDiagram is for diagram description, not hardware synthesis.

````markdown
```hdldiagram
diagram "FPGA FM Receiver" is
    component FIR_Filter is
        port (
            clk      : in  std_logic;
            data_in  : in  std_logic_vector(11 downto 0);
            data_out : out std_logic_vector(15 downto 0)
        );
    end component;

    signal sys_clk  : std_logic;
    signal adc_data : std_logic_vector(11 downto 0);
    signal fir_data : std_logic_vector(15 downto 0);
begin
    U_FIR : FIR_Filter
        port map ( clk => sys_clk, data_in => adc_data, data_out => fir_data );
end diagram;

layout is                      -- optional
    style : rtl;
    U_FIR ( size => medium );
end layout;
```
````

Renders as:

![FPGA FM Receiver drawn by HDLDiagram in rtl style](docs/images/readme-example.svg)

## Install

Install from GitHub with [BRAT](https://github.com/TfTHacker/obsidian42-brat) (`wichayen/HDLDiagram`), or download `main.js`, `manifest.json` and `styles.css` from [Releases](https://github.com/wichayen/HDLDiagram/releases) into `<vault>/.obsidian/plugins/hdldiagram/`. Full steps (Thai): `hdldiagram-vault/คู่มือ Syntax HDLDiagram.md` §0.

## Release

Pushing a tag equal to the `manifest.json` version (no `v` prefix) runs `.github/workflows/release.yml`: test, build, and publish a GitHub Release with the three plugin files.

```powershell
git tag 0.1.0
```

```powershell
git push origin 0.1.0
```

## Try the demo

```powershell
npm install
```

```powershell
npm run build; npm run install-demo
```

Then in Obsidian: **Open folder as vault** → select `hdldiagram-vault`. When prompted, choose **Trust author and enable plugins**, then open **HDLDiagram Showcase.md** in Reading View.

To preview without Obsidian (same rendering core), run `npm run preview` and open `preview.html` in a browser.

## Implemented (prototype v0.1)

| Area | Status |
|---|---|
| `hdldiagram` code block in Reading View / Live Preview | Done |
| VHDL architecture-style structure: `diagram ... is` / `begin` / `end diagram;`, `component ... end component;`, `signal`, `port map` | Done |
| `symbol : <library name>;` in a component: library icon, own ports | Done |
| Types `std_logic`, `std_logic_vector(a downto/to b)`, `bus`; port type `any` (or none written) connects to every type; untyped `signal x;` takes its type from the ports | Done |
| Validation: unknown component/port/signal, duplicates, type and width mismatch, multiple drivers (bus exempt), unconnected inputs | Done |
| Diagnostics with line:column, syntax vs. semantic | Done |
| Standard Component Library: digital (`gate-*`, `dff`, `mux`), circuit (`amplifier`, `opamp`, `comparator`, `filter-lp/hp/bp`, `summer`, `switch`, `mixer`, `oscillator`, `antenna`, `sensor`, `adc`, `dac`, `battery`, `dcdc`, `regulator`), system/FPGA (`cpu`, `fpga`, `memory`, `axi-dma`, `pll`). See `hdldiagram-vault/Component Library.md` | Done |
| Signal styles: thin / thick + width label / hollow block arrow (`bus`); arrowheads at `in`/`inout` ports for every type; bus ports and parallel bus wires get extra room so the arrows do not overlap; the wires of a signal that feeds several blocks share one trunk, with junction dots, also when blocks are placed by hand | Done |
| ELK.js layered layout, orthogonal routing, junction dots, off-diagram terminals | Done |
| `layout is ... end layout;`: `style`, `direction`, `mode`, `routing`; per instance `X ( row => 1, column => 2, region => top-left, size => (W, H), label => "...", comment => "...", color => blue, position => (x, y), locked => true, ports => declared );` (`ports => declared` keeps the component's port order on each side instead of following the wires); per signal `sig ( color => red );` (wire, arrows and labels in a dark tone of the colour; diagram ports also take `position`); per port `X.clk ( side => top );`; groups `group G is A, B;` drawn as a titled frame, member positions relative to the group; notes `note N is "text";` (free text boxes, `\n` for a new line) placed with `N ( position => (x, y) );`, otherwise in a row below the drawing | Done |
| Names in ASCII, Thai or Japanese (`ตัวกรอง`, `センサー1`) | Done |
| Styles `classic` / `simple` / `schematic` / `rtl`, light/dark theme | Done |
| **Edit** button on each diagram (hover the diagram; in the error box, always shown, when it does not render): opens the [editor](tools/HDLDiagram_editor/README.md) in a window inside Obsidian (code with highlighting and autocomplete, live preview, add components/ports, drag wires and blocks); **Save** (`Ctrl+S`) writes the code back into the note's block, **Close** asks before dropping unsaved changes. Save refuses if the block was changed elsewhere meanwhile. Needs the note itself (not an embed) | Done |
| `generic map`, export | Not yet (Phase 2–3) |

### Prototype decisions (spec "Proposed" items)

- Local `component` with a built-in name overrides the built-in and emits a warning.
- Names are case-sensitive; keywords are case-insensitive.
- `bus` ↔ `std_logic_vector` connections are errors.
- Library analog pins (`opamp`, `adc.ain`, `dac.aout`) accept `std_logic` signals until an analog type is decided.
- Library vector pins are unconstrained (any width).
- Unconnected-input warnings apply to custom components only; unused built-in pins are drawn hollow.
- Every component is a block; library symbols are drawn as an icon inside it (all directions).

## Tools

[tools/](tools/README.md) holds a local helper app (Python + the repo's Node packages):

- [HDLDiagram_editor](tools/HDLDiagram_editor/README.md): edit one diagram with live preview; the plugin's **Edit** button opens it inside Obsidian.

To edit whole Markdown notes outside Obsidian, with `hdldiagram` blocks drawn by this plugin's
renderer, see [HongMdEditor](https://github.com/wichayen/HongMdEditor) (formerly
`tools/SimpleMarkdownEditor`).

## Development

| Command | Purpose |
|---|---|
| `npm run dev` | Watch build to `main.js` |
| `npm run build` | Type-check + production bundle |
| `npm test` | Core unit tests (parser, validator, layout, renderer) |
| `npm run preview` | Render the showcase note to `preview.html` |
| `npm run readme-image` | Redraw `docs/images/readme-example.svg` from the README example |

Source layout: `src/core/` is Obsidian-independent (lexer, parser, model, library, validator, geometry, layout, renderer); `src/main.ts` is the Obsidian adapter.

## License

MIT. See [LICENSE](LICENSE).
