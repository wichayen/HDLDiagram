# Simple Markdown Editor

Edit one Markdown file at a time, like Notepad++, with a preview that looks like Obsidian's
reading view. Diagram blocks are drawn in the preview:

- ```` ```mermaid ```` with [Mermaid](https://mermaid.js.org/)
- ```` ```wavedrom ```` with [WaveDrom](https://wavedrom.com/) (timing diagrams, registers)
- ```` ```hdldiagram ```` with the HDLDiagram plugin's own renderer, so they look as they do in Obsidian

Open [example.md](example.md) to see every feature.

## Install (once)

The server uses only the Python standard library. The browser libraries (markdown-it,
DOMPurify, Mermaid, WaveDrom) and the hdldiagram renderer come from the repo's Node packages:

```powershell
cd D:\hong\github\HDLDiagram
npm install
```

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
| Views | **Source**, **Split** (side by side, drag the divider) and **Reading**. `Ctrl+E` switches between reading and editing, as in Obsidian. In Split the preview follows the source as you scroll; double-click the preview to jump to that line |
| Source | Line numbers, current line, Markdown highlighting (headings, emphasis, code, links, wiki links, quotes and callouts, lists, tasks, front matter, `%%comments%%`). **Wrap** (`Alt+Z`) toggles long-line wrapping |
| Typing | `Enter` continues a list, numbered list, task or quote (on an empty item it ends the list); `Tab` / `Shift+Tab` indent and outdent; `Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+K` link |
| Obsidian Markdown | Front matter (shown as properties), `==highlight==`, `[[wiki links]]` (shown, not followed: the editor edits one file), `![[image.png]]` and `![[image.png\|300]]`, `#tags`, `%%comments%%`, `> [!note] Title` callouts (`-` folded, `+` foldable), `- [ ]` tasks (tick them in the preview to edit the source), tables, strikethrough |
| Diagrams | Mermaid follows the light or dark theme; WaveDrom is drawn on a light card; hdldiagram uses the theme like Obsidian. Errors show in place of the diagram, with the line for hdldiagram |
| Images | Relative paths (`![](img/a.png)`, `![[a.png]]`) are loaded from the note's folder |
| Files | New (`Ctrl+N`), Open (`Ctrl+O`), Save (`Ctrl+S`), Save as (`Ctrl+Shift+S`) with the system file dialog. Keeps the file's line endings (CRLF or LF), saves UTF-8. A dot after the name marks unsaved changes. An unsaved new note is kept in the browser until you save it |
| Print | **Print** (`Ctrl+P`) prints the preview only: choose "Save as PDF" to export |
| Theme | Light / dark toggle; follows the system setting at first |

Not supported: math (`$...$`), footnotes, embedding other notes, syntax colours inside code blocks.

## Safety

The server answers only on `127.0.0.1`, checks the `Host` header, and needs a custom header on
every API call, so other web pages cannot open or save files through it. HTML inside a note is
cleaned with DOMPurify (no scripts or event handlers), Mermaid runs in its strict mode, and
WaveDrom code is read as data, never run. Only image files inside the note's folder are served.
