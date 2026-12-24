# Writes a picture of a process's window to a PNG file, also when other windows cover it, or puts the window behind them.
param([Parameter(Mandatory)][int]$ProcessId, [string]$Picture, [switch]$Behind)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System; using System.Runtime.InteropServices;
public class Win {
  public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr device, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
}
"@
[Win]::SetProcessDPIAware() | Out-Null
$window = (Get-Process -Id $ProcessId).MainWindowHandle
if ($window -eq [IntPtr]::Zero) { throw "the process has no window" }
if ($Behind) {
  # 1 is the bottom of the stack; the flags keep its place and size and leave the focus alone.
  [Win]::SetWindowPos($window, [IntPtr]1, 0, 0, 0, 0, 0x13) | Out-Null
  exit
}
$rect = New-Object Win+Rect
[Win]::GetClientRect($window, [ref]$rect) | Out-Null
$bitmap = New-Object System.Drawing.Bitmap $rect.Right, $rect.Bottom
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$device = $graphics.GetHdc()
# 3: the client area only, drawn as the compositor has it.
$printed = [Win]::PrintWindow($window, $device, 3)
$graphics.ReleaseHdc($device)
if (-not $printed) { throw "Windows could not draw the window" }
$bitmap.Save($Picture, [System.Drawing.Imaging.ImageFormat]::Png)
"$($rect.Right)x$($rect.Bottom)"
