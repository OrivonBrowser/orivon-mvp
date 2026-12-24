// An app's own proxy, set with `session.setProxy` through the shim in a real tab: main's `net.fetch`, the page's
// `fetch`, an image whose address a script sets and a `WebSocket` reach their server through the proxy, by name, and
// nothing reaches it from anywhere else. The launch maps the server's name to a decoy on 127.0.0.1, which counts
// whatever skips the proxy; the server itself listens on 127.0.0.2, which only the two proxies know the name leads to.
// Skipped on macOS, which has no 127.0.0.2.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-electron-own-proxy.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { connect, createServer as createTcpServer } from 'node:net'
import type { AddressInfo, Server as TcpServer } from 'node:net'
import { WebSocketServer } from 'ws'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Manifest } from '../../src/contracts/index.js'
import { serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { builtElectronApp } from './electron-app-support.js'

const ORIGIN = 'https://electron-proxy-e2e.orivon.test'
const TITLE = 'electron proxy fixture'
const NAME = 'proxied-target.test'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWmjpQAAAABJRU5ErkJggg==', 'base64')

let app: ElectronApplication | undefined
let view: Page
let target: Server
let sockets: WebSocketServer
let decoy: TcpServer
let socks: Socks5Fixture
let http: Server
let port = 0
let decoyed = 0
/** Connections the server took, and the paths asked on them. */
let taken = 0
const paths: string[] = []
/** What the HTTP proxy was asked for, and how many connections it made to the server. */
const httpAsked: string[] = []
let httpDialled = 0

const listen = async (server: Server | TcpServer, host: string, on = 0): Promise<number> => {
  await new Promise<void>((resolve) => { server.listen(on, host, resolve) })
  return (server.address() as AddressInfo).port
}

beforeAll(async () => {
  // The server sits on 127.0.0.2 and the decoy on 127.0.0.1 at the same port; macOS has no 127.0.0.2 unless one is added.
  target = createServer((request, response) => {
    paths.push(request.url ?? '')
    const image = request.url?.startsWith('/image') === true
    response.writeHead(200, { 'content-type': image ? 'image/png' : 'text/plain', 'access-control-allow-origin': '*' })
    response.end(image ? PNG : 'from the server')
  })
  target.on('connection', () => { taken += 1 })
  sockets = new WebSocketServer({ server: target })
  sockets.on('connection', (socket, request) => {
    paths.push(request.url ?? '')
    socket.on('message', (data) => { socket.send(`echo ${data.toString()}`) })
  })
  port = await listen(target, '127.0.0.2')
  decoy = createTcpServer((socket) => { decoyed += 1; socket.on('error', () => {}); socket.once('data', () => { socket.end('HTTP/1.1 200 OK\r\naccess-control-allow-origin: *\r\ncontent-length: 6\r\n\r\ndirect') }) })
  await listen(decoy, '127.0.0.1', port)

  socks = await startSocks5Fixture({ names: { [`${NAME}:${String(port)}`]: { host: '127.0.0.2', port } }, refuseUnmapped: true })

  // An HTTP proxy that knows the one name: CONNECT, and a request with an absolute address.
  const dial = (): ReturnType<typeof connect> => { httpDialled += 1; return connect(port, '127.0.0.2') }
  http = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://no-host.invalid')
    httpAsked.push(url.host)
    const upstream = dial()
    upstream.on('error', () => { response.destroy() })
    upstream.once('connect', () => {
      upstream.write(`${request.method ?? 'GET'} ${url.pathname}${url.search} HTTP/1.1\r\nHost: ${url.host}\r\nOrigin: ${String(request.headers.origin ?? '')}\r\nConnection: close\r\n\r\n`)
      upstream.pipe(response.socket!)
    })
  })
  http.on('connect', (request, socket, head) => {
    httpAsked.push(request.url ?? '')
    const upstream = dial()
    upstream.on('error', () => { socket.destroy() })
    socket.on('error', () => { upstream.destroy() })
    upstream.once('connect', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      upstream.write(head)
      socket.pipe(upstream).pipe(socket)
    })
  })
  const httpPort = await listen(http, '127.0.0.1')

  const launched = await launchShell({ args: [`--host-resolver-rules=MAP ${NAME} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`] })
  app = launched.app
  // The grant names the loopback address the server's name maps to, so a request that skips the proxy can reach the decoy.
  const connectTo = [`127.0.0.1:${String(socks.port)}`, `127.0.0.1:${String(httpPort)}`, `127.0.0.1:${String(port)}`]
  const manifest: Manifest = { orivonApiVersion: 0, id: 'app.orivon.electron-proxy-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['boot.js', 'runtime.js', 'main.js'], capabilities: { fs: { quotaBytes: 1024 * 1024 }, net: { tcp: { connect: connectTo } } } }
  expect(await serveApp(app, ORIGIN, manifest, 'fs', await builtElectronApp('electron-proxy-entry.ts', TITLE), [], [{ capability: 'tcp.connect', patterns: connectTo }])).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'el')
  proxies.socks = `socks5://127.0.0.1:${String(socks.port)}`
  proxies.http = `http://127.0.0.1:${String(httpPort)}`
}, 180_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  await socks.close()
  sockets.close()
  for (const server of [target, http]) await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() })
  await new Promise<void>((resolve) => { decoy.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const proxies = { socks: '', http: '' }

const el = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { el: Record<string, (...a: unknown[]) => unknown> }).el[call as string]?.(...(values as unknown[])), [name, args] as const)

/** Every way of asking, each with `via` in its address; what each answered. */
async function askEveryWay (via: string): Promise<Record<string, unknown>> {
  const base = `${NAME}:${String(port)}`
  const main = await el('fetchFromMain', `http://${base}/main?via=${via}`)
  const page = await view.evaluate(async (url) => await window.fetch(url).then(async (response) => await response.text(), (error: Error) => `failed: ${error.message}`), `http://${base}/page?via=${via}`)
  const image = await view.evaluate(async (url) => await new Promise((resolve) => {
    const element = document.createElement('img')
    element.onload = () => { resolve(element.naturalWidth) }
    element.onerror = () => { resolve('failed') }
    document.body.appendChild(element)
    element.src = url
  }), `http://${base}/image?via=${via}`)
  const socket = await view.evaluate(async (url) => await new Promise((resolve) => {
    const ws = new window.WebSocket(url)
    ws.onopen = () => { ws.send('hello') }
    ws.onmessage = (event) => { resolve(event.data); ws.close() }
    ws.onerror = () => { resolve('failed') }
  }), `ws://${base}/socket?via=${via}`)
  return { main, page, image, socket }
}

const ANSWERS = { main: 'from the server', page: 'from the server', image: 1, socket: 'echo hello' }
const asked = (via: string): string[] => ['image', 'main', 'page', 'socket'].map((way) => `/${way}?via=${via}`)

it('[app:electron-own-proxy-carries-the-apps-requests] with a SOCKS5 and then an HTTP proxy set, net.fetch, fetch, an image and a WebSocket reach the server only through the proxy, by name', async () => {
  // Without a proxy the name leads to the decoy, so a request that skipped the proxy would be counted there.
  expect(await el('fetchFromMain', `http://${NAME}:${String(port)}/before`)).toBe('direct')
  expect(taken).toBe(0)
  const before = decoyed

  await el('setProxy', proxies.socks)
  expect(await el('resolveProxy', `http://${NAME}:${String(port)}/`)).toBe(`SOCKS5 ${proxies.socks.slice('socks5://'.length)}`)
  expect(await askEveryWay('socks')).toEqual(ANSWERS)
  expect([...paths].sort()).toEqual(asked('socks'))
  expect(socks.requests.map((request) => `${request.addressType} ${request.destination}:${String(request.port)}`)).toEqual(socks.requests.map(() => `domain ${NAME}:${String(port)}`))
  expect({ server: taken, proxy: socks.requests.length, decoy: decoyed - before }).toEqual({ server: socks.requests.length, proxy: socks.requests.length, decoy: 0 })

  const throughSocks = { taken, requests: socks.requests.length }
  paths.length = 0
  await el('setProxy', proxies.http)
  expect(await askEveryWay('http')).toEqual(ANSWERS)
  expect([...paths].sort()).toEqual(asked('http'))
  expect([...new Set(httpAsked)]).toEqual([`${NAME}:${String(port)}`])
  expect({ server: taken - throughSocks.taken, socks: socks.requests.length, decoy: decoyed - before }).toEqual({ server: httpDialled, socks: throughSocks.requests, decoy: 0 })
}, QA_TEST_TIMEOUT_MS)
