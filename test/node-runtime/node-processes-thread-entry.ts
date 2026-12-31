// The app's /thread.js for ./node-processes-entry.ts: one mode wakes a page that waits, and can write a file first for the
// page to read as soon as it is awake; the other runs the sync forms of `child_process` and posts what they answered.

import { execFileSync, execSync, fork, spawn, spawnSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, writeFileSync } from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'

const SCRIPT_FILE = '/script.js'
const ECHO = '/bin/echo.wasm'

const thrownBy = (run: () => unknown): unknown => {
  try {
    return { returned: String(run()) }
  } catch (error) {
    const thrown = error as Error & { code?: string, status?: number | null, signal?: string | null, stdout?: unknown }
    return { code: thrown.code ?? null, status: thrown.status ?? null, signal: thrown.signal ?? null, stdout: thrown.stdout === undefined || thrown.stdout === null ? null : String(thrown.stdout), message: thrown.message.split('\n')[0] }
  }
}

function sync (): unknown {
  const echoed = spawnSync(ECHO, [], { input: 'from the thread', encoding: 'utf8' })
  const script = spawnSync('node', [SCRIPT_FILE, 'sync', '7'], { encoding: 'utf8' })
  const bytes = spawnSync('node', [SCRIPT_FILE, 'bytes'])
  const ignored = spawnSync('node', [SCRIPT_FILE, 'ignored'], { stdio: 'ignore' })
  const fd = openSync('sync-descriptor.txt', 'w')
  const toDescriptor = spawnSync('node', [SCRIPT_FILE, 'sync-descriptor'], { stdio: ['ignore', fd, 'ignore'] })
  closeSync(fd)
  const missing = spawnSync('no-such-program')
  const error = missing.error as (Error & { code?: string, syscall?: string }) | undefined
  return {
    echoed: { status: echoed.status, signal: echoed.signal, stdout: echoed.stdout, stderr: echoed.stderr },
    script: { status: script.status, signal: script.signal, stdout: script.stdout, stderr: script.stderr, error: script.error === undefined },
    bytes: { isBuffer: Buffer.isBuffer(bytes.stdout), text: String(bytes.stdout), status: bytes.status },
    ignored: { status: ignored.status, stdout: ignored.stdout, stderr: ignored.stderr },
    descriptor: { status: toDescriptor.status, stdout: toDescriptor.stdout, file: readFileSync('sync-descriptor.txt', 'utf8') },
    missing: { status: missing.status, code: error?.code, syscall: error?.syscall },
    execFile: String(execFileSync('node', [SCRIPT_FILE, 'exec-file'])),
    exec: execSync('echo from execSync', { encoding: 'utf8' }),
    execFailed: thrownBy(() => execFileSync('node', [SCRIPT_FILE, 'failed', '7'], { stdio: 'pipe' }))
  }
}

/** Once the page waits, forks a module or starts a program, and wakes the page with what it answered. */
function starts (flag: Int32Array, what: 'fork' | 'program'): void {
  const answer = (value: unknown): void => {
    Atomics.store(flag, 1, typeof value === 'number' ? value : -1)
    Atomics.store(flag, 0, 1)
    Atomics.notify(flag, 0)
  }
  // The page stores this just before it waits; the pause lets it get there.
  Atomics.wait(flag, 2, 0, 20_000)
  setTimeout(() => {
    const child = what === 'fork' ? fork('/fork.js', ['answer']) : spawn('/bin/wasix.wasm', ['print'])
    child.on('error', () => { answer(-1) })
    if (what === 'fork') child.on('message', answer)
    else {
      child.stdin?.end()
      child.on('exit', answer)
    }
  }, 200)
}

const data = workerData as { mode: 'wake', flag: Int32Array, write?: boolean } | { mode: 'starts', flag: Int32Array, what: 'fork' | 'program' } | { mode: 'sync' }
if (data.mode === 'wake') {
  if (data.write) writeFileSync('woke.txt', 'written while the page waited')
  Atomics.store(data.flag, 0, 1)
  Atomics.notify(data.flag, 0)
} else if (data.mode === 'starts') {
  starts(data.flag, data.what)
} else {
  try {
    parentPort?.postMessage(sync())
  } catch (error) {
    parentPort?.postMessage({ error: String((error as Error).stack ?? error) })
  }
}
