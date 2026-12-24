// A bundled Node program's `net.createServer().listen(0)`, with no host, and its `udp6` `dgram` socket, through the
// shim, the preload, the broker and real sockets on both loopback addresses. What the program reads of the listener
// and of each peer is compared with what Node itself answers for the same server. A computer with no ::1 fails by name.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-node-net-families.test.ts
import { createSocket } from 'node:dgram'
import { connect, createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { networkInterfaces } from 'node:os'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { bundleForApp } from '../node-runtime/pinned-app.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { appManifest, grantApp, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'

const IPV6 = Object.values(networkInterfaces()).some((list) => list?.some((one) => one.address === '::1') === true)
const RANGE = '47300-47400'
const PAGE = '<!doctype html><title>node net</title><body><script src="/app.js"></script></body>'

let app: ElectronApplication | undefined
let view: Page
let server: AppServer | undefined
const peer = IPV6 ? createSocket('udp6') : undefined
const heardByPeer: string[] = []
let peerPort = 0

beforeAll(async () => {
  if (peer === undefined) return
  peer.on('message', (data) => { heardByPeer.push(data.toString()) })
  await new Promise<void>((resolve) => { peer.bind(0, '::1', resolve) })
  peerPort = peer.address().port
  const script = new TextDecoder().decode(await bundleForApp(fileURLToPath(new URL('./node-net-families-entry.ts', import.meta.url))))
  server = await startAppServer({ '/': { type: 'text/html; charset=utf-8', body: PAGE }, '/app.js': { type: 'text/javascript', body: script } })
  const launched = await launchShell()
  app = launched.app
  const send = `[::1]:${String(peerPort)}`
  const capabilities = { net: { tcp: { listen: { local: [RANGE], network: [RANGE] } }, udp: { bind: { local: [RANGE], network: [RANGE] }, send: [send] } } }
  await grantApp(app, server.origin, appManifest('node-net-families', capabilities), [
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'tcp.listen.network', patterns: [RANGE] },
    { capability: 'udp.bind.local', patterns: [RANGE] },
    { capability: 'udp.bind.network', patterns: [RANGE] },
    { capability: 'udp.send', patterns: [send] }
  ])
  view = await visit(app, launched.chrome, `${server.origin}/`)
  await view.waitForFunction(() => (window as unknown as { probe?: unknown }).probe !== undefined)
}, 180_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await server?.close()
  peer?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

const probe = async (name: 'listen' | 'bind' | 'send' | 'heard', ...args: unknown[]): Promise<unknown> =>
  await view.evaluate(async ([call, values]) => await (window as unknown as { probe: Record<string, (...a: unknown[]) => unknown> }).probe[call as string]!(...(values as unknown[])), [name, args] as const)

/** What the server at `host`:`port` writes before it closes, or the error code. */
async function read (host: string, port: number): Promise<unknown> {
  return await new Promise((resolve) => {
    const socket = connect(port, host)
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.once('end', () => { resolve(JSON.parse(text) as unknown) })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
}

it('[app:node-net-server-with-no-host-takes-both-families] a server listening with no host answers on 127.0.0.1 and ::1, and names itself and each peer as Node does', async () => {
  expect(IPV6, 'this computer has no ::1').toBe(true)
  const node = createServer((socket) => { socket.end(JSON.stringify({ address: socket.remoteAddress, family: socket.remoteFamily })) })
  await new Promise<void>((resolve) => { node.listen(0, resolve) })
  const own = node.address() as AddressInfo
  const asNode = { address: own.address, family: own.family, v4: await read('127.0.0.1', own.port), v6: await read('::1', own.port) }
  await new Promise<void>((resolve) => { node.close(() => { resolve() }) })

  const bound = await probe('listen') as AddressInfo
  expect(bound.port).toBeGreaterThanOrEqual(47300)
  expect({ address: bound.address, family: bound.family, v4: await read('127.0.0.1', bound.port), v6: await read('::1', bound.port) }).toEqual(asNode)
}, QA_TEST_TIMEOUT_MS)

it('[app:node-dgram-udp6-both-ways] a udp6 socket sends to ::1, hears from it with an IPv6 sender, and answers', async () => {
  expect(IPV6, 'this computer has no ::1').toBe(true)
  const bound = await probe('bind') as AddressInfo
  expect({ address: bound.address, family: bound.family }).toEqual({ address: '::', family: 'IPv6' })
  expect(await probe('send', 'from the app', peerPort, '::1')).toBe('sent')
  await expect.poll(() => heardByPeer).toEqual(['from the app'])
  await new Promise<void>((resolve) => { peer!.send('from the peer', bound.port, '::1', () => { resolve() }) })
  await expect.poll(async () => await probe('heard')).toEqual([{ text: 'from the peer', address: '::1', family: 'IPv6', port: peerPort }])
  await expect.poll(() => heardByPeer).toEqual(['from the app', 'answered'])
}, QA_TEST_TIMEOUT_MS)
