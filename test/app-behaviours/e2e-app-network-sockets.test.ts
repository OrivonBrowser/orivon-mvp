// An app that talks to many peers at once (a torrent client, say) binds a `dgram` socket on every interface and lets the system pick the
// port, sends datagrams to peers its grant names, reads the replies on the same socket, and listens for
// peers with `net.createServer().listen(0)`. This proves those calls through the real shell, over
// loopback: the page's bundled `dgram` and `net` modules, the preload, the broker's grant check and the
// real sockets. A bind on every interface cannot be reached from the network here, so the scope is read
// from the address the socket reports; what it cannot show is named in the catalogue's coverage table.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-network-sockets.test.ts
import { createSocket } from 'node:dgram'
import type { Socket as UdpSocket } from 'node:dgram'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { LocalAddresses, TcpListen, TtlSends, UdpBurst, UdpRefusal, UdpRoundTrip } from './network-sockets-entry.js'
import { waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { UDP_RECEIVE_BUFFER_BYTES } from '../../src/broker/adapters/udp-receive-buffer.js'
import { reachableAddresses } from '../../src/broker/policy/local-addresses.js'
import { bundleForApp } from '../node-runtime/pinned-app.js'

const BIND_RANGE = '47000-47100'
const BIND_LOW = 47000
const BIND_HIGH = 47100

interface Echo { readonly socket: UdpSocket, readonly port: number, readonly received: () => number }

async function startEcho (): Promise<Echo> {
  const socket = createSocket('udp4')
  let received = 0
  socket.on('message', (data, rinfo) => { received += 1; socket.send(data, rinfo.port, rinfo.address) })
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
  return { socket, port: (socket.address() as AddressInfo).port, received: () => received }
}

let app: ElectronApplication
let chrome: Page
let script = ''
const servers: AppServer[] = []
const echoes: Echo[] = []

beforeAll(async () => {
  script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./network-sockets-entry.ts', import.meta.url))))
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all(echoes.map(async (echo) => { await new Promise<void>((resolve) => { echo.socket.close(() => { resolve() }) }) }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Serves the entry on a fresh loopback origin, grants it `grants`, and opens it. */
async function openApp (id: string, capabilities: Parameters<typeof appManifest>[1], grants: Parameters<typeof grantApp>[3]): Promise<Page> {
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>network sockets</title><body><script src="/app.js"></script></body>' },
    '/app.js': { type: 'text/javascript', body: script }
  })
  servers.push(server)
  await grantApp(app, server.origin, appManifest(id, capabilities), grants)
  const view = await visit(app, chrome, `${server.origin}/`)
  await waitForPageGlobal(view, 'networkSocketsE2e')
  return view
}

interface Entry {
  readonly roundTrip: UdpRoundTrip
  readonly refusal: UdpRefusal
  readonly bindForBurst: number
  readonly burstReceived: UdpBurst
  readonly ttlSends: TtlSends
  readonly localAddresses: LocalAddresses
  readonly steadySends: { sent?: boolean, error?: string }
  readonly listenAnywhere: TcpListen
  readonly bindFixed: string
  readonly close: undefined
}

/** Calls `name` on the entry the page's script exposes. The entry runs in the page, so its calls to `window.orivon` carry the page's own frames. */
async function call<K extends keyof Entry> (view: Page, name: K, ...args: readonly unknown[]): Promise<Entry[K]> {
  return await view.evaluate(async ({ method, values }) => {
    const entry = (globalThis as unknown as { networkSocketsE2e: Record<string, (...a: unknown[]) => Promise<unknown>> }).networkSocketsE2e
    return await (entry[method] as (...a: unknown[]) => Promise<unknown>)(...values)
  }, { method: name, values: [...args] }) as Entry[K]
}

it('[app:sockets-are-given-back-on-reload] a port an app bound is free again for the page that reloads it', async () => {
  const view = await openApp('udp-reload',
    { net: { udp: { bind: { local: [BIND_RANGE] } } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }])
  expect(await call(view, 'bindFixed', BIND_HIGH - 1)).toBe('bound')
  await view.reload()
  await waitForPageGlobal(view, 'networkSocketsE2e')
  let answer = ''
  await waitFor(async () => (answer = await call(view, 'bindFixed', BIND_HIGH - 1)) === 'bound')
  expect(answer).toBe('bound')
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-bind-picks-granted-port] [app:udp-send-reaches-granted-peer] a dgram socket bound with no address and port 0 under a network grant gets a port in the granted range on every interface, sends to the peer the grant names and reads the reply on the same socket', async () => {
  const echo = await startEcho()
  echoes.push(echo)
  const peer = `127.0.0.1:${String(echo.port)}`
  const view = await openApp('udp-network',
    { net: { udp: { bind: { network: [BIND_RANGE] }, send: [peer] } } },
    [{ capability: 'udp.bind.network', patterns: [BIND_RANGE] }, { capability: 'udp.send', patterns: [peer] }])
  const result = await call(view, 'roundTrip', [echo.port], 'ping')
  expect(result.error, JSON.stringify(result)).toBeUndefined()
  expect(result.bound?.address, 'bound on every interface').toBe('0.0.0.0')
  expect(result.bound?.port).toBeGreaterThanOrEqual(BIND_LOW)
  expect(result.bound?.port).toBeLessThanOrEqual(BIND_HIGH)
  expect(result.sendErrors).toEqual([null])
  expect(result.reply).toEqual({ text: 'ping', address: '127.0.0.1', port: echo.port, size: 4 })
  expect(echo.received()).toBe(1)
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-bind-picks-granted-port] [app:udp-send-reaches-granted-peer] with only a local bind grant the same dgram socket is bound on loopback only, inside the granted range, and still sends and receives', async () => {
  const echo = await startEcho()
  echoes.push(echo)
  const peer = `127.0.0.1:${String(echo.port)}`
  const view = await openApp('udp-local',
    { net: { udp: { bind: { local: [BIND_RANGE] }, send: [peer] } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }, { capability: 'udp.send', patterns: [peer] }])
  const result = await call(view, 'roundTrip', [echo.port], 'ping')
  expect(result.error, JSON.stringify(result)).toBeUndefined()
  expect(result.bound?.address, 'asked for every interface, given loopback').toBe('127.0.0.1')
  expect(result.bound?.port).toBeGreaterThanOrEqual(BIND_LOW)
  expect(result.bound?.port).toBeLessThanOrEqual(BIND_HIGH)
  expect(result.reply).toEqual({ text: 'ping', address: '127.0.0.1', port: echo.port, size: 4 })
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-send-outside-grant-is-dropped] a datagram to a host and port the udp.send grant does not name, even beside a *:* pattern, reaches nobody, the socket keeps working, and the raw contract reports the refusal as denied', async () => {
  const granted = await startEcho()
  const ungranted = await startEcho()
  echoes.push(granted, ungranted)
  const peer = `127.0.0.1:${String(granted.port)}`
  const view = await openApp('udp-outside-grant',
    { net: { udp: { bind: { network: [BIND_RANGE] }, send: [peer, '*:*'] } } },
    [{ capability: 'udp.bind.network', patterns: [BIND_RANGE] }, { capability: 'udp.send', patterns: [peer, '*:*'] }])
  // The ungranted send goes first on the same socket, so the reply from the granted peer proves it was handled.
  const result = await call(view, 'roundTrip', [ungranted.port, granted.port], 'ping')
  expect(result.error, JSON.stringify(result)).toBeUndefined()
  expect(result.sendErrors, 'a dropped send is not an error, as with any UDP send').toEqual([null, null])
  expect(result.reply?.port, 'the reply came from the granted peer').toBe(granted.port)
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(ungranted.received(), 'nothing reached the peer the grant does not name').toBe(0)
  expect(granted.received()).toBe(1)

  const refusal = await call(view, 'refusal', ungranted.port)
  expect(refusal.error, JSON.stringify(refusal)).toBeUndefined()
  expect(refusal.refusal).toEqual({ address: '127.0.0.1', port: ungranted.port, code: 'denied' })
  await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
  expect(ungranted.received(), 'the raw write reached nobody either').toBe(0)
}, QA_TEST_TIMEOUT_MS)

/** What a system charges a socket's buffer for one datagram of `BURST_BYTES`: its bytes and the kernel's own record of it, rounded up. */
const DATAGRAM_CHARGE = 2560
const BURST_BYTES = 1200
/** Under the 1 MiB of datagrams the page's own queue holds, so what is lost is lost before it. */
const BURST_MOST = 800

/** The burst a socket of this system can hold when it asks for the buffer Orivon asks for. */
async function burstHeld (): Promise<number> {
  const socket = createSocket('udp4')
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
  try { socket.setRecvBufferSize(UDP_RECEIVE_BUFFER_BYTES) } catch { /* over this system's limit: it keeps its own */ }
  const bytes = socket.getRecvBufferSize()
  await new Promise<void>((resolve) => { socket.close(() => { resolve() }) })
  return Math.min(BURST_MOST, Math.floor(bytes / DATAGRAM_CHARGE))
}

/** Holds the main process still while `run` runs, so nothing it does then reads a socket. */
async function whileMainIsBusy (run: () => Promise<void>): Promise<void> {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-busy-'))
  const [held, release] = [join(folder, 'held'), join(folder, 'release')]
  try {
    const busy = app.evaluate((_electron, [heldFile, releaseFile]) => {
      const fs = process.getBuiltinModule('node:fs')
      const cell = new Int32Array(new SharedArrayBuffer(4))
      fs.writeFileSync(heldFile, '')
      for (const end = Date.now() + 20_000; !fs.existsSync(releaseFile) && Date.now() < end;) Atomics.wait(cell, 0, 0, 5)
    }, [held, release] as const)
    expect(await waitFor(() => existsSync(held)), 'the main process is held').toBe(true)
    try { await run() } finally { writeFileSync(release, ''); await busy }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

it('[app:udp-burst-waits-for-a-busy-browser] datagrams that arrive together while the browser is busy are all delivered, as many as the system lets one socket hold', async () => {
  const view = await openApp('udp-burst',
    { net: { udp: { bind: { local: [BIND_RANGE] } } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }])
  const count = await burstHeld()
  const port = await call(view, 'bindForBurst', count)
  const sender = await startEcho()
  echoes.push(sender)
  await whileMainIsBusy(async () => {
    const payload = new Uint8Array(BURST_BYTES)
    for (let sent = 0; sent < count; sent += 1) {
      await new Promise<void>((resolve, reject) => { sender.socket.send(payload, port, '127.0.0.1', (error) => { if (error === null) resolve(); else reject(error) }) })
    }
  })
  expect(await call(view, 'burstReceived')).toEqual({ received: count })
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-datagram-takes-its-own-hop-limit] a datagram that names a ttl is delivered, one naming a ttl outside 1 to 255 is not sent and is reported as invalid, and the socket keeps working', async () => {
  const echo = await startEcho()
  echoes.push(echo)
  const peer = `127.0.0.1:${String(echo.port)}`
  const view = await openApp('udp-ttl',
    { net: { udp: { bind: { local: [BIND_RANGE] }, send: [peer] } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }, { capability: 'udp.send', patterns: [peer] }])
  const result = await call(view, 'ttlSends', echo.port)
  expect(result.error, JSON.stringify(result)).toBeUndefined()
  expect(result.refusal).toEqual({ address: '127.0.0.1', port: echo.port, code: 'invalid' })
  expect(result.replies).toEqual(['low', 'plain'])
  expect(echo.received(), 'the refused datagram never left').toBe(2)
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-steady-send-stays-open] a socket that sends without pause for longer than the silence limit, and keeps being answered, stays open', async () => {
  const echo = await startEcho()
  echoes.push(echo)
  const peer = `127.0.0.1:${String(echo.port)}`
  const view = await openApp('udp-steady',
    { net: { udp: { bind: { local: [BIND_RANGE] }, send: [peer] } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }, { capability: 'udp.send', patterns: [peer] }])
  expect(await call(view, 'steadySends', echo.port)).toEqual({ sent: true })
}, QA_TEST_TIMEOUT_MS)

it('[app:local-addresses-need-a-network-grant] under a udp.bind.network grant a page reads the addresses of this computer a peer could use, and nothing else about its network cards; with only a local bind grant it is denied', async () => {
  const expected = reachableAddresses(networkInterfaces()).map((entry) => entry.address).sort()
  const network = await openApp('addresses-network',
    { net: { udp: { bind: { network: [BIND_RANGE] } } } },
    [{ capability: 'udp.bind.network', patterns: [BIND_RANGE] }])
  const told = await call(network, 'localAddresses')
  expect(told.code, JSON.stringify(told)).toBeUndefined()
  const entries = (told.addresses ?? []) as ReadonlyArray<{ address: string }>
  expect(entries.map((entry) => entry.address).sort()).toEqual(expected)
  for (const entry of entries) expect(Object.keys(entry).sort()).toEqual(['address', 'family'])

  const local = await openApp('addresses-local',
    { net: { udp: { bind: { local: [BIND_RANGE] } } } },
    [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }])
  expect(await call(local, 'localAddresses')).toEqual({ code: 'denied' })
}, QA_TEST_TIMEOUT_MS)

it('[app:tcp-listen-any-interface-accepts-connections] net.createServer().listen(0) with no host under a network listen grant gets a port in the granted range on every interface and accepts a connection from another program', async () => {
  const view = await openApp('tcp-network',
    { net: { tcp: { listen: { network: [BIND_RANGE] } } } },
    [{ capability: 'tcp.listen.network', patterns: [BIND_RANGE] }])
  const listening = await call(view, 'listenAnywhere')
  expect(listening.error, JSON.stringify(listening)).toBeUndefined()
  // Every interface: `::`, which takes both families as Node's does, or `0.0.0.0` where the shim listens on IPv4 alone.
  expect(['::', '0.0.0.0'], 'listening on every interface').toContain(listening.address?.address)
  const port = listening.address?.port ?? 0
  expect(port).toBeGreaterThanOrEqual(BIND_LOW)
  expect(port).toBeLessThanOrEqual(BIND_HIGH)
  const greeting = await new Promise<string>((resolve, reject) => {
    const socket = connect(port, '127.0.0.1')
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.once('end', () => { resolve(text) })
    socket.once('error', reject)
  })
  expect(greeting).toBe('hello from the page')
  await call(view, 'close')
}, QA_TEST_TIMEOUT_MS)
