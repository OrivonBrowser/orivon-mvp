# Reads the setup program's window as a screen reader does, or presses one of its buttons.
#   window.ps1 <process id> read | press <button> | picture <file>      window.ps1 0 ready: only gets itself ready
param([int]$Id, [string]$Do, [string]$What = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
# Compiled once, by `ready`: doing it at every start takes over 20 seconds on a slow computer.
$library = Join-Path $env:TEMP 'setup-window-helper.dll'
$source = @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  delegate bool Each(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, Each each, IntPtr data);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr window);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  // With 2, the window draws itself whole, also when another one covers it.
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr window, IntPtr picture, uint how);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr wide, IntPtr other);
  // The buttons a person can press now, as "<handle>|<words>".
  public static List<string> Buttons(IntPtr dialog) {
    var found = new List<string>();
    EnumChildWindows(dialog, (window, data) => {
      var kind = new StringBuilder(64); var words = new StringBuilder(256);
      GetClassName(window, kind, 64); GetWindowText(window, words, 256);
      if (kind.ToString() == "Button" && IsWindowVisible(window) && IsWindowEnabled(window)) found.Add(window.ToInt64() + "|" + words.ToString().Replace("&", ""));
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // BM_CLICK, to the button itself: the dialog hears of it as of a press with the mouse.
  public static bool Press(IntPtr dialog, long button) { SetForegroundWindow(dialog); return PostMessage((IntPtr)button, 0xF5, IntPtr.Zero, IntPtr.Zero); }
}
'@
if ($Do -eq 'ready') { Remove-Item $library -ErrorAction SilentlyContinue; Add-Type $source -OutputAssembly $library }
if (Test-Path $library) { Add-Type -Path $library } else { Add-Type $source }
$began = (Get-Process -Id $PID).StartTime
function Since { [Math]::Round(((Get-Date) - $began).TotalSeconds, 1) }
$root = [Windows.Automation.AutomationElement]::RootElement
if ($Do -eq 'ready') { "ready after $(Since) s"; exit 0 }
$ready = Since
$own = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $Id
$window = $null
for ($i = 0; $i -lt 60 -and -not $window; $i++) { $window = $root.FindFirst('Children', $own); if (-not $window) { Start-Sleep -Milliseconds 250 } }
if (-not $window) { "NO WINDOW: looked from $ready s to $(Since) s after this helper's start; the program $(if (Get-Process -Id $Id -ErrorAction SilentlyContinue) { 'runs' } else { 'has ended' })"; exit 1 }
$dialog = [IntPtr]$window.Current.NativeWindowHandle
function Read-All { foreach ($e in $window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)) { "$($e.Current.ControlType.ProgrammaticName -replace 'ControlType\.'): $($e.Current.Name)" } }
switch ($Do) {
  'read' { "title: $($window.Current.Name)"; Read-All; [Win]::Buttons($dialog) | ForEach-Object { "button $_" } }
  'press' {
    $button = [Win]::Buttons($dialog) | Where-Object { ($_ -split '\|', 2)[1] -eq $What } | Select-Object -First 1
    if ($button -and [Win]::Press($dialog, [long]($button -split '\|')[0])) { 'pressed'; exit 0 }
    "NO BUTTON $What among: $([Win]::Buttons($dialog) -join ', ')"; Read-All; exit 1
  }
  'picture' {
    $r = $window.Current.BoundingRectangle
    $m = New-Object Drawing.Bitmap ([int]$r.Width), ([int]$r.Height)
    $g = [Drawing.Graphics]::FromImage($m); $to = $g.GetHdc()
    [Win]::PrintWindow($dialog, $to, 2) | Out-Null
    $g.ReleaseHdc($to); $m.Save($What)
  }
}
