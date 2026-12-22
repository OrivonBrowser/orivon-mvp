// Starts a program with no shell. The one place this folder calls `spawn` for a program it was asked to run.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'

/**
 * A program started with a pipe for each of its three streams, in a group of its own where the system has groups (so `killTree` reaches its
 * children), and no window on Windows.
 */
export function startProgram (file: string, args: readonly string[], options: { readonly env: Readonly<Record<string, string>>, readonly cwd: string }): ChildProcess {
  return spawn(file, [...args], {
    shell: false,
    env: { ...options.env },
    cwd: options.cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true
  })
}
