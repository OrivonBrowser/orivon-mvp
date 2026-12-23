// Bundled against the shim by ./e2e-node-async-local-servers.test.ts into the fixture app's page script: local socket paths
// between the parts of one app. A server the page listens on by path serves a `worker_threads` Worker that connects to it, and a
// server the Worker listens on serves the page; a megabyte goes each way whole; a connect made in the turn that listens is served; a taken path and a path nothing listens on
// are refused with Node's codes. Node 24 gives the same answers to the same file, but for the one marked Orivon's in the spec.
import { existsSync, statSync } from 'fs'
import { connect, createServer } from 'net'
import type { Server, Socket } from 'net'
import { Worker } from 'worker_threads'

const WAIT_MS = 30_000
/** Characters each side writes to show that a large write arrives whole. */
const LARGE = 1024 * 1024

export interface LocalSocketSetup { readonly pageServerPath: string, readonly threadServerPath: string, readonly threadFile: string }

export interface LocalSocketResults {
  readonly pageServes?: unknown
  readonly threadServes?: unknown
  readonly sameTurn?: unknown
  readonly error?: string
}

async function within<T> (what: string, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out: ${what}`)) }, WAIT_MS) })
  try { return await Promise.race([step, late]) } finally { clearTimeout(timer) }
}

const listen = async (server: Server, path: string): Promise<string> => await within(`listen ${path}`, new Promise((resolve) => {
  server.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  server.listen(path, () => { resolve('listening') })
}))

const dial = async (path: string): Promise<string> => await within(`connect ${path}`, new Promise((resolve) => {
  const client = connect(path)
  client.once('connect', () => { client.destroy(); resolve('connected') })
  client.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
}))

/** Writes `text` and ends, and reads until the peer ends. */
const exchange = async (client: Socket, text: string): Promise<string> => await within('an exchange', new Promise((resolve, reject) => {
  let got = ''
  client.setEncoding('utf8')
  client.on('data', (chunk) => { got += String(chunk) })
  client.on('end', () => { resolve(got) })
  client.on('error', reject)
  client.end(text)
}))

const next = async (worker: Worker): Promise<{ kind: string, [key: string]: unknown }> => await within('a message of the thread', new Promise((resolve, reject) => {
  worker.once('message', resolve)
  worker.once('error', reject)
}))

async function pageServes (setup: LocalSocketSetup): Promise<unknown> {
  const path = setup.pageServerPath
  const server = createServer({ allowHalfOpen: true }, (accepted) => {
    let got = ''
    accepted.setEncoding('utf8')
    accepted.on('data', (chunk) => { got += String(chunk) })
    accepted.on('end', () => { accepted.end(`page got ${got.length} ending ${got.slice(-4)}|${'p'.repeat(LARGE)}`) })
  })
  const listened = await listen(server, path)
  const address = server.address()
  const entry = { exists: existsSync(path), isSocket: existsSync(path) && statSync(path).isSocket() }
  const taken = await listen(createServer(), path)
  const worker = new Worker(setup.threadFile, { workerData: { role: 'client', path, large: LARGE } })
  const answered = await next(worker)
  await within('the thread ending', new Promise((resolve) => { worker.once('exit', resolve) }))
  await within('close', new Promise<void>((resolve) => { server.close(() => { resolve() }) }))
  return { listened, address, entry, taken, answered, after: { exists: existsSync(path), connect: await dial(path) }, neverListened: await dial(`${path}.other`) }
}

async function threadServes (setup: LocalSocketSetup): Promise<unknown> {
  const path = setup.threadServerPath
  const worker = new Worker(setup.threadFile, { workerData: { role: 'server', path, large: LARGE } })
  const listening = await next(worker)
  const seenByPage = { exists: existsSync(path) }
  const report = next(worker)
  const reply = await exchange(connect(path), 'q'.repeat(LARGE))
  const served = await report
  worker.postMessage('close')
  await within('the thread ending', new Promise((resolve) => { worker.once('exit', resolve) }))
  return { listening, seenByPage, reply: { length: reply.length, head: reply.slice(0, 24), tail: reply.slice(-4) }, served, after: await dial(path) }
}

/** `connect` in the same turn as `listen`, before `listening` has fired. */
async function sameTurn (path: string): Promise<unknown> {
  const server = createServer((accepted) => { accepted.end('served') })
  server.listen(path)
  const client = connect(path)
  const got = await within('a connect made with the listen', new Promise<string>((resolve) => {
    let text = ''
    client.setEncoding('utf8')
    client.on('data', (chunk) => { text += String(chunk) })
    client.on('end', () => { resolve(text) })
    client.on('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  }))
  client.destroy()
  await within('close', new Promise<void>((resolve) => { server.close(() => { resolve() }) }))
  return got
}

async function run (setup: LocalSocketSetup): Promise<LocalSocketResults> {
  const step = async (body: () => Promise<unknown>): Promise<unknown> => await body().catch((error: unknown) => ({ error: String(error) }))
  return {
    pageServes: await step(async () => await pageServes(setup)),
    threadServes: await step(async () => await threadServes(setup)),
    sameTurn: await step(async () => await sameTurn(`${setup.pageServerPath}.turn`))
  }
}

;(globalThis as unknown as { localSocketE2e: unknown }).localSocketE2e = { run }
