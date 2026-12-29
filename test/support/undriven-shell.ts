// A shell that no browser-protocol client drives. Playwright's Electron driver talks the browser's DevTools protocol to every page and
// worker the browser makes (and holds new workers until it has looked at them), so a spec that wants to know what the browser does
// by itself starts it here: the same executable, profile and environment, the main process's own inspector (Node's, which is not the
// browser's) for reads, and no driver. The process is registered for teardown like any launch, so it is quit and then killed with its
// tree, its pid is checked for survivors, and the profile is kept or removed as `closeElectron` is told. On a Linux desktop it is
// refused, as a driven launch is, unless the run came through scripts/run/run-headless.mjs: it would open a window on the person's screen.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import type { ElectronApplication } from 'playwright'
import { WebSocket } from 'ws'
import { closeElectron, registerLaunchForTeardown } from './launch-electron.mjs'
import { SILENT_AUDIO_SWITCH, visibleDesktopRefusal } from './launch-env.mjs'

const electronPath = createRequire(import.meta.url)('electron') as string

/** How long the shell has to print the address of its main-process inspector. */
const INSPECTOR_WAIT_MS = 60_000
/** How long a read has to come back. */
const READ_MS = 15_000

export interface UndrivenShell {
  readonly pid: number
  /** Runs `expression` in the main process (where `electron` names the module) and returns what it gave, which must be plain data. */
  readonly read: <T>(expression: string) => Promise<T>
  /** What the process has written to its output and error streams so far. */
  readonly output: () => string
  /** Quits the shell, then kills what is left of its tree; the profile is kept when `keepProfile` is set, as `closeElectron` does. */
  readonly stop: (options?: { keepProfile?: boolean }) => Promise<void>
}

export interface UndrivenOptions {
  /** The profile directory a driven launch of this process made and kept. */
  readonly profile: string
  /** The whole environment of the process. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** Arguments after the profile and the hermetic ones, such as the resolver rules and the address to open. */
  readonly args?: readonly string[]
  /** The folder of the app the shell runs. */
  readonly cwd: string
}

/** The environment and working directory a driven launch runs in, read from its main process, so an undriven start runs as it did. */
export async function launchOf (app: ElectronApplication): Promise<{ readonly env: Record<string, string | undefined>, readonly cwd: string }> {
  return await app.evaluate(() => ({ env: { ...process.env }, cwd: process.cwd() }))
}

/** Starts the shell with no DevTools client attached to the browser. Resolves once the main process's inspector answers. */
export async function startUndriven ({ profile, env, args = [], cwd }: UndrivenOptions): Promise<UndrivenShell> {
  const cleaned: Record<string, string | undefined> = { ...env }
  delete cleaned['ELECTRON_RUN_AS_NODE']
  const refusal = visibleDesktopRefusal(cleaned)
  if (refusal !== undefined) throw new Error(refusal)
  const child = spawn(electronPath, ['.', `--user-data-dir=${profile}`, '--password-store=basic', '--inspect=0', '--no-sandbox', SILENT_AUDIO_SWITCH, ...args], { cwd, env: cleaned, stdio: ['ignore', 'pipe', 'pipe'] })
  let written = ''
  const collect = (chunk: Buffer): void => { written += String(chunk) }
  child.stdout.on('data', collect)
  child.stderr.on('data', collect)

  let inspector: WebSocket | undefined
  let next = 0
  const read = async <T>(expression: string): Promise<T> => await new Promise<T>((resolve, reject) => {
    const socket = inspector
    if (socket === undefined || socket.readyState !== WebSocket.OPEN) { reject(new Error('the inspector is not open')); return }
    next += 1
    const id = next
    const timer = setTimeout(() => { socket.off('message', listen); reject(new Error(`no answer within ${String(READ_MS / 1000)} s`)) }, READ_MS)
    const listen = (data: unknown): void => {
      const reply = JSON.parse(String(data)) as { id?: number, result?: { result?: { value?: unknown }, exceptionDetails?: unknown } }
      if (reply.id !== id) return
      clearTimeout(timer)
      socket.off('message', listen)
      if (reply.result?.exceptionDetails !== undefined) reject(new Error(JSON.stringify(reply.result.exceptionDetails)))
      else resolve(reply.result?.result?.value as T)
    }
    socket.on('message', listen)
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async () => { const electron = process.mainModule.require('electron'); return ${expression} })()`, awaitPromise: true, returnByValue: true } }))
  })

  // What `ElectronApplication.close` does: the app quits through its own main process, and the process is waited for.
  const app = {
    process: () => child,
    close: async (): Promise<void> => {
      await read<unknown>('electron.app.quit()').catch(() => { child.kill('SIGTERM') })
      await new Promise<void>((resolve) => { if (child.exitCode !== null) resolve(); else child.once('exit', () => { resolve() }) })
    }
  }
  registerLaunchForTeardown(app, { userDataDir: profile })
  const stop = async (options: { keepProfile?: boolean } = {}): Promise<void> => {
    await closeElectron(app, options)
    inspector?.terminate()
  }
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => { reject(new Error(`no inspector address within ${String(INSPECTOR_WAIT_MS / 1000)} s in: ${written.slice(-400)}`)) }, INSPECTOR_WAIT_MS)
      const look = (): void => {
        const found = /ws:\/\/127\.0\.0\.1:\d+\/[\w-]+/.exec(written)
        if (found !== null) { clearTimeout(timer); resolve(found[0]) }
      }
      child.stderr.on('data', look)
      child.once('exit', () => { clearTimeout(timer); reject(new Error(`the shell exited before the inspector opened: ${written.slice(-400)}`)) })
      look()
    })
    const socket = new WebSocket(url)
    inspector = socket
    await new Promise<void>((resolve, reject) => { socket.once('open', () => { resolve() }); socket.once('error', () => { reject(new Error('the inspector refused')) }) })
    return { pid: child.pid ?? 0, read, output: () => written, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
