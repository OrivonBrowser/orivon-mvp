// What a Node server program counts on in a bundled app page: an `AsyncLocalStorage` store that follows `await`, timers, a
// socket and a file read; local socket paths between the page and a `worker_threads` Worker; an HTTP/2 server and client in the
// clear and over TLS; TLS between the app's own server and client under self-signed certificates made for the run, with the
// certificate chosen by name and a session resumed; and `server.close()` letting what is in progress finish. One launch runs
// every case, each module in its own bundle at one origin, and the expected values are the answers Node 24 gives to the same
// code, but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-async-local-servers.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { selfSigned } from '../support/self-signed.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { AsyncContextResults } from './async-context-io-entry.js'
import type { LocalSocketResults } from './local-socket-entry.js'
import type { Http2Results } from './http2-server-entry.js'
import type { TlsResults } from './tls-loopback-entry.js'
import type { CloseResults } from './server-close-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://node-async-local-servers-e2e.orivon.test'
const TITLE = 'node async context and local servers fixture'

let app: ElectronApplication | undefined
let dir: string | undefined
const results: { context?: AsyncContextResults, sockets?: LocalSocketResults, http2?: Http2Results, tls?: TlsResults, close?: CloseResults } = {}

/** `count` loopback ports that were free a moment ago, all held at once so none is given twice. */
async function freePorts (count: number): Promise<number[]> {
  const probes = await Promise.all(Array.from({ length: count }, async () => await new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => { resolve(probe) })
  })))
  const ports = probes.map((probe) => (probe.address() as AddressInfo).port)
  await Promise.all(probes.map(async (probe) => await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })))
  return ports
}

/** One case's results, or the reason the page could not give them, which the case's own `it` reports. */
async function ran<T> (view: Page, global: string, setup: unknown): Promise<T | { error: string }> {
  return await view.evaluate(async (given: { global: string, setup: unknown }) => await (globalThis as unknown as Record<string, { run: (setup: unknown) => Promise<unknown> }>)[given.global]?.run(given.setup), { global, setup })
    .then((value) => value as T, (error: unknown) => ({ error: String(error) }))
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-node-local-servers-'))
  const certificate = (name: string): { cert: string, key: string } => {
    const folder = join(dir as string, name)
    mkdirSync(folder)
    const { cert, key } = selfSigned(folder, [name])
    return { cert, key }
  }
  const localhost = certificate('localhost')
  const one = certificate('one.test')
  const two = certificate('two.test')
  const [context, plain, secure, tlsPlain, tlsContext, tlsCallback, tlsResume, closeNet, closeHttp] = await freePorts(9) as [number, number, number, number, number, number, number, number, number]
  const listens = [context, plain, secure, tlsPlain, tlsContext, tlsCallback, tlsResume, closeNet, closeHttp]
  const reaches = listens.map((port) => `127.0.0.1:${port}`)
  const scripts = { context: 'async-context-io', sockets: 'local-socket', http2: 'http2-server', tls: 'tls-loopback', close: 'server-close' }
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.node-async-local-servers-e2e',
    name: 'node async context and local servers e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: [...Object.keys(scripts).map((name) => `${name}.js`), 'thread.js'],
    capabilities: { fs: { quotaBytes: 1_048_576 }, net: { https: { connect: reaches }, tcp: { connect: reaches, listen: { local: listens.map(String) } } } }
  }
  const html = `<!doctype html><html><head><title>${TITLE}</title>` +
    Object.keys(scripts).map((name) => `<script src="/${name}.js"></script>`).join('') +
    `</head><body><h1>${TITLE}</h1></body></html>`
  const files: Record<string, Uint8Array> = { '/index.html': new TextEncoder().encode(html) }
  for (const [name, entry] of Object.entries(scripts)) files[`/${name}.js`] = await bundleForApp(fileURLToPath(new URL(`./${entry}-entry.ts`, import.meta.url)))
  files['/thread.js'] = await bundleForApp(fileURLToPath(new URL('./local-socket-thread-entry.ts', import.meta.url)), 'esm')

  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const served = await serveApp(app, ORIGIN, manifest, 'fs', files, [], [
    { capability: 'tcp.listen.local', patterns: listens.map(String) },
    { capability: 'tcp.connect', patterns: reaches },
    { capability: 'https.connect', patterns: reaches }
  ])
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  for (const global of ['asyncContextE2e', 'localSocketE2e', 'http2ServerE2e', 'tlsLoopbackE2e', 'serverCloseE2e']) await waitForPageGlobal(view, global)
  results.context = await ran(view, 'asyncContextE2e', { port: context })
  results.sockets = await ran(view, 'localSocketE2e', { pageServerPath: 'page.sock', threadServerPath: '/tmp/thread.sock', threadFile: '/thread.js' })
  results.http2 = await ran(view, 'http2ServerE2e', { plainPort: plain, securePort: secure, ...localhost })
  results.tls = await ran(view, 'tlsLoopbackE2e', { ports: { plain: tlsPlain, context: tlsContext, callback: tlsCallback, resume: tlsResume }, localhost, one, two })
  results.close = await ran(view, 'serverCloseE2e', { netPort: closeNet, httpPort: closeHttp })
}, 420_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-async-local-storage-follows-await-timers-and-io] an AsyncLocalStorage store set by run is read after an await, in a nested async function, a then, a Promise.all and a catch, in the callbacks of setTimeout, setInterval, setImmediate, process.nextTick and queueMicrotask, after a file read by callback and by promise, and in the callbacks of a TCP server and client, and two runs that interleave each keep their own', () => {
  const page = results.context as AsyncContextResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.promises, detail).toEqual({ first: 'request', second: 'request', inNested: 'request', inThen: 'request', inAll: ['request', 'request'], caught: 'request' })
  expect(page.timers, detail).toEqual({ timeout: 'timed', interval: 'timed', immediate: 'timed', tick: 'timed', microtask: 'timed' })
  expect(page.file, detail).toEqual({ byCallback: { error: null, text: 'kept', store: 'file-callback' }, byPromise: { text: 'kept', store: 'file-promise' }, outside: 'undefined' })
  // A connection's callbacks read the store its server was listening in, a client's the one it connected in; Node reads none in the accepted socket's `data` and `end`.
  expect(page.socket, detail).toEqual({
    reply: 'echo ping',
    seen: { listening: 'listener', connection: 'listener', connect: 'client', serverData: 'undefined', serverEnd: 'undefined', clientData: 'client', clientEnd: 'client', clientClose: 'client' },
    outside: 'undefined'
  })
  expect(page.concurrent, detail).toEqual({ both: [['a', 'a', 'a'], ['b', 'b', 'b']], outside: 'undefined' })
})

it('[app:node-net-local-socket-server-in-worker] a net server a worker_threads Worker listens on by path serves the page that connects to it, a megabyte arriving whole each way, listening reports the path, and after the server closes a connect is ENOENT', () => {
  const page = results.sockets as LocalSocketResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.threadServes, detail).toEqual({
    listening: { kind: 'listening', address: '/tmp/thread.sock' },
    // Orivon's: a path outside the app's files has no entry, so `existsSync` answers false for it (Node's: true).
    seenByPage: { exists: false },
    reply: { length: 1048601, head: 'thread got 1048576 chars', tail: 'ssss' },
    served: { kind: 'served', length: 1048576, tail: 'qqqq' },
    after: 'ENOENT'
  })
})

it('[app:node-net-local-socket-server-on-page] a net server the page listens on by path serves a worker_threads Worker whose only work is the connection, a megabyte arriving whole each way, address() answers the path, a path in the app\'s files has a socket entry there until the server closes, a taken path is EADDRINUSE, a path nothing listens on is ENOENT and a connect made in the turn that listens is served', () => {
  const page = results.sockets as LocalSocketResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.pageServes, detail).toEqual({
    listened: 'listening',
    address: 'page.sock',
    entry: { exists: true, isSocket: true },
    taken: 'EADDRINUSE',
    answered: { kind: 'answered', head: 'page got 1048576 ending tttt', length: 1048576, tail: 'pppp' },
    after: { exists: false, connect: 'ENOENT' },
    neverListened: 'ENOENT'
  })
  expect(page.sameTurn, detail).toBe('served')
})

it('[app:node-http2-server-and-client] an http2 server and client of the app\'s own exchange request headers, status, response headers and bodies, several streams at once on one session, 200 KiB whole in each direction, both in the clear and, with a self-signed certificate passed as ca, over TLS with ALPN h2 and the request and response objects of a secure server, and the session and server close', () => {
  const page = results.http2 as Http2Results
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.plain, detail).toEqual({
    sessions: 1,
    port: true,
    together: [
      { status: 200, seen: 'GET yes', length: 5, text: '/one ' },
      { status: 200, seen: 'POST yes', length: 16, text: '/two posted body' },
      { status: 404, seen: 'GET yes', length: 9, text: '/missing ' }
    ],
    big: { status: 200, length: 204800 },
    upload: '/upload 204800',
    sessionClosed: 'closed',
    sessionDestroyed: true,
    serverClosed: 'closed'
  })
  expect(page.secure, detail).toEqual({
    reply: { status: 201, seen: 'GET 2.0', length: 22, text: 'secure /over-tls https' },
    alpnProtocol: 'h2',
    encrypted: true,
    sessionClosed: 'closed',
    serverClosed: 'closed'
  })
})

it('[app:node-tls-loopback-self-signed-and-sni] a tls client of the app\'s own server is refused its self-signed certificate without it as ca, accepts it with ca, or unverified with rejectUnauthorized false, and refuses a name it does not carry; and a server with addContext or SNICallback presents the certificate of the name asked for', () => {
  const page = results.tls as TlsResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.trust, detail).toEqual({
    trusted: { authorized: true, reply: 'hello from localhost reused=false' },
    untrusted: { error: 'DEPTH_ZERO_SELF_SIGNED_CERT' },
    allowed: { authorized: false, authorizationError: 'DEPTH_ZERO_SELF_SIGNED_CERT', reply: 'hello from localhost reused=false' },
    wrongName: 'ERR_TLS_CERT_ALTNAME_INVALID'
  })
  const named = (name: string): unknown => ({ reply: `hello from ${name} reused=false`, authorized: true, commonName: name })
  const byName = { one: named('one.test'), two: named('two.test'), other: named('localhost') }
  expect(page.addContext, detail).toEqual(byName)
  expect(page.sniCallback, detail).toEqual({ answers: byName, asked: ['one.test', 'two.test', 'localhost'] })
})

it('[app:node-tls-session-resumption] a tls client that listens for the session its own server gives, and passes it to its next connection, resumes it on both ends', () => {
  const page = results.tls as TlsResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.resumption, detail).toEqual({
    first: { reply: 'hello from localhost reused=false', authorized: true, reused: false, gotSession: true },
    second: { reply: 'hello from localhost reused=true', authorized: true, reused: true }
  })
})

it('[app:node-server-close-lets-open-connections-finish] after server.close() a net server is not listening but still serves the connections it holds, gives a new one nothing, calls back only when the last ends, and the port can be listened on again; an http server delivers the answer of a request in flight before its callback', () => {
  const page = results.close as CloseResults
  const detail = JSON.stringify(page)
  expect(page.error, detail).toBeUndefined()
  expect(page.net, detail).toEqual({
    before: 'echo one',
    listeningAfterClose: false,
    during: 'echo two',
    // Orivon's: the connection is accepted and closed at once, where Node refuses it; either way it is given nothing.
    newcomer: { got: '' },
    calledBackWhileOpen: false,
    closedAs: 'closed',
    relisten: 'listening',
    served: 'again'
  })
  expect(page.http, detail).toEqual({ got: { status: 200, text: 'finished answer' }, order: ['close called', 'answered', 'closed'], listening: false })
})
