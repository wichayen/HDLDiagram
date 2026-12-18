// SimpleMarkdownEditor.exe: a small Windows launcher, so .md files can be opened with the editor
// from Explorer ("Open with", or as the default app). It starts editor.py (next to the .exe) in
// --app mode with the file Windows passes, without a console window, and exits; the editor opens
// in its own window and its server stops once that window is closed.
// Build: powershell -ExecutionPolicy Bypass -File tools\SimpleMarkdownEditor\launcher\build.ps1
using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Simple Markdown Editor")]
[assembly: System.Reflection.AssemblyProduct("Simple Markdown Editor")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

static class Launcher
{
    [STAThread]
    static int Main(string[] args)
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(dir, "editor.py");
        if (!File.Exists(script))
            return Fail("editor.py was not found next to this program:\n" + dir +
                        "\n\nKeep SimpleMarkdownEditor.exe in tools\\SimpleMarkdownEditor of the HDLDiagram repo.");

        string[] python = FindPython();
        if (python == null)
            return Fail("Python 3 was not found. Install it from python.org (tick \"Add python.exe to PATH\") and try again.");

        var a = new StringBuilder();
        if (python.Length > 1) a.Append(python[1]).Append(' ');
        a.Append(Quote(script)).Append(" --app");
        if (args.Length > 0) a.Append(' ').Append(Quote(Path.GetFullPath(args[0])));

        // python.exe (not pythonw) with a hidden console: Node, which renders hdldiagram blocks,
        // shares that console instead of opening a window of its own.
        var psi = new ProcessStartInfo(python[0], a.ToString())
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = dir,
        };
        try
        {
            Process.Start(psi);
        }
        catch (Exception e)
        {
            return Fail("Could not start Python (" + python[0] + "):\n" + e.Message);
        }
        return 0;
    }

    /// <summary>python.exe on PATH (not the Microsoft Store stub), else the py launcher.</summary>
    static string[] FindPython()
    {
        foreach (string d in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string dirName = d.Trim().Trim('"');
            if (dirName.Length == 0 || dirName.IndexOf("WindowsApps", StringComparison.OrdinalIgnoreCase) >= 0) continue;
            try
            {
                string p = Path.Combine(dirName, "python.exe");
                if (File.Exists(p)) return new[] { p };
            }
            catch (ArgumentException)
            {
                // a malformed PATH entry
            }
        }
        string[] launchers =
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "py.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\Python\Launcher\py.exe"),
        };
        foreach (string p in launchers)
            if (File.Exists(p)) return new[] { p, "-3" };
        return null;
    }

    static string Quote(string s)
    {
        return "\"" + s.Replace("\"", "\\\"") + "\"";
    }

    static int Fail(string message)
    {
        MessageBox.Show(message, "Simple Markdown Editor", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }
}
