"""Simple Markdown editor: one Markdown file at a time, Obsidian-style preview.

Standard library only. The page (static/) renders Markdown, Mermaid and WaveDrom in the
browser with libraries from the repo's node_modules; ```hdldiagram blocks are drawn by the
HDLDiagram editor's render worker, which runs the plugin's own core, so they look exactly
as they do in Obsidian.

Usage (from anywhere):
    python tools/SimpleMarkdownEditor/editor.py [note.md] [--port 8770] [--no-browser] [--app]

--app is how SimpleMarkdownEditor.exe starts it (Windows "Open with"): the note opens in its
own browser window (Edge or Chrome app mode), and the server stops by itself once that window
has been closed for a while.

The server listens on 127.0.0.1 only and stops with Ctrl+C.
"""

from __future__ import annotations

import argparse
import importlib.util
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

# The render worker and file helpers of the HDLDiagram editor (same core as the plugin).
_spec = importlib.util.spec_from_file_location("hdl_editor", HERE.parent / "HDLDiagram_editor" / "editor.py")
hdl_editor = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hdl_editor)
RenderWorker = hdl_editor.RenderWorker
read_text = hdl_editor.read_text
write_text = hdl_editor.write_text
HDL_STATIC = hdl_editor.STATIC


def hdl_page() -> bytes:
    """The HDLDiagram editor page for the Edit button of hdldiagram blocks: served under /hdl/,
    with window.HDL_HOST taken from the parent page (as the Obsidian plugin does), so its
    calls and saves go to this note instead of the HDLDiagram editor's own server."""
    html = (HDL_STATIC / "index.html").read_text(encoding="utf-8")
    html = html.replace('href="/plugin.css"', 'href="/hdl/plugin.css"').replace('"/static/', '"/hdl/static/')
    hook = '<script>window.HDL_HOST = (parent !== window && parent.__hdlHost) || null;</script>'
    html = html.replace('<script src="/hdl/static/', hook + '<script src="/hdl/static/', 1)
    return html.encode("utf-8")

# Header every API POST must carry. Browsers will not send a custom header cross-origin
# without a CORS preflight, which this server never approves, so other web pages
# cannot drive the API (open/save files) through the user's browser.
API_HEADER = "X-MD-Editor"

# --app: the page pings every 15 s (browsers may slow timers of hidden pages to once a minute);
# with no request for this long the server stops. Closing the window says so at once (/api/bye).
IDLE_EXIT = 150.0


# --------------------------------------------------------------------------- files

DIALOG_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
mode, initial, initialdir = sys.argv[1], sys.argv[2], sys.argv[3]
root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
types = [("Markdown", "*.md *.markdown"), ("Text", "*.txt"), ("All files", "*.*")]
if mode == "export":
    p = filedialog.asksaveasfilename(parent=root, title="Export as HTML", filetypes=[("HTML", "*.html *.htm"), ("All files", "*.*")],
                                     initialdir=initialdir or None, initialfile=initial or "note.html", defaultextension=".html")
elif mode == "open":
    p = filedialog.askopenfilename(parent=root, title="Open", filetypes=types, initialdir=initialdir or None)
else:
    p = filedialog.asksaveasfilename(parent=root, title="Save as", filetypes=types, initialdir=initialdir or None,
                                     initialfile=initial or "Untitled.md", defaultextension=".md")
sys.stdout.write(p or "")
"""


def ask_path(mode: str, initial: str = "", initialdir: str = "") -> str:
    """Native file dialog in a separate process (tkinter must own its own main thread)."""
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


def open_doc(path: Path) -> dict:
    # A file that does not exist yet opens empty and is created on the first save.
    text = read_text(path)[0] if path.exists() else ""
    return {"path": str(path), "name": path.name, "text": text, "mtime": mtime(path)}


def save_doc(path: Path, text: str) -> dict:
    # Keep the file's own newline style (new files: '\n').
    newline = read_text(path)[1] if path.exists() else "\n"
    write_text(path, text.replace("\r\n", "\n"), newline)
    return {"path": str(path), "name": path.name, "mtime": mtime(path)}


# --------------------------------------------------------------------------- HTTP


class Handler(BaseHTTPRequestHandler):
    server_version = "SimpleMarkdownEditor/1.0"
    worker: RenderWorker
    doc: Path | None = None  # the open file: its folder serves the note's images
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
        if path in ("/hdl", "/hdl/"):
            return self._send(200, hdl_page(), "text/html; charset=utf-8")
        if path == "/hdl/plugin.css":
            return self._file(hdl_editor.PLUGIN_CSS)
        if path.startswith("/hdl/static/"):
            f = (HDL_STATIC / path[len("/hdl/static/"):]).resolve()
            if HDL_STATIC in f.parents and f.is_file():
                return self._file(f)
        if path == "/api/hdl-examples":
            return self._json(hdl_editor.examples())
        if path == "/api/hdl-library":
            try:
                return self._json(self.worker.library())
            except Exception as e:
                return self._json({"error": f"{type(e).__name__}: {e}"}, 500)
        if path.startswith("/lib/") and path[5:] in LIBS:
            f = NODE_MODULES / LIBS[path[5:]]
            if f.is_file():
                return self._file(f, cache=True)
            return self._send(HTTPStatus.NOT_FOUND, f"Missing {f}: run 'npm install' in {REPO}".encode(), "text/plain")
        if path.startswith("/doc/") and Handler.doc:
            # Images and other files next to the note (only inside the note's folder).
            base = Handler.doc.parent.resolve()
            f = (base / path[len("/doc/"):]).resolve()
            if base in f.parents and f.is_file() and f.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp"}:
                return self._file(f)
        if path == "/api/state":
            state: dict = {"file": None}
            if Handler.doc:
                try:
                    state["file"] = open_doc(Handler.doc)
                except OSError as e:
                    state["error"] = str(e)
            return self._json(state)
        self._send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

    def do_POST(self) -> None:
        if self._host_ok() and urlparse(self.path).path == "/api/bye":
            # The window is closing (sendBeacon, which cannot add headers). It only shortens
            # the idle wait: a page that is still open pings again and keeps the server.
            Handler.last_seen = min(Handler.last_seen, time.monotonic() - IDLE_EXIT + 8)
            return self._send(HTTPStatus.NO_CONTENT, b"", "text/plain")
        if not self._host_ok() or self.headers.get(API_HEADER) != "1":
            return self._send(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")
        Handler.last_seen = time.monotonic()
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length) or b"{}")
            path = urlparse(self.path).path
            here = str(Handler.doc.parent) if Handler.doc else ""
            if path == "/api/render":
                return self._json(self.worker.render(str(req.get("source", ""))))
            if path == "/api/open":
                p = ask_path("open", "", here)
                if not p:
                    return self._json({"cancelled": True})
                Handler.doc = Path(p).resolve()
                return self._json(open_doc(Handler.doc))
            if path == "/api/save":
                # Save as (or the first save of a new note) asks for a path.
                # Another program (Notepad++ ...) wrote the file since the page loaded or saved
                # it: do not overwrite that unless the page says so (force, after asking).
                if not req.get("as") and Handler.doc and not req.get("force") and "mtime" in req:
                    if mtime(Handler.doc) != req.get("mtime"):
                        return self._json({"conflict": True})
                p = "" if req.get("as") else (str(Handler.doc) if Handler.doc else "")
                p = p or ask_path("save", Handler.doc.name if Handler.doc else "", here)
                if not p:
                    return self._json({"cancelled": True})
                Handler.doc = Path(p).resolve()
                return self._json(save_doc(Handler.doc, str(req.get("text", ""))))
            if path == "/api/export":
                # A self-contained HTML page made by the page (Export as HTML): ask where to write it.
                name = Path(str(req.get("name") or "note.html")).name
                p = ask_path("export", name, here)
                if not p:
                    return self._json({"cancelled": True})
                Path(p).write_bytes(str(req.get("html", "")).encode("utf-8"))
                return self._json({"path": str(Path(p).resolve())})
            if path == "/api/ping":
                return self._json({"ok": True})
            if path == "/api/new":
                Handler.doc = None
                return self._json({"ok": True})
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
    ap.add_argument("file", nargs="?", help="a Markdown file to open (created on first save if missing)")
    ap.add_argument("--port", type=int, default=8770, help="port on 127.0.0.1 (default 8770, 0 = any free port)")
    ap.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    ap.add_argument("--app", action="store_true", help="open an app window; stop when it has been closed")
    args = ap.parse_args()

    missing = [p for p in LIBS.values() if not (NODE_MODULES / p).is_file()]
    if missing:
        fail(f"Missing browser libraries ({', '.join(missing)}). Run 'npm install' in {REPO} first.", args.app)
    if not (STATIC / "editor.js").is_file():
        fail(f"Missing static/editor.js. Run 'npm install' and 'npm run build:md-editor' in {REPO} first.", args.app)

    Handler.worker = RenderWorker()  # starts Node on the first hdldiagram block
    if args.file:
        Handler.doc = Path(args.file).resolve()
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
        Handler.worker.stop()


if __name__ == "__main__":
    main()
