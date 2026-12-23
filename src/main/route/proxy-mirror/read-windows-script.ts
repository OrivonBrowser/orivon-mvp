// The registry values of the proxy settings, read by PowerShell's registry provider and printed as `reg query` prints them,
// for `read-windows.ts`'s parser. Only the values that parser reads are printed. It keeps to what PowerShell allows in
// constrained language mode: cmdlets, core types and no method calls. Pure.

import type { WindowsRegistry } from './read-windows.js'

const USER = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const MACHINE = 'HKEY_LOCAL_MACHINE\\Software\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
/** The line between the three keys' parts. */
const PART = '='

/** One string for `-Command`; it holds no double quote, which the command line would need escaped. */
export const REGISTRY_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  // Only Windows PowerShell's own modules: another PowerShell's folders inherited here slow the search for a cmdlet, or answer it.
  "$env:PSModulePath = $PSHOME + '\\Modules'",
  'function show($path, $names) {',
  "  $key = 'Registry::' + $path",
  '  if (-not (Test-Path -LiteralPath $key)) { return }',
  '  Write-Output $path',
  '  $held = Get-ItemProperty -LiteralPath $key',
  '  foreach ($name in $names) {',
  '    $value = $held.$name',
  '    if ($null -eq $value) { continue }',
  "    if ($value -is [int]) { Write-Output ('    {0}    REG_DWORD    0x{1:x}' -f $name, $value) }",
  "    elseif ($value -is [byte[]]) { Write-Output ('    {0}    REG_BINARY    {1}' -f $name, (($value | ForEach-Object { '{0:x2}' -f $_ }) -join '')) }",
  // A line break in a value would start a line of its own; the parser refuses the control character left in its place.
  "    elseif ($value -is [string]) { Write-Output ('    {0}    REG_SZ    {1}' -f $name, ($value -replace '[\\r\\n]', [char]1)) }",
  "    else { Write-Output ('    {0}    REG_NONE    ' -f $name) }",
  '  }',
  '}',
  `show '${USER}' @('ProxyEnable', 'ProxyServer', 'ProxyOverride', 'AutoConfigURL', 'AutoDetect')`,
  `Write-Output '${PART}'`,
  `show '${USER}\\Connections' @('DefaultConnectionSettings')`,
  `Write-Output '${PART}'`,
  `show '${MACHINE}' @('ProxySettingsPerUser')`
].join('\n')

/** What the script printed, as the three `reg query` outputs: a part that names no key is one that is not there. */
export function registryOfScript (output: string): WindowsRegistry {
  const parts = output.split(/^=\r?$/m).map((part) => part.trim() === '' ? undefined : part.replace(/^\r?\n/, ''))
  if (parts.length !== 3) return { values: undefined, blob: undefined, policy: undefined }
  const [values, blob, policy] = parts
  return { values, blob, policy }
}
