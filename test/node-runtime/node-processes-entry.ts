// Bundled against the shim by ./e2e-node-processes.test.ts into the fixture app's page script: what a Node program counts on
// from `Atomics.wait` and `child_process` on the page. The sync forms of `child_process` run in ./node-processes-thread-entry.ts,
// `fork` in ./node-processes-fork-entry.ts, and `node` as a program in ./node-processes-script-entry.ts.

import { exec, execFile, fork, spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { closeSync, createWriteStream, openSync, readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'

const THREAD_FILE = '/thread.js'
const FORK_FILE = '/fork.js'
const SCRIPT_FILE = '/script.js'
const ECHO = '/bin/echo.wasm'
const FAILING = '/bin/failing.wasm'

const describeError = (error: unknown): { name: string, code: unknown, message: string } => {
  const thrown = error as Error & { code?: unknown }
  return { name: thrown.name, code: thrown.code ?? null, message: thrown.message }
}

const collect = (stream: ChildProcess['stdout']): { read: () => string } => {
  let text = ''
  stream?.on('data', (chunk: unknown) => { text += String(chunk) })
  return { read: () => text }
}

const closed = async (child: ChildProcess): Promise<{ events: string[], code: number | null, signal: string | null }> => {
  const events: string[] = []
  child.on('spawn', () => events.push('spawn'))
  child.on('exit', () => events.push('exit'))
  child.on('error', (error: Error) => events.push(`error ${error.message}`))
  return await new Promise((resolve) => {
    child.on('close', (code: number | null, signal: string | null) => { events.push('close'); resolve({ events, code, signal }) })
  })
}

const messageFrom = async (child: ChildProcess): Promise<unknown> => await new Promise((resolve, reject) => {
  child.once('message', resolve)
  child.once('exit', (code: number | null) => { reject(new Error(`the child exited ${String(code)} before it replied`)) })
})

/** A thread that stores and notifies, and the page's wait for it. */
async function woken (flag: Int32Array, write: boolean): Promise<{ answer: string, seen: number, done: Promise<unknown> }> {
  const thread = new Worker(THREAD_FILE, { workerData: { mode: 'wake', flag, write } })
  const answer = Atomics.wait(flag, 0, 0, 20_000)
  const seen = Atomics.load(flag, 0)
  const done = new Promise((resolve) => { thread.on('exit', resolve); thread.on('error', (error: Error) => { resolve(error.message) }) })
  return { answer, seen, done }
}

/** The first wait comes in the same turn as the thread that ends it, as a synchronous bridge to a worker does. */
async function waits (): Promise<unknown> {
  const flag = new Int32Array(new SharedArrayBuffer(16))
  const first = await woken(flag, false)
  const exitCode = await first.done
  const mismatch = Atomics.wait(flag, 0, 5)
  const timedOut = Atomics.wait(flag, 1, 0, 50)
  return { woken: first.answer, seen: first.seen, exitCode, mismatch, timedOut }
}

async function waitsOnAWrite (): Promise<unknown> {
  const flag = new Int32Array(new SharedArrayBuffer(16))
  const { answer, seen, done } = await woken(flag, true)
  let written: string
  try { written = readFileSync('woke.txt', 'utf8') } catch (error) { written = String((error as Error).message) }
  await done
  return { woken: answer, seen, written }
}

/** The page waits for a thread that is up, and the thread makes its child only then. */
async function waitsForAChildOfAThread (what: 'fork' | 'program'): Promise<{ answer: string, value: number }> {
  const flag = new Int32Array(new SharedArrayBuffer(16))
  const thread = new Worker(THREAD_FILE, { workerData: { mode: 'starts', flag, what } })
  await new Promise((resolve) => { thread.once('online', resolve) })
  Atomics.store(flag, 2, 1)
  Atomics.notify(flag, 2)
  const answer = Atomics.wait(flag, 0, 0, 20_000)
  const value = Atomics.load(flag, 1)
  await thread.terminate()
  return { answer, value }
}

const waitsForChildren = async (): Promise<unknown> => ({ forked: await waitsForAChildOfAThread('fork'), program: await waitsForAChildOfAThread('program') })

async function sync (): Promise<unknown> {
  let onPage: unknown
  try {
    const ran = spawnSync(ECHO, [], { input: 'from the page', encoding: 'utf8' })
    onPage = { status: ran.status, signal: ran.signal, stdout: ran.stdout }
  } catch (error) {
    onPage = describeError(error)
  }
  const thread = new Worker(THREAD_FILE, { workerData: { mode: 'sync' } })
  const inThread = await new Promise((resolve, reject) => {
    thread.once('message', resolve)
    thread.once('error', reject)
  })
  await thread.terminate()
  return { onPage, inThread }
}

async function stdio (): Promise<unknown> {
  const piped = spawn(ECHO)
  const pipedShape = { stdin: piped.stdin !== null, stdout: piped.stdout !== null, stderr: piped.stderr !== null, slots: piped.stdio.length }
  const out = collect(piped.stdout)
  const pipedEnd = closed(piped)
  piped.stdin?.end('through the pipes')

  const nulls = (child: ChildProcess): boolean[] => [child.stdin === null, child.stdout === null, child.stderr === null]
  const ignored = spawn('node', [SCRIPT_FILE, 'ignored'], { stdio: 'ignore' })
  const inherited = spawn('node', [SCRIPT_FILE, 'inherited'], { stdio: 'inherit' })
  const mixed = spawn('node', [SCRIPT_FILE, 'mixed'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const shapes = { ignored: nulls(ignored), inherited: nulls(inherited), mixed: nulls(mixed) }
  const mixedOut = collect(mixed.stdout)
  const modeEnds = await Promise.all([closed(ignored), closed(inherited), closed(mixed)])

  const fd = openSync('to-descriptor.txt', 'w')
  const toDescriptor = spawn('node', [SCRIPT_FILE, 'descriptor'], { stdio: ['ignore', fd, 'ignore'] })
  const descriptorEnd = await closed(toDescriptor)
  closeSync(fd)

  const stream = createWriteStream('to-stream.txt')
  await new Promise((resolve) => { stream.once('open', resolve) })
  const toStream = spawn('node', [SCRIPT_FILE, 'stream'], { stdio: ['ignore', stream, 'ignore'] })
  const streamEnd = await closed(toStream)
  await new Promise<void>((resolve) => { stream.end(() => { resolve() }) })

  const failing = spawn(FAILING)
  const err = collect(failing.stderr)
  const failingEnd = await closed(failing)

  return {
    piped: { ...pipedShape, end: await pipedEnd, out: out.read() },
    shapes,
    modeCodes: modeEnds.map((end) => end.code),
    mixedOut: mixedOut.read(),
    descriptor: { code: descriptorEnd.code, file: readFileSync('to-descriptor.txt', 'utf8') },
    stream: { code: streamEnd.code, file: readFileSync('to-stream.txt', 'utf8') },
    failing: { code: failingEnd.code, stderr: err.read() }
  }
}

const run1 = async (command: string, options: Record<string, unknown> = {}): Promise<{ code: unknown, stdout: string, stderr: string, message: string | null }> => await new Promise((resolve) => {
  exec(command, options, (error, stdout, stderr) => {
    resolve({ code: error === null ? 0 : (error as { code?: unknown }).code, stdout: String(stdout), stderr: String(stderr), message: error === null ? null : error.message.split('\n')[0] ?? '' })
  })
})

async function shell (): Promise<unknown> {
  const pipeline = await run1("printf 'b\\na\\nc\\n' > fruit.txt && sort fruit.txt | tr a-z A-Z; echo status=$?")
  const redirected = readFileSync('fruit.txt', 'utf8')
  const failed = await run1('echo out; echo err >&2; exit 3')
  const missing = await run1('no-such-program')
  const listed = await run1('mkdir -p box && touch box/z box/a && ls box')
  const script = await run1(`node ${SCRIPT_FILE} from-exec 7`)

  const asShell = spawn('echo', ['$((6*7))', '&&', 'echo', '"$GREETING"'], { shell: true, env: { GREETING: 'hello there' } })
  const asShellOut = collect(asShell.stdout)
  const asShellEnd = await closed(asShell)

  const dashC = await new Promise((resolve) => {
    execFile('sh', ['-c', 'for n in 1 2 3; do printf %s "$n"; done'], (error, stdout) => { resolve({ error: error === null ? null : error.message, stdout: String(stdout) }) })
  })
  return { pipeline, redirected, failed, missing: missing.code, listed, script, asShell: { code: asShellEnd.code, out: asShellOut.read() }, dashC }
}

async function forked (): Promise<unknown> {
  const talking = fork(FORK_FILE, ['ipc', 'second'], { env: { GREETING: 'hi from the parent' } })
  // 'exit', not 'close': Node 24 emits no 'close' for a forked child its parent disconnected.
  const talkingEnd = new Promise((resolve) => { talking.once('exit', (code: number | null, signal: string | null) => { resolve({ code, signal }) }) })
  const hello = await messageFrom(talking)
  const value = { list: [1, { a: 'b' }], when: new Date(0), not: Number.NaN, gone: undefined }
  const sent = talking.send(value)
  const echoed = await messageFrom(talking)
  const connectedBefore = talking.connected
  talking.disconnect()
  const connectedAfter = talking.connected
  const talked = { hello, sent, echoed, connectedBefore, connectedAfter, end: await talkingEnd }

  const advanced = fork(FORK_FILE, ['advanced'], { serialization: 'advanced' })
  await messageFrom(advanced)
  advanced.send({ when: new Date(0), table: new Map([['k', 1]]) })
  const kept = await messageFrom(advanced)
  advanced.kill()

  const quiet = fork(FORK_FILE, ['silent', '6'], { silent: true })
  const quietOut = collect(quiet.stdout)
  const quietErr = collect(quiet.stderr)
  const quietEnd = await closed(quiet)

  const listening = fork(FORK_FILE, ['term'], { silent: true })
  const listeningOut = collect(listening.stdout)
  const listeningEnd = closed(listening)
  await messageFrom(listening)
  const signalled = listening.kill('SIGTERM')
  const handled = { signalled, killed: listening.killed, end: await listeningEnd, out: listeningOut.read() }

  const hanging = fork(FORK_FILE, ['hang'])
  const hangingEnd = closed(hanging)
  await messageFrom(hanging)
  hanging.kill()
  const killed = { killed: hanging.killed, end: await hangingEnd }

  const throwing = fork(FORK_FILE, ['throw'], { silent: true })
  const throwingErr = collect(throwing.stderr)
  const throwingEnd = await closed(throwing)

  return {
    talked,
    kept,
    silent: { out: quietOut.read(), err: quietErr.read(), end: quietEnd },
    handled,
    killed,
    thrown: { code: throwingEnd.code, named: throwingErr.read().includes('Error: the child failed on purpose') }
  }
}

const steps: Record<string, () => Promise<unknown>> = { waits, waitsOnAWrite, waitsForChildren, sync, stdio, shell, forked }

;(globalThis as unknown as { nodeProcessesE2e: { run: (step: string) => Promise<unknown> } }).nodeProcessesE2e = {
  run: async (step) => { try { return await steps[step]!() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
