"""HDLDiagram editor: a local web editor with live preview for hdldiagram code.

Standard library only. Rendering is done by render_worker.mts (Node + tsx), which runs the
plugin's own core, so the preview and the error messages match Obsidian exactly.

Usage (from anywhere):
    python HDLDiagram_editor/editor.py [file.md | file.hdl] [--port 8765] [--no-browser]

The server listens on 127.0.0.1 only and stops with Ctrl+C.
"""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import threading
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
STATIC = HERE / "static"
PLUGIN_CSS = REPO / "styles.css"
TSX_CLI = REPO / "node_modules" / "tsx" / "dist" / "cli.mjs"
WORKER = HERE / "render_worker.mts"
EXAMPLES_MD = REPO / ".claude" / "skills" / "hdldiagram" / "references" / "examples.md"

# Header every API POST must carry. Browsers will not send a custom header cross-origin
# without a CORS preflight, which this server never approves, so other web pages
# cannot drive the API (open/save files) through the user's browser.
API_HEADER = "X-HDL-Editor"

BLANK_TEMPLATE = """diagram "New diagram" is
    component Source is
        port ( o : out bus );
    end component;

    component Sink is
        port ( i : in bus );
    end component;

    signal link;
begin
    U_SRC  : Source port map ( o => link );
    U_SINK : Sink   port map ( i => link );
end diagram;

layout is
    profile : system;      -- system | circuit | fpga
    style   : classic;     -- classic | simple
end layout;
"""


# --------------------------------------------------------------------------- render worker


class RenderWorker:
    """Keeps one Node process alive and sends it one request at a time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: subprocess.Popen[str] | None = None
        self._next_id = 0

    def _start(self) -> None:
        node = shutil.which("node")
        if not node:
            raise RuntimeError("Node.js was not found on PATH. Install Node.js 18+.")
        if not TSX_CLI.exists():
            raise RuntimeError(f"Missing {TSX_CLI}. Run 'npm install' in {REPO} first.")
        self._proc = subprocess.Popen(
            [node, str(TSX_CLI), str(WORKER)],
            cwd=str(REPO),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=None,  # worker errors go to this console
            text=True,
            encoding="utf-8",
            bufsize=1,
        )
        ready = self._proc.stdout.readline() if self._proc.stdout else ""
        if '"ready"' not in ready:
            raise RuntimeError(f"Render worker did not start (got: {ready.strip()!r}).")

    def render(self, source: str) -> dict:
        return self.call({"source": source})

    def library(self) -> list:
        return self.call({"op": "library"}).get("library", [])

    def call(self, payload: dict) -> dict:
        with self._lock:
            for attempt in (1, 2):  # restart once if the worker died
                try:
                    if self._proc is None or self._proc.poll() is not None:
                        self._start()
                    assert self._proc and self._proc.stdin and self._proc.stdout
                    self._next_id += 1
                    rid = self._next_id
                    self._proc.stdin.write(json.dumps({**payload, "id": rid}) + "\n")
                    self._proc.stdin.flush()
                    while True:
                        line = self._proc.stdout.readline()
                        if not line:
                            raise RuntimeError("Render worker stopped.")
                        reply = json.loads(line)
                        if reply.get("id") == rid:
                            return reply
                except (OSError, RuntimeError, ValueError):
                    self._proc = None
                    if attempt == 2:
                        raise
        raise RuntimeError("unreachable")

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.terminate()


# --------------------------------------------------------------------------- markdown blocks

FENCE_OPEN = re.compile(r"^ {0,3}(`{3,}|~{3,})\s*([\w-]*)")


def hdl_blocks(text: str) -> list[dict]:
    """Top-level ```hdldiagram blocks of a Markdown note (fences nested in longer fences are skipped).

    Each block: index, start/end (0-based line indexes of the body, end exclusive), source, title.
    """
    lines = text.split("\n")
    blocks: list[dict] = []
    fence = None
    for i, line in enumerate(lines):
        if fence is None:
            m = FENCE_OPEN.match(line)
            if m:
                fence = {"mark": m.group(1), "lang": m.group(2).lower(), "start": i + 1}
            continue
        mark = fence["mark"]
        if re.match(rf"^ {{0,3}}{re.escape(mark[0])}{{{len(mark)},}}\s*$", line):
            if fence["lang"] == "hdldiagram":
                body = lines[fence["start"] : i]
                src = "\n".join(body)
                t = re.search(r'diagram\s+"([^"]*)"|diagram\s+([\w-]+)', src, re.IGNORECASE)
                title = (t.group(1) or t.group(2)) if t else None
                blocks.append({"index": len(blocks), "start": fence["start"], "end": i, "source": src, "title": title})
            fence = None
    return blocks


def read_text(path: Path) -> tuple[str, str]:
    """File text with '\n' newlines, plus the newline style to write back."""
    raw = path.read_bytes().decode("utf-8-sig")
    newline = "\r\n" if "\r\n" in raw else "\n"
    return raw.replace("\r\n", "\n"), newline


def write_text(path: Path, text: str, newline: str) -> None:
    path.write_bytes(text.replace("\n", newline).encode("utf-8"))


def open_file(path: Path) -> dict:
    text, _ = read_text(path)
    if path.suffix.lower() == ".md":
        blocks = hdl_blocks(text)
        return {"path": str(path), "kind": "md", "blocks": blocks}
    return {"path": str(path), "kind": "text", "source": text}


def save_file(path: Path, source: str, block: int | None) -> dict:
    source = source.replace("\r\n", "\n")
    if path.suffix.lower() == ".md":
        if path.exists():
            text, newline = read_text(path)
        else:
            text, newline = "", "\n"
        blocks = hdl_blocks(text)
        body = source.rstrip("\n")
        if block is not None and 0 <= block < len(blocks):
            # Replace the body of that block; the fences and the rest of the note stay as they are.
            b = blocks[block]
            lines = text.split("\n")
            lines[b["start"] : b["end"]] = body.split("\n")
            text = "\n".join(lines)
            index = block
        else:
            # Append as a new block at the end of the note.
            sep = "" if not text or text.endswith("\n\n") else ("\n" if text.endswith("\n") else "\n\n")
            text = f"{text}{sep}```hdldiagram\n{body}\n```\n"
            index = len(blocks)
        write_text(path, text, newline)
        return {"path": str(path), "kind": "md", "block": index, "blocks": hdl_blocks(text)}
    newline = read_text(path)[1] if path.exists() else "\n"
    write_text(path, source if source.endswith("\n") else source + "\n", newline)
    return {"path": str(path), "kind": "text"}


# --------------------------------------------------------------------------- file dialogs

DIALOG_SCRIPT = r"""
import sys, tkinter as tk
from tkinter import filedialog
mode, initial = sys.argv[1], sys.argv[2]
root = tk.Tk(); root.withdraw(); root.attributes("-topmost", True)
types = [("HDLDiagram", "*.md *.hdl *.vhd *.txt"), ("Markdown note", "*.md"), ("Diagram text", "*.hdl *.vhd *.txt"), ("All files", "*.*")]
if mode == "open":
    p = filedialog.askopenfilename(parent=root, title="Open", filetypes=types, initialdir=initial or None)
else:
    p = filedialog.asksaveasfilename(parent=root, title="Save as", filetypes=types, initialfile=initial or "diagram.hdl", defaultextension=".hdl")
sys.stdout.write(p or "")
"""


def ask_path(mode: str, initial: str = "") -> str:
    """Native file dialog in a separate process (tkinter must own its own main thread)."""
    r = subprocess.run(
        [sys.executable, "-c", DIALOG_SCRIPT, mode, initial],
        capture_output=True, text=True, encoding="utf-8", timeout=600,
    )
    return r.stdout.strip()


# --------------------------------------------------------------------------- examples


def examples() -> list[dict]:
    items = [{"name": "Blank diagram", "source": BLANK_TEMPLATE}]
    if EXAMPLES_MD.exists():
        text, _ = read_text(EXAMPLES_MD)
        for b in hdl_blocks(text):
            items.append({"name": b["title"] or f"Example {b['index'] + 1}", "source": b["source"] + "\n"})
    return items


# --------------------------------------------------------------------------- HTTP


class Handler(BaseHTTPRequestHandler):
    server_version = "HDLDiagramEditor/1.0"
    worker: RenderWorker
    initial_file: str | None = None
    port: int = 0

    def log_message(self, fmt: str, *args) -> None:  # quiet console
        pass

    # Only answer requests addressed to this local server (blocks DNS-rebinding tricks).
    def _host_ok(self) -> bool:
        host = (self.headers.get("Host") or "").lower()
        return host in {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}

    def _send(self, status: int, body: bytes, ctype: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj: object, status: int = 200) -> None:
        self._send(status, json.dumps(obj).encode("utf-8"), "application/json; charset=utf-8")

    def do_GET(self) -> None:
        if not self._host_ok():
            return self._send(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")
        path = urlparse(self.path).path
        if path == "/":
            path = "/static/index.html"
        if path == "/plugin.css":
            return self._send(200, PLUGIN_CSS.read_bytes(), "text/css; charset=utf-8")
        if path.startswith("/static/"):
            f = (STATIC / path[len("/static/"):]).resolve()
            if STATIC in f.parents and f.is_file():
                ctype = mimetypes.guess_type(f.name)[0] or "application/octet-stream"
                if ctype.startswith("text/") or ctype.endswith("javascript"):
                    ctype += "; charset=utf-8"
                return self._send(200, f.read_bytes(), ctype)
        if path == "/api/examples":
            return self._json(examples())
        if path == "/api/library":
            try:
                return self._json(self.worker.library())
            except Exception as e:
                return self._json({"error": f"{type(e).__name__}: {e}"}, 500)
        if path == "/api/state":
            state: dict = {"file": None}
            if self.initial_file:
                try:
                    state["file"] = open_file(Path(self.initial_file))
                except OSError as e:
                    state["error"] = str(e)
            return self._json(state)
        self._send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

    def do_POST(self) -> None:
        if not self._host_ok() or self.headers.get(API_HEADER) != "1":
            return self._send(HTTPStatus.FORBIDDEN, b"Forbidden", "text/plain")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            req = json.loads(self.rfile.read(length) or b"{}")
            path = urlparse(self.path).path
            if path == "/api/render":
                return self._json(self.worker.render(str(req.get("source", ""))))
            if path == "/api/open":
                p = req.get("path") or ask_path("open", req.get("dir", ""))
                if not p:
                    return self._json({"cancelled": True})
                return self._json(open_file(Path(p)))
            if path == "/api/save":
                p = req.get("path") or ask_path("save", req.get("suggested", ""))
                if not p:
                    return self._json({"cancelled": True})
                block = req.get("block")
                return self._json(save_file(Path(p), str(req.get("source", "")), block if isinstance(block, int) else None))
            self._send(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")
        except Exception as e:  # report to the page instead of dropping the connection
            self._json({"error": f"{type(e).__name__}: {e}"}, 500)


def main() -> None:
    ap = argparse.ArgumentParser(description="HDLDiagram editor with live preview")
    ap.add_argument("file", nargs="?", help="a .md note or a .hdl/.txt diagram to open")
    ap.add_argument("--port", type=int, default=8765, help="port on 127.0.0.1 (default 8765, 0 = any free port)")
    ap.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    args = ap.parse_args()

    worker = RenderWorker()
    try:
        worker.render('diagram "warm-up" is begin end diagram;')  # start Node now, fail early
    except Exception as e:
        sys.exit(f"Cannot start the render worker: {e}")

    Handler.worker = worker
    Handler.initial_file = str(Path(args.file).resolve()) if args.file else None
    # On Windows SO_REUSEADDR lets a second server bind a busy port and steal requests;
    # turn it off so a busy port fails, then fall back to any free port.
    ThreadingHTTPServer.allow_reuse_address = os.name != "nt"
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    except OSError:
        if args.port == 0:
            raise
        print(f"Port {args.port} is in use (another editor running?); using a free port instead.")
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Handler.port = httpd.server_address[1]
    url = f"http://127.0.0.1:{Handler.port}/"
    print(f"HDLDiagram editor running at {url}  (Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(0.3, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
        worker.stop()


if __name__ == "__main__":
    main()
