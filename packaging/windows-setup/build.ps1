# Builds Orivon-Setup.exe with Microsoft's compiler, the same bytes each time for one version of it (/Brepro).
#   build.ps1 -Out <file> [-TestKeys <folder with test-keys.h>]
# The file people download is the one committed beside this script; README.md says when a build may replace it (never, once released).
param([Parameter(Mandatory)][string]$Out, [string]$TestKeys = '')
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$vendor = (Resolve-Path "$here\..\..\vendor\monocypher").Path
$work = Join-Path ([IO.Path]::GetTempPath()) ('setup-build-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory $work | Out-Null
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'no Visual Studio C++ tools found' }
$defines = '/DUNICODE /D_UNICODE'
if ($TestKeys) { $defines += " /DORIVON_SETUP_TEST_KEYS /I`"$TestKeys`"" }
$common = "/nologo /c /O2 /MT /GS /guard:cf /utf-8 /Brepro /I`"$vendor`""
$lines = @(
  '@echo off'
  "call `"$vs\VC\Auxiliary\Build\vcvarsall.bat`" x64_x86 >nul || exit /b 1"
  "cd /d `"$work`" || exit /b 1"
  "cl $common /W4 /WX $defines `"$here\src\main.c`" `"$here\src\http.c`" `"$here\src\package.c`" `"$here\src\list.c`" `"$here\src\log.c`" || exit /b 1"
  "cl $common /W3 `"$vendor\monocypher.c`" `"$vendor\monocypher-ed25519.c`" || exit /b 1"
  "rc /nologo /fo setup.res `"$here\src\setup.rc`" || exit /b 1"
  # DEPENDENTLOADFLAG: a DLL lying beside the downloaded program is never loaded in place of Windows' own.
  # SWAPRUN: started from a stick or a share that is then taken away, the program goes on.
  "link /nologo /Brepro /INCREMENTAL:NO /OPT:REF /OPT:ICF /SUBSYSTEM:WINDOWS,6.01 /DYNAMICBASE /NXCOMPAT /guard:cf /DEPENDENTLOADFLAG:0x800 /SWAPRUN:NET /SWAPRUN:CD /MANIFEST:NO /OUT:setup.exe main.obj http.obj package.obj list.obj log.obj monocypher.obj monocypher-ed25519.obj setup.res kernel32.lib user32.lib winhttp.lib bcrypt.lib comctl32.lib shell32.lib ole32.lib advapi32.lib uuid.lib || exit /b 1"
  'echo compiler %VCToolsVersion% sdk %WindowsSDKVersion%'
)
Set-Content "$work\build.cmd" $lines -Encoding ascii
cmd /c "$work\build.cmd"
if ($LASTEXITCODE -ne 0) { throw 'the build failed' }
Copy-Item "$work\setup.exe" $Out -Force
Remove-Item $work -Recurse -Force
Write-Output "$((Get-FileHash $Out -Algorithm SHA256).Hash.ToLower())  $((Get-Item $Out).Length) bytes"
