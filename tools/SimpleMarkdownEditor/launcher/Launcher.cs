// SimpleMarkdownEditor.exe: the whole Simple Markdown editor in one Windows program, with no
// Python, Node or install. It is a small HTTP server on 127.0.0.1 (the same routes as editor.py)
// with the page and its libraries embedded, and it opens the page in an Edge or Chrome app window.
// Everything is drawn in the page, hdldiagram blocks too (the plugin's core is in editor.js).
// The server stops by itself once the window has been closed for a while.
// One window for everything: started again while its window is open, the program hands the
// files (or the diff) to that window, where they open as tabs, and stops.
//
// Usage: SimpleMarkdownEditor.exe [note.md ...] [--port 8770] [--no-browser]
//        SimpleMarkdownEditor.exe --diff old.md new.md [--names "old name" "new name"]
// Build (C# 5 and .NET Framework 4, which come with Windows):
//   powershell -ExecutionPolicy Bypass -File tools\SimpleMarkdownEditor\launcher\build.ps1
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Simple Markdown Editor")]
[assembly: AssemblyProduct("Simple Markdown Editor")]
[assembly: AssemblyVersion("2.0.0.0")]

static class App
{
    const string Title = "Simple Markdown Editor";

    // Header every API POST must carry. Browsers will not send a custom header cross-origin
    // without a CORS preflight, which this server never approves, so other web pages cannot
    // drive the API (open/save files) through the user's browser.
    const string ApiHeader = "x-md-editor";

    // The page pings every 15 s (browsers may slow timers of hidden pages to once a minute);
    // with no request for this long the program stops. Closing the window says so (/api/bye).
    const double IdleExitSeconds = 150;

    static readonly HashSet<string> ImageTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        { ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".bmp" };

    static readonly Dictionary<string, string> Mime = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" }, { ".css", "text/css; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" }, { ".json", "application/json; charset=utf-8" },
        { ".svg", "image/svg+xml" }, { ".png", "image/png" }, { ".jpg", "image/jpeg" }, { ".jpeg", "image/jpeg" },
        { ".gif", "image/gif" }, { ".webp", "image/webp" }, { ".bmp", "image/bmp" },
    };

    static readonly UTF8Encoding Utf8Strict = new UTF8Encoding(false, true);
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    static readonly object Gate = new object(); // one file operation at a time
    static readonly Dictionary<string, byte[]> Resources = new Dictionary<string, byte[]>();

    // Folders whose images the page may show (/doc/<number>/...): those of the files it opened.
    static readonly List<string> Dirs = new List<string>();

    // Files and diffs for the page to open. The page asks (/api/inbox) and is answered as soon as
    // there is something, or after a while with nothing (a long poll), so what another start of
    // the program sends opens at once, even in a window the browser has slowed down. Items are
    // numbered and kept a while: the page asks for those after the last it has seen, so a request
    // left over from before a reload cannot take them away from the page.
    // Several windows may be open, each with an id of its own. An item for one window ("to": a tab
    // moved there) goes to it only; any other goes to the first window that takes it, and to that
    // window only after that.
    static readonly object InboxLock = new object();
    /// <summary>Files written by Export, which /api/reveal may open or show in their folder.</summary>
    static readonly HashSet<string> Exported = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    static readonly List<Dictionary<string, object>> Inbox = new List<Dictionary<string, object>>();
    static long inboxSeq;
    static readonly string Boot = Guid.NewGuid().ToString("N"); // this run: numbers from an earlier run mean nothing
    sealed class Win
    {
        public int Waiting;
        public DateTime Last = DateTime.MinValue; // when it last asked
        public bool Gone; // it said it was closing
        public string Title = ""; // its title, to bring it to the front
        public long Asks; // how many times it has asked
    }
    static readonly Dictionary<string, Win> Windows = new Dictionary<string, Win>();

    // Where the running program writes its port, for the next start to find it.
    static readonly string PortFile = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "SimpleMarkdownEditor.port");
    static int port;
    static long lastSeen = DateTime.UtcNow.Ticks; // last request from the page

    [STAThread]
    static int Main(string[] args)
    {
        int want = 8770;
        bool browser = true;
        string diffOld = null, diffNew = null, nameOld = null, nameNew = null;
        var files = new List<string>();
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--port" && i + 1 < args.Length) want = int.Parse(args[++i]);
            else if (args[i] == "--no-browser") browser = false;
            else if (args[i] == "--app") { } // what editor.py's launcher passed: always so here
            else if (args[i] == "--diff" && i + 2 < args.Length) { diffOld = Path.GetFullPath(args[++i]); diffNew = Path.GetFullPath(args[++i]); }
            else if (args[i] == "--names" && i + 2 < args.Length) { nameOld = args[++i]; nameNew = args[++i]; }
            else files.Add(Path.GetFullPath(args[i]));
        }
        if (Resource("static/index.html") == null)
            return Fail("This program was built without its page (static/index.html). Build it again with launcher\\build.ps1.");

        // Already running with its window open: open these there, in tabs.
        if (browser && Forward(files, diffOld, diffNew, nameOld, nameNew)) return 0;

        if (diffOld != null)
        {
            var first = DiffItem(diffOld, diffNew, nameOld, nameNew);
            if (first.ContainsKey("error")) return Fail((string)first["error"]);
            PutInbox(new List<Dictionary<string, object>> { first });
        }
        PutInbox(files.ConvertAll(FileItem));

        TcpListener listener = Bind(want);
        if (listener == null) return Fail("Could not listen on 127.0.0.1.");
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        string url = "http://127.0.0.1:" + port + "/";

        if (browser)
        {
            try
            {
                System.IO.File.WriteAllText(PortFile, port.ToString());
            }
            catch (IOException)
            {
                // the next start opens its own window instead
            }
            catch (UnauthorizedAccessException)
            {
            }
            OpenWindow(url);
            Touch(60); // time for the window to open
            var watch = new Thread(() =>
            {
                while (true)
                {
                    Thread.Sleep(2000);
                    if (new TimeSpan(DateTime.UtcNow.Ticks - Interlocked.Read(ref lastSeen)).TotalSeconds > IdleExitSeconds)
                    {
                        try
                        {
                            if (System.IO.File.ReadAllText(PortFile).Trim() == port.ToString()) System.IO.File.Delete(PortFile);
                        }
                        catch (Exception)
                        {
                            // gone already, or another start's
                        }
                        Environment.Exit(0);
                    }
                }
            }) { IsBackground = true };
            watch.Start();
        }
        while (true)
        {
            TcpClient client = listener.AcceptTcpClient();
            new Thread(() => Serve(client)) { IsBackground = true }.Start();
        }
    }

    /// <summary>The asked port or one of the next 19 (another note open), else any free port.
    /// Nearby fixed ports keep the page's saved settings (theme, outline ...), kept per port.</summary>
    static TcpListener Bind(int want)
    {
        var ports = new List<int>();
        if (want != 0) for (int p = want; p < want + 20; p++) ports.Add(p);
        ports.Add(0);
        foreach (int p in ports)
        {
            try
            {
                var l = new TcpListener(IPAddress.Loopback, p) { ExclusiveAddressUse = true };
                l.Start();
                return l;
            }
            catch (SocketException)
            {
                // busy: try the next one
            }
        }
        return null;
    }

    static void Touch(double aheadSeconds)
    {
        Interlocked.Exchange(ref lastSeen, DateTime.UtcNow.AddSeconds(aheadSeconds).Ticks);
    }

    // ------------------------------------------------------------------ HTTP

    sealed class Request
    {
        public string Method, Path;
        public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        public byte[] Body = new byte[0];
    }

    sealed class Reply
    {
        public int Status = 200;
        public string Type = "text/plain; charset=utf-8";
        public byte[] Body = new byte[0];
        public bool Cache;
    }

    static void Serve(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 30000;
                client.SendTimeout = 30000;
                NetworkStream stream = client.GetStream();
                Request req = Read(stream);
                if (req == null) return;
                Reply res;
                try
                {
                    res = Route(req);
                }
                catch (Exception e) // report to the page instead of dropping the connection
                {
                    res = Json(Obj("error", e.GetType().Name + ": " + e.Message), 500);
                }
                Write(stream, res);
            }
            catch (IOException)
            {
                // the browser went away
            }
            catch (SocketException)
            {
            }
        }
    }

    static Request Read(NetworkStream stream)
    {
        var buf = new MemoryStream();
        var chunk = new byte[16384];
        int headerEnd = -1;
        while (headerEnd < 0)
        {
            int n = stream.Read(chunk, 0, chunk.Length);
            if (n <= 0) return null;
            buf.Write(chunk, 0, n);
            headerEnd = Find(buf.GetBuffer(), (int)buf.Length, Encoding.ASCII.GetBytes("\r\n\r\n"));
            if (headerEnd < 0 && buf.Length > 65536) return null;
        }
        byte[] all = buf.ToArray();
        string[] lines = Encoding.ASCII.GetString(all, 0, headerEnd).Split(new[] { "\r\n" }, StringSplitOptions.None);
        string[] first = lines[0].Split(' ');
        if (first.Length < 2) return null;
        var req = new Request { Method = first[0].ToUpperInvariant() };
        string target = first[1];
        int q = target.IndexOfAny(new[] { '?', '#' });
        req.Path = Uri.UnescapeDataString(q >= 0 ? target.Substring(0, q) : target);
        for (int i = 1; i < lines.Length; i++)
        {
            int c = lines[i].IndexOf(':');
            if (c > 0) req.Headers[lines[i].Substring(0, c).Trim()] = lines[i].Substring(c + 1).Trim();
        }
        string lenText;
        int length = 0;
        if (req.Headers.TryGetValue("Content-Length", out lenText)) int.TryParse(lenText, out length);
        if (length < 0 || length > 256 * 1024 * 1024) return null;
        var body = new byte[length];
        int have = Math.Min(length, all.Length - (headerEnd + 4));
        Array.Copy(all, headerEnd + 4, body, 0, have);
        while (have < length)
        {
            int n = stream.Read(body, have, length - have);
            if (n <= 0) return null;
            have += n;
        }
        req.Body = body;
        return req;
    }

    static int Find(byte[] data, int count, byte[] what)
    {
        for (int i = 0; i + what.Length <= count; i++)
        {
            int j = 0;
            while (j < what.Length && data[i + j] == what[j]) j++;
            if (j == what.Length) return i;
        }
        return -1;
    }

    static void Write(NetworkStream stream, Reply res)
    {
        var head = new StringBuilder();
        head.Append("HTTP/1.1 ").Append(res.Status).Append(' ').Append(Reason(res.Status)).Append("\r\n");
        head.Append("Content-Type: ").Append(res.Type).Append("\r\n");
        head.Append("Content-Length: ").Append(res.Body.Length).Append("\r\n");
        head.Append("Cache-Control: ").Append(res.Cache ? "max-age=3600" : "no-store").Append("\r\n");
        head.Append("X-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n");
        byte[] h = Encoding.ASCII.GetBytes(head.ToString());
        stream.Write(h, 0, h.Length);
        stream.Write(res.Body, 0, res.Body.Length);
        stream.Flush();
    }

    static string Reason(int status)
    {
        switch (status)
        {
            case 200: return "OK";
            case 204: return "No Content";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            default: return "Error";
        }
    }

    static Reply Text(int status, string text)
    {
        return new Reply { Status = status, Body = Utf8.GetBytes(text) };
    }

    static Reply Json(object value, int status = 200)
    {
        var s = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        return new Reply { Status = status, Type = "application/json; charset=utf-8", Body = Utf8.GetBytes(s.Serialize(value)) };
    }

    static Dictionary<string, object> Obj(params object[] kv)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
        return d;
    }

    static Reply File(byte[] data, string name, bool cache)
    {
        string type;
        if (!Mime.TryGetValue(System.IO.Path.GetExtension(name), out type)) type = "application/octet-stream";
        return new Reply { Type = type, Body = data, Cache = cache };
    }

    /// <summary>A file built into the program (build.ps1 embeds static/ and the libraries).</summary>
    static byte[] Resource(string name)
    {
        lock (Resources)
        {
            byte[] data;
            if (Resources.TryGetValue(name, out data)) return data;
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            {
                if (s == null) return null;
                var m = new MemoryStream();
                s.CopyTo(m);
                data = m.ToArray();
            }
            Resources[name] = data;
            return data;
        }
    }

    // ------------------------------------------------------------------ routes

    static Reply Route(Request req)
    {
        // Only answer requests addressed to this local server (blocks DNS-rebinding tricks).
        string host;
        req.Headers.TryGetValue("Host", out host);
        host = (host ?? "").ToLowerInvariant();
        if (host != "127.0.0.1:" + port && host != "localhost:" + port) return Text(403, "Forbidden");

        if (req.Method == "GET") return Get(req.Path);
        if (req.Method != "POST") return Text(404, "Not found");
        if (req.Path == "/api/bye")
        {
            // The window is closing (sendBeacon, which cannot add headers). It only shortens the
            // idle wait: a page that is still open pings again and keeps the program running.
            // Its body is the window's id. Only the last window closing lets the program stop soon.
            string win = Utf8.GetString(req.Body, 0, Math.Min(req.Body.Length, 64));
            bool last;
            lock (InboxLock)
            {
                Win w;
                if (Windows.TryGetValue(win, out w)) w.Gone = true;
                last = !AnyLive(win);
            }
            long soon = DateTime.UtcNow.AddSeconds(8 - IdleExitSeconds).Ticks;
            if (last && soon < Interlocked.Read(ref lastSeen)) Interlocked.Exchange(ref lastSeen, soon);
            return new Reply { Status = 204 };
        }
        string api;
        if (!req.Headers.TryGetValue(ApiHeader, out api) || api != "1") return Text(403, "Forbidden");
        Touch(0);
        var body = req.Body.Length == 0 ? null
            : new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.DeserializeObject(Utf8Strict.GetString(req.Body)) as Dictionary<string, object>;
        return Post(req.Path, body ?? new Dictionary<string, object>());
    }

    static Reply Get(string path)
    {
        Touch(0);
        if (path == "/") path = "/static/index.html";
        if (path.StartsWith("/static/") || path.StartsWith("/lib/"))
        {
            byte[] data = Resource(path.Substring(1));
            if (data != null) return File(data, path, path.StartsWith("/lib/"));
        }
        if (path.StartsWith("/doc/"))
        {
            // Images next to a note: /doc/<folder number>/<path inside that folder>.
            try
            {
                string rest = path.Substring(5);
                int slash = rest.IndexOf('/');
                int num;
                string dir = null;
                if (slash > 0 && int.TryParse(rest.Substring(0, slash), out num))
                    lock (Dirs) if (num >= 0 && num < Dirs.Count) dir = Dirs[num];
                if (dir == null) return Text(404, "Not found");
                string f = System.IO.Path.GetFullPath(System.IO.Path.Combine(dir, rest.Substring(slash + 1).Replace('/', '\\')));
                if (f.StartsWith(dir.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)
                    && ImageTypes.Contains(System.IO.Path.GetExtension(f)) && System.IO.File.Exists(f))
                    return File(System.IO.File.ReadAllBytes(f), f, false);
            }
            catch (ArgumentException)
            {
                // not a valid path
            }
            catch (NotSupportedException)
            {
            }
        }
        return Text(404, "Not found");
    }

    static Reply Post(string path, Dictionary<string, object> req)
    {
        if (path == "/api/ping") return Json(Obj("ok", true));
        if (path == "/api/version")
        {
            // Stamped by build.ps1: the commit, local changes, the build time.
            byte[] b = Resource("build.json");
            var info = b == null ? null : new JavaScriptSerializer().DeserializeObject(Utf8.GetString(b)) as Dictionary<string, object>;
            info = info ?? new Dictionary<string, object>();
            info["kind"] = "exe";
            info["version"] = Assembly.GetExecutingAssembly().GetName().Version.ToString(2);
            return Json(info);
        }
        if (path == "/api/inbox")
        {
            long after = Convert.ToString(Get(req, "boot")) == Boot ? Convert.ToInt64(Get(req, "after") ?? 0) : 0;
            return Json(Obj("boot", Boot, "items", TakeInbox(after, Truthy(Get(req, "wait")), Convert.ToString(Get(req, "title") ?? ""), Convert.ToString(Get(req, "window") ?? ""))));
        }
        if (path == "/api/to-window")
        {
            // A tab moved to a new window: kept for that window, which asks for it as it opens.
            var move = Get(req, "move") as Dictionary<string, object>;
            string to = Convert.ToString(Get(req, "to") ?? "");
            if (move == null || to == "") return Json(Obj("error", "Nothing to move"));
            PutInbox(new List<Dictionary<string, object>> { Obj("move", move) }, to);
            return Json(Obj("ok", true));
        }
        if (path == "/api/forward")
        {
            // Another start of the program hands over its files (see Forward).
            if (!PageLive()) return Json(Obj("ok", false));
            var items = new List<Dictionary<string, object>>();
            var d = Get(req, "diff") as Dictionary<string, object>;
            var names = d != null ? Get(d, "names") as object[] : null;
            if (d != null)
                items.Add(DiffItem(Convert.ToString(Get(d, "old")), Convert.ToString(Get(d, "new")),
                    names != null && names.Length == 2 ? Convert.ToString(names[0]) : null, names != null && names.Length == 2 ? Convert.ToString(names[1]) : null));
            var list = Get(req, "files") as object[];
            if (list != null) foreach (object f in list) items.Add(FileItem(Convert.ToString(f)));
            long seq = PutInbox(items);
            // The window it opens in, to bring to the front.
            return Json(Obj("ok", true, "app", "SimpleMarkdownEditor", "title", TakenBy(seq)));
        }
        lock (Gate)
        {
            // The tab's file (null: a new note), sent with each request: the program keeps no
            // "open file", since the page has several in tabs.
            string doc = Get(req, "path") is string && (string)Get(req, "path") != "" ? System.IO.Path.GetFullPath((string)Get(req, "path")) : null;
            string here = doc != null ? System.IO.Path.GetDirectoryName(doc) : "";
            switch (path)
            {
                case "/api/read":
                    if (doc == null) return Json(Obj("error", "No file"));
                    return Json(OpenDoc(doc));
                case "/api/open":
                {
                    string p = Ask("open", "", here);
                    if (p == "") return Json(Obj("cancelled", true));
                    var opened = new List<object>();
                    foreach (string one in p.Split('\n')) opened.Add(OpenDoc(System.IO.Path.GetFullPath(one)));
                    return Json(Obj("files", opened));
                }
                case "/api/save":
                {
                    // Save as (or the first save of a new note) asks for a path.
                    // Another program (Notepad++ ...) wrote the file since the page loaded or saved it:
                    // do not overwrite that unless the page says so (force, after asking).
                    bool saveAs = Truthy(Get(req, "as"));
                    if (!saveAs && doc != null && !Truthy(Get(req, "force")) && req.ContainsKey("mtime")
                        && !string.Equals(Mtime(doc), Get(req, "mtime") as string))
                        return Json(Obj("conflict", true));
                    string p = saveAs ? "" : (doc ?? "");
                    string name = Convert.ToString(Get(req, "name") ?? "");
                    if (p == "") p = Ask("save", name != "" ? name : doc != null ? System.IO.Path.GetFileName(doc) : "", here);
                    if (p == "") return Json(Obj("cancelled", true));
                    return Json(SaveDoc(System.IO.Path.GetFullPath(p), Convert.ToString(Get(req, "text") ?? "")));
                }
                case "/api/export":
                {
                    // A self-contained HTML page (Export as HTML) or a Word file, sent as base64
                    // (Export as Word), made by the page: ask where to write it.
                    bool docx = Convert.ToString(Get(req, "kind") ?? "") == "docx";
                    string name = System.IO.Path.GetFileName(Convert.ToString(Get(req, "name") ?? ""));
                    string p = Ask(docx ? "export-docx" : "export", name == "" ? (docx ? "note.docx" : "note.html") : name, here);
                    if (p == "") return Json(Obj("cancelled", true));
                    System.IO.File.WriteAllBytes(p, docx
                        ? Convert.FromBase64String(Convert.ToString(Get(req, "base64") ?? ""))
                        : Utf8.GetBytes(Convert.ToString(Get(req, "html") ?? "")));
                    string done = System.IO.Path.GetFullPath(p);
                    lock (Exported) Exported.Add(done);
                    return Json(Obj("path", done));
                }
                case "/api/reveal":
                {
                    // Open an exported file, or show it in its folder: only files this server wrote.
                    string p = Convert.ToString(Get(req, "path") ?? "");
                    bool known;
                    lock (Exported) known = Exported.Contains(p);
                    if (!known || !System.IO.File.Exists(p)) return Json(Obj("error", "Not an exported file"), 404);
                    if (Convert.ToBoolean(Get(req, "open") ?? false))
                        Process.Start(new ProcessStartInfo(p) { UseShellExecute = true });
                    else
                        Process.Start("explorer.exe", "/select,\"" + p + "\"");
                    return Json(Obj("ok", true));
                }
            }
        }
        return Text(404, "Not found");
    }

    // ------------------------------------------------------------------ inbox

    static long PutInbox(List<Dictionary<string, object>> items, string to = null)
    {
        lock (InboxLock)
        {
            foreach (var item in items)
            {
                item["seq"] = ++inboxSeq;
                item["to"] = to;
                Inbox.Add(item);
            }
            if (Inbox.Count > 20) Inbox.RemoveRange(0, Inbox.Count - 20);
            Monitor.PulseAll(InboxLock);
            return inboxSeq;
        }
    }

    /// <summary>The title of the window that took item `seq` (waiting a little for one to), or "".
    /// The title it has with the file open: it asks again at once, with that title.</summary>
    static string TakenBy(long seq)
    {
        DateTime end = DateTime.UtcNow.AddSeconds(2);
        lock (InboxLock)
        {
            string to = null;
            while (to == null)
            {
                var item = Inbox.Find(i => (long)i["seq"] == seq);
                if (item == null) return "";
                to = (string)item["to"];
                if (to != null) break;
                int left = (int)(end - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) return "";
                Monitor.Wait(InboxLock, left);
            }
            Win w;
            if (!Windows.TryGetValue(to, out w)) return "";
            long asks = w.Asks;
            DateTime until = DateTime.UtcNow.AddSeconds(1.5);
            while (w.Asks == asks)
            {
                int left = (int)(until - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) break;
                Monitor.Wait(InboxLock, left);
            }
            return w.Title;
        }
    }

    /// <summary>The items after `after` for this window: its own, and those no window has taken.</summary>
    static List<Dictionary<string, object>> InboxFor(string win, long after)
    {
        return Inbox.FindAll(i => (long)i["seq"] > after && ((string)i["to"] ?? win) == win);
    }

    static List<object> TakeInbox(long after, bool wait, string title, string win)
    {
        lock (InboxLock)
        {
            Win w;
            if (!Windows.TryGetValue(win, out w)) Windows[win] = w = new Win();
            w.Gone = false;
            if (title != "") w.Title = title;
            w.Asks++;
            Monitor.PulseAll(InboxLock); // for TakenBy
            if (wait && InboxFor(win, after).Count == 0)
            {
                w.Waiting++;
                Monitor.Wait(InboxLock, 25000);
                w.Waiting--;
            }
            w.Last = DateTime.UtcNow;
            var taken = InboxFor(win, after).ConvertAll(i =>
            {
                i["to"] = win; // taken: this window's from now on
                var copy = new Dictionary<string, object>(i);
                copy.Remove("to");
                return (object)copy;
            });
            if (taken.Count > 0) Monitor.PulseAll(InboxLock); // for TakenBy
            return taken;
        }
    }

    /// <summary>A window (other than `skip`) is open and asking. Call with InboxLock held.</summary>
    static bool AnyLive(string skip = null)
    {
        foreach (var kv in Windows)
            if (kv.Key != skip && !kv.Value.Gone && (kv.Value.Waiting > 0 || (DateTime.UtcNow - kv.Value.Last).TotalSeconds < 5)) return true;
        return false;
    }

    /// <summary>A page is open and asking, so what is put in the inbox now reaches it.</summary>
    static bool PageLive()
    {
        lock (InboxLock) return AnyLive();
    }

    static Dictionary<string, object> FileItem(string path)
    {
        try
        {
            return Obj("file", OpenDoc(System.IO.Path.GetFullPath(path)));
        }
        catch (Exception e)
        {
            return Obj("error", "Cannot open " + path + ": " + e.Message);
        }
    }

    static Dictionary<string, object> DiffItem(string oldPath, string newPath, string oldName, string newName)
    {
        try
        {
            string nl;
            oldPath = System.IO.Path.GetFullPath(oldPath);
            newPath = System.IO.Path.GetFullPath(newPath);
            return Obj("diff", Obj(
                "old", Obj("name", oldName ?? System.IO.Path.GetFileName(oldPath), "text", ReadText(oldPath, out nl), "path", oldPath),
                "new", Obj("name", newName ?? System.IO.Path.GetFileName(newPath), "text", ReadText(newPath, out nl), "path", newPath),
                "dir", DirId(System.IO.Path.GetDirectoryName(newPath))));
        }
        catch (Exception e)
        {
            return Obj("error", "Cannot read the files to compare: " + e.Message);
        }
    }

    static int DirId(string folder)
    {
        lock (Dirs)
        {
            int i = Dirs.FindIndex(d => string.Equals(d, folder, StringComparison.OrdinalIgnoreCase));
            if (i >= 0) return i;
            Dirs.Add(folder);
            return Dirs.Count - 1;
        }
    }

    // ------------------------------------------------------------------ one window

    /// <summary>Hands the files to the program already running, if its window is open, and brings
    /// that window to the front. False: none is running (or it does not answer), so open one.</summary>
    static bool Forward(List<string> files, string diffOld, string diffNew, string nameOld, string nameNew)
    {
        int running;
        try
        {
            if (!int.TryParse(System.IO.File.ReadAllText(PortFile).Trim(), out running)) return false;
        }
        catch (Exception)
        {
            return false; // no port file: not running
        }
        // This process was started by the user, so Windows lets it bring the other window forward.
        try
        {
            var body = Obj("files", files);
            if (diffOld != null)
                body["diff"] = Obj("old", diffOld, "new", diffNew, "names", nameOld != null ? new object[] { nameOld, nameNew } : null);
            byte[] data = Utf8.GetBytes(new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Serialize(body));
            var http = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + running + "/api/forward");
            http.Method = "POST";
            http.ContentType = "application/json";
            http.Headers[ApiHeader] = "1";
            http.Timeout = 4000;
            http.ReadWriteTimeout = 4000;
            http.Proxy = null;
            using (Stream s = http.GetRequestStream()) s.Write(data, 0, data.Length);
            string reply;
            using (var res = (HttpWebResponse)http.GetResponse())
            using (var r = new StreamReader(res.GetResponseStream(), Utf8)) reply = r.ReadToEnd();
            var j = new JavaScriptSerializer().DeserializeObject(reply) as Dictionary<string, object>;
            if (j == null || !Truthy(Get(j, "ok")) || Convert.ToString(Get(j, "app")) != "SimpleMarkdownEditor") return false;
            FrontWindow(Convert.ToString(Get(j, "title") ?? ""));
            return true;
        }
        catch (Exception)
        {
            return false; // not running any more, or another program on that port
        }
    }

    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc proc, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder text, int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);

    /// <summary>The editor's window (Edge or Chrome app window titled as the page): to the front.</summary>
    static void FrontWindow(string title)
    {
        IntPtr exact = IntPtr.Zero, like = IntPtr.Zero;
        EnumWindows((h, _) =>
        {
            if (!IsWindowVisible(h)) return true;
            var cls = new StringBuilder(64);
            GetClassName(h, cls, cls.Capacity);
            if (cls.ToString() != "Chrome_WidgetWin_1") return true;
            var text = new StringBuilder(512);
            GetWindowText(h, text, text.Capacity);
            string t = text.ToString();
            if (title != "" && t == title) exact = h;
            else if (like == IntPtr.Zero && t.EndsWith(" - Markdown")) like = h;
            return exact == IntPtr.Zero;
        }, IntPtr.Zero);
        IntPtr w = exact != IntPtr.Zero ? exact : like;
        if (w == IntPtr.Zero) return;
        if (IsIconic(w)) ShowWindow(w, 9); // SW_RESTORE
        SetForegroundWindow(w);
    }

    static object Get(Dictionary<string, object> d, string key)
    {
        object v;
        return d.TryGetValue(key, out v) ? v : null;
    }

    static bool Truthy(object v)
    {
        if (v == null) return false;
        if (v is bool) return (bool)v;
        if (v is string) return ((string)v).Length > 0;
        if (v is int) return (int)v != 0;
        return true;
    }

    // ------------------------------------------------------------------ files

    /// <summary>When the file was last written, to notice changes made by other programs. A string:
    /// the page only compares it.</summary>
    static string Mtime(string path)
    {
        return System.IO.File.Exists(path) ? System.IO.File.GetLastWriteTimeUtc(path).Ticks.ToString() : null;
    }

    /// <summary>File text with "\n" newlines (UTF-8, with or without BOM), and its newline style.</summary>
    static string ReadText(string path, out string newline)
    {
        byte[] raw = System.IO.File.ReadAllBytes(path);
        int skip = raw.Length >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF ? 3 : 0;
        string text = Utf8Strict.GetString(raw, skip, raw.Length - skip);
        newline = text.Contains("\r\n") ? "\r\n" : "\n";
        return text.Replace("\r\n", "\n");
    }

    static Dictionary<string, object> OpenDoc(string path)
    {
        // A file that does not exist yet opens empty and is created on the first save.
        string nl;
        string text = System.IO.File.Exists(path) ? ReadText(path, out nl) : "";
        return Obj("path", path, "name", System.IO.Path.GetFileName(path), "text", text, "mtime", Mtime(path), "dir", DirId(System.IO.Path.GetDirectoryName(path)));
    }

    static Dictionary<string, object> SaveDoc(string path, string text)
    {
        // Keep the file's own newline style (new files: "\n").
        string newline = "\n";
        if (System.IO.File.Exists(path)) ReadText(path, out newline);
        System.IO.File.WriteAllBytes(path, Utf8.GetBytes(text.Replace("\r\n", "\n").Replace("\n", newline)));
        return Obj("path", path, "name", System.IO.Path.GetFileName(path), "mtime", Mtime(path), "dir", DirId(System.IO.Path.GetDirectoryName(path)));
    }

    /// <summary>Native file dialog on its own STA thread, above the editor window. "" when cancelled.</summary>
    static string Ask(string mode, string initial, string dir)
    {
        string result = "";
        var t = new Thread(() =>
        {
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            using (var owner = new Form
            {
                TopMost = true, ShowInTaskbar = false, FormBorderStyle = FormBorderStyle.None, Opacity = 0,
                StartPosition = FormStartPosition.Manual, Size = new Size(1, 1),
                Location = new Point(area.Left + area.Width / 2, area.Top + area.Height / 3),
            })
            {
                owner.Show();
                owner.Activate();
                FileDialog d;
                const string notes = "Markdown (*.md;*.markdown)|*.md;*.markdown|Text (*.txt)|*.txt|All files (*.*)|*.*";
                if (mode == "open") d = new OpenFileDialog { Title = "Open", Filter = notes, Multiselect = true };
                else if (mode == "export-docx")
                    d = new SaveFileDialog { Title = "Export as Word", Filter = "Word document (*.docx)|*.docx|All files (*.*)|*.*", DefaultExt = "docx", FileName = initial };
                else if (mode == "export")
                    d = new SaveFileDialog { Title = "Export as HTML", Filter = "HTML (*.html;*.htm)|*.html;*.htm|All files (*.*)|*.*", DefaultExt = "html", FileName = initial };
                else
                    d = new SaveFileDialog { Title = "Save as", Filter = notes, DefaultExt = "md", FileName = initial == "" ? "Untitled.md" : initial };
                using (d)
                {
                    if (dir != "" && Directory.Exists(dir)) d.InitialDirectory = dir;
                    if (d.ShowDialog(owner) == DialogResult.OK)
                        result = d is OpenFileDialog ? string.Join("\n", ((OpenFileDialog)d).FileNames) : d.FileName;
                }
            }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.Start();
        t.Join();
        return result;
    }

    // ------------------------------------------------------------------ window

    /// <summary>Edge or Chrome as an app window (no tabs or address bar), else the default browser.</summary>
    static void OpenWindow(string url)
    {
        string[] roots =
        {
            Environment.GetEnvironmentVariable("ProgramFiles(x86)"), Environment.GetEnvironmentVariable("ProgramFiles"),
            Environment.GetEnvironmentVariable("LOCALAPPDATA"),
        };
        string[] names = { @"Microsoft\Edge\Application\msedge.exe", @"Google\Chrome\Application\chrome.exe" };
        foreach (string name in names)
            foreach (string root in roots)
            {
                if (string.IsNullOrEmpty(root)) continue;
                string exe = System.IO.Path.Combine(root, name);
                if (!System.IO.File.Exists(exe)) continue;
                Process.Start(new ProcessStartInfo(exe, "--app=" + url + " --window-size=1280,900") { UseShellExecute = false });
                return;
            }
        Process.Start(url);
    }

    static int Fail(string message)
    {
        MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }
}
