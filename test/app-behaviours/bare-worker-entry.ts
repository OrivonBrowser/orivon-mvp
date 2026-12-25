// The page of e2e-app-bare-worker.test.ts: it starts the site's own worker through `bare-sidecar`, as a Pear desktop app
// does (the build answers that name with `orivon-bare-wasm`'s), and exposes each case as a function on `window.bareE2e`.

import Sidecar from 'bare-sidecar'
import { Buffer } from 'buffer'
import { promises as fs } from 'fs'

const ENTRY = 'workers/main.js'

interface Worker {
  readonly sidecar: InstanceType<typeof Sidecar>
  readonly events: string[]
  readonly output: string[]
  next: () => Promise<Record<string, unknown>>
  bytes: (length: number) => Promise<Buffer>
  closed: Promise<void>
}

/** Every worker writes JSON lines, except where `bytes` takes what is raw. */
function start (args: readonly string[]): Worker {
  const sidecar = new Sidecar(ENTRY, args, { stdio: 'pipe' })
  const events: string[] = []
  const output: string[] = []
  let held = Buffer.alloc(0)
  let wake: () => void = () => {}
  let failed: Error | undefined
  sidecar.on('data', (data: Buffer) => { held = Buffer.concat([held, data]); wake() })
  sidecar.on('exit', (code: number | null, signal: string | null) => { events.push(`exit ${String(code)} ${String(signal)}`) })
  sidecar.on('error', (error: Error & { code?: string }) => { failed = error; events.push(`error ${String(error.code)} ${error.message}`); wake() })
  for (const stream of [sidecar.stdout, sidecar.stderr]) stream?.on('data', (data: Buffer) => { output.push(data.toString()) })
  const closed = new Promise<void>((resolve) => { sidecar.on('close', () => { events.push('close'); wake(); resolve() }) })
  const until = async (ready: () => boolean): Promise<void> => {
    while (!ready()) {
      if (failed !== undefined) throw failed
      if (events.includes('close')) throw new Error(`the worker closed: ${events.join(', ')} ${output.join('')}`)
      await new Promise<void>((resolve) => { wake = resolve })
    }
  }
  return {
    sidecar,
    events,
    output,
    closed,
    next: async () => {
      await until(() => held.indexOf(10) >= 0)
      const at = held.indexOf(10)
      const line = held.subarray(0, at).toString()
      held = held.subarray(at + 1)
      return JSON.parse(line) as Record<string, unknown>
    },
    bytes: async (length) => {
      await until(() => held.length >= length)
      const taken = held.subarray(0, length)
      held = held.subarray(length)
      return taken
    }
  }
}

function pattern (size: number): Buffer {
  const data = Buffer.alloc(size)
  for (let i = 0; i < size; i++) data[i] = (i * 31 + (i >> 8)) & 0xff
  return data
}

/** Start to the worker's first answer, in milliseconds. */
async function round (args: readonly string[] = []): Promise<{ first: number, events: string[], argv: unknown }> {
  const from = performance.now()
  const worker = start(['echo', ...args])
  worker.sidecar.write('ping')
  const reply = await worker.next()
  const first = performance.now() - from
  worker.sidecar.end()
  await worker.closed
  return { first, events: worker.events, argv: reply.argv }
}

async function talk (): Promise<object> {
  const worker = start(['echo', 'x y', '--flag'])
  worker.sidecar.write('ping')
  const reply = await worker.next()
  const sent = pattern(3 * 1024 * 1024)
  worker.sidecar.write(sent)
  const back = await worker.bytes(sent.length)
  worker.sidecar.end()
  await worker.closed
  return { reply, same: back.equals(sent), events: worker.events, output: worker.output.join('') }
}

let running: Worker | undefined

async function idle (): Promise<object> {
  running = start(['idle'])
  return await running.next()
}

async function kill (): Promise<object> {
  await idle()
  const worker = running as Worker
  const answered = worker.sidecar.kill()
  await worker.closed
  return { answered, again: worker.sidecar.kill(), events: worker.events }
}

async function many (count: number): Promise<object> {
  const rounds = []
  for (let i = 0; i < count; i++) rounds.push(await round([String(i)]))
  return { rounds }
}

async function files (): Promise<object> {
  await fs.writeFile('from-page.txt', 'written by the page')
  const worker = start(['fs'])
  await worker.next()
  worker.sidecar.write('{}\n')
  const answer = await worker.next()
  const read = await fs.readFile('from-worker.txt', 'utf8')
  worker.sidecar.end()
  await worker.closed
  return { workerRead: answer.read, pageRead: read, output: worker.output.join('') }
}

/** The page keeps a mode and a time of a file first, as an app's main process does: the store it keeps them in is read before a rename. */
async function store (): Promise<object> {
  await fs.writeFile('kept.txt', 'kept')
  await fs.chmod('kept.txt', 0o600)
  await fs.utimes('kept.txt', 1, 2)
  const worker = start(['store'])
  await worker.next()
  worker.sidecar.write('{}\n')
  const answer = await worker.next()
  worker.sidecar.end()
  await worker.closed
  return { ...answer, output: worker.output.join('') }
}

const udx = new Map<string, Worker>()

async function udxStart (side: 'server' | 'client', own: number, other: number, size: number, address = '127.0.0.1'): Promise<object> {
  const worker = start(['udx', side, String(own), String(other), String(size), address])
  udx.set(side, worker)
  return await worker.next()
}

/** The next line of that side's worker: what it received, or sent, or why it could not. */
async function udxNext (side: 'server' | 'client'): Promise<object> {
  const worker = udx.get(side) as Worker
  const line = await worker.next()
  return { ...line, events: worker.events, output: worker.output.join('') }
}

/** The next line of that side's worker, or what it said on stderr and how it stood when `ms` had passed. */
async function udxLater (side: 'server' | 'client', ms: number): Promise<object> {
  const worker = udx.get(side) as Worker
  const timeout = new Promise<object>((resolve) => { setTimeout(() => { resolve({ nothing: true, events: worker.events, output: worker.output.join('') }) }, ms) })
  return await Promise.race([worker.next().catch((error: Error) => ({ failed: error.message })), timeout])
}

async function udxKill (side: 'server' | 'client'): Promise<void> {
  const worker = udx.get(side) as Worker
  worker.sidecar.kill('SIGKILL')
  await worker.closed
  udx.delete(side)
}

async function udxStop (side: 'server' | 'client'): Promise<void> {
  const worker = udx.get(side) as Worker
  worker.sidecar.end()
  await worker.closed
  udx.delete(side)
}

let writer: Worker | undefined

async function filesLoad (count: number): Promise<void> {
  writer = start(['files', String(count)])
  await writer.next()
  writer.sidecar.write('{}\n')
}

async function filesDone (): Promise<object> {
  const worker = writer as Worker
  const done = await worker.next()
  worker.sidecar.end()
  await worker.closed
  return done
}

/** The same files written by the page itself, 4 at a time as the worker's thread pool has it: what the worker's own numbers are read against. */
async function pageFiles (count: number): Promise<object> {
  const from = performance.now()
  await fs.mkdir('by-page', { recursive: true })
  let next = 0
  const writer = async (): Promise<void> => {
    while (next < count) {
      const at = next++
      await fs.writeFile(`by-page/${String(at)}.txt`, `file ${String(at)}`)
    }
  }
  await Promise.all(Array.from({ length: 4 }, writer))
  return { ms: performance.now() - from }
}

interface Felt { gap: number, frames: number, late: number, worst: number, ms: number }

let measuring: (() => Felt) | undefined

/** What the page feels from now on: the longest wait between two tasks, and the animation frames that came late. */
function measure (): void {
  const from = performance.now()
  let last = from
  let gap = 0
  let frames = 0
  let late = 0
  let worst = 0
  let frame = from
  let stopped = false
  const tick = (): void => {
    const now = performance.now()
    gap = Math.max(gap, now - last)
    last = now
    if (!stopped) setTimeout(tick, 0)
  }
  const paint = (): void => {
    const now = performance.now()
    frames += 1
    worst = Math.max(worst, now - frame)
    if (now - frame > 25) late += Math.round((now - frame) / 16.7) - 1
    frame = now
    if (!stopped) requestAnimationFrame(paint)
  }
  setTimeout(tick, 0)
  requestAnimationFrame(paint)
  measuring = () => { stopped = true; return { gap, frames, late, worst, ms: performance.now() - from } }
}

/** Where a start's time goes: each compile, hash and fetch of the pages's own, with its length. */
function timings (): object {
  const spent: Array<[string, number]> = []
  const wrap = <T extends object>(target: T, name: keyof T & string): void => {
    const real = target[name] as unknown as (...args: unknown[]) => Promise<unknown>
    ;(target as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const from = performance.now()
      try { return await real.apply(target, args) } finally { spent.push([name, Math.round(performance.now() - from)]) }
    }
  }
  wrap(WebAssembly, 'compile')
  wrap(WebAssembly, 'instantiate')
  wrap(crypto.subtle, 'digest')
  wrap(globalThis, 'fetch')
  return spent
}

const spent = timings()

Object.assign(globalThis, {
  bareE2e: { talk, idle, kill, round, many, files, store, udxStart, udxNext, udxLater, udxStop, udxKill, filesLoad, filesDone, pageFiles, measure, felt: () => measuring?.(), spent: () => spent, isolated: () => globalThis.crossOriginIsolated }
})
