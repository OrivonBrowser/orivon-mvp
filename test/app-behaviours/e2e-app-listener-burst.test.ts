// A server in a tab under a burst: 300 clients that connect at one moment, each on a connection of its own, are each
// answered, over plain TCP and over TLS, as a Node.js server's 511 places in the system's queue have it natively. And
// what bounds it: a listener the page never reads holds 511 connections and resets the rest, two of one page hold no
// more between them than the origin's 512 sockets, and closing one resets what still waited.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-listener-burst.test.ts
import { connect as netConnect } from 'node:net'
import type { Socket } from 'node:net'
import { connect as tlsConnect } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { generateTlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import { LIMITS } from '../../src/contracts/index.js'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import { bundleForApp } from '../node-runtime/pinned-app.js'

const LISTEN_RANGE = '47700-47799'
const BURST = 300
/** What a listener holds unclaimed: the backlog Node.js asks the system for. */
const QUEUE = 511
const CLIENT_TIMEOUT_MS = 60_000

let tls: TlsFixture
let appServer: AppServer
let app: ElectronApplication
let view: Page

beforeAll(async () => {
  tls = generateTlsFixture()
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./listener-burst-entry.ts', import.meta.url))))
  appServer = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>burst</title><body><script src="/app.js"></script></body>' },
    '/app.js': { type: 'text/javascript', body: script }
  })
  const launched = await launchShell()
  app = launched.app
  const net = { concurrentSockets: LIMITS.concurrentSockets, tcp: { listen: { local: [LISTEN_RANGE] } } }
  await grantApp(app, appServer.origin, appManifest('listener-burst', { net }), [{ capability: 'tcp.listen.local', patterns: [LISTEN_RANGE] }])
  view = await visit(app, launched.chrome, `${appServer.origin}/`)
  await waitForPageGlobal(view, 'listenerBurstE2e')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await appServer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Calls the function `name` the page's script exposes. */
async function call (name: 'listen' | 'served' | 'close', ...values: readonly unknown[]): Promise<number> {
  return await view.evaluate(async ({ method, args }) => {
    const entry = (globalThis as unknown as { listenerBurstE2e: Record<string, (...a: unknown[]) => unknown> }).listenerBurstE2e
    return await (entry[method] as (...a: unknown[]) => unknown)(...args) as number
  }, { method: name, args: [...values] })
}

/** One client: connects, sends `said` and resolves to what it heard once the connection closed, or to the error it met. */
async function client (port: number, secure: boolean, said: string): Promise<string> {
  return await new Promise((resolve) => {
    let heard = ''
    const socket = secure ? tlsConnect({ host: '127.0.0.1', port, servername: 'localhost', ca: tls.caCert }) : netConnect({ host: '127.0.0.1', port })
    const timer = setTimeout(() => { heard = 'TEST_TIMEOUT'; socket.destroy() }, CLIENT_TIMEOUT_MS)
    socket.on(secure ? 'secureConnect' : 'connect', () => { socket.write(said) })
    socket.on('data', (chunk: Buffer) => { heard += chunk.toString('utf8') })
    socket.on('error', (error: NodeJS.ErrnoException) => { heard = error.code ?? error.message })
    socket.on('close', () => { clearTimeout(timer); resolve(heard) })
  })
}

/** Opens a listener the page serves, connects `BURST` clients to it at one moment, and expects each to hear what it said. */
async function burst (secure: boolean): Promise<void> {
  const port = await call('listen', secure ? { cert: tls.leafCert, key: tls.leafKey } : null, false)
  const heard = await Promise.all(Array.from({ length: BURST }, async (_, i) => await client(port, secure, `client ${String(i)}`)))

  const wrong = heard.filter((text, i) => text !== `client ${String(i)}`)
  expect(wrong, `${String(wrong.length)} of ${String(BURST)} were not answered`).toEqual([])
  expect(await call('served', port)).toBe(BURST)
  await call('close', port)
}

it('[app:listener-takes-a-burst] 300 connections made at one moment are each answered', async () => {
  await burst(false)
}, QA_TEST_TIMEOUT_MS)

it('[app:listener-takes-a-burst] 300 TLS connections made at one moment are each answered', async () => {
  await burst(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:listener-takes-a-burst] listeners a page never reads hold no more than their bound, and closing one resets what waited', async () => {
  const [first, second] = [await call('listen', null, true), await call('listen', null, true)]
  const alive = new Set<Socket>()
  const connect = (port: number, count: number): void => {
    for (let i = 0; i < count; i += 1) {
      const socket = netConnect({ host: '127.0.0.1', port })
      alive.add(socket)
      socket.on('error', () => {}).on('close', () => { alive.delete(socket) }).resume()
    }
  }
  try {
    // Two listeners are two of the origin's sockets, so one place fewer than a lone listener's queue is left.
    connect(first, QUEUE + 20)
    expect(await waitFor(() => alive.size === LIMITS.concurrentSockets - 2, CLIENT_TIMEOUT_MS), `${String(alive.size)} still open`).toBe(true)
    // The other listener's queue is empty, and the origin has no room for it.
    connect(second, 20)
    expect(await waitFor(() => alive.size === LIMITS.concurrentSockets - 2, CLIENT_TIMEOUT_MS), `${String(alive.size)} still open`).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(alive.size).toBe(LIMITS.concurrentSockets - 2)

    await call('close', first)
    expect(await waitFor(() => alive.size === 0, CLIENT_TIMEOUT_MS), `${String(alive.size)} still open after the close`).toBe(true)
  } finally {
    for (const socket of alive) socket.destroy()
    await call('close', second)
  }
}, QA_TEST_TIMEOUT_MS)
