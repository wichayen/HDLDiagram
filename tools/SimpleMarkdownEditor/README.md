# Simple Markdown Editor

Edit one Markdown file at a time in a window that looks and works like Obsidian: one tab,
**Live Preview** (the note is formatted as you type, and markup shows only where the cursor is),
Source mode and the Reading view. Diagram blocks are drawn in place:

- ```` ```mermaid ```` with [Mermaid](https://mermaid.js.org/)
- ```` ```wavedrom ```` with [WaveDrom](https://wavedrom.com/) (timing diagrams, registers)
- ```` ```hdldiagram ```` with the HDLDiagram plugin's own renderer, so they look as they do in Obsidian

Open [example.md](example.md) to see every feature.

## Install (once)

The server uses only the Python standard library. The browser libraries (CodeMirror 6,
markdown-it, DOMPurify, Mermaid, WaveDrom) and the hdldiagram renderer come from the repo's
Node packages:

```powershell
cd D:\hong\github\HDLDiagram
npm install
```

The editor page (`static/editor.js`) is built from `src/` and committed. After changing `src/`,
rebuild it with `npm run build:md-editor` (it type-checks first).

## Run

```powershell
python D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\editor.py D:\notes\my-note.md
```

The file is optional (Open asks for one). A file that does not exist yet opens empty and is
created on the first save. Options: `--port 8770` (default; a busy port falls back to a free
one), `--no-browser`. Stop with `Ctrl+C`.

## Features

| Area | What it does |
|---|---|
| Window | Obsidian's layout: tab with the note's name (a dot while a save is pending), ribbon on the left (new, open, save as, command palette, theme), view header with the folder / name, the reading-view toggle and the **⋮** menu, the file name as the inline title, word and character count at the bottom right |
| Live Preview | Headings, bold, italic, strikethrough, `code`, links, quotes, lists and `==highlights==` are shown formatted; their markup (`#`, `**`, `[](url)` ...) appears only on the line you are editing. Bullets, task boxes (click to tick), rules and images are drawn. Tables, callouts, front matter (as properties) and diagram blocks are rendered until you click them, which shows their source |
| Outline | The list button in the view header (or `Ctrl+Shift+O`) shows the note's headings on the right, as Obsidian's Outline: click one to go to it, the arrows fold a section, the top button folds or opens all |
| Heading numbers | The numbered-list button numbers the headings (`## 1.2 Title`), as the Number Headings plugin does. Numbering starts at the highest heading level; when that level has a single heading (the note's title), it stays unnumbered. Press it again after adding or moving headings to renumber; **⋮ → Remove heading numbers** takes them off; `Ctrl+Z` undoes either in one step. A heading that starts with a number of its own (`## 2024 plan`) is read as numbered, and that number gets replaced |
| Views | `Ctrl+E` switches between editing and the **Reading** view. The **⋮** menu (or the palette) toggles **Source mode** (plain Markdown), line numbers and readable line length (a fixed text width; off by default, so the note fills the window) |
| Typing | `Enter` continues a list, task or quote; `Tab` / `Shift+Tab` indent; `Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+K` link; `Ctrl+Z` / `Ctrl+Y` undo and redo; `Ctrl+F` search and replace |
| Commands | `Ctrl+P` opens the command palette: type part of a command's name and press `Enter` |
| Obsidian Markdown | Front matter (properties), `==highlight==`, `[[wiki links]]` (shown, not followed: the editor edits one file), `![[image.png]]` and `![[image.png\|300]]`, `#tags`, `%%comments%%`, `> [!note] Title` callouts (`-` folded, `+` foldable), `- [ ]` tasks, tables, strikethrough |
| Edit hdldiagram | Hover an hdldiagram block and press **Edit** (always shown when the block has errors) to open the HDLDiagram editor over the note, as the Obsidian plugin does: code with autocomplete, live diagram, drag to place blocks. **Save** writes the code back into the block (and the note to disk); **Close** or a click outside closes it, asking first if there are unsaved changes |
| Diagrams | Mermaid follows the light or dark theme; WaveDrom is drawn on a light card; hdldiagram uses the theme like Obsidian. Errors show in place of the diagram, with the line for hdldiagram |
| Images | Relative paths (`![](img/a.png)`, `![[a.png]]`) are loaded from the note's folder |
| Files | Saves by itself a moment after you stop typing, like Obsidian (`Ctrl+S` saves at once). New (`Ctrl+N`), Open (`Ctrl+O`), Save as (`Ctrl+Shift+S`) use the system file dialog. A new note asks for a file name on its first `Ctrl+S` and is kept in the browser until then. Keeps the file's line endings (CRLF or LF), saves UTF-8 |
| Print | **⋮ → Export to PDF / print** prints the reading view: choose "Save as PDF" |
| Theme | Obsidian's light and dark colours; follows the system setting at first |

Not supported: math (`$...$`), footnotes, embedding other notes, syntax colours inside code blocks.

## Safety

The server answers only on `127.0.0.1`, checks the `Host` header, and needs a custom header on
every API call, so other web pages cannot open or save files through it. HTML inside a note is
cleaned with DOMPurify (no scripts or event handlers), Mermaid runs in its strict mode, and
WaveDrom code is read as data, never run. Only image files inside the note's folder are served.
