# Simple Markdown Editor

Edit Markdown files in a window that looks and works like Obsidian: a tab per note,
**Live Preview** (the note is formatted as you type, and markup shows only where the cursor is),
Source mode and the Reading view. Diagram blocks are drawn in place:

- ```` ```mermaid ```` with [Mermaid](https://mermaid.js.org/)
- ```` ```wavedrom ```` with [WaveDrom](https://wavedrom.com/) (timing diagrams, registers)
- ```` ```hdldiagram ```` with the HDLDiagram plugin's own renderer, so they look as they do in Obsidian
- ```` ```tinycalc ```` shows the results of its formulas, as the Hongdian plugin's TinyCalc does in Obsidian
- ```` ```tinygantt ```` draws a timeline (Gantt chart) from rows of task, start, end, group

Open [example.md](example.md) to see every feature.

## Standalone program (Windows)

`SimpleMarkdownEditor.exe` is the whole editor in one file of about 5 MB: no Python, no Node,
nothing to install. Copy it to any Windows 10/11 PC with Edge or Chrome and double-click a
`.md` file opened with it. The note opens in a window of its own (Edge or Chrome app mode, no
browser tabs or address bar). Open another `.md` file while that window is open and it comes in
as a new tab of the same window, which comes to the front: one window for all your notes. The
program stops by itself shortly after its window is closed. Everything is drawn in the page, hdldiagram blocks too: the plugin's
renderer is bundled into `static/editor.js`.

Build it on a PC that has the repo, then copy the `.exe` wherever it is needed (it does not
depend on the repo folder):

```powershell
cd D:\hong\github\HDLDiagram; npm install; npm run build:md-editor
```

```powershell
powershell -ExecutionPolicy Bypass -File D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\launcher\build.ps1
```

`build.ps1` uses the C# compiler that comes with Windows (.NET Framework 4) and embeds `static/`
and the browser libraries (CodeMirror 6, markdown-it, DOMPurify, Mermaid, WaveDrom) from
`node_modules`. Setting it as the app for `.md` files: [INSTALL.md](INSTALL.md).

Command line: `SimpleMarkdownEditor.exe [note.md ...] [--port 8770] [--no-browser]`. Each file
opens in a tab; none is needed (Open asks). A file that does not exist yet opens empty and is
created on the first save. With the window already open, the files go to it (the program
started second stops at once). A busy port tries the next ones, then any free one.

## Tabs

Each note (and each comparison) is a tab, as in Obsidian. New (`Ctrl+N`, or **+** after the last
tab, or a double-click on the empty tab bar) and Open (`Ctrl+O`, several files at once) add tabs;
a file that is open already goes to its tab. `Ctrl+Tab` / `Ctrl+Shift+Tab` (or `Ctrl+PageDown` /
`Ctrl+PageUp`) move between tabs, `Ctrl+W`, the **×** or a middle click closes one (asking first
if it has unsaved changes). Each tab keeps its cursor, scroll and undo history. Right-click a tab:
**Compare** with the active note, **Open in new window**, **Close**, **Close other tabs**.
Reloading the page (`F5`) opens the same files again.

**Open in new window** moves a note's tab to a window of its own, as it is: unsaved changes go
with it (and are still unsaved there). Its window closes when that was its only tab. Each window
has its own tabs; a file sent by a later start of the program (or `--diff`) opens in one of them,
which comes to the front, and the program keeps running until the last window is closed.

**Compare with another tab** (the ribbon button, the **⋮** menu or the palette) shows the active
note against another open note, in a tab of its own, the same view as for git below. The active
note is on the left. Unsaved edits are compared too, and the comparison follows later edits each
time you come back to its tab. **⇄** swaps the sides.

## Compare versions (git diff)

`SimpleMarkdownEditor.exe --diff OLD.md NEW.md [--names "old name" "new name"]` shows what
changed between two versions of a note, read-only, in a tab (in the open window, if there is
one). `editor.py` takes the same options:

- **Rendered** (default): the note as it reads, with the changes marked. Changed words are red
  on the old side and green on the new. A line rewritten more than changed shows whole, old
  and new. Changed code blocks, diagrams and math show old and new in full.
- **Source**: the Markdown text line by line, with line numbers and the changed words marked.

Each comes in two layouts:

- **Side by side** (default): old on the left, new on the right, one row per block (a
  paragraph, a whole list or table) or per line (Source), so the two sides stay level. A block or
  line on one side only sits next to a hatched empty cell.
- **Inline**: one column, the old words struck through before the new ones.

The whole note shows, unchanged parts too. **Only changes** folds the unchanged parts to a
"⋯ N unchanged blocks" (or lines) bar, leaving a little around each change; click a bar to show
what it hides.

The **navigation bar** on the right shows the whole note: a mark for each change, in the old lane
(deleted, changed) and the new lane (added, changed), and a box for the part on screen. In a
changed block (a table, say) of the Rendered view, the rows or words that really differ are marked
in a darker orange. Click or
drag it to move. Drag its left edge to make it wider or narrower (double-click: default width).
`Alt+↓` and `Alt+↑` go to the next and previous change, `Ctrl+E` switches Rendered and Source,
`Ctrl+Shift+E` the layout, **⇄** swaps the sides. These choices are remembered.

**↻ Refresh** compares again: the two files are read again (after you edit the note, say), or
the compared tabs give their texts now. A file that is no longer there (git difftool deletes its
copy of the old version once it returns) keeps the text it had.

**TortoiseGit**: Settings → Diff Viewer → **Advanced…** → **Add…**, extension `.md`, external
program:

```
"<folder>\SimpleMarkdownEditor.exe" --diff %base %mine --names %bname %yname
```

**Diff** on a `.md` file (Explorer menu, log, commit dialog) then opens this view. Other files
keep TortoiseGit's own diff.

**git difftool**:

```powershell
git config --global difftool.mdview.cmd '"<folder>/SimpleMarkdownEditor.exe" --diff "$LOCAL" "$REMOTE"'
git difftool -t mdview -- note.md
```

## Development

The editor page (`static/editor.js`) is built from `src/` and committed. After changing `src/`,
rebuild it with `npm run build:md-editor` (it type-checks first), then rebuild the `.exe`.

`editor.py` is the same server for development, with only the Python standard library; it serves
the page from `static/` and the libraries from `node_modules`, so changes show on a page reload:

```powershell
python D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\editor.py D:\notes\my-note.md D:\notes\other.md
```

Options: `--port 8770`, `--no-browser`, `--app` (own window; stops when it is closed). Stop with `Ctrl+C`.

## Features

| Area | What it does |
|---|---|
| Window | Obsidian's layout: a tab per note with its name (a dot while a save is pending), ribbon on the left (new, open, save as, compare, command palette, theme), view header with the folder / name, the reading-view toggle and the **⋮** menu, the file name as the inline title, word and character count at the bottom right |
| Live Preview | Headings, bold, italic, strikethrough, `code`, links, quotes, lists and `==highlights==` are shown formatted; their markup (`#`, `**`, `[](url)` ...) appears only on the line you are editing. Bullets, task boxes (click to tick), rules and images are drawn. Tables, callouts, front matter (as properties) and diagram blocks are rendered until you click them, which shows their source |
| Outline | The list button in the view header (or `Ctrl+Shift+O`) shows the note's headings on the right, as Obsidian's Outline: click one to go to it, the arrows fold a section, the top button folds or opens all. Drag its left edge to make it wider or narrower (the width is kept; double-click the edge for the default) |
| Links to headings | As in Obsidian: `[[#Heading]]`, `[[#Heading\|shown text]]` or `[text](#Heading)` link to a heading of the note. **Ctrl+click** follows one while editing, a click in the reading view; the heading flashes, and `Alt+←` goes back. Select some text and right-click it to link it to a heading picked from a list (`[[#Heading\|selected text]]`); right-click a link for **Go to heading**. Typing `[[#` (or `](#`) lists the headings to pick from; right-click a heading in the outline to insert or copy a link to it. Links are written and matched exactly as Obsidian does (same heading text, ignoring case and punctuation; heading numbers are part of the text), so they work the same in Obsidian. When a heading's text or number changes, by typing or with **Number headings**, the links to it change with it, as the Hongdian plugin does in Obsidian: in the note itself (`[[#Heading]]`, `[[Note#Heading]]`, `[text](#Heading)`) in the same step (`Ctrl+Z` undoes both), and in the other open tabs (`[[Note#Heading]]`, `![[Note#Heading]]`, `[text](Note.md#Heading)`) a moment after you stop typing (files that are not open are not changed). Links in code, math and comment blocks are left alone, as are links to a heading whose old or new text another heading shares. **⋮ → Update links when a heading changes** and **Also in other open tabs** turn this off. A link with no matching heading is red: right-click it to point it at a heading. In **Export as HTML** the links jump to the headings |
| Heading numbers | The numbered-list button numbers the headings (`# 1 Title`, `## 1.1 Part`), as the Hongdian plugin does. Numbering starts at the highest heading level, a single top heading included; a skipped level counts as 0 (`1.0.1`). Press it again after adding or moving headings to renumber; **⋮ → Remove heading numbers** takes them off; `Ctrl+Z` undoes either in one step. A heading that starts with a number of its own (`## 2024 plan`) is read as numbered, and that number gets replaced |
| Right-click menu | Right-click in the note: **Cut / Copy / Paste**, **Align center**, **Link to heading ›** (over the selected text, or at the cursor; a list of the note's headings), **Figures and tables ›** (add a caption, or **Link to Figure ›** / **Link to Table ›** a caption of the note). On a link: **Go to heading**; on a broken one, **Point this link to heading ›**. A right-click away from the selection puts the cursor there first |
| Centered text | Markdown has no centering of its own: select the text, right-click, **Align center**. The lines are put in `<div align="center">` … `</div>` with a blank line around them (so the Markdown inside still works), as Obsidian and GitHub show it. Live Preview shows the lines centered and hides the tags until the cursor is in the block; the reading view, HTML and Word exports center them too. Right-click in the block, **Align left**, takes the tags away |
| Figure and table numbers | As the Hongdian plugin does: a line that starts with `Figure`, `Table`, `図` or `表` and a colon, and ends with a block id, is a caption (`Figure: Block diagram ^fig-block`). **Number headings** numbers captions too: the number of the top heading the caption is under, then its place there among captions with the same label (`Figure 1.2`; `Figure 2` in a note with no headings; `図1.2` with no space). Links to a caption's block id show its number and follow it (`[[#^fig-block\|Figure 1.2]]`, also in other open tabs); a link with text of its own keeps it. Right-click in the note: **Add Figure / Add Table / Add 図 / Add 表** adds a numbered caption with a new block id for the block at the cursor (above a table, below anything else), and **Add link to Figure…** lists the note's captions to link to. A numbered caption's block id is hidden while editing, unless the cursor is on its line, and in the reading view. **⋮ → Number figures and tables too** and **Hide caption ids while editing** turn these off. Ctrl+click (a click in the reading view) on a link to a block id goes there |
| Views | `Ctrl+E` switches between editing and the **Reading** view. The **⋮** menu (or the palette) toggles **Source mode** (plain Markdown), line numbers, readable line length (a fixed text width; off by default, so the note fills the window) and **Monospace font** (on by default, also the **T** button in the header; Cascadia Mono, or Consolas on Windows 10: every letter the same width, so columns of text line up; Japanese is drawn in BIZ UDGothic, close to two letters wide; Thai has no fixed-width font in Windows) |
| Formatting toolbar | Under the header: bold, italic, strikethrough, ==highlight==, inline code, link; heading 1–3; bullet, numbered and task list, quote, code block; **insert callout** (wraps the selected lines, or adds an empty `> [!note]`) and **insert table** (2 columns, a header and one row), each with its title or first header selected to type over. The other buttons are toggles: on plain text (the selection, or the word at the cursor) it adds the format, inside formatted text it takes it off, and it is lit while the cursor is in that format. Line buttons work on every selected line and switch between heading levels or list kinds. **⋮ → Formatting toolbar** hides it |
| Typing | `Enter` continues a list, task or quote; `Tab` / `Shift+Tab` indent; `Ctrl+B` bold, `Ctrl+I` italic, `Ctrl+Shift+X` strikethrough, `Ctrl+Shift+H` highlight, `` Ctrl+` `` inline code, `Ctrl+K` link (all toggles); `Ctrl+Z` / `Ctrl+Y` undo and redo; `Ctrl+F` search and replace |
| Commands | `Ctrl+P` opens the command palette: type part of a command's name and press `Enter` |
| Version | **About SimpleMarkdownEditor (version)**, at the bottom of the **⋮** menu or in the command palette, shows the version, the commit the `.exe` was built from (noting changes not yet committed) and when it was built; run from `editor.py`, it shows the repo's current commit |
| Obsidian Markdown | Front matter (properties), `==highlight==`, `[[wiki links]]` (to other notes: shown, not followed), `![[image.png]]` and `![[image.png\|300]]`, `#tags`, `%%comments%%`, `> [!note] Title` callouts (`-` folded, `+` foldable), `- [ ]` tasks, tables, strikethrough |
| hdldiagram toolbar | Hover an hdldiagram block: the toolbar at its bottom left, as in the Obsidian plugin, has **Edit**, **−**, the zoom (click for 100%), **+** and **fit to width**. Diagrams start fitted to the note's width (in Obsidian they start at 100%); zoomed in, a wide one scrolls sideways (drag its scrollbar). Each keeps its zoom while you edit the note |
| Edit hdldiagram | Hover an hdldiagram block and press **Edit** in its toolbar (shown by itself, always, when the block has errors) to open the HDLDiagram editor over the note, as the Obsidian plugin does: code with autocomplete, live diagram, drag to place blocks. **Save** (or `Ctrl+S`) writes the code back into the block and saves the note, as `Ctrl+S` does in the note (a new note that has no file yet is saved with `Ctrl+S` afterwards); **Close** or a click outside closes it, asking first if there are unsaved changes |
| TinyCalc | A ```` ```tinycalc ```` block shows its results in place of its code (click it to edit the formulas; the note's text is never changed): one expression per line, `NAME = expression` for variables, `#` comments, a line ending with `;` runs without showing its result. Integers are exact at any size; hex in gives hex out; text in quotes joins with `&`. Markdown tables in the block are shown as tables, with `=` cells worked out and `A1`, `B2:Q2` reading the nearest table above (an error cell shows `#ERROR`; hover it for why). Functions for math, number bases (`DEC2HEX`, `BIN2HEX` ...), bits (`MASK`, `GETBITS`, `SETBIT` ...) and text (`CONCAT`, `SUBSTITUTE`, `LEFT` ...). The same calculator as the Hongdian plugin (`src/tinycalc/` is its copy, as `src/hongdian/` is of its heading and link code): the full syntax and function list are in Hongdian's README |
| TinyGantt | A ```` ```tinygantt ```` block is drawn as a timeline (the note's text is never changed). Optional `title:`, `scale:` (`day`, `week`, `month`, `year`; else chosen from the span) and `today:` lines, then one CSV row per task: `task,start,end,group` (a first row naming the columns is optional, in any order; quote a cell with a comma). Dates are `YYYY-MM-DD`, the end day included; an end may be a length (`10d`, `2w`); no end makes a milestone (a diamond). Rows of a group share a colour, named in the legend; a dashed line marks today; hover a bar for its dates. **Day / Week / Month / Year** above the chart change the scale while the page is open. Exports (HTML, Word) get the chart as a picture, without the buttons. `#` starts a comment line |
| Diagrams | Mermaid follows the light or dark theme; WaveDrom is drawn on a light card; hdldiagram uses the theme like Obsidian. Errors show in place of the diagram, with the line for hdldiagram |
| Images | Relative paths (`![](img/a.png)`, `![[a.png]]`) are loaded from the note's folder |
| Files | `Ctrl+S` saves at once, without asking (also over a version another program saved meanwhile; use **Reload** first to keep that one); until then the file is not touched (a dot in the tab and ● in the title mark unsaved changes). **⋮ → Auto-save** turns on saving a moment after you stop typing, as in Obsidian. Closing a tab or the window with unsaved changes asks first. Open (`Ctrl+O`) and Save as (`Ctrl+Shift+S`) use the system file dialog; New (`Ctrl+N`) and Open add a tab. A new note asks for a file name on its first `Ctrl+S` and is kept in the browser until then. Keeps the file's line endings (CRLF or LF), saves UTF-8 |
| Other programs | Edited the file in another program (Notepad++ ...)? Press the **Reload** button (or `Ctrl+R`) to load it; the cursor stays and `Ctrl+Z` goes back. When you return to the window the editor checks the file itself: with no unsaved edits here it reloads on its own, otherwise it says the file changed. It never overwrites another program's changes silently: if the file changed on disk since this editor last read or wrote it, saving asks first (OK overwrites, Cancel loads the other version) |
| Tables | Edited in place, as in Obsidian: click a cell and type (you edit its Markdown; the note changes as you type). `Tab` / `Shift+Tab` go to the next / previous cell (`Tab` after the last cell adds a row), `Enter` to the cell below (adds a row on the last one), `Shift+Enter` starts a new line in the cell (written as `<br>`), the arrow keys move between cells and out of the table, `Escape` leaves it, `Ctrl+Z` undoes in the note. Right-click a cell: insert, delete or move rows and columns, align a column, or **Edit table source** for the raw text. Inserting or moving a column keeps the stored column widths in step. Row and column edits write the table again in a tidy `| a | b |` form |
| Arrow keys | `Up` / `Down` go into a drawn block instead of over it: into a table's nearest row, or into the source of a diagram or callout |
| Table widths | Drag the right edge of a column (a line shows on hover) to set its width, as the Cult Wide Tables plugin for Obsidian does, in the same format: a `<!-- col-widths: 166 156 378 -->` line above the table, one width in px per column, shown (faint) above the table's source while you edit it (right-click → **Edit table source**), so the widths can also be typed, so a note looks the same in Obsidian with that plugin. Other viewers ignore the line; Live Preview hides it. Each drag is one `Ctrl+Z` step. Right-click a table → **Reset column widths** (or the palette command for the table at the cursor) goes back to automatic widths. The reading view and HTML export use the widths. A table or diagram wider than the note scrolls sideways on its own (in editing and reading view), so the rest of the note keeps the window's width |
| Centered tables | Right-click a table, **Align table center**: a `<!-- table-align: center -->` line is written above its `col-widths` comment (or above the table, when it has none), and the table is centered while editing, in the reading view and in the HTML and Word exports. **Reset table align** takes the line away. It is a line of its own because Cult Wide Tables reads only numbers in `col-widths`: there the widths stay as they are, and the table is not centered in Obsidian |
| Export | **⋮ → Export as HTML…** saves one self-contained `.html` file that looks like the reading view (current theme): styles inline, diagrams as SVG, images from the note's folder embedded, no scripts, so it opens in any browser, offline, and can be sent as is. An Outline of the headings stays on the right while you scroll: click a heading to go to it, the arrows fold sections (hidden on narrow screens and in print). Folded callouts are opened. **⋮ → Export as Word (.docx)…** first shows its settings, then saves a Word document of the reading view: headings, lists, tasks, quotes, callouts, tables, code, links and images, with the diagrams as sharp pictures (PNG at 3× size) in light colours, and tables fitted to the page (column widths kept in proportion). The settings are for `.docx` only (the screen, HTML and print are unchanged) and are kept for the next export: a **Word template**, a `.docx` whose styles (fonts, sizes, headings and their automatic numbers) and page (size, margins) the document takes (only those parts are kept, not its text; where the template numbers headings, the note's own heading numbers are left out), and the text font, Asian font, size, line spacing, space after paragraphs, heading sizes (points) and code font and size. These fields show the template's values (without one, Word-like defaults); what you change in them is used in place of the template's (the template file is not changed), and **Back to the template's** undoes that. It opens in Word, Google Docs and LibreOffice (to get a `.doc`, open it in Word and Save As). While an export is made, a notice at the top right says what it is doing; when the file is written it says so, with **Open** and **Show in folder** (only for files the editor just exported); an error stays there until closed. **⋮ → Export to PDF / print** prints the reading view: choose "Save as PDF" |
| Theme | Obsidian's light and dark colours; follows the system setting at first |

Not supported: math (`$...$`), footnotes, embedding other notes, syntax colours inside code blocks.

## Safety

The server answers only on `127.0.0.1`, checks the `Host` header, and needs a custom header on
every API call, so other web pages cannot open or save files through it. HTML inside a note is
cleaned with DOMPurify (no scripts or event handlers), Mermaid runs in its strict mode, and
WaveDrom code is read as data, never run. Only image files inside the folders of the notes it opened are served.
