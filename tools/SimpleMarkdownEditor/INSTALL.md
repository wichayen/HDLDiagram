# Installing the Simple Markdown Editor (Windows)

Set up the editor on a new PC so that double-clicking a `.md` file opens it in its own window.
Takes about 10 minutes, most of it downloads. Nothing is installed system-wide besides the three
prerequisites; the editor runs from the repo folder.

## 1. Prerequisites

| Software | Version | Get it | Note |
|---|---|---|---|
| Git | any | <https://git-scm.com/download/win> | To clone and update the repo |
| Node.js | 18 or later (LTS) | <https://nodejs.org/> | Draws `hdldiagram` blocks and provides the editor's libraries |
| Python | 3.9 or later | <https://www.python.org/downloads/windows/> | Runs the editor's local server. **Tick "Add python.exe to PATH"** in the installer |
| Microsoft Edge or Google Chrome | any | Edge comes with Windows | The editor's window |

Check them in a **new** PowerShell window (so it sees the updated `PATH`):

```powershell
git --version
```

```powershell
node --version
```

```powershell
python --version
```

If `python` opens the Microsoft Store instead, turn off the Store's alias: **Settings → Apps →
Advanced app settings → App execution aliases**, switch off `python.exe` and `python3.exe`.

## 2. Get the repo and its packages

Pick any folder; this guide uses `D:\hong\github\HDLDiagram`. Replace it with yours in the commands below.

```powershell
git clone https://github.com/wichayen/HDLDiagram.git D:\hong\github\HDLDiagram
```

```powershell
cd D:\hong\github\HDLDiagram; npm install
```

`npm install` downloads the editor's libraries (CodeMirror, markdown-it, Mermaid, WaveDrom ...)
into `node_modules`. The editor page itself (`static/editor.js`) is already built in the repo.

## 3. Try it

```powershell
python D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\editor.py D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\example.md --app
```

A window opens with the example note: text, callouts, a table, and Mermaid, WaveDrom and
hdldiagram drawings. Close the window when done; the server stops by itself.

## 4. Build the launcher (SimpleMarkdownEditor.exe)

Windows' **Open with** needs an `.exe`. Build the small launcher with the C# compiler that comes
with Windows (no Visual Studio needed):

```powershell
powershell -ExecutionPolicy Bypass -File D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\launcher\build.ps1
```

It prints `Built ...\tools\SimpleMarkdownEditor\SimpleMarkdownEditor.exe`. Leave the `.exe` in
that folder: it starts `editor.py` from its own folder. It is not in git (`.gitignore`); each PC
builds its own.

## 5. Open .md files with it

1. In Explorer, right-click any `.md` file → **Open with** → **Choose another app**.
2. Click **Choose an app on your PC** and select
   `D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\SimpleMarkdownEditor.exe`.
3. Choose **Always** to make it the default for `.md` files, or **Just once** to try it first.

From now on, double-clicking a `.md` file opens it in the editor. Each file gets its own
window. Save with `Ctrl+S` (or turn on **⋮ → Auto-save**); closing the window with unsaved
changes asks first.

## Updating

```powershell
cd D:\hong\github\HDLDiagram; git pull; npm install
```

If `tools\SimpleMarkdownEditor\launcher` changed in the update, build the launcher again (step 4).
The **Open with** setting stays.

## Moving or removing it

- **Moved the repo folder:** build the launcher again in the new place (step 4) and redo step 5
  with the new `.exe`; the old path no longer works.
- **Stop using it:** pick another default app for `.md` in **Settings → Apps → Default apps**
  (search for `.md`), then delete the repo folder if you no longer need it.

## Troubleshooting

| What you see | Fix |
|---|---|
| Message box "Python 3 was not found" | Install Python with "Add python.exe to PATH" ticked (step 1), then sign out and in again (Explorer reads `PATH` at sign-in) |
| Message box "Missing browser libraries ... Run 'npm install'" | Run `npm install` in the repo folder (step 2) |
| Message box "editor.py was not found next to this program" | The `.exe` was copied elsewhere. Use the one in `tools\SimpleMarkdownEditor`, or build it again (step 4) |
| hdldiagram blocks show "Node.js was not found on PATH" | Install Node.js (step 1), then sign out and in again |
| The note opens in a normal browser tab, not its own window | Neither Edge nor Chrome was found in the usual install folders; the editor falls back to the default browser. Everything still works |
| `build.ps1` "cannot be loaded because running scripts is disabled" | Run it exactly as in step 4: `powershell -ExecutionPolicy Bypass -File ...` (this applies to that one run only) |
| Nothing happens on double-click | Run the command from step 3 in PowerShell to see the error |

## Security notes

The editor's server listens on `127.0.0.1` only (not reachable from the network), answers only
requests addressed to that host, and needs a custom header for every file operation, so other
web pages cannot read or write your files through it. It can open and save any file you choose,
so it is meant for your own PC.
