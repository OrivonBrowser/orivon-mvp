// The page of ./e2e-app-node-worker-runtime.test.ts: a bundled Node program that starts a child of each kind. Its threads
// start from the app's own Worker runtime; a fork and a synchronous child run in the tab's child host. The child modules
// are ./node-worker-runtime-fork-entry.ts and ./node-worker-runtime-thread-entry.ts.
import { fork, spawnSync } from 'node:child_process'
import { Worker } from 'node:worker_threads'

const THREAD_FILE = '/thread.js'
const FORK_FILE = '/fork.js'
const ECHO = '/bin/echo.wasm'

/** What a new thread told the page, or the error it ended with. */
async function thread (mode: 'answer' | 'outer'): Promise<unknown> {
  return await new Promise((resolve) => {
    const worker = new Worker(THREAD_FILE, { workerData: { mode } })
    worker.once('message', resolve)
    worker.once('error', (error: Error) => { resolve({ error: error.message }) })
  })
}

/** A message to a forked child and back, or every way the fork failed. */
async function forked (): Promise<unknown> {
  return await new Promise((resolve) => {
    const failures: string[] = []
    const child = fork(FORK_FILE)
    child.on('error', (error: Error) => { failures.push(error.message); setTimeout(() => { resolve({ failures }) }, 500) })
    child.on('exit', (code: number | null) => { if (failures.length === 0) resolve({ failures, exit: code }) })
    child.once('message', (message: unknown) => { resolve({ message }); child.kill() })
    child.send('ping')
  })
}

function sync (): unknown {
  try {
    const ran = spawnSync(ECHO, [], { input: 'from the page', encoding: 'utf8' })
    return { status: ran.status, stdout: ran.stdout }
  } catch (error) {
    return { error: (error as Error).message }
  }
}

Object.assign(window, { probe: { thread, forked, sync, ping: () => 'pong' } })
