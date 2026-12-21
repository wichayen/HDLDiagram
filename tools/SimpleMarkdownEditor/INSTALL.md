# Installing the Simple Markdown Editor (Windows)

`SimpleMarkdownEditor.exe` is the whole editor in one file: no Python, no Node, no installer and
no admin rights. Put it on a PC and make it the app for `.md` files, so double-clicking a note
opens it in its own window.

The PC needs only Windows 10 or 11 with Microsoft Edge (it comes with Windows) or Google Chrome.

## 1. Get the .exe

Build it on a PC that has the repo and Node.js (once per update), then copy the file to the
other PCs. The `.exe` is not in git (`.gitignore`).

```powershell
cd D:\hong\github\HDLDiagram; git pull; npm install; npm run build:md-editor
```

```powershell
powershell -ExecutionPolicy Bypass -File D:\hong\github\HDLDiagram\tools\SimpleMarkdownEditor\launcher\build.ps1
```

It prints `Built ...\tools\SimpleMarkdownEditor\SimpleMarkdownEditor.exe (5.1 MB)`. The build
uses the C# compiler that comes with Windows (.NET Framework 4) and puts the editor page and its
libraries inside the `.exe`. Editor windows may stay open: a running copy is renamed to
`SimpleMarkdownEditor.old.exe` (deleted by the next build), and notes opened afterwards use the new one.

## 2. Put it on the PC

Copy `SimpleMarkdownEditor.exe` to a folder of your own, for example `D:\tools\`. It needs no
other file and writes nothing next to itself. A USB stick or network share also works, but a
local folder starts faster.

If Windows shows **"Windows protected your PC"** on the first run (SmartScreen, for files from
another PC), click **More info → Run anyway**. Or before running it: right-click the file →
**Properties** → tick **Unblock** → **OK**.

## 3. Open .md files with it

1. In Explorer, right-click any `.md` file → **Open with** → **Choose another app**.
2. Click **Choose an app on your PC** and select `SimpleMarkdownEditor.exe`.
3. Choose **Always** to make it the default for `.md` files, or **Just once** to try it first.

From now on, double-clicking a `.md` file opens it in the editor. With the editor's window
open, the next file opens there as a new tab. Save with `Ctrl+S` (or turn on **⋮ → Auto-save**);
closing a tab or the window with unsaved changes asks first. Obsidian keeps working as before.

## Updating

Build again (step 1) and copy the new `.exe` over the old one, with its windows closed. The
**Open with** setting stays as long as the path is the same.

## Moving or removing it

- **Moved the .exe:** redo step 3 with the new path; the old path no longer works.
- **Stop using it:** pick another default app for `.md` in **Settings → Apps → Default apps**
  (search for `.md`), then delete the `.exe`.

## Troubleshooting

| What you see | Fix |
|---|---|
| "Windows protected your PC" | See step 2: **More info → Run anyway**, or **Unblock** in the file's Properties |
| The note opens in a normal browser tab, not its own window | Neither Edge nor Chrome was found in the usual install folders; the editor falls back to the default browser. Everything still works |
| `build.ps1` "Missing ... Run 'npm install'" or "Missing static\editor.js" | Run step 1's first command in the repo folder |
| `build.ps1` "cannot be loaded because running scripts is disabled" | Run it exactly as in step 1: `powershell -ExecutionPolicy Bypass -File ...` (this applies to that one run only) |
| Nothing happens on double-click | Run it from PowerShell with the note, `& "D:\tools\SimpleMarkdownEditor.exe" D:\notes\note.md`, and look for a message box |

## Security notes

The program's server listens on `127.0.0.1` only (not reachable from the network), answers only
requests addressed to that host, and needs a custom header for every file operation, so other
web pages cannot read or write your files through it. It can open and save any file you choose,
so it is meant for your own PC.
