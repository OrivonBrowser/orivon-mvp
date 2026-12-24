// An app that listens on one address of its choosing, leaves from a port of its choosing, and cuts a
// connection whose other side has stopped reading. This proves those calls through the real shell: the
// page's `window.orivon`, the preload, the port relay, the broker's grant check and real loopback
// sockets. The far end of each connection is this process.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-socket-options.test.ts
import { connect, createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Orivon, TcpSocket } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

const RANGE = '47400-47500'

let app: ElectronApplication
let chrome: Page
let server: AppServer
let view: Page
/** Reads nothing, so what the app writes to it backs up. */
const peer = createServer({ pauseOnConnect: true })
const accepted: Socket[] = []
let target: number

beforeAll(async () => {
  peer.on('connection', (socket) => { socket.on('error', () => {}); accepted.push(socket) })
  await new Promise<void>((resolve) => { peer.listen(0, '127.0.0.1', resolve) })
  target = (peer.address() as AddressInfo).port
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  server = await startAppServer()
  const connectTo = `127.0.0.1:${String(target)}`
  await grantApp(app, server.origin, appManifest('socket-options', { net: { tcp: { listen: { local: [RANGE] }, connect: [connectTo] } } }), [
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'tcp.connect', patterns: [connectTo] }
  ])
  view = await visit(app, chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  for (const socket of accepted) socket.destroy()
  peer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function freePort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '0.0.0.0', resolve) })
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

async function reaches (host: string, port: number): Promise<string> {
  return await new Promise((resolve) => {
    const socket = connect(port, host, () => { socket.destroy(); resolve('connected') })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
}

/** An address of this computer other than 127.0.0.1. macOS has no other in 127.0.0.0/8 unless the person added one. */
const CHOSEN = process.platform === 'darwin' ? '::1' : '127.0.0.2'

it('[app:listen-opens-one-chosen-address] a listener opened with an address is reached there and not on 127.0.0.1, and an address the scope does not allow is unreachable', async () => {
  const result = await pageCall(server, view, async (address: string) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const listener = await orivon.net.listen({ port: 0, address })
    void listener.connections.getReader().read()
    let refused: unknown
    try { await orivon.net.listen({ port: 0, address: '192.0.2.1' }) } catch (error) { refused = { code: (error as { code: string }).code, platformCode: (error as { platformCode: string }).platformCode } }
    return { address: listener.localAddress, port: listener.localPort, refused }
  }, CHOSEN)

  expect(result.address).toBe(CHOSEN)
  expect(result.refused).toEqual({ code: 'unreachable', platformCode: 'EADDRNOTAVAIL' })
  expect(await reaches(CHOSEN, result.port)).toBe('connected')
  expect(await reaches('127.0.0.1', result.port)).toBe('ECONNREFUSED')
}, QA_TEST_TIMEOUT_MS)

it('[app:connect-leaves-from-a-chosen-port] a connection made with localPort arrives from that port, and the same port to the same place again is refused as in use', async () => {
  const localPort = await freePort()
  const before = accepted.length
  const result = await pageCall(server, view, async (to: number, from: number) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const socket = await orivon.net.connect({ host: '127.0.0.1', port: to, localPort: from })
    let again: unknown
    try { await orivon.net.connect({ host: '127.0.0.1', port: to, localPort: from }) } catch (error) { again = { code: (error as { code: string }).code, platformCode: (error as { platformCode: string }).platformCode } }
    ;(window as unknown as { held: TcpSocket }).held = socket
    return { port: socket.localPort, again }
  }, target, localPort)

  expect(result).toEqual({ port: localPort, again: { code: 'limit', platformCode: 'EADDRINUSE' } })
  await expect.poll(() => accepted.length).toBeGreaterThan(before)
  // Asked while the connection stands: after a reset the system no longer knows where it came from.
  expect(accepted[before]?.remotePort).toBe(localPort)
  await pageCall(server, view, async () => { await (window as unknown as { held: TcpSocket }).held.reset?.() })
}, QA_TEST_TIMEOUT_MS)

it('[app:socket-reset-cuts-a-stalled-connection] reset() reaches a peer that has stopped reading as a reset while a write is still under way', async () => {
  const before = accepted.length
  const stalled = await pageCall(server, view, async (to: number) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const socket = await orivon.net.connect({ host: '127.0.0.1', port: to })
    let outcome = 'pending'
    const write = socket.writable.getWriter().write(new Uint8Array(32 * 1024 * 1024))
    const settled = write.then(() => { outcome = 'written' }, (error: { code: string }) => { outcome = error.code })
    await new Promise((resolve) => { setTimeout(resolve, 500) })
    ;(window as unknown as { held: unknown }).held = { socket, settled, outcome: () => outcome }
    return outcome
  }, target)
  expect(stalled).toBe('pending')
  await expect.poll(() => accepted.length).toBeGreaterThan(before)

  const after = await pageCall(server, view, async () => {
    const { socket, settled, outcome } = (window as unknown as { held: { socket: TcpSocket, settled: Promise<void>, outcome: () => string } }).held
    await socket.reset?.()
    const closed = await socket.closed.then(() => 'closed', (error: { code: string }) => error.code)
    // The write's own rejection may be delivered after `closed`'s.
    await settled
    return { closed, write: outcome() }
  })
  expect(after).toEqual({ closed: 'reset', write: 'reset' })

  // This peer reads nothing, so it learns of the end when it next writes. That it is a reset is the next test's.
  const other = accepted[before] as Socket
  await expect.poll(async () => await new Promise<string>((resolve) => {
    other.write('x', (error) => { resolve((error as NodeJS.ErrnoException | null | undefined)?.code ?? 'sent') })
  }), { timeout: 1000, interval: 100 }).not.toBe('sent')
}, QA_TEST_TIMEOUT_MS)

it('[app:socket-reset-cuts-a-stalled-connection] reset() and writable.abort() reach a peer that reads as a reset, never as an ordinary end, with nothing pending', async () => {
  const seen: string[] = []
  for (const how of ['reset', 'abort', 'close'] as const) {
    const at = accepted.length
    await pageCall(server, view, async (to: number) => {
      const orivon = (window as unknown as { orivon: Orivon }).orivon
      const socket = await orivon.net.connect({ host: '127.0.0.1', port: to })
      socket.closed.catch(() => {})
      const writer = socket.writable.getWriter()
      await writer.write(new Uint8Array([1]))
      ;(window as unknown as { held: unknown }).held = { socket, writer }
    }, target)
    await expect.poll(() => accepted.length).toBeGreaterThan(at)

    // The byte is read before the cut: libuv reports a reset that finds unread bytes as an ordinary end.
    const other = accepted[at] as Socket
    const ended = new Promise<string>((resolve) => {
      other.once('end', () => { resolve('end') })
      other.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
    })
    await new Promise<void>((resolve) => { other.once('data', () => { resolve() }); other.resume() })

    await pageCall(server, view, async (way: 'reset' | 'abort' | 'close') => {
      const { socket, writer } = (window as unknown as { held: { socket: TcpSocket, writer: WritableStreamDefaultWriter<Uint8Array> } }).held
      if (way === 'reset') await socket.reset?.()
      else if (way === 'abort') await writer.abort().catch(() => {})
      else await socket.close()
    }, how)
    seen.push(await ended)
  }
  expect(seen).toEqual(['ECONNRESET', 'ECONNRESET', 'end'])
}, QA_TEST_TIMEOUT_MS)
