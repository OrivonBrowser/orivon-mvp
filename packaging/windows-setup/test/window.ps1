# Reads or presses the setup program's window, as a screen reader would. window.ps1 <process id> read | press <button> | picture <file>
param([int]$Id, [string]$Do, [string]$What = '')
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
$root = [Windows.Automation.AutomationElement]::RootElement
$own = New-Object Windows.Automation.PropertyCondition ([Windows.Automation.AutomationElement]::ProcessIdProperty), $Id
$window = $null
for ($i = 0; $i -lt 60 -and -not $window; $i++) { $window = $root.FindFirst('Children', $own); if (-not $window) { Start-Sleep -Milliseconds 250 } }
if (-not $window) { Write-Output 'NO WINDOW'; exit 1 }
$all = $window.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)
switch ($Do) {
  'read' { Write-Output "title: $($window.Current.Name)"; foreach ($e in $all) { Write-Output "$($e.Current.ControlType.ProgrammaticName -replace 'ControlType\.'): $($e.Current.Name)" } }
  'press' {
    foreach ($e in $all) { if ($e.Current.Name -eq $What -and $e.Current.ControlType -eq [Windows.Automation.ControlType]::Button) { $e.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Write-Output 'pressed'; exit 0 } }
    Write-Output "NO BUTTON $What"; exit 1
  }
  'picture' {
    $r = $window.Current.BoundingRectangle
    $m = New-Object Drawing.Bitmap ([int]$r.Width), ([int]$r.Height)
    [Drawing.Graphics]::FromImage($m).CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $m.Size); $m.Save($What)
  }
}
