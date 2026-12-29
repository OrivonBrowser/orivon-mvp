// An installed app on a SOCKS5 tunnel that carries no UDP asks a DNS question over `orivon.net.udpBind`, as a resolver of its own does: the question is asked of the same address over TCP through
// the tunnel and answered as a datagram from there. A datagram to any other port is refused. The name server is a stand-in only the tunnel's fixture can name; the address the app asks is a real
// resolver's, which the fixture never reaches.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-routed-dns.test.ts
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Manifest } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, waitForPageGlobal } from '../support/e2e-helpers.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { serveApp } from '../node-runtime/pinned-app.js'
import { seedTunnel } from '../web3/local-node-route-support.js'

const ORIGIN = 'https://routed-dns-e2e.orivon.test'
const PORTS = '47400-47499'
const SEND = ['1.1.1.1:53', '1.1.1.1:5353']

/** A header and one question's worth of bytes under the id the test reads back. */
const QUESTION = [0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1]

/** Sends the question to `port` of the resolver and says what came back: an answer's source and first bytes, or the refusal. */
const SCRIPT = `globalThis.routedDnsE2e = async (port) => {
  const socket = await window.orivon.net.udpBind({ port: 0, scope: 'local' })
  try {
    const writer = socket.writable.getWriter()
    await writer.write({ data: new Uint8Array(${JSON.stringify(QUESTION)}), address: '1.1.1.1', port, family: 'IPv4' })
    const answer = socket.readable.getReader().read().then(({ value }) => ({ from: value.address + ':' + value.port, head: Array.from(value.data.slice(0, 4)) }))
    const refusal = socket.refusals.getReader().read().then(({ value }) => ({ refused: value.code }))
    const silence = new Promise((resolve) => { setTimeout(() => { resolve({ silent: true }) }, 15000) })
    return await Promise.race([answer, refusal, silence])
  } finally {
    await socket.close().catch(() => {})
  }
}`

let app: ElectronApplication | undefined
let socks: Socks5Fixture | undefined
const asked: number[][] = []
const server = createServer((socket) => {
  socket.on('error', () => {})
  socket.once('data', (chunk) => {
    const question = chunk.subarray(2)
    asked.push([...question])
    const answer = Buffer.from(question)
    answer[2] = 0x81
    const length = Buffer.alloc(2)
    length.writeUInt16BE(answer.length)
    socket.end(Buffer.concat([length, answer]))
  })
})

afterAll(async () => {
  await app?.close().catch(() => {})
  await socks?.close()
  server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:routed-app-asks-dns-through-a-tunnel-without-udp] a DNS question over UDP is answered through a tunnel that carries TCP only, and a datagram to another port is refused', async () => {
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const fixture = await startSocks5Fixture({ noUdp: true, preferAuth: true, refuseUnmapped: true, names: { '1.1.1.1:53': { host: '127.0.0.1', port: (server.address() as AddressInfo).port } } })
  socks = fixture
  const launched = await launchShell({ seedProfile: async (userDataDir) => { seedTunnel(userDataDir, fixture.port, { nodes: false }) } })
  app = launched.app
  const { chrome } = launched
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.behaviour.routed-dns',
    name: 'Behaviour routed-dns',
    version: '1.0.0',
    entry: 'index.html',
    capabilities: { net: { udp: { bind: { local: [PORTS] }, send: SEND } } }
  }
  const served = await serveApp(app, ORIGIN, manifest, 'udp.send', {
    '/index.html': new TextEncoder().encode('<!doctype html><title>routed dns</title><body><script src="/app.js"></script></body>'),
    '/app.js': new TextEncoder().encode(SCRIPT)
  }, SEND, [{ capability: 'udp.bind.local', patterns: [PORTS] }])
  expect(served).toEqual({ granted: true, registered: true })
  await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
  expect((await waitForTab(chrome, { address: `${ORIGIN}/` })).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(launched.app, chrome, `${ORIGIN}/`) !== undefined)).toBe(true)
  const view = findViewShowing(launched.app, chrome, `${ORIGIN}/`)
  if (view === undefined) throw new Error('the app is not shown')
  await waitForPageGlobal(view, 'routedDnsE2e')
  const send = async (port: number): Promise<unknown> => await view.evaluate(async (to: number) => await (globalThis as unknown as { routedDnsE2e: (port: number) => Promise<unknown> }).routedDnsE2e(to), port)

  expect(await send(53)).toEqual({ from: '1.1.1.1:53', head: [0x12, 0x34, 0x81, 0] })
  expect(asked).toEqual([QUESTION])
  expect(await send(5353)).toEqual({ refused: 'unreachable' })
  expect(fixture.requests.filter((request) => request.destination === '1.1.1.1').map((request) => [request.command, request.port])).toEqual([['connect', 53]])
  expect(fixture.refusedAssociates(), 'a channel was asked for before the question went over TCP').toBeGreaterThan(0)
}, 3 * QA_TEST_TIMEOUT_MS)
