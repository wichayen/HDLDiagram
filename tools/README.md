# Tools

Helper apps that run next to the plugin. Both are local web apps: a small Python server
(standard library only) on `127.0.0.1` that opens in the browser. They use the repo's Node
packages, so run `npm install` in the repo root once. To open `.md` files with the Markdown editor from Explorer, see
[SimpleMarkdownEditor/INSTALL.md](SimpleMarkdownEditor/INSTALL.md).

| Tool | What it is | Start |
|---|---|---|
| [HDLDiagram_editor](HDLDiagram_editor/README.md) | Editor for one `hdldiagram` block with live preview, drag to place, right-click edits. Also opened by the plugin's **Edit** button inside Obsidian | `python tools/HDLDiagram_editor/editor.py [note.md]` |
| [SimpleMarkdownEditor](SimpleMarkdownEditor/README.md) | Obsidian-style editor (Live Preview, reading view) for one Markdown file; draws `mermaid`, `wavedrom` and `hdldiagram` blocks | `python tools/SimpleMarkdownEditor/editor.py [note.md]` |
