# Tools

A helper app that runs next to the plugin: a local web app, a small Python server (standard
library only) on `127.0.0.1` that opens in the browser. It uses the repo's Node packages, so run
`npm install` in the repo root once.

| Tool | What it is | Start |
|---|---|---|
| [HDLDiagram_editor](HDLDiagram_editor/README.md) | Editor for one `hdldiagram` block with live preview, drag to place, right-click edits. Also opened by the plugin's **Edit** button inside Obsidian | `python tools/HDLDiagram_editor/editor.py [note.md]` |

The Markdown editor that was here, `tools/SimpleMarkdownEditor`, is now its own repository:
[HongMdEditor](https://github.com/wichayen/HongMdEditor).
