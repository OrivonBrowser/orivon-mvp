// The one file that starts and ends a Bare worker's process. `spawn-guard.test.ts` fails a `child_process` import anywhere
// else in `src/main/` that is not on its short list, so a program that runs an app's code is started only from here.
import { execFile, spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { Duplex } from 'node:stream'
import type { Readable, Writable } from 'node:stream'
import type { BareExit } from '../../contracts/index.js'

/** A started worker: its four streams and how it ended. `ipc` is file descriptor 3, the worker's `Bare.IPC`. */
export interface StartedProcess {
  readonly ipc: Duplex
  readonly stdin: Writable
  readonly stdout: Readable
  readonly stderr: Readable
  readonly pid: number | undefined
  /** Resolves when the process has exited, however it did. */
  readonly exited: Promise<BareExit>
  /** Sends `signal` to the process itself; false once it is gone. */
  kill (signal?: NodeJS.Signals): boolean
}

const UNIX_KEPT = ['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR']
const WINDOWS_KEPT = ['PATH', 'SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'PROCESSOR_ARCHITECTURE']
/** Never kept, whatever a list above says later: Electron's and Node's own switches, Orivon's, and every proxy setting. */
const NEVER_KEPT = /^(ELECTRON_|NODE_|ORIVON_)|proxy/i

/**
 * What a worker is started with: the names a program needs to find its files, its user and its language, and nothing of
 * Orivon's own. Kept: PATH; the home directory (`HOME`, or `USERPROFILE` and its drive and path on Windows) and the user's
 * name; `LANG`, `LANGUAGE` and every `LC_*`, and `TZ`; the temporary folder; on Windows also `SystemRoot` and `windir`,
 * without which the network libraries do not load, and the shell, the extensions it runs and the application folders. Not
 * kept: `ELECTRON_*`, `NODE_*`, `ORIVON_*`, every proxy variable, and anything else, so a switch Orivon runs under never
 * changes what a worker does and a proxy the person's shell sets is not applied behind their back (a worker that dials
 * the network is refused when a proxy applies at all). On Windows Node adds to every process it starts the few names Windows
 * itself needs, the computer's sign-in server, domain and system drive among them.
 */
export function minimalEnvironment (source: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): Record<string, string> {
  const windows = platform === 'win32'
  const kept = new Set((windows ? WINDOWS_KEPT : UNIX_KEPT).map((name) => windows ? name.toUpperCase() : name))
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(source)) {
    if (value === undefined || NEVER_KEPT.test(name)) continue
    const key = windows ? name.toUpperCase() : name
    if (kept.has(key) || (!windows && name.startsWith('LC_'))) env[name] = value
  }
  return env
}

export interface StartOptions {
  /** The pinned runtime, verified just before this call. */
  readonly runtimePath: string
  /** The pack folder: the working directory. */
  readonly cwd: string
  /** The absolute path of the entry file, inside `cwd`. */
  readonly entry: string
  readonly args: readonly string[]
  /** The environment to filter; the process's own when left out. */
  readonly environment?: NodeJS.ProcessEnv
  readonly platform?: NodeJS.Platform
}

export type StartResult = { readonly ok: true, readonly process: StartedProcess } | { readonly ok: false, readonly message: string }

const quiet = (): void => {}

/** Pids of the workers that are running, so the process's own exit can end them. */
const live = new Set<number>()
/** Those of them `endTree` ended on Windows, where the system names no signal: `taskkill` leaves exit code 1, as an exit of the worker's own would. */
const taskkilled = new Set<number>()
const TASKKILL_CODE = 1
let exitHookSet = false

/**
 * Starts `runtimePath entry ...args` with no shell: four pipes (the fourth overlapped on Windows, as the library the apps
 * use makes it), in this process's own group and never detached, in `cwd`, with `minimalEnvironment`. Resolves once the
 * process exists, or why it did not start.
 */
export async function startBareProcess (options: StartOptions): Promise<StartResult> {
  const platform = options.platform ?? process.platform
  let child: ChildProcess
  try {
    child = spawn(options.runtimePath, [options.entry, ...options.args], {
      cwd: options.cwd,
      env: minimalEnvironment(options.environment ?? process.env, platform),
      stdio: ['pipe', 'pipe', 'pipe', platform === 'win32' ? 'overlapped' : 'pipe'],
      shell: false,
      windowsHide: true
    })
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
  const exited = new Promise<BareExit>((resolve) => {
    child.once('exit', (code, signal) => {
      if (child.pid !== undefined) live.delete(child.pid)
      const killed = child.pid !== undefined && taskkilled.delete(child.pid) && signal === null && code === TASKKILL_CODE
      resolve(killed ? { code: null, signal: 'SIGKILL' } : { code, signal })
    })
  })
  // A stream error (the worker closing its end mid-write) must not reach `uncaughtException`: the page sees the stream close.
  child.on('error', quiet)
  const started = await new Promise<string | undefined>((resolve) => {
    child.once('spawn', () => { resolve(undefined) })
    child.once('error', (error) => { resolve(error.message) })
  })
  if (started !== undefined) return { ok: false, message: started }
  const ipc = child.stdio[3]
  if (!(ipc instanceof Duplex) || child.stdin === null || child.stdout === null || child.stderr === null) {
    child.kill('SIGKILL')
    return { ok: false, message: 'the process started without its four streams' }
  }
  for (const stream of [child.stdin, child.stdout, child.stderr, ipc]) stream.on('error', quiet)
  if (child.pid !== undefined) live.add(child.pid)
  if (!exitHookSet) {
    exitHookSet = true
    process.once('exit', endLiveSync)
  }
  return { ok: true, process: { ipc, stdin: child.stdin, stdout: child.stdout, stderr: child.stderr, pid: child.pid, exited, kill: (signal) => child.kill(signal) } }
}

type ProcessTable = ReadonlyArray<readonly [pid: number, ppid: number]>

const PS_PATHS = ['/bin/ps', '/usr/bin/ps']

function parseTable (text: string): ProcessTable {
  const table: Array<readonly [number, number]> = []
  for (const line of text.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s*$/.exec(line)
    if (match !== null) table.push([Number(match[1]), Number(match[2])])
  }
  return table
}

/** Every process on this computer as (pid, parent pid), or none where `ps` cannot be run. */
async function readTable (): Promise<ProcessTable> {
  for (const ps of PS_PATHS) {
    const text = await new Promise<string | undefined>((resolve) => {
      execFile(ps, ['-A', '-o', 'pid=,ppid='], { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => { resolve(error === null ? stdout : undefined) })
    })
    if (text !== undefined) return parseTable(text)
  }
  return []
}

/** The processes below `root`, the deepest first, read from `table`. */
export function descendantsOf (root: number, table: ProcessTable): number[] {
  const found: number[] = []
  let level = [root]
  while (level.length > 0) {
    level = table.filter(([pid, ppid]) => level.includes(ppid) && pid !== root && !found.includes(pid)).map(([pid]) => pid)
    found.push(...level)
  }
  return found.reverse()
}

function signalAll (pids: readonly number[]): void {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
}

function windowsKiller (pid: number): [string, string[]] {
  return [`${process.env['SystemRoot'] ?? 'C:\\Windows'}\\System32\\taskkill.exe`, ['/PID', String(pid), '/T', '/F']]
}

/**
 * Ends `pid` and every process below it. Not detached means no group of its own, so the tree is read from the process
 * table (`ps`) and each member is killed, deepest first, then read again for what the first round's own kills let fork;
 * Windows has `taskkill /T`. A process that left its parent before this ran is no longer below it, and is not reached.
 */
export async function endTree (pid: number, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform === 'win32') {
    const [file, args] = windowsKiller(pid)
    if (live.has(pid)) taskkilled.add(pid)
    await new Promise<void>((resolve) => { execFile(file, args, { windowsHide: true, timeout: 10_000 }, () => { resolve() }) })
    return
  }
  for (let round = 0; round < 3; round += 1) {
    const below = descendantsOf(pid, await readTable())
    signalAll([...below, pid])
    if (below.length === 0) return
  }
}

/** The same at the moment this process exits, where nothing can be awaited: one read of the table, one round of kills. */
function endTreeSync (pid: number): void {
  if (process.platform === 'win32') {
    const [file, args] = windowsKiller(pid)
    spawnSync(file, args, { windowsHide: true, timeout: 10_000 })
    return
  }
  let table: ProcessTable = []
  for (const ps of PS_PATHS) {
    const result = spawnSync(ps, ['-A', '-o', 'pid=,ppid='], { encoding: 'utf8', timeout: 5000, maxBuffer: 16 * 1024 * 1024 })
    if (result.status === 0) {
      table = parseTable(result.stdout)
      break
    }
  }
  signalAll([...descendantsOf(pid, table), pid])
}

/** No worker outlives a process that exits by itself: a quit ends them first, and this catches an exit that skipped it. */
function endLiveSync (): void {
  for (const pid of live) endTreeSync(pid)
  live.clear()
}

const SAFETY_MS = 5000

/**
 * Stops a worker the way its own end would: the IPC stream and stdin are ended, so a worker that reads them sees the end and
 * exits on its own; if it has not within `graceMs`, its process tree is killed. Resolves with how it ended.
 */
export async function stopBareProcess (worker: StartedProcess, graceMs: number): Promise<BareExit> {
  worker.ipc.end()
  worker.stdin.end()
  const timers: Array<ReturnType<typeof setTimeout>> = []
  const wait = async (ms: number): Promise<undefined> => await new Promise((resolve) => { timers.push(setTimeout(() => { resolve(undefined) }, ms)) })
  try {
    const early = await Promise.race([worker.exited, wait(graceMs)])
    if (early !== undefined) return early
    if (worker.pid !== undefined) await endTree(worker.pid)
    return await Promise.race([worker.exited, wait(SAFETY_MS).then(() => ({ code: null, signal: 'SIGKILL' }))])
  } finally {
    for (const timer of timers) clearTimeout(timer)
  }
}
