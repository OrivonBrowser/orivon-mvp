// Ends a program and every process it started. A program is started in a group of its own (see `start-program.ts`), so one signal to the group
// reaches its children; on Windows the system's `taskkill` walks the tree.
import { spawn } from 'node:child_process'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { join } from 'node:path'
import { KILL_GRACE_MS } from './limits.js'

export interface KillOptions {
  readonly platform?: NodeJS.Platform
  readonly graceMs?: number
  /** Starts the Windows tool that ends a tree; a test hands in a recorder. */
  readonly start?: (file: string, args: readonly string[], options: SpawnOptions) => unknown
}

const gone = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null

function endTreeOnWindows (pid: number, options: KillOptions): void {
  const root = process.env['SystemRoot'] ?? 'C:\\Windows'
  const start = options.start ?? ((file, args, spawnOptions) => spawn(file, [...args], spawnOptions))
  try {
    const killer = start(join(root, 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
    ;(killer as ChildProcess | undefined)?.on?.('error', () => undefined)
  } catch {
    // The process may already be gone.
  }
}

/** Signals the group of `child` (its pid is the group's), falling back to the child alone when the group is not there. */
export function signalGroup (child: ChildProcess, signal: NodeJS.Signals): void {
  const pid = child.pid
  if (pid === undefined) return
  try {
    process.kill(-pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Already gone.
    }
  }
}

/**
 * Asks the program to stop, and makes it stop after `graceMs`, children included. Resolves when the program itself has exited (or a few seconds
 * past the grace if it never does); the final signal goes to the whole group, to reach a child that ignored the first.
 */
export async function killTree (child: ChildProcess, options: KillOptions = {}): Promise<void> {
  const platform = options.platform ?? process.platform
  const grace = options.graceMs ?? KILL_GRACE_MS
  const pid = child.pid
  if (pid === undefined) return
  const windows = platform === 'win32'
  await new Promise<void>((resolve) => {
    let settled = false
    const settle = (): void => {
      if (settled) return
      settled = true
      clearTimeout(patience)
      clearTimeout(force)
      resolve()
    }
    let force: ReturnType<typeof setTimeout> | undefined
    const patience = setTimeout(settle, grace + 3000)
    if (gone(child)) {
      if (!windows) signalGroup(child, 'SIGKILL')
      settle()
      return
    }
    child.once('exit', () => {
      // The program is gone: what is left of its group is ended now, so nothing outlives the browser.
      if (!windows) signalGroup(child, 'SIGKILL')
      settle()
    })
    if (windows) {
      endTreeOnWindows(pid, options)
    } else {
      signalGroup(child, 'SIGTERM')
      force = setTimeout(() => { signalGroup(child, 'SIGKILL') }, grace)
    }
  })
}
