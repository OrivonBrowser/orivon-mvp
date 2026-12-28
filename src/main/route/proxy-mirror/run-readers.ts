// Runs the program that prints a system's proxy settings. Tied to Electron's host only through Node: `execFile`, no shell, a
// time limit (counted while main can answer, `../awake-timer.ts`), and an error that carries nothing the program printed, because a proxy's password can be in its output.

import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { awakeTimer } from '../awake-timer.js'
import { parseGnomeSettings } from './read-gnome.js'
import { parseMacosSettings } from './read-macos.js'
import { parseWindowsSettings } from './read-windows.js'
import { REGISTRY_SCRIPT, registryOfScript } from './read-windows-script.js'
import type { SystemSettings } from './settings-source.js'

/** A read that takes longer is a read that failed. */
export const READ_TIMEOUT_MS = 3_000
/** What the read made again at once after a failed one may take. */
export const PATIENT_READ_TIMEOUT_MS = 10_000
/** What PowerShell may take where it stands in for `reg.exe`. Provisional: it has taken over ten seconds on a Windows runner; the log's line for how long it took settles it. */
export const STAND_IN_TIMEOUT_MS = 60_000
const MOST_OUTPUT_BYTES = 1_048_576

/** A program that failed. `exitCode` is the program's own; undefined when it never started or was killed for taking too long, which `timedOut` tells apart. */
export class CommandFailed extends Error {
  constructor (readonly exitCode: number | undefined, readonly timedOut = false) {
    super('the settings program failed or took too long')
  }
}

/** Runs `file` with `args` and resolves with what it printed. Rejects with a `CommandFailed`, whose message names neither the output nor the arguments. */
export type CommandRunner = (file: string, args: readonly string[]) => Promise<string>

/** A runner whose programs are stopped after `limitMs` of time main could answer in. */
export function commandRunner (limitMs: number): CommandRunner {
  return async (file, args) => await new Promise<string>((resolve, reject) => {
    let cancel: (() => void) | undefined
    let late = false
    const child = execFile(file, [...args], { killSignal: 'SIGKILL', maxBuffer: MOST_OUTPUT_BYTES, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
      cancel?.()
      if (error === null) resolve(stdout)
      else reject(new CommandFailed(typeof error.code === 'number' && !error.killed ? error.code : undefined, late))
    })
    cancel = awakeTimer(limitMs, () => {
      late = true
      child.kill('SIGKILL')
      // Something the program started may hold its pipes open: the read does not wait for that.
      child.stdout?.destroy()
      child.stderr?.destroy()
    })
    child.stdin?.end()
  })
}

export const runCommand: CommandRunner = commandRunner(READ_TIMEOUT_MS)

/** GNOME's proxy settings; `unreadable` when `gsettings` is missing, fails, or says nothing it can read. */
export async function readGnomeSettings (run: CommandRunner = runCommand): Promise<SystemSettings> {
  try {
    return parseGnomeSettings(await run('gsettings', ['list-recursively', 'org.gnome.system.proxy']))
  } catch {
    return { kind: 'unreadable' }
  }
}

const INTERNET_SETTINGS = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'
const SETTINGS_POLICY = 'HKLM\\Software\\Policies\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'

/** One `reg query`: what it printed, or undefined when `reg` exits with 1, as it does for a key or value that is not there (and for any other error it reports). A program that cannot start or takes too long rejects. `below` asks for the value in every subkey too. */
export async function registryQuery (run: CommandRunner, reg: string, key: string, value?: string, below = false): Promise<string | undefined> {
  try {
    return await run(reg, value === undefined ? ['query', key] : ['query', key, '/v', value, ...(below ? ['/s'] : [])])
  } catch (error) {
    if (error instanceof CommandFailed && error.exitCode === 1) return undefined
    throw error
  }
}

/** Where `reg.exe` is: under the system folder, never found through a search path. */
export function regExe (systemRoot: string | undefined): string {
  return win32.join(systemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
}

const saidOfPowerShell = new Set<string>()
let saidHowLong = false

/** Says in the log, once, that PowerShell read the settings and how long it took. */
function noteStoodIn (ms: number): void {
  if (saidHowLong) return
  saidHowLong = true
  console.info(`[route] proxy settings: reg.exe could not be used; PowerShell read them in ${String(ms)} ms`)
}

/** Says in the log, once for each way, why PowerShell could not stand in for `reg.exe`; nothing it printed is part of it. */
function noteNoStandIn (why: string): void {
  if (saidOfPowerShell.has(why)) return
  saidOfPowerShell.add(why)
  console.warn(`[route] proxy settings: reg.exe could not be used, and PowerShell ${why}`)
}

/** How a program failed, as words for the log. */
function failureWords (error: unknown): string {
  if (!(error instanceof CommandFailed)) return 'failed'
  if (error.timedOut) return 'took too long'
  return error.exitCode === undefined ? 'could not be started' : `exited with code ${String(error.exitCode)}`
}

/**
 * Windows' proxy settings, read by `reg.exe`; where it gives nothing usable (it cannot start, is blocked, or says even the
 * Internet Settings key, which every user has, is not there, as under the policy "Prevent access to registry editing
 * tools"), by PowerShell's registry provider instead, run by `other`, which gives it longer since it starts slowly. A
 * `reg.exe` that only took too long is not replaced: something slower would be too. `unreadable` when neither says.
 */
export async function readWindowsSettings (run: CommandRunner = runCommand, systemRoot: string | undefined = process.env['SystemRoot'], other: CommandRunner = run): Promise<SystemSettings> {
  const root = systemRoot ?? 'C:\\Windows'
  const reg = regExe(root)
  try {
    const [values, blob, policy] = await Promise.all([
      registryQuery(run, reg, INTERNET_SETTINGS),
      registryQuery(run, reg, `${INTERNET_SETTINGS}\\Connections`, 'DefaultConnectionSettings'),
      registryQuery(run, reg, SETTINGS_POLICY, 'ProxySettingsPerUser')
    ])
    if (values !== undefined) return parseWindowsSettings({ values, blob, policy })
  } catch (error) {
    if (error instanceof CommandFailed && error.timedOut) return { kind: 'unreadable' }
  }
  try {
    const powershell = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const started = Date.now()
    const settings = parseWindowsSettings(registryOfScript(await other(powershell, ['-NoProfile', '-NonInteractive', '-NoLogo', '-Command', REGISTRY_SCRIPT])))
    if (settings.kind === 'unreadable') noteNoStandIn('printed no settings')
    else noteStoodIn(Date.now() - started)
    return settings
  } catch (error) {
    noteNoStandIn(failureWords(error))
    return { kind: 'unreadable' }
  }
}

/** macOS's proxy settings; `unreadable` when `scutil` fails or prints nothing it can read. */
export async function readMacosSettings (run: CommandRunner = runCommand): Promise<SystemSettings> {
  try {
    return parseMacosSettings(await run('/usr/sbin/scutil', ['--proxy']))
  } catch {
    return { kind: 'unreadable' }
  }
}
