// Ends a program and every process it started. A program is started in a group of its own (see `run-program.ts`), so one signal to the group reaches
// its children; on Windows the system's `taskkill` walks the tree.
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
function signalGroup (child: ChildProcess, pid: number, signal: NodeJS.Signals): void {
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
 * past the grace if it never does); the final signal still goes to the group after that, to reach a child that ignored the first.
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
      resolve()
    }
    const patience = setTimeout(settle, grace + 3000)
    if (gone(child)) {
      settle()
    } else {
      child.once('exit', settle)
      if (windows) {
        endTreeOnWindows(pid, options)
      } else {
        signalGroup(child, pid, 'SIGTERM')
        setTimeout(() => { signalGroup(child, pid, 'SIGKILL') }, grace).unref()
      }
    }
  })
}
