// Bundled against the shim by ./e2e-node-async-local-servers.test.ts into the fixture app's page script: TLS between the
// app's own server and client over loopback under self-signed certificates the spec made for the run. The client is refused
// without the certificate as `ca` and accepted with it; a server with `addContext` and one with `SNICallback` present the
// certificate of the name the client asks for; a second connection given the first's session resumes it. Node 24 gives the
// same answers to the same file.
import { connect, createSecureContext, createServer } from 'tls'
import type { ConnectionOptions, Server, TLSSocket, TlsOptions } from 'tls'

const WAIT_MS = 30_000

export interface TlsSetup {
  readonly ports: { readonly plain: number, readonly context: number, readonly callback: number, readonly resume: number }
  /** Certificates and keys for `localhost`, `one.test` and `two.test`. */
  readonly localhost: { readonly cert: string, readonly key: string }
  readonly one: { readonly cert: string, readonly key: string }
  readonly two: { readonly cert: string, readonly key: string }
}

export interface TlsResults {
  readonly trust?: unknown
  readonly addContext?: unknown
  readonly sniCallback?: unknown
  readonly resumption?: unknown
  readonly error?: string
}

async function within<T> (what: string, step: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`timed out: ${what}`)) }, WAIT_MS) })
  try { return await Promise.race([step, late]) } finally { clearTimeout(timer) }
}

const listen = async (server: Server, port: number): Promise<void> => {
  await within('listen', new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  }))
}

const close = async (server: Server): Promise<void> => { await within('close', new Promise<void>((resolve) => { server.close(() => { resolve() }) })) }

/** A server that answers each line with what it saw of the connection, and ends it. */
function answering (options: TlsOptions): Server {
  return createServer(options, (socket: TLSSocket) => {
    socket.on('error', () => {})
    socket.once('data', (chunk) => { socket.end(`${String(chunk)} from ${String(socket.servername)} reused=${String(socket.isSessionReused())}`) })
  })
}

interface Reached {
  readonly reply?: string
  readonly authorized?: boolean
  readonly authorizationError?: string
  readonly error?: string
  readonly commonName?: string
  readonly reused?: boolean
  readonly session?: Uint8Array
}

/** One connection to `port`: it writes `hello`, reads to the end and tells what the client saw. */
async function reach (port: number, options: ConnectionOptions, detail: boolean, keep = false): Promise<Reached> {
  return await within(`connect ${port}`, new Promise((resolve) => {
    let seen: Reached = {}
    let reply = ''
    const socket = connect({ host: '127.0.0.1', port, ...options }, () => {
      const why = socket.authorizationError as unknown
      seen = {
        ...seen,
        authorized: socket.authorized,
        ...(why === null || why === undefined ? {} : { authorizationError: String(why) }),
        ...(detail ? { commonName: String(socket.getPeerCertificate().subject?.CN), reused: socket.isSessionReused() } : {})
      }
      socket.write('hello')
    })
    // As a Node program writes it: the listener goes on after `connect` has returned.
    if (keep) socket.on('session', (session) => { seen = { ...seen, session } })
    socket.setEncoding('utf8')
    socket.on('data', (chunk) => { reply += String(chunk) })
    socket.on('error', (error: NodeJS.ErrnoException) => { seen = { ...seen, error: error.code ?? error.message } })
    socket.on('close', () => { resolve(reply === '' ? seen : { ...seen, reply }) })
  }))
}

async function trust (setup: TlsSetup): Promise<unknown> {
  const { cert, key } = setup.localhost
  const server = answering({ cert, key })
  server.on('tlsClientError', () => {})
  await listen(server, setup.ports.plain)
  const port = setup.ports.plain
  const trusted = await reach(port, { ca: cert, servername: 'localhost' }, false)
  const untrusted = await reach(port, { servername: 'localhost' }, false)
  const allowed = await reach(port, { servername: 'localhost', rejectUnauthorized: false }, false)
  const wrongName = await reach(port, { ca: cert, servername: 'other.test' }, false)
  await close(server)
  return { trusted, untrusted, allowed, wrongName: wrongName.error }
}

/** What each of the two names, and a third the server has no certificate of its own for, is answered with. */
async function byName (server: Server, setup: TlsSetup, port: number): Promise<unknown> {
  await listen(server, port)
  const one = await reach(port, { ca: setup.one.cert, servername: 'one.test' }, true)
  const two = await reach(port, { ca: setup.two.cert, servername: 'two.test' }, true)
  const other = await reach(port, { ca: setup.localhost.cert, servername: 'localhost' }, true)
  await close(server)
  const told = (seen: Reached): unknown => ({ reply: seen.reply, authorized: seen.authorized, commonName: seen.commonName })
  return { one: told(one), two: told(two), other: told(other) }
}

async function addContext (setup: TlsSetup): Promise<unknown> {
  const server = answering(setup.localhost)
  server.addContext('one.test', setup.one)
  server.addContext('two.test', setup.two)
  return await byName(server, setup, setup.ports.context)
}

async function sniCallback (setup: TlsSetup): Promise<unknown> {
  const asked: string[] = []
  const server = answering({
    ...setup.localhost,
    SNICallback: (name, done) => {
      asked.push(name)
      const chosen = name === 'one.test' ? setup.one : name === 'two.test' ? setup.two : undefined
      setTimeout(() => { done(null, chosen === undefined ? undefined : createSecureContext(chosen)) }, 5)
    }
  })
  const answers = await byName(server, setup, setup.ports.callback)
  return { answers, asked }
}

async function resumption (setup: TlsSetup): Promise<unknown> {
  const { cert, key } = setup.localhost
  const port = setup.ports.resume
  const server = answering({ cert, key, sessionTimeout: 300 })
  await listen(server, port)
  const options = { ca: cert, servername: 'localhost' }
  const first = await reach(port, options, true, true)
  const second = first.session === undefined ? undefined : await reach(port, { ...options, session: first.session as never }, true, true)
  await close(server)
  return {
    first: { reply: first.reply, authorized: first.authorized, reused: first.reused, gotSession: (first.session?.length ?? 0) > 0, error: first.error },
    second: { reply: second?.reply, authorized: second?.authorized, reused: second?.reused, error: second?.error }
  }
}

async function run (setup: TlsSetup): Promise<TlsResults> {
  const step = async (body: () => Promise<unknown>): Promise<unknown> => await body().catch((error: unknown) => ({ error: String((error as Error)?.stack ?? error) }))
  return {
    trust: await step(async () => await trust(setup)),
    addContext: await step(async () => await addContext(setup)),
    sniCallback: await step(async () => await sniCallback(setup)),
    resumption: await step(async () => await resumption(setup))
  }
}

;(globalThis as unknown as { tlsLoopbackE2e: unknown }).tlsLoopbackE2e = { run }
