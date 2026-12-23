"""Simple Markdown editor: Markdown files in tabs, Obsidian-style preview.

Standard library only, for development: SimpleMarkdownEditor.exe (launcher/Server.cs) is the same
server in one file, with no Python. The page (static/) renders everything in the browser:
Markdown, Mermaid and WaveDrom with libraries from the repo's node_modules, and ```hdldiagram
blocks with the plugin's own core bundled into static/editor.js, so they look exactly as they do
in Obsidian.

Usage (from anywhere):
    python tools/SimpleMarkdownEditor/editor.py [note.md ...] [--port 8770] [--no-browser] [--app]
    python tools/SimpleMarkdownEditor/editor.py --diff OLD NEW [--names OLD_NAME NEW_NAME]

--app is how SimpleMarkdownEditor.exe starts it (Windows "Open with"): the note opens in its
own browser window (Edge or Chrome app mode), and the server stops by itself once that window
has been closed for a while.

The server listens on 127.0.0.1 only and stops with Ctrl+C.
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import subprocess
import sys
import threading
import time
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

HERE = Path(__file__).resolve().parent
VERSION = "2.0"


def version_info() -> dict:
    """What is running (About in the page): this source, at the repo's current commit."""
    def git(*args: str) -> str:
        try:
            return subprocess.run(["git", "-C", str(HERE), *args], capture_output=True, text=True, timeout=5).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            return ""
    commit = git("rev-parse", "--short", "HEAD")
    dirty = bool(commit and git("status", "--porcelain", "--", "src", "static", "launcher", "../../src"))
    return {"kind": "source", "version": VERSION, "commit": commit, "dirty": dirty, "built": ""}
REPO = HERE.parent.parent
STATIC = HERE / "static"
NODE_MODULES = REPO / "node_modules"

# Browser libraries, served from node_modules (npm install in the repo root).
LIBS = {
    "markdown-it.js": "markdown-it/dist/browser/markdown-it.umd.min.js",
    "purify.js": "dompurify/dist/purify.min.js",
    "mermaid.js": "mermaid/dist/mermaid.min.js",
    "wavedrom.js": "wavedrom/wavedrom.unpkg.min.js",
    "wavedrom-skin-default.js": "wavedrom/skins/default.js",
    "wavedrom-skin-dark.js": "wavedrom/skins/dark.js",
}

def read_text(path: Path) -> tuple[str, str]:
    """File text with '\n' newlines, plus the newline style to write back."""
    raw = path.read_bytes().decode("utf-8-sig")
    newline = "\r\n" if "\r\n" in raw else "\n"
    return raw.replace("\r\n", "\n"), newline


def write_text(path: Path, text: str, newline: str) -> None:
    path.write_bytes(text.replace("\n", newline).encode("utf-8"))


# Header every API POST must carry. Browsers will not send a custom header cross-origin
# without a CORS preflight, which this server never approves, so other web pages
# cannot drive the API (open/save files) through the user's browser.
API_HEADER = "X-MD-Editor"

# --app: the page pings every 15 s (browsers may slow timers of hidden pages to once a minute);
# Files written by Export, which /api/reveal may open or show in their folder.
EXPORTED: set[str] = set()


def reveal(path: str, open_it: bool) -> None:
    """Opens the file with its app, or shows it selected in its folder."""
    if sys.platform == "win32":
        if open_it:
            os.startfile(path)  # noqa: S606 - a file this server exported
        else:
            subprocess.Popen(["explorer", "/select,", path])  # noqa: S603, S607
    else:
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        target = path if open_it else str(Path(path).parent)
        subprocess.Popen([opener, target])  # noqa: S603


# with no request for this long the server stops. Closing the window says so at once (/api/bye).
IDLE_EXIT = 150.0


# --------------------------------------------------------------------------- files

DIALOG_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
mode, initial, initialdir = sys.argv[1], sys.argv[2], sys.argv[3]
root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
types = [("Markdown", "*.md *.markdown"), ("Text", "*.txt"), ("All files", "*.*")]
if mode == "export-docx":
    p = filedialog.asksaveasfilename(parent=root, title="Export as Word", filetypes=[("Word document", "*.docx"), ("All files", "*.*")],
                                     initialdir=initialdir or None, initialfile=initial or "note.docx", defaultextension=".docx")
elif mode == "export":
    p = filedialog.asksaveasfilename(parent=root, title="Export as HTML", filetypes=[("HTML", "*.html *.htm"), ("All files", "*.*")],
                                     initialdir=initialdir or None, initialfile=initial or "note.html", defaultextension=".html")
elif mode == "open":
    p = "\n".join(filedialog.askopenfilenames(parent=root, title="Open", filetypes=types, initialdir=initialdir or None))
else:
    p = filedialog.asksaveasfilename(parent=root, title="Save as", filetypes=types, initialdir=initialdir or None,
                                     initialfile=initial or "Untitled.md", defaultextension=".md")
sys.stdout.write(p or "")
"""


def ask_path(mode: str, initial: str = "", initialdir: str = "") -> str:
    """Native file dialog in a separate process (tkinter must own its own main thread).
    "open" may give several paths, one per line."""
    r = subprocess.run(
        [sys.executable, "-c", DIALOG_SCRIPT, mode, initial, initialdir],
        capture_output=True, text=True, encoding="utf-8", timeout=600,
    )
    return r.stdout.strip()


def mtime(path: Path) -> str | None:
    """When the file was last written, to notice changes made by other programs. A string:
    nanoseconds do not fit a JavaScript number exactly."""
    try:
        return str(path.stat().st_mtime_ns)
    except OSError:
        return None


# Folders whose images the page may show (/doc/<number>/...): those of the files it has opened.
DIRS: list[Path] = []
DIRS_LOCK = threading.Lock()


def dir_id(folder: Path) -> int:
    with DIRS_LOCK:
        if folder not in DIRS:
            DIRS.append(folder)
        return DIRS.index(folder)


def open_doc(path: Path) -> dict:
    # A file that does not exist yet opens empty and is created on the first save.
    text = read_text(path)[0] if path.exists() else ""
    return {"path": str(path), "name": path.name, "text": text, "mtime": mtime(path), "dir": dir_id(path.parent)}


def save_doc(path: Path, text: str) -> dict:
    # Keep the file's own newline style (new files: '\n').
    newline = read_text(path)[1] if path.exists() else "\n"
    write_text(path, text.replace("\r\n", "\n"), newline)
    return {"path": str(path), "name": path.name, "mtime": mtime(path), "dir": dir_id(path.parent)}


def file_item(p: str) -> dict:
    """A file for the page to open in a tab (or why it cannot)."""
    try:
        return {"file": open_doc(Path(p).resolve())}
    except (OSError, ValueError) as e:
        return {"error": f"Cannot open {p}: {e}"}


def diff_item(old: str, new: str, names: list[str] | None = None) -> dict:
    """Two versions for the page to compare in a tab (read-only)."""
    a, b = Path(old).resolve(), Path(new).resolve()
    names = names or [a.name, b.name]
    try:
        return {"diff": {
            "old": {"name": names[0], "text": read_text(a)[0], "path": str(a)},
            "new": {"name": names[1], "text": read_text(b)[0], "path": str(b)},
            "dir": dir_id(b.parent),
        }}
    except (OSError, ValueError) as e:
        return {"error": f"Cannot read the files to compare: {e}"}


class Inbox:
    """Files and diffs for the page to open. The page asks (/api/inbox) and the server answers
    as soon as there is something, or after a while with nothing (a long poll), so a file sent
    by another start of the program opens at once, even in a window the browser has slowed.
    Items are numbered and kept a while: the page asks for those after the last it has seen, so
    a request left over from before a reload cannot take them away from the page.

    Several windows may be open, each with an id of its own. An item for one window ("to": a
    tab moved there) goes to it only; any other goes to the first window that takes it, and to
    that window only after that."""

    cond = threading.Condition()
    items: list[dict] = []
    seq = 0
    boot = os.urandom(8).hex()  # this run: numbers from an earlier run mean nothing
    windows: dict[str, dict] = {}  # id -> {"waiting": n, "last": time asked, "gone": closing, "title": its title}

    @classmethod
    def put(cls, items: list[dict], to: str | None = None) -> int:
        with cls.cond:
            for item in items:
                cls.seq += 1
                cls.items.append({**item, "seq": cls.seq, "to": to})
            del cls.items[:-20]
            cls.cond.notify_all()
            return cls.seq

    @classmethod
    def taken_by(cls, seq: int, timeout: float = 2.0) -> str:
        """The title of the window that took item `seq` (waiting a little for one to), or "". The
        title it has with the file open: it asks again at once, with that title."""
        end = time.monotonic() + timeout
        with cls.cond:
            win = None
            while win is None:
                item = next((i for i in cls.items if i["seq"] == seq), None)
                if item is None:
                    return ""
                win = item["to"]
                if win is None:
                    if time.monotonic() >= end:
                        return ""
                    cls.cond.wait(end - time.monotonic())
            w = cls.windows.get(win, {})
            asks, end = w.get("asks", 0), time.monotonic() + 1.5
            while w.get("asks", 0) == asks and time.monotonic() < end:
                cls.cond.wait(end - time.monotonic())
            return w.get("title", "")

    @classmethod
    def _for(cls, win: str, after: int) -> list[dict]:
        return [i for i in cls.items if i["seq"] > after and (i["to"] or win) == win]

    @classmethod
    def take(cls, after: int, wait: bool, title: str, win: str) -> list[dict]:
        with cls.cond:
            w = cls.windows.setdefault(win, {"waiting": 0, "last": 0.0, "gone": False, "title": "", "asks": 0})
            w["gone"] = False
            w["title"] = title or w["title"]
            w["asks"] += 1
            cls.cond.notify_all()  # for taken_by
            if wait and not cls._for(win, after):
                w["waiting"] += 1
                cls.cond.wait(25)
                w["waiting"] -= 1
            w["last"] = time.monotonic()
            out = cls._for(win, after)
            for i in out:
                i["to"] = win  # taken: this window's from now on
            if out:
                cls.cond.notify_all()  # for taken_by
            return [{k: v for k, v in i.items() if k != "to"} for i in out]

    @classmethod
    def _live(cls, skip: str | None = None) -> bool:
        now = time.monotonic()
        return any(not w["gone"] and (w["waiting"] > 0 or now - w["last"] < 5) for k, w in cls.windows.items() if k != skip)

    @classmethod
    def live(cls) -> bool:
        """A page is open and asking, so what is put now reaches it."""
        with cls.cond:
            return cls._live()

    @classmethod
    def bye(cls, win: str) -> bool:
        """A window is closing. True when no other is open."""
        with cls.cond:
            if win in cls.windows:
                cls.windows[win]["gone"] = True
            return not cls._live(skip=win)


# --------------------------------------------------------------------------- HTTP


class Handler(BaseHTTPRequestHandler):
    server_version = f"SimpleMarkdownEditor/{VERSION}"
    port: int = 0
    last_seen = time.monotonic()  # last request from the page (--app exits when idle)

    def log_message(self, fmt: str, *args) -> None:  # quiet console
        pass

    # Only answer requests addressed to this local server (blocks DNS-rebinding tricks).
    def _host_ok(self) -> bool:
        host = (self.headers.get("Host") or "").lower()
        return host in {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}

    def _send(self, status: int, body: bytes, ctype: str, cache: bool = False) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=3600" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj: object, status: int = 200) -> None:
        self._send(status, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8")

    def _file(self, f: Path, cache: bool = False) -> None:
        ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        self._send(200, f.read_bytes(), ctype, cache)

    def do_GET(self) -> None:
        if not self._host_ok():
            return self._send(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")
        Handler.last_seen = time.monotonic()
        path = unquote(urlparse(self.path).path)
        if path == "/":
            path = "/static/index.html"
        if path.startswith("/static/"):
            f = (STATIC / path[len("/static/"):]).resolve()
            if STATIC in f.parents and f.is_file():
                return self._file(f)
        if path.startswith("/lib/") and path[5:] in LIBS:
            f = NODE_MODULES / LIBS[path[5:]]
            if f.is_file():
                return self._file(f, cache=True)
            return self._send(HTTPStatus.NOT_FOUND, f"Missing {f}: run 'npm install' in {REPO}".encode(), "text/plain")
        if path.startswith("/doc/"):
            # Images next to a note: /doc/<folder number>/<path inside that folder>.
            num, _, rel = path[len("/doc/"):].partition("/")
            with DIRS_LOCK:
                base = DIRS[int(num)] if num.isdigit() and int(num) < len(DIRS) else None
            if base:
                f = (base / rel).resolve()
                if base.resolve() in f.parents and f.is_file() and f.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp"}:
                    return self._file(f)
        self._send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

    def do_POST(self) -> None:
        if self._host_ok() and urlparse(self.path).path == "/api/bye":
            # The window is closing (sendBeacon, which cannot add headers). It only shortens
            # the idle wait: a page that is still open pings again and keeps the server.
            length = int(self.headers.get("Content-Length") or 0)
            win = self.rfile.read(min(length, 64)).decode("utf-8", "replace") if length else ""
            if Inbox.bye(win):  # the last window: the server may stop soon
                Handler.last_seen = min(Handler.last_seen, time.monotonic() - IDLE_EXIT + 8)
            return self._send(HTTPStatus.NO_CONTENT, b"", "text/plain")
        if not self._host_ok() or self.headers.get(API_HEADER) != "1":
            return self._send(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")
        Handler.last_seen = time.monotonic()
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length) or b"{}")
            path = urlparse(self.path).path
            # The tab's file (null: a new note), sent with each request: the server keeps no
            # "open file", since the page has several in tabs.
            doc = Path(str(req["path"])).resolve() if req.get("path") else None
            here = str(doc.parent) if doc else ""
            if path == "/api/inbox":
                after = int(req.get("after") or 0) if req.get("boot") == Inbox.boot else 0
                return self._json({"boot": Inbox.boot, "items": Inbox.take(after, bool(req.get("wait")), str(req.get("title") or ""), str(req.get("window") or ""))})
            if path == "/api/to-window":
                # A tab moved to a new window: kept for that window, which asks for it as it opens.
                move = req.get("move")
                if not isinstance(move, dict) or not req.get("to"):
                    return self._json({"error": "Nothing to move"})
                Inbox.put([{"move": move}], str(req["to"]))
                return self._json({"ok": True})
            if path == "/api/forward":
                # Another start of the program hands over its files (see the exe's Forward).
                if not Inbox.live():
                    return self._json({"ok": False})
                d = req.get("diff")
                seq = Inbox.put([diff_item(d["old"], d["new"], d.get("names"))] if d else [file_item(str(p)) for p in req.get("files") or []])
                # The window it opens in, to bring to the front.
                return self._json({"ok": True, "app": "SimpleMarkdownEditor", "title": Inbox.taken_by(seq)})
            if path == "/api/read":
                return self._json(open_doc(doc)) if doc else self._json({"error": "No file"})
            if path == "/api/open":
                p = ask_path("open", "", here)
                if not p:
                    return self._json({"cancelled": True})
                return self._json({"files": [open_doc(Path(x).resolve()) for x in p.splitlines() if x]})
            if path == "/api/save":
                # Save as (or the first save of a new note) asks for a path.
                # Another program (Notepad++ ...) wrote the file since the page loaded or saved
                # it: do not overwrite that unless the page says so (force, after asking).
                if not req.get("as") and doc and not req.get("force") and "mtime" in req:
                    if mtime(doc) != req.get("mtime"):
                        return self._json({"conflict": True})
                p = "" if req.get("as") or not doc else str(doc)
                p = p or ask_path("save", str(req.get("name") or (doc.name if doc else "")), here)
                if not p:
                    return self._json({"cancelled": True})
                return self._json(save_doc(Path(p).resolve(), str(req.get("text", ""))))
            if path == "/api/export":
                # A self-contained HTML page (Export as HTML) or a Word file, sent as base64
                # (Export as Word), made by the page: ask where to write it.
                docx = req.get("kind") == "docx"
                name = Path(str(req.get("name") or ("note.docx" if docx else "note.html"))).name
                p = ask_path("export-docx" if docx else "export", name, here)
                if not p:
                    return self._json({"cancelled": True})
                data = base64.b64decode(str(req.get("base64", ""))) if docx else str(req.get("html", "")).encode("utf-8")
                Path(p).write_bytes(data)
                done = str(Path(p).resolve())
                EXPORTED.add(done)
                return self._json({"path": done})
            if path == "/api/reveal":
                # Open an exported file, or show it in its folder: only files this server wrote.
                p = str(req.get("path", ""))
                if p not in EXPORTED or not Path(p).is_file():
                    return self._json({"error": "Not an exported file"}, 404)
                reveal(p, bool(req.get("open")))
                return self._json({"ok": True})
            if path == "/api/ping":
                return self._json({"ok": True})
            if path == "/api/version":
                return self._json(version_info())
            self._send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")
        except Exception as e:  # report to the page instead of dropping the connection
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)


def app_browser() -> list[str] | None:
    """Edge or Chrome, to open the editor as an app window (no tabs or address bar)."""
    roots = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    names = [Path("Microsoft/Edge/Application/msedge.exe"), Path("Google/Chrome/Application/chrome.exe")]
    for name in names:
        for root in roots:
            if root and (Path(root) / name).is_file():
                return [str(Path(root) / name)]
    return None


def open_window(url: str, app: bool) -> None:
    exe = app_browser() if app else None
    if exe:
        subprocess.Popen([*exe, f"--app={url}", "--window-size=1280,900"])
    else:
        webbrowser.open(url)


def fail(message: str, gui: bool) -> None:
    """Stop with a message; in --app mode there is no console to read it, so show a box."""
    if gui:
        try:
            import tkinter as tk
            from tkinter import messagebox

            root = tk.Tk()
            root.withdraw()
            messagebox.showerror("Simple Markdown Editor", message)
            root.destroy()
        except Exception:
            pass
    sys.exit(message)


def main() -> None:
    ap = argparse.ArgumentParser(description="Simple Markdown editor with an Obsidian-style preview")
    ap.add_argument("files", nargs="*", help="Markdown files to open, each in a tab (created on first save if missing)")
    ap.add_argument("--port", type=int, default=8770, help="port on 127.0.0.1 (default 8770, 0 = any free port)")
    ap.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    ap.add_argument("--app", action="store_true", help="open an app window; stop when it has been closed")
    ap.add_argument("--diff", nargs=2, metavar=("OLD", "NEW"), help="show what changed from OLD to NEW (read-only)")
    ap.add_argument("--names", nargs=2, metavar=("OLD_NAME", "NEW_NAME"), help="with --diff: names to show for the two files")
    args = ap.parse_args()

    missing = [p for p in LIBS.values() if not (NODE_MODULES / p).is_file()]
    if missing:
        fail(f"Missing browser libraries ({', '.join(missing)}). Run 'npm install' in {REPO} first.", args.app)
    if not (STATIC / "editor.js").is_file():
        fail(f"Missing static/editor.js. Run 'npm install' and 'npm run build:md-editor' in {REPO} first.", args.app)

    # What the window opens first, in tabs.
    if args.diff:
        first = diff_item(args.diff[0], args.diff[1], args.names)
        if "error" in first:
            fail(first["error"], args.app)
        Inbox.put([first])
    Inbox.put([file_item(p) for p in args.files])
    # On Windows SO_REUSEADDR lets a second server bind a busy port and steal requests;
    # turn it off so a busy port fails, then fall back to any free port.
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    # A busy port (another note open) tries the next few, then any free port. Nearby fixed
    # ports keep the page's saved settings (theme, outline ...), which browsers keep per port.
    tries = [0] if args.port == 0 else [*range(args.port, args.port + 20), 0]
    for port in tries:
        try:
            httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            continue
    if port != args.port:
        print(f"Port {args.port} is in use (another editor running?); using port {httpd.server_address[1]}.")
    Handler.port = httpd.server_address[1]
    url = f"http://127.0.0.1:{Handler.port}/"
    print(f"Markdown editor running at {url}  (Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(0.3, lambda: open_window(url, args.app)).start()
    if args.app:
        def watch() -> None:
            Handler.last_seen = time.monotonic() + 60  # time for the window to open
            while time.monotonic() - Handler.last_seen < IDLE_EXIT:
                time.sleep(2)
            httpd.shutdown()

        threading.Thread(target=watch, daemon=True).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
