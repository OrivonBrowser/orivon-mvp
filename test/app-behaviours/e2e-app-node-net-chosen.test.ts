// A bundled Node program that names its end of the network, through the shim, the preload, the broker and real
// sockets: `listen` and `bind` on one of this computer's addresses, `connect` from a port of its own,
// `resetAndDestroy()` over TCP and TLS from the page and a `worker_threads` thread (a Web Worker), and two sockets
// in a multicast group, whose datagrams have a time to live of 1.
//
// Where a system differs: macOS has no 127.0.0.2, so it is `EADDRNOTAVAIL` there; macOS asks the person before a
// program sends to the local network, and nobody answers a test, so no group is heard there. A computer with no
// network card but loopback has no address of its own to listen on and no link to join a group on. Each part left
// out is named in the output.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-net-chosen.test.ts
import { createSocket } from 'node:dgram'
import { connect, createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { networkInterfaces } from 'node:os'
import { createServer as createTlsServer } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Manifest } from '../../src/contracts/index.js'
import { generateSelfSignedFixture } from '../../src/broker/adapters/tests/tls-adapter.test-helpers.js'
import { reachableCards } from '../../src/broker/policy/local-addresses.js'
import { bundleForApp, serveApp } from '../node-runtime/pinned-app.js'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { grantApp } from './app-behaviour-support.js'

const ORIGIN = 'https://node-net-chosen-e2e.orivon.test'
const TITLE = 'node net chosen fixture'
const RANGE = '47500-47600'
const GROUP = '239.255.77.79'
const card = reachableCards(networkInterfaces()).flatMap((one) => one.addresses).find((one) => one.family === 'IPv4')?.address
const MACOS = process.platform === 'darwin'

let app: ElectronApplication
let view: Page
let manifest: Manifest
/** What each connection a fixture server took ended with, per server. */
const ends: Record<'tcp' | 'tls', string[]> = { tcp: [], tls: [] }
/** The port each connection to the TCP server came from. */
const from: number[] = []
const servers: Server[] = []
const ports: Record<'tcp' | 'tls', number> = { tcp: 0, tls: 0 }

function watch (kind: 'tcp' | 'tls', socket: Socket): void {
  socket.on('error', (error: NodeJS.ErrnoException) => { ends[kind].push(String(error.code)) })
  socket.on('end', () => { ends[kind].push('end') })
  socket.resume()
  socket.write('spoken')
}

async function start (server: Server): Promise<number> {
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

const entry = async (file: string, format: 'iife' | 'esm'): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(file, import.meta.url)), format)

beforeAll(async () => {
  ports.tcp = await start(createServer((socket) => { from.push(socket.remotePort!); watch('tcp', socket) }))
  ports.tls = await start(createTlsServer(generateSelfSignedFixture(), (socket) => { watch('tls', socket) }))

  const files = {
    '/index.html': new TextEncoder().encode(`<!doctype html><title>${TITLE}</title><body><script src="/app.js"></script></body>`),
    '/app.js': await entry('./node-net-chosen-entry.ts', 'iife'),
    '/thread.js': await entry('./node-net-chosen-thread.ts', 'esm')
  }
  const connectTo = [`127.0.0.1:${String(ports.tcp)}`]
  const connectSecureTo = [`127.0.0.1:${String(ports.tls)}`]
  manifest = {
    orivonApiVersion: 0, id: 'app.orivon.node-net-chosen-e2e', name: TITLE, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'thread.js'],
    capabilities: { net: { https: { connect: connectSecureTo }, tcp: { connect: connectTo, listen: { local: [RANGE], network: [RANGE] } }, udp: { bind: { local: [RANGE], network: [RANGE] }, discovery: true } } }
  }
  const launched = await launchShell()
  app = launched.app
  expect(await serveApp(app, ORIGIN, manifest, 'tcp.connect', files, connectTo, [
    { capability: 'https.connect', patterns: connectSecureTo },
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'tcp.listen.network', patterns: [RANGE] },
    { capability: 'udp.bind.local', patterns: [RANGE] },
    { capability: 'udp.bind.network', patterns: [RANGE] }
  ])).toEqual({ granted: true, registered: true })
  view = await navigateToFixture(app, `${ORIGIN}/`, TITLE)
  await waitForPageGlobal(view, 'probe')
}, 180_000)

afterAll(async () => {
  await closeElectronApp(app)
  for (const server of servers) server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const probe = async (name: string, ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => unknown> }).probe[call as string]!(...(values as unknown[])), [name, args] as const)

/** What a program outside the browser reads from `address`:`port` over TCP, or the error code. */
async function read (address: string, port: number): Promise<string> {
  return await new Promise((resolve) => {
    const socket = connect(port, address)
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.once('end', () => { resolve(text) })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
}

/** A datagram from a program outside the browser to `address`:`port`. */
async function tell (address: string, port: number): Promise<void> {
  const socket = createSocket('udp4')
  await new Promise<void>((resolve) => { socket.send('told', port, address, () => { resolve() }) })
  socket.close()
}

it('[app:node-net-listen-and-bind-on-a-chosen-address] listen and bind open the one address named, of this computer, and one that is not its own is EADDRNOTAVAIL', async () => {
  if (card === undefined) console.warn('not run: this computer has no address but loopback to listen on')
  for (const address of [...(card === undefined ? [] : [card]), ...(MACOS ? [] : ['127.0.0.2'])]) {
    const listened = await probe('listen', address) as AddressInfo
    expect(listened).toMatchObject({ address, family: 'IPv4' })
    expect(await read(address, listened.port), address).toBe('hello')
    // Only that address: the same port on 127.0.0.1 is not this server.
    expect(await read('127.0.0.1', listened.port), address).toBe('ECONNREFUSED')
    const bound = await probe('bind', address) as AddressInfo
    expect(bound).toMatchObject({ address, family: 'IPv4' })
    await tell(address, bound.port)
    await expect.poll(async () => await probe('heardSoFar'), { timeout: 10_000, message: address }).toEqual(['told'])
  }
  for (const address of ['10.99.99.99', ...(MACOS ? ['127.0.0.2'] : [])]) {
    expect([await probe('listen', address), await probe('bind', address)], address).toEqual(['EADDRNOTAVAIL', 'EADDRNOTAVAIL'])
  }
  await probe('closeAll')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-net-connect-from-a-chosen-port] net.connect({ localPort }) is the port the server sees, and a taken one is EADDRINUSE', async () => {
  const free = createServer()
  await new Promise<void>((resolve) => { free.listen(0, '127.0.0.1', resolve) })
  const localPort = (free.address() as AddressInfo).port
  await new Promise<void>((resolve) => { free.close(() => { resolve() }) })

  from.length = 0
  expect(await probe('connectFrom', ports.tcp, localPort)).toEqual({ localPort })
  await expect.poll(() => from).toEqual([localPort])
  expect(await probe('connectFrom', ports.tcp, localPort)).toEqual({ code: 'EADDRINUSE', syscall: 'bind' })
  expect(from).toEqual([localPort])
  await probe('closeAll')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-net-reset-and-destroy] resetAndDestroy() gives the other side ECONNRESET, over TCP and TLS, from the page and from a thread', async () => {
  const seen: Record<string, unknown> = {}
  for (const place of ['reset', 'resetFromThread']) {
    for (const kind of ['tcp', 'tls'] as const) {
      ends[kind].length = 0
      const app = await probe(place, kind, ports[kind])
      await expect.poll(() => ends[kind].length, { timeout: 10_000, message: `${place} ${kind}: the server saw no end; the app saw ${String(app)}` }).toBeGreaterThan(0)
      seen[`${place} ${kind}`] = { app, server: ends[kind][0] }
    }
  }
  const reset = { app: 'closed', server: 'ECONNRESET' }
  expect(seen).toEqual({ 'reset tcp': reset, 'reset tls': reset, 'resetFromThread tcp': reset, 'resetFromThread tls': reset })
}, QA_TEST_TIMEOUT_MS)

it('[app:node-dgram-multicast-needs-its-grant] without net.udp.discovery addMembership throws EACCES', async () => {
  expect(await probe('join', GROUP, card)).toBe('EACCES')
}, QA_TEST_TIMEOUT_MS)

it('[app:node-dgram-multicast-both-ways] with net.udp.discovery two sockets join a group and hear each other, loopback on', async () => {
  await grantApp(app, ORIGIN, manifest, [{ capability: 'udp.discovery', patterns: [] }])
  if (card === undefined || MACOS) {
    console.warn(MACOS ? 'not run: macOS asks the person before the multicast datagrams, and nobody answers' : 'not run: no network card, so no link to join a group on')
    return
  }
  expect(await probe('hear', GROUP, card)).toEqual([['from the second'], ['from the first']])
}, QA_TEST_TIMEOUT_MS)
