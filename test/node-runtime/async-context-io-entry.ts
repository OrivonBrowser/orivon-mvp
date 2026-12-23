// Bundled against the shim by ./e2e-node-async-local-servers.test.ts into the fixture app's page script: what a program that
// keeps a request's context in an `AsyncLocalStorage` counts on. The store is read after an `await` and in a `.then`, in the
// callbacks of the five timer functions, in the callbacks of a TCP server and client, and after a file read by callback and by
// promise; two runs that interleave keep their own. Node 24 gives the same answers to the same file.
import { AsyncLocalStorage } from 'async_hooks'
import { promises, readFile, unlink, writeFile } from 'fs'
import { connect, createServer } from 'net'

const WAIT_MS = 30_000

export interface AsyncContextSetup { readonly port: number }

export interface AsyncContextResults {
  readonly promises?: unknown
  readonly timers?: unknown
  readonly file?: unknown
  readonly socket?: unknown
  readonly concurrent?: unknown
  readonly error?: string
}

const store = new AsyncLocalStorage<string>()
const read = (): string => String(store.getStore())

async function within<T> (what: string, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out: ${what}`)) }, WAIT_MS) })
  try { return await Promise.race([step, late]) } finally { clearTimeout(timer) }
}

const sleep = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }

async function afterAwaits (): Promise<unknown> {
  const nested = async (): Promise<string> => { await sleep(1); return read() }
  return await store.run('request', async () => {
    await Promise.resolve()
    const first = read()
    await sleep(5)
    const second = read()
    const inNested = await nested()
    const inThen = await Promise.resolve().then(() => read())
    const inAll = await Promise.all([Promise.resolve().then(() => read()), nested()])
    let caught = ''
    try { await Promise.reject(new Error('refused')) } catch { caught = read() }
    return { first, second, inNested, inThen, inAll, caught }
  })
}

async function timers (): Promise<unknown> {
  return await within('the timer callbacks', new Promise((resolve) => {
    const seen: Record<string, string> = {}
    const note = (name: string): void => {
      seen[name] = read()
      if (Object.keys(seen).length === 5) resolve(seen)
    }
    store.run('timed', () => {
      setTimeout(() => { note('timeout') }, 1)
      const handle = setInterval(() => { clearInterval(handle); note('interval') }, 1)
      setImmediate(() => { note('immediate') })
      process.nextTick(() => { note('tick') })
      queueMicrotask(() => { note('microtask') })
    })
  }))
}

async function fileRead (): Promise<unknown> {
  await within('the file write', new Promise<void>((resolve, reject) => { writeFile('context.txt', 'kept', (error) => { if (error === null) resolve(); else reject(error) }) }))
  const byCallback = await within('readFile', store.run('file-callback', async () => await new Promise((resolve) => {
    readFile('context.txt', 'utf8', (error, text) => { resolve({ error: error?.code ?? null, text, store: read() }) })
  })))
  const byPromise = await within('promises.readFile', store.run('file-promise', async () => {
    const text = await promises.readFile('context.txt', 'utf8')
    return { text, store: read() }
  }))
  await new Promise<void>((resolve) => { unlink('context.txt', () => { resolve() }) })
  return { byCallback, byPromise, outside: read() }
}

async function socket (port: number): Promise<unknown> {
  const seen: Record<string, string> = {}
  const server = store.run('server', () => createServer((accepted) => {
    seen.connection = read()
    accepted.on('data', (chunk) => {
      seen.serverData = read()
      accepted.end(`echo ${String(chunk)}`)
    })
    accepted.on('end', () => { seen.serverEnd = read() })
  }))
  await within('listen', new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    store.run('listener', () => { server.listen(port, '127.0.0.1', () => { seen.listening = read(); resolve() }) })
  }))
  const reply = await within('the echo', store.run('client', async () => await new Promise<string>((resolve, reject) => {
    let text = ''
    const client = connect(port, '127.0.0.1', () => { seen.connect = read(); client.write('ping') })
    client.setEncoding('utf8')
    client.on('data', (chunk) => { seen.clientData = read(); text += String(chunk) })
    client.on('end', () => { seen.clientEnd = read() })
    client.on('close', () => { seen.clientClose = read(); resolve(text) })
    client.on('error', reject)
  })))
  await within('close', new Promise<void>((resolve) => { server.close(() => { resolve() }) }))
  return { reply, seen, outside: read() }
}

async function concurrent (): Promise<unknown> {
  const run = async (name: string, waits: readonly number[]): Promise<string[]> => await store.run(name, async () => {
    const seen: string[] = []
    for (const wait of waits) {
      await sleep(wait)
      seen.push(read())
    }
    return seen
  })
  const both = await Promise.all([run('a', [1, 15, 1]), run('b', [8, 1, 15])])
  return { both, outside: read() }
}

async function run (setup: AsyncContextSetup): Promise<AsyncContextResults> {
  const step = async (body: () => Promise<unknown>): Promise<unknown> => await body().catch((error: unknown) => ({ error: String(error) }))
  return {
    promises: await step(afterAwaits),
    timers: await step(timers),
    file: await step(fileRead),
    socket: await step(async () => await socket(setup.port)),
    concurrent: await step(concurrent)
  }
}

;(globalThis as unknown as { asyncContextE2e: unknown }).asyncContextE2e = { run }
