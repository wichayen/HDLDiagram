# Builds tools\SimpleMarkdownEditor\SimpleMarkdownEditor.exe (next to editor.py) from Launcher.cs,
# with the C# compiler that comes with Windows (.NET Framework 4); nothing to install.
#   powershell -ExecutionPolicy Bypass -File tools\SimpleMarkdownEditor\launcher\build.ps1
$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path (Split-Path -Parent $here) "SimpleMarkdownEditor.exe"
$ico = Join-Path ([IO.Path]::GetTempPath()) "SimpleMarkdownEditor.ico"
$csc = Join-Path $env:WINDIR "Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR "Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "The .NET Framework 4 C# compiler (csc.exe) was not found." }

# The icon (same drawing as static/icon.svg): an "M" and a down arrow on a purple square.
Add-Type -AssemblyName System.Drawing
function New-IconPng([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $k = $size / 64.0
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $r = 28 * $k; $x = 2 * $k; $w = 60 * $k
    $path.AddArc($x, $x, $r, $r, 180, 90)
    $path.AddArc($x + $w - $r, $x, $r, $r, 270, 90)
    $path.AddArc($x + $w - $r, $x + $w - $r, $r, $r, 0, 90)
    $path.AddArc($x, $x + $w - $r, $r, $r, 90, 90)
    $path.CloseFigure()
    $g.FillPath((New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(127, 109, 242))), $path)
    $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([Math]::Max(1.5, 5.5 * $k))
    $pen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $pen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $pt = { param($a, $b) New-Object System.Drawing.PointF ($a * $k), ($b * $k) }
    $g.DrawLines($pen, [System.Drawing.PointF[]]@((& $pt 13 45), (& $pt 13 20), (& $pt 22 31), (& $pt 31 20), (& $pt 31 45)))
    $g.DrawLine($pen, (& $pt 45 19), (& $pt 45 44))
    $g.DrawLines($pen, [System.Drawing.PointF[]]@((& $pt 37.5 36.5), (& $pt 45 44), (& $pt 52.5 36.5)))
    $g.Dispose()
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    return ,$ms.ToArray()
}

# .ico with PNG images inside (Windows Vista and later read these).
$sizes = 16, 24, 32, 48, 64, 256
$pngs = $sizes | ForEach-Object { ,(New-IconPng $_) }
$f = New-Object System.IO.BinaryWriter ([System.IO.File]::Create($ico))
$f.Write([UInt16]0); $f.Write([UInt16]1); $f.Write([UInt16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $s = $sizes[$i]; $len = $pngs[$i].Length
    $f.Write([Byte]($s % 256)); $f.Write([Byte]($s % 256)); $f.Write([Byte]0); $f.Write([Byte]0)
    $f.Write([UInt16]1); $f.Write([UInt16]32); $f.Write([UInt32]$len); $f.Write([UInt32]$offset)
    $offset += $len
}
foreach ($p in $pngs) { $f.Write($p) }
$f.Close()

& $csc /nologo /target:winexe /optimize+ "/win32icon:$ico" "/out:$out" /r:System.Windows.Forms.dll (Join-Path $here "Launcher.cs")
if ($LASTEXITCODE -ne 0) { throw "csc failed ($LASTEXITCODE)" }
Remove-Item $ico
Write-Host "Built $out"
