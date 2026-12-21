// SimpleMarkdownEditor.exe: the whole Simple Markdown editor in one Windows program, with no
// Python, Node or install. It is a small HTTP server on 127.0.0.1 (the same routes as editor.py)
// with the page and its libraries embedded, and it opens the page in an Edge or Chrome app window.
// Everything is drawn in the page, hdldiagram blocks too (the plugin's core is in editor.js).
// The server stops by itself once the window has been closed for a while.
//
// Usage: SimpleMarkdownEditor.exe [note.md] [--port 8770] [--no-browser]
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

    static string doc; // the open file (null: a new note): its folder serves the note's images
    static Dictionary<string, object> diff; // --diff: the two versions to compare (read-only)
    static string images; // --diff: the folder that serves images (the newer file's)
    static int port;
    static long lastSeen = DateTime.UtcNow.Ticks; // last request from the page

    [STAThread]
    static int Main(string[] args)
    {
        int want = 8770;
        bool browser = true;
        string diffOld = null, diffNew = null, nameOld = null, nameNew = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--port" && i + 1 < args.Length) want = int.Parse(args[++i]);
            else if (args[i] == "--no-browser") browser = false;
            else if (args[i] == "--app") { } // what editor.py's launcher passed: always so here
            else if (args[i] == "--diff" && i + 2 < args.Length) { diffOld = Path.GetFullPath(args[++i]); diffNew = Path.GetFullPath(args[++i]); }
            else if (args[i] == "--names" && i + 2 < args.Length) { nameOld = args[++i]; nameNew = args[++i]; }
            else doc = Path.GetFullPath(args[i]);
        }
        if (diffOld != null)
        {
            try
            {
                string nl;
                diff = Obj(
                    "old", Obj("name", nameOld ?? Path.GetFileName(diffOld), "text", ReadText(diffOld, out nl)),
                    "new", Obj("name", nameNew ?? Path.GetFileName(diffNew), "text", ReadText(diffNew, out nl)));
            }
            catch (Exception e)
            {
                return Fail("Cannot read the files to compare: " + e.Message);
            }
            images = Path.GetDirectoryName(diffNew);
            doc = null;
        }
        if (Resource("static/index.html") == null)
            return Fail("This program was built without its page (static/index.html). Build it again with launcher\\build.ps1.");

        TcpListener listener = Bind(want);
        if (listener == null) return Fail("Could not listen on 127.0.0.1.");
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        string url = "http://127.0.0.1:" + port + "/";

        if (browser)
        {
            OpenWindow(url);
            Touch(60); // time for the window to open
            var watch = new Thread(() =>
            {
                while (true)
                {
                    Thread.Sleep(2000);
                    if (new TimeSpan(DateTime.UtcNow.Ticks - Interlocked.Read(ref lastSeen)).TotalSeconds > IdleExitSeconds)
                        Environment.Exit(0);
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
            long soon = DateTime.UtcNow.AddSeconds(8 - IdleExitSeconds).Ticks;
            if (soon < Interlocked.Read(ref lastSeen)) Interlocked.Exchange(ref lastSeen, soon);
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
        string current = doc;
        string folder = current != null ? System.IO.Path.GetDirectoryName(current) : images;
        if (path.StartsWith("/doc/") && folder != null)
        {
            // Images next to the note (only inside the note's folder).
            try
            {
                string dir = folder;
                string f = System.IO.Path.GetFullPath(System.IO.Path.Combine(dir, path.Substring(5).Replace('/', '\\')));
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
        if (path == "/api/state")
        {
            var state = Obj("file", null);
            if (diff != null) state["diff"] = diff;
            else if (current != null)
            {
                try
                {
                    state["file"] = OpenDoc(current);
                }
                catch (Exception e)
                {
                    state["error"] = e.Message;
                }
            }
            return Json(state);
        }
        return Text(404, "Not found");
    }

    static Reply Post(string path, Dictionary<string, object> req)
    {
        if (path == "/api/ping") return Json(Obj("ok", true));
        lock (Gate)
        {
            string here = doc != null ? System.IO.Path.GetDirectoryName(doc) : "";
            switch (path)
            {
                case "/api/open":
                {
                    string p = Ask("open", "", here);
                    if (p == "") return Json(Obj("cancelled", true));
                    doc = System.IO.Path.GetFullPath(p);
                    return Json(OpenDoc(doc));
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
                    if (p == "") p = Ask("save", doc != null ? System.IO.Path.GetFileName(doc) : "", here);
                    if (p == "") return Json(Obj("cancelled", true));
                    doc = System.IO.Path.GetFullPath(p);
                    return Json(SaveDoc(doc, Convert.ToString(Get(req, "text") ?? "")));
                }
                case "/api/export":
                {
                    // A self-contained HTML page made by the page (Export as HTML): ask where to write it.
                    string name = System.IO.Path.GetFileName(Convert.ToString(Get(req, "name") ?? "")) ;
                    string p = Ask("export", name == "" ? "note.html" : name, here);
                    if (p == "") return Json(Obj("cancelled", true));
                    System.IO.File.WriteAllBytes(p, Utf8.GetBytes(Convert.ToString(Get(req, "html") ?? "")));
                    return Json(Obj("path", System.IO.Path.GetFullPath(p)));
                }
                case "/api/new":
                    doc = null;
                    return Json(Obj("ok", true));
            }
        }
        return Text(404, "Not found");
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
        return Obj("path", path, "name", System.IO.Path.GetFileName(path), "text", text, "mtime", Mtime(path));
    }

    static Dictionary<string, object> SaveDoc(string path, string text)
    {
        // Keep the file's own newline style (new files: "\n").
        string newline = "\n";
        if (System.IO.File.Exists(path)) ReadText(path, out newline);
        System.IO.File.WriteAllBytes(path, Utf8.GetBytes(text.Replace("\r\n", "\n").Replace("\n", newline)));
        return Obj("path", path, "name", System.IO.Path.GetFileName(path), "mtime", Mtime(path));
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
                if (mode == "open") d = new OpenFileDialog { Title = "Open", Filter = notes };
                else if (mode == "export")
                    d = new SaveFileDialog { Title = "Export as HTML", Filter = "HTML (*.html;*.htm)|*.html;*.htm|All files (*.*)|*.*", DefaultExt = "html", FileName = initial };
                else
                    d = new SaveFileDialog { Title = "Save as", Filter = notes, DefaultExt = "md", FileName = initial == "" ? "Untitled.md" : initial };
                using (d)
                {
                    if (dir != "" && Directory.Exists(dir)) d.InitialDirectory = dir;
                    if (d.ShowDialog(owner) == DialogResult.OK) result = d.FileName;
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
