// An app that both serves and connects on this computer keeps its own requests while it listens: `fetch`, `XMLHttpRequest`, a beacon and a WebSocket reach the
// port its `tcp.connect` grant names, before and after its listener opens, and reach no port the grant does not name. An image from the granted port is still
// refused: a picture comes from the app's own listener alone. Once on a loopback origin and once on a pinned, cache-served one.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-listener-connects-out.test.ts
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { ListenerConnectsResult } from './listener-connects-entry.js'
import { GIF } from './own-listener-media-bytes.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'

const PINNED_ORIGIN = 'https://listener-connects.orivon.test'
const TITLE = 'listener connects out'

/** Another program of this computer: it answers any origin, takes WebSockets, and keeps what it was asked. */
interface Program { readonly server: Server, readonly port: number, readonly asked: string[], readonly end: () => void }

async function startProgram (): Promise<Program> {
  const asked: string[] = []
  const upgraded = new Set<Duplex>()
  const server = createServer((req, res) => {
    asked.push(`${req.method ?? ''} ${req.url ?? ''}`)
    const image = req.url?.startsWith('/a.gif') === true
    res.writeHead(200, { 'content-type': image ? 'image/gif' : 'text/plain', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-private-network': 'true' })
    res.end(image ? GIF : 'answered')
  })
  server.on('upgrade', (req, socket) => {
    upgraded.add(socket)
    asked.push(`UPGRADE ${req.url ?? ''}`)
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key'] ?? ''}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')
    socket.on('error', () => {})
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port, asked, end: () => { for (const socket of upgraded) socket.destroy(); server.closeAllConnections() } }
}

const programs: Program[] = []
const servers: AppServer[] = []
let granted: Program
let other: Program

beforeAll(async () => {
  granted = await startProgram()
  other = await startProgram()
  programs.push(granted, other)
})
afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  for (const { server, end } of programs) {
    end()
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function resultOf (view: Page): Promise<ListenerConnectsResult> {
  await view.waitForFunction(() => (globalThis as Record<string, unknown>)['listenerConnectsResult'] !== undefined, undefined, { timeout: 30_000 })
  return await view.evaluate(async () => await (globalThis as unknown as { listenerConnectsResult: Promise<ListenerConnectsResult> }).listenerConnectsResult)
}

/** The script of the app's worker: it fetches the address it is sent. */
const WORKER = 'onmessage = async (event) => { postMessage(await fetch(event.data).then((answer) => answer.text(), () => "refused")) }'
const REACHED = { fetch: 'answered', xhr: 'answered', socket: 'open', worker: 'answered' }
/** Over https the page's policy, which names the granted port with no scheme, means https alone: what the network stack asks a plain program for (a worker's `fetch`, a beacon) is refused there, whatever listens. */
const REACHED_OVER_HTTPS = { ...REACHED, worker: 'refused' }
const REFUSED = { fetch: 'refused', xhr: 'refused', socket: 'refused', worker: 'refused' }

/** What `result` must say, and what each program was asked meanwhile. */
async function check (result: ListenerConnectsResult, from: string, reached: typeof REACHED, beacons: number): Promise<void> {
  expect(result, from).toEqual({ before: reached, listening: reached, notGranted: REFUSED, image: 'refused' })
  expect(await waitFor(() => granted.asked.filter((line) => line === 'POST /beacon').length === beacons), `the beacons ${from}: ${granted.asked.join(', ')}`).toBe(true)
  expect(granted.asked.filter((line) => line.includes('/a.gif')), `the image ${from} never left`).toEqual([])
  expect(other.asked, `nothing ${from} reached a port the app was not granted`).toEqual([])
  granted.asked.length = 0
}

it('[app:listening-app-keeps-its-own-requests] an app that listens reaches the port it was granted a connection to by fetch in its page and its worker, XMLHttpRequest, a beacon and a WebSocket, and no other port of this computer, on a loopback origin and on a cache-served one', async () => {
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./listener-connects-entry.ts', import.meta.url))))
  const page = `<!doctype html><title>${TITLE}</title><body><script src="/app.js"></script></body>`
  const connect = [`127.0.0.1:${String(granted.port)}`]
  const manifest = { ...appManifest('listener-connects', { net: { tcp: { listen: { local: ['1024-65535'] }, connect } } }), assets: ['app.js', 'worker.js'] }
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: page },
    '/app.js': { type: 'text/javascript', body: script },
    '/worker.js': { type: 'text/javascript', body: WORKER }
  })
  servers.push(server)
  const query = `/?granted=${String(granted.port)}&other=${String(other.port)}`

  const app = await launchElectron({ appPath: '.' })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  const chrome = findChrome(app)
  try {
    await grantApp(app, server.origin, manifest, [{ capability: 'tcp.listen.local', patterns: ['1024-65535'] }, { capability: 'tcp.connect', patterns: connect }])
    await check(await resultOf(await visit(app, chrome, `${server.origin}${query}`)), 'from a loopback origin', REACHED, 2)

    const served = await serveApp(app, PINNED_ORIGIN, manifest, 'tcp.listen.local', {
      '/index.html': new TextEncoder().encode(page),
      '/app.js': new TextEncoder().encode(script),
      '/worker.js': new TextEncoder().encode(WORKER)
    }, ['1024-65535'], [{ capability: 'tcp.connect', patterns: connect }])
    expect(served).toEqual({ granted: true, registered: true })
    await check(await resultOf(await navigateToFixture(app, `${PINNED_ORIGIN}${query}`, TITLE)), 'from a cache-served origin', REACHED_OVER_HTTPS, 0)
  } finally {
    await closeElectronApp(app)
  }
}, QA_TEST_TIMEOUT_MS)
