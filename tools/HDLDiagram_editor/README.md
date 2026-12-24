# HDLDiagram Editor

A local editor for `hdldiagram` code with a live preview. It runs the plugin's own parser, validator and renderer, so the picture and the error messages match what Obsidian shows.

The same page also runs inside Obsidian: the plugin's **Edit** button on a diagram opens it in a window, with no Python needed, and **Save** writes the code back into the note (`src/editorFrame.ts` serves the page's `/api/*` calls). Open/Save as, export and the theme button are hidden there; the theme follows Obsidian. **New…** loads a blank diagram or an example into the block (written to the note on Save).

- Python 3.9+ (standard library only), run with uv or plain python
- Node.js 18+ and the repo's `npm install` (the renderer runs through `tsx`)

## Install (once)

The Python side has no third-party packages (`requirements.txt` is there for uv and lists none). The renderer needs the repo's Node packages.

```powershell
cd D:\hong\github\HDLDiagram
npm install
cd tools\HDLDiagram_editor
uv venv
uv pip install -r requirements.txt
```

## Run

From the editor folder:

```powershell
cd D:\hong\github\HDLDiagram\tools\HDLDiagram_editor
uv run editor.py
```

From any folder:

```powershell
uv run --directory D:\hong\github\HDLDiagram\tools\HDLDiagram_editor editor.py
```

Without uv, plain Python works the same: `python editor.py` inside this folder, or `python D:\hong\github\HDLDiagram\tools\HDLDiagram_editor\editor.py` from anywhere.

The editor opens in your browser at `http://127.0.0.1:8765/`. Stop it with `Ctrl+C` in the terminal.

Open a file straight away (relative paths are from the folder you are in):

```powershell
uv run editor.py "..\hdldiagram-vault\Simple System Block Diagram.md"
```

Options: `--port 9000` (or `--port 0` for any free port), `--no-browser`. If the port is already in use (for example, a second editor), the editor picks a free port and prints the address.

## Features

| Area | What it does |
|---|---|
| Hide code | **Hide code** (in the toolbar; then **Show code**) hides the code: the picture alone, edited with the right-click menus, dragging and the selectors below; `Ctrl+Z` / `Ctrl+Y` still undo and redo. The edits still go into the code, which stays the file's content. The choice is kept; when the code has errors it is shown again by itself, as is clicking a problem |
| Code | Syntax highlighting, line numbers, `Tab`/`Shift+Tab` indent, auto-indent on Enter, `Ctrl+/` toggles `--` comments |
| Insert menu | Adds code in the right place: a component (plain or with a library icon and its ports) before the signals, a signal before `begin`, an instance of any component or library part with its full port map before `end diagram;` (ports are matched to signals of the same name), the layout block, and a layout hint for an instance |
| Autocomplete | Pops up while typing, or with `Ctrl+Space`: component names after `U1 :`, unmapped ports inside `port map (` (with direction and type), signals after `=>`, `in`/`out`/`inout` and types in port declarations, library icons after `symbol :`, layout settings and their values. `↑`/`↓` to choose, `Enter`/`Tab` to accept, `Esc` to close |
| Format | **Expanded** (the default): one association (and one port) per line. **Compact**: one line per port map, instances aligned in columns. Keeps comments and single blank lines, writes keywords in lowercase; The **Format** button (or `Shift+Alt+F`) toggles: code not yet expanded is formatted expanded, expanded code becomes compact; the button shows the style just applied, `Ctrl+Z` undoes it. Code with syntax errors is not formatted |
| Style, Direction, Wires | The selectors above the preview write `style : …;`, `direction : …;` and `routing : …;` into the layout block (added if missing). Style: `classic`, `simple`, `schematic` (round pins, net names at each end) or `rtl` (module frame, clock marks, bit widths) |
| Drag to place | Drag a block or a diagram port (the named terminals at the edge) in the preview to move it: the editor writes `NAME ( position => (x, y) );` (the signal name for a terminal; a terminal without a position follows its block) (snapped to 10 px) into the layout block, replacing its `row`/`column`/`region`. Click a block to jump to its instance; double-click it to return it to automatic placement; **Auto layout** removes every position. `Esc` cancels a drag, `Ctrl+Z` undoes it |
| Add components | **+ Component** (or right-click empty space in the preview → *Add component here…*) declares `component NAME is … end component;` and places one instance `U : NAME port map ( );` (at the click point when added from the menu) |
| Edit from the preview | Right-click a block: *Add port* (std_logic, std_logic_vector with a width, bus, or any; name and direction in a dialog), *Rename instance*, *Rename component* (instances follow), *Label…* and *Comment…* (`label =>` / `comment =>`; empty removes it; groups have them too), *Delete instance*. Right-click a pin or port name: *Edit port* (name, direction, type; port maps follow a rename), *Delete port* (removed from every port map), *Move to top / bottom / left / right* (writes `U.port ( side => top );` into the layout block; *Automatic side* removes it), *Connect to a new diagram port…* (a new signal on that pin alone, drawn as a terminal), *Disconnect*. Right-click a wire or a diagram port: *Rename signal…* (declaration, port maps and its layout line follow), *Type…*, colours. Right-click empty space: *Add library part here…* (a gate, amplifier, ADC… with its own ports), *Diagram title…*. Library components (no declaration in the code) keep their ports fixed |
| Groups | `Ctrl`+click (or `Shift`+click) blocks to select several (highlighted; click empty space or `Esc` to clear), right-click one → *Group…*: asks for a name and an optional title and writes `group NAME is A, B;` (a block leaves the group it was in). A single block: right-click → *Group…* or *Remove from group*. Right-click a group frame: *Rename group*, *Ungroup* (removes the group line and its settings, the blocks stay), *Automatic position*. Blocks with a position keep their place when they join or leave a group (their positions are rewritten relative to the group). Drag a frame to move the whole group; drag a member to place it inside (relative position); double-click a frame to clear its position |
| Notes | **+ Note** (above the picture, below the drawing) or right-click empty space → *Add note here…* (at that point) asks for a name and the text (`Enter` for a new line, `Ctrl+Enter` for OK) and writes `note NAME is "...";` with a position. Drag a note to move it; double-click to clear its position (back to the row below the drawing). Right-click a note: *Edit text…*, *Automatic position*, *Delete note*, colours |
| Colours | Right-click a block or a group frame: the swatch row writes `NAME ( color => blue );` (the crossed swatch removes it). With several blocks selected, the colour goes to all of them. Right-click a wire or a diagram port for the same swatches on the signal: `sig ( color => red );` draws its wire, arrows and labels in a dark tone of the colour |
| Draw connections | Drag from a pin to another pin: both ports end up on one signal. An existing signal on either port is reused; otherwise a new one is declared, named after the driving port and typed like the ports (untyped when their types differ). Drop on a diagram port (terminal) to connect to that signal. `Esc` cancels; `Ctrl+Z` undoes |
| Preview | Re-renders 0.25 s after you stop typing; while the code has errors the last good picture stays, dimmed |
| Problems | Errors and warnings with line:column; click one to jump there; red/yellow dots in the gutter |
| Zoom | `−` / `%` / `+` / Fit (fit shrinks wide diagrams, never enlarges past 100%); `Ctrl` + mouse wheel |
| Files | Open/Save/Save as with the system file dialog; `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S` |
| Obsidian notes | Opening a `.md` note lists its `hdldiagram` blocks; Save writes back only the selected block and leaves the rest of the note untouched; "New block at end of note" appends one |
| Templates | "New…" offers a blank diagram (`static/blank.hdl`) and the validated examples from the `hdldiagram` skill (`references/examples.md`), including one with ports on every side |
| Export | SVG (standalone, colours of the current theme) and PNG (2×) |
| Theme | Light/dark toggle; follows the system setting at first |
| Drafts | An untitled buffer is kept in the browser's local storage until you save it |
| Old code | Code from before 0.4 is converted when it is opened (draft, file or note block): `profile : circuit;` becomes `style : schematic;`, `fpga` becomes `rtl`, `system` is removed; a `style` already set other than `classic` is kept. The change shows as unsaved and is described above the preview |

## How it works

```text
browser (static/)  ──HTTP──▶  editor.py (127.0.0.1)  ──stdin/stdout JSON──▶  render_worker.mts (Node + tsx)
                                    │                                               └─ ../src/core (plugin core)
                                    └─ open/save files, native file dialogs (tkinter)
```

- `editor.py`: HTTP server, file open/save, Markdown block handling, file dialogs, keeps one render worker alive.
- `render_worker.mts`: reads `{"id", "source"}` lines, replies with `{"id", "svg", "title", "diagnostics"}`.
- `static/`: the editor page. The diagram styling is the plugin's `styles.css`, served as `/plugin.css`.

The server only listens on `127.0.0.1`, only answers requests addressed to that host, and its file API requires a custom header that other web pages cannot send. Even so, it reads and writes any path you choose, so run it only on your own machine.
