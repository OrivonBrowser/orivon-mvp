// What the installer asks of the computer: files, programs run by argument array and never through a shell of the
// caller's making, and whose package a program is.
import { execFile, execFileSync, spawn } from 'node:child_process'
import { accessSync, constants, existsSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AbilityDisk } from './ability.js'
import { othersRunFrom, runsFrom } from './swap.js'

export interface RunResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
}

export interface Machine extends AbilityDisk {
  /** Waits for the program. One that cannot be started, or is still going after `timeoutMs` and is ended, rejects. */
  readonly run: (command: string, args: readonly string[], cwd?: string, timeoutMs?: number) => Promise<RunResult>
  /** Waits without yielding, for the moment the browser is closing; the exit code, 1 when it could not be run. */
  readonly runSync: (command: string, args: readonly string[]) => number
  /** Starts a program that outlives this process; its process id, or undefined when it did not start. */
  readonly startDetached: (command: string, args: readonly string[], env?: NodeJS.ProcessEnv) => number | undefined
  /** Whether another account runs a program from inside this folder (macOS only). */
  readonly othersRunFrom: (folder: string) => boolean
  /** Whether a process runs from inside this folder (Linux and macOS). */
  readonly runsFrom: (folder: string) => boolean
}

export const RUN_LIMIT_MS = 10 * 60_000

export function canCreateIn (folder: string): boolean {
  const probe = join(folder, `.orivon-write-${process.pid}`)
  try {
    writeFileSync(probe, '', { flag: 'wx' })
    rmSync(probe, { force: true })
    return true
  } catch {
    return false
  }
}

export const machine: Machine = {
  exists: existsSync,
  canCreateIn,
  isWritableFile: (path) => { try { accessSync(path, constants.W_OK); return true } catch { return false } },
  run: async (command, args, cwd, timeoutMs = RUN_LIMIT_MS) => await new Promise((resolve, reject) => {
    execFile(command, [...args], { cwd, windowsHide: true, maxBuffer: 1 << 24, timeout: timeoutMs, killSignal: 'SIGKILL' }, (error, stdout, stderr) => {
      const code = (error as { code?: unknown } | null)?.code
      if (error !== null && typeof code !== 'number') reject(error)
      else resolve({ code: typeof code === 'number' ? code : 0, stdout, stderr })
    })
  }),
  runSync: (command, args) => {
    try {
      execFileSync(command, [...args], { stdio: 'ignore', windowsHide: true, timeout: 10_000 })
      return 0
    } catch {
      return 1
    }
  },
  startDetached: (command, args, env) => {
    try {
      const child = spawn(command, [...args], { detached: true, stdio: 'ignore', windowsHide: true, ...(env === undefined ? {} : { env }) })
      child.on('error', (error) => { console.error(`[self-update] ${command} could not be started: ${error.message}`) })
      child.unref()
      return child.pid
    } catch (error) {
      console.error('[self-update] the installer could not be started:', error)
      return undefined
    }
  },
  runsFrom,
  othersRunFrom
}
