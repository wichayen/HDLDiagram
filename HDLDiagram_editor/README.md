# HDLDiagram Editor

A local editor for `hdldiagram` code with a live preview. It runs the plugin's own parser, validator and renderer, so the picture and the error messages match what Obsidian shows.

- Python 3.9+ (standard library only, nothing to `pip install`)
- Node.js 18+ and the repo's `npm install` (the renderer runs through `tsx`)

## Run

From the repo root:

```powershell
npm install
python HDLDiagram_editor/editor.py
```

The editor opens in your browser at `http://127.0.0.1:8765/`. Stop it with `Ctrl+C` in the terminal.

Open a file straight away:

```powershell
python HDLDiagram_editor/editor.py "demo-vault/Simple System Block Diagram.md"
```

Options: `--port 9000` (or `--port 0` for any free port), `--no-browser`.

## Features

| Area | What it does |
|---|---|
| Code | Syntax highlighting, line numbers, `Tab`/`Shift+Tab` indent, auto-indent on Enter, `Ctrl+/` toggles `--` comments |
| Preview | Re-renders 0.25 s after you stop typing; while the code has errors the last good picture stays, dimmed |
| Problems | Errors and warnings with line:column; click one to jump there; red/yellow dots in the gutter |
| Zoom | `−` / `%` / `+` / Fit (fit shrinks wide diagrams, never enlarges past 100%); `Ctrl` + mouse wheel |
| Files | Open/Save/Save as with the system file dialog; `Ctrl+O`, `Ctrl+S`, `Ctrl+Shift+S` |
| Obsidian notes | Opening a `.md` note lists its `hdldiagram` blocks; Save writes back only the selected block and leaves the rest of the note untouched; "New block at end of note" appends one |
| Templates | "New…" offers a blank diagram and the validated examples from the `hdldiagram` skill |
| Export | SVG (standalone, colours of the current theme) and PNG (2×) |
| Theme | Light/dark toggle; follows the system setting at first |
| Drafts | An untitled buffer is kept in the browser's local storage until you save it |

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
