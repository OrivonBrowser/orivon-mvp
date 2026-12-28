// A document of an installed app can exist with no Content-Security-Policy of Orivon's: its service worker makes one.
// Its WebSockets are still held to the app's `tcp.connect` grant: one the grant names connects, and one it does not
// is cancelled before the server is asked. The inline script running is what shows the document has no policy.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-socket-gate.test.ts
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Manifest } from '../../src/contracts/index.js'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { serveApp } from '../node-runtime/pinned-app.js'

const ORIGIN = 'https://socket-gate-e2e.orivon.test'

const BARE = `<!doctype html><title>bare</title><body><script>
window.dial = (url) => new Promise((resolve) => {
  const socket = new WebSocket(url)
  socket.onopen = () => { socket.close(); resolve('open') }
  socket.onerror = () => { resolve('error') }
})
</script>`
const SW = `self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
self.addEventListener('fetch', (event) => {
  if (new URL(event.request.url).pathname === '/bare') event.respondWith(new Response(${JSON.stringify(BARE)}, { headers: { 'content-type': 'text/html' } }))
})`
const APP = `navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => { window.workerReady = true })`

interface Sockets { readonly port: number, readonly asked: () => number, readonly close: () => Promise<void> }

async function socketServer (): Promise<Sockets> {
  let asked = 0
  const open = new Set<Duplex>()
  const server = createServer((_request, response) => { response.writeHead(404).end() })
  server.on('upgrade', (request, socket) => {
    asked += 1
    open.add(socket)
    socket.on('error', () => {})
    const accept = createHash('sha1').update(`${String(request.headers['sec-websocket-key'])}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return {
    port: (server.address() as AddressInfo).port,
    asked: () => asked,
    close: async () => { for (const socket of open) socket.destroy(); server.closeAllConnections(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) }
  }
}

let granted: Sockets
let ungranted: Sockets
let app: ElectronApplication
let view: Page

beforeAll(async () => {
  granted = await socketServer()
  ungranted = await socketServer()
  const launched = await launchShell({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'] })
  app = launched.app
  const patterns = [`localhost:${String(granted.port)}`]
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.behaviour.socket-gate',
    name: 'Behaviour socket-gate',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: { net: { tcp: { connect: patterns } } }
  }
  const text = (value: string): Uint8Array => new TextEncoder().encode(value)
  const served = await serveApp(app, ORIGIN, manifest, 'tcp.connect', {
    '/index.html': text('<!doctype html><title>socket gate</title><body><script src="/app.js"></script></body>'),
    '/app.js': text(APP),
    '/sw.js': text(SW)
  }, patterns)
  expect(served).toEqual({ granted: true, registered: true })

  await clickAddressBarRetrying(launched.chrome, `${ORIGIN}/`)
  expect((await waitForTab(launched.chrome, { address: `${ORIGIN}/` })).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(app, launched.chrome, `${ORIGIN}/`) !== undefined)).toBe(true)
  view = findViewShowing(app, launched.chrome, `${ORIGIN}/`) as Page
  await waitForPageGlobal(view, 'workerReady')
  await view.goto(`${ORIGIN}/bare`)
  await waitForPageGlobal(view, 'dial')
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await Promise.all([granted, ungranted].map(async (s) => { await s.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const dial = async (port: number): Promise<string> => await view.evaluate(async (url) => await (window as unknown as { dial: (url: string) => Promise<string> }).dial(url), `ws://localhost:${String(port)}/`)

it('[app:app-websocket-held-to-grant-without-a-policy] in a document of an installed app that its service worker made, a WebSocket the grant names connects and one it does not is cancelled before the server is asked', async () => {
  expect(await dial(granted.port), 'the granted address').toBe('open')
  expect(await dial(ungranted.port), 'an address the grant does not name').toBe('error')
  expect(granted.asked()).toBe(1)
  expect(ungranted.asked(), 'and its server was never asked').toBe(0)
}, QA_TEST_TIMEOUT_MS)
