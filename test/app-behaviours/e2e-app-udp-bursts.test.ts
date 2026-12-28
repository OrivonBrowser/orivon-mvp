// An app that moves bytes over UDP sends and hears thousands of small datagrams back to back. Several of them cross between
// the page and the broker as one message, and this proves through the real shell that nothing shows of that: none is lost
// while both sides keep up, each comes as it was sent and in its place, and a grant that is withdrawn in the middle of a
// burst stops the next one.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-udp-bursts.test.ts
import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'
import type { Orivon } from '../../src/contracts/index.js'

const BIND_RANGE = '47200-47300'
const BURST = 5_000
/** Datagrams on their way at once: what a system's smallest usual buffer holds (212 KiB on Linux, 2.3 KiB a datagram), or this test's own peer would lose some. */
const WINDOW = 64

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []
const peers: Socket[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all(peers.map(async (peer) => { await new Promise<void>((resolve) => { peer.close(() => { resolve() }) }) }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A plain socket of this process, telling `heard` the number each datagram starts with. */
async function startPeer (heard: (number: number, data: Buffer, from: AddressInfo, peer: Socket) => void): Promise<number> {
  const peer = createSocket('udp4')
  peers.push(peer)
  peer.on('message', (data, from) => { heard(data.readUInt32BE(0), data, from as unknown as AddressInfo, peer) })
  await new Promise<void>((resolve) => { peer.bind(0, '127.0.0.1', resolve) })
  return (peer.address() as AddressInfo).port
}

/** Serves an empty page that may bind on loopback and send to `port`, and opens it. `sendGrant` is the id of the second. */
async function openApp (id: string, port: number): Promise<{ server: AppServer, view: Page, sendGrant: string }> {
  const server = await startAppServer()
  servers.push(server)
  const send = [`127.0.0.1:${String(port)}`]
  const manifest = appManifest(id, { net: { udp: { bind: { local: [BIND_RANGE] }, send } } })
  await grantApp(app, server.origin, manifest, [{ capability: 'udp.bind.local', patterns: [BIND_RANGE] }])
  const sendGrant = await app.evaluate(async (_electron, request) => {
    const { id } = await (globalThis as unknown as { __orivonDevGrant: (request: unknown) => Promise<{ id: string }> }).__orivonDevGrant(request)
    return id
  }, { origin: server.origin, manifest, capability: 'udp.send', patterns: send })
  return { server, view: await visit(app, chrome, `${server.origin}/`), sendGrant }
}

it('[app:udp-burst-comes-whole-and-in-order] a page that sends 5,000 datagrams of many sizes back to back, never more than a window ahead of their echoes, gets every one back as it was sent and in order', async () => {
  let inOrder = true
  let next = 0
  const port = await startPeer((number, data, from, peer) => {
    inOrder &&= number === next
    next = number + 1
    peer.send(data, from.port, from.address)
  })
  const { server, view } = await openApp('udp-burst', port)
  const result = await pageCall(server, view, async (to: number, count: number, window: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const socket = await net.udpBind({ port: 0 })
    const writer = socket.writable.getWriter()
    const reader = socket.readable.getReader()
    const sizeOf = (number: number): number => 4 + (number * 37) % 1200
    let [heard, wrong, sent] = [0, 0, 0]
    let wake = (): void => {}
    const reading = (async () => {
      while (heard < count) {
        const { done, value } = await reader.read()
        if (done) return
        const { data, address, port: from, family } = value
        const right = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0) === heard && data.byteLength === sizeOf(heard) &&
          data.subarray(4).every((byte) => byte === (heard & 255)) && address === '127.0.0.1' && from === to && family === 'IPv4'
        if (!right) wrong++
        heard++
        wake()
      }
    })()
    // One buffer for all of them: a write that is answered has taken its bytes.
    const buffer = new Uint8Array(1204)
    while (sent < count) {
      if (sent - heard >= window) {
        const moved = await Promise.race([new Promise<boolean>((resolve) => { wake = () => { resolve(true) } }), new Promise<boolean>((resolve) => { setTimeout(() => { resolve(false) }, 5_000) })])
        if (!moved) break
        continue
      }
      new DataView(buffer.buffer).setUint32(0, sent)
      buffer.fill(sent & 255, 4)
      await writer.write({ data: buffer.subarray(0, sizeOf(sent)), address: '127.0.0.1', port: to, family: 'IPv4' })
      sent++
    }
    await Promise.race([reading, new Promise((resolve) => { setTimeout(resolve, 5_000) })])
    const { droppedInbound, droppedOutbound } = socket
    await socket.close()
    return { sent, heard, wrong, droppedInbound, droppedOutbound }
  }, port, BURST, WINDOW)
  expect(result).toEqual({ sent: BURST, heard: BURST, wrong: 0, droppedInbound: 0, droppedOutbound: 0 })
  expect(inOrder, 'the peer heard them in order').toBe(true)
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-revoke-stops-a-burst] withdrawing `udp.send` in the middle of a burst stops the next datagram: the peer hears no more, what it heard has no gap, and the page is told of each refusal as `denied` on a socket that stays open', async () => {
  const heard: number[] = []
  const port = await startPeer((number) => { heard.push(number) })
  const { server, view, sendGrant } = await openApp('udp-revoke', port)
  await pageCall(server, view, async (to: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const socket = await net.udpBind({ port: 0 })
    const writer = socket.writable.getWriter()
    const told = { sent: 0, refused: 0, codes: [] as string[], failed: '' }
    Object.assign(window, { burst: { told, socket } })
    void (async () => {
      for await (const { code } of socket.refusals as unknown as AsyncIterable<{ code: string }>) if (!told.codes.includes(code)) told.codes.push(code)
    })().catch(() => {})
    void (async () => {
      for (;;) {
        const data = new Uint8Array(200)
        new DataView(data.buffer).setUint32(0, told.sent)
        await writer.write({ data, address: '127.0.0.1', port: to, family: 'IPv4' })
        told.sent++
        // A few at a time, so that the peer keeps up and a gap could only be one the browser made.
        if (told.sent % 40 === 0) await new Promise((resolve) => { setTimeout(resolve, 1) })
      }
    })().catch((error: unknown) => { told.failed = String(error) })
  }, port)
  expect(await waitFor(() => heard.length > 1_000, 20_000), 'the burst is under way').toBe(true)

  await app.evaluate(async (_electron, { origin, id }) => {
    const revoke = (globalThis as unknown as { __orivonDevRevoke?: (origin: string, id: string) => Promise<void> }).__orivonDevRevoke
    if (revoke === undefined) throw new Error('the developer-only revoke hook is not in this build')
    await revoke(origin, id)
  }, { origin: server.origin, id: sendGrant })
  // What had left before is still on its way through the system.
  await delay(ABSENCE_SETTLE_MS)
  const atRevoke = heard.length
  const before = await view.evaluate(() => (window as unknown as { burst: { told: { sent: number } } }).burst.told.sent)
  expect(await waitFor(async () => await view.evaluate(() => (window as unknown as { burst: { told: { sent: number } } }).burst.told.sent) > before + 1_000, 20_000), 'the page goes on writing').toBe(true)
  const after = await view.evaluate(() => {
    const { told, socket } = (window as unknown as { burst: { told: { codes: string[], failed: string }, socket: { droppedOutbound: number } } }).burst
    return { codes: told.codes, failed: told.failed, refusedMany: socket.droppedOutbound > 1_000 }
  })
  expect(heard.length, 'nothing more reached the peer').toBe(atRevoke)
  expect(heard).toEqual(Array.from({ length: atRevoke }, (_, i) => i))
  expect(after).toEqual({ codes: ['denied'], failed: '', refusedMany: true })
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-burst-leaves-room-for-another-app] while one app sends and hears datagrams without pause, another app\'s datagrams still go out and come back, none of them waiting for the first app to pause', async () => {
  const echo = (_number: number, data: Buffer, from: AddressInfo, peer: Socket): void => { peer.send(data, from.port, from.address) }
  const [busyPort, quietPort] = [await startPeer(echo), await startPeer(echo)]
  const busy = await openApp('udp-busy', busyPort)
  await pageCall(busy.server, busy.view, async (to: number, window: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const socket = await net.udpBind({ port: 0 })
    const writer = socket.writable.getWriter()
    const reader = socket.readable.getReader()
    const told = { heard: 0 }
    Object.assign(globalThis, { busy: told })
    const data = new Uint8Array(1200)
    const send = (): void => { writer.write({ data, address: '127.0.0.1', port: to, family: 'IPv4' }).catch(() => {}) }
    for (let i = 0; i < window; i++) send()
    void (async () => { for (;;) { if ((await reader.read()).done) return; told.heard++; send() } })().catch(() => {})
  }, busyPort, WINDOW)
  // The other app in a tab of its own: an address opened in this one would end what runs here.
  const tabs = app.windows().length
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { newTab: () => void } }).orivonShell.newTab() })
  expect(await waitFor(() => app.windows().length > tabs), 'a second tab opened').toBe(true)
  const quiet = await openApp('udp-quiet', quietPort)
  const heardByBusy = async (): Promise<number> => await busy.view.evaluate(() => (globalThis as unknown as { busy: { heard: number } }).busy.heard)
  const before = await heardByBusy()
  const rounds = await pageCall(quiet.server, quiet.view, async (to: number) => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const socket = await net.udpBind({ port: 0 })
    const writer = socket.writable.getWriter()
    const reader = socket.readable.getReader()
    const took: number[] = []
    for (let i = 0; i < 200; i++) {
      const from = performance.now()
      await writer.write({ data: new Uint8Array(4), address: '127.0.0.1', port: to, family: 'IPv4' })
      await reader.read()
      took.push(performance.now() - from)
    }
    await socket.close()
    return took.sort((a, b) => a - b)
  }, quietPort)
  const during = await heardByBusy() - before
  console.log(`beside ${during} datagrams of another app, a round trip took ${(rounds[100] ?? 0).toFixed(1)} ms, at most ${(rounds[199] ?? 0).toFixed(1)} ms`)
  expect(during, 'the first app was busy all the while').toBeGreaterThan(200)
  expect(rounds).toHaveLength(200)
  expect(rounds[100], 'the middle round trip, in ms').toBeLessThan(100)
}, QA_TEST_TIMEOUT_MS)
