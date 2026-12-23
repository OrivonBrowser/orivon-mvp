// Bundled against the shim by ./e2e-node-async-local-servers.test.ts into the fixture app's page script: what `server.close()`
// does to work in progress. A `net` server keeps serving the connections it holds and calls back only when the last one ends, a
// connection made meanwhile gets nothing, and the port can be listened on again; an `http` server delivers the answer of a
// request that was in flight. Node 24 gives the same answers to the same file, but for the one marked Orivon's in the spec.
import { createServer as createHttpServer, get } from 'http'
import { connect, createServer } from 'net'
import type { Server, Socket } from 'net'

const WAIT_MS = 30_000

export interface CloseSetup { readonly netPort: number, readonly httpPort: number }

export interface CloseResults {
  readonly net?: unknown
  readonly http?: unknown
  readonly error?: string
}

async function within<T> (what: string, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out: ${what}`)) }, WAIT_MS) })
  try { return await Promise.race([step, late]) } finally { clearTimeout(timer) }
}

const sleep = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }

const listen = async (server: Server, port: number): Promise<string> => await within('listen', new Promise((resolve) => {
  server.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  server.listen(port, '127.0.0.1', () => { resolve('listening') })
}))

const connected = async (port: number): Promise<Socket> => await within('connect', new Promise((resolve, reject) => {
  const client = connect(port, '127.0.0.1', () => { resolve(client) })
  client.once('error', reject)
}))

const reply = async (client: Socket, text: string): Promise<string> => await within('a reply', new Promise((resolve) => {
  client.once('data', (chunk) => { resolve(String(chunk)) })
  client.write(text)
}))

/** What a connection made now is given: any bytes, and whether it ends. */
const late = async (port: number): Promise<{ got: string }> => await within('the late connection ending', new Promise((resolve) => {
  let got = ''
  const client = connect(port, '127.0.0.1', () => { client.write('late') })
  client.on('data', (chunk) => { got += String(chunk) })
  client.on('error', () => {})
  client.on('close', () => { resolve({ got }) })
}))

async function netClose (setup: CloseSetup): Promise<unknown> {
  const server = createServer((accepted) => {
    accepted.on('error', () => {})
    accepted.on('data', (chunk) => { accepted.write(`echo ${String(chunk)}`) })
  })
  await listen(server, setup.netPort)
  const client = await connected(setup.netPort)
  const before = await reply(client, 'one')
  let calledBack = false
  const done = new Promise<string>((resolve) => { server.close((error) => { calledBack = true; resolve(error === undefined ? 'closed' : String(error)) }) })
  const listeningAfterClose = server.listening
  const during = await reply(client, 'two')
  const newcomer = await late(setup.netPort)
  const calledBackWhileOpen = calledBack
  client.end()
  const closedAs = await within('the close callback', done)
  const again = createServer((accepted) => { accepted.end('again') })
  const relisten = await listen(again, setup.netPort)
  const served = await within('the new server', new Promise<string>((resolve, reject) => {
    let got = ''
    const next = connect(setup.netPort, '127.0.0.1')
    next.on('data', (chunk) => { got += String(chunk) })
    next.on('end', () => { resolve(got) })
    next.on('error', reject)
  }))
  await within('close', new Promise<void>((resolve) => { again.close(() => { resolve() }) }))
  return { before, listeningAfterClose, during, newcomer, calledBackWhileOpen, closedAs, relisten, served }
}

async function httpClose (setup: CloseSetup): Promise<unknown> {
  const order: string[] = []
  let arrived = (): void => {}
  const inFlight = new Promise<void>((resolve) => { arrived = resolve })
  const server = createHttpServer((_request, response) => {
    arrived()
    void sleep(500).then(() => { order.push('answered'); response.end('finished answer') })
  })
  await listen(server, setup.httpPort)
  const answer = new Promise<{ status: number | undefined, text: string }>((resolve, reject) => {
    get({ host: '127.0.0.1', port: setup.httpPort, path: '/slow', agent: false }, (response) => {
      let text = ''
      response.setEncoding('utf8')
      response.on('data', (chunk) => { text += String(chunk) })
      response.on('end', () => { resolve({ status: response.statusCode, text }) })
    }).on('error', reject)
  })
  await within('the request arriving', inFlight)
  const done = new Promise<void>((resolve) => { server.close(() => { order.push('closed'); resolve() }) })
  order.push('close called')
  const got = await within('the answer', answer)
  await within('the close callback', done)
  return { got, order, listening: server.listening }
}

async function run (setup: CloseSetup): Promise<CloseResults> {
  const step = async (body: () => Promise<unknown>): Promise<unknown> => await body().catch((error: unknown) => ({ error: String((error as Error)?.stack ?? error) }))
  return { net: await step(async () => await netClose(setup)), http: await step(async () => await httpClose(setup)) }
}

;(globalThis as unknown as { serverCloseE2e: unknown }).serverCloseE2e = { run }
