// Starts a program with no shell and reads what it prints. The one place this folder calls `spawn`: the version check, the login check and the
// policy check run through `runProgram`, and a session through `startProgram`.
import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { killTree } from './process-kill.js'
import { MAX_CAPTURE_BYTES } from './limits.js'

export interface RunResult {
  /** Exited by itself with code 0, in time, with an output that fit. */
  readonly ok: boolean
  readonly code: number | null
  readonly stdout: string
  readonly timedOut: boolean
}

export interface RunOptions {
  readonly env: Readonly<Record<string, string>>
  readonly timeoutMs: number
  readonly cwd?: string
}

/** The shape tests replace: run `file` with `args` and say what came of it. */
export type RunProgram = (file: string, args: readonly string[], options: RunOptions) => Promise<RunResult>

/**
 * A program started with a pipe for each of its three streams, in a group of its own where the system has groups (so `killTree` reaches its
 * children), and no window on Windows.
 */
export function startProgram (file: string, args: readonly string[], options: { env: Readonly<Record<string, string>>, cwd?: string }): ChildProcess {
  return spawn(file, [...args], {
    shell: false,
    env: { ...options.env },
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    windowsHide: true
  })
}

export const runProgram: RunProgram = async (file, args, options) => await new Promise<RunResult>((resolve) => {
  const child = startProgram(file, args, options)
  child.stdin?.end()
  const chunks: Buffer[] = []
  let size = 0
  let timedOut = false
  let overflowed = false
  let spawnFailed = false
  const timer = setTimeout(() => {
    timedOut = true
    void killTree(child) // orivon:floating-ok -- killTree sends every signal inside a try/catch and never rejects
  }, options.timeoutMs)
  child.stdout?.on('data', (chunk: Buffer) => {
    size += chunk.length
    if (size > MAX_CAPTURE_BYTES) {
      overflowed = true
      void killTree(child) // orivon:floating-ok -- killTree never rejects
      return
    }
    chunks.push(chunk)
  })
  child.stderr?.resume()
  child.once('error', () => { spawnFailed = true; clearTimeout(timer); resolve({ ok: false, code: null, stdout: '', timedOut: false }) })
  child.once('close', (code) => {
    clearTimeout(timer)
    if (spawnFailed) return
    resolve({ ok: code === 0 && !timedOut && !overflowed, code, stdout: Buffer.concat(chunks).toString('utf8'), timedOut })
  })
})
