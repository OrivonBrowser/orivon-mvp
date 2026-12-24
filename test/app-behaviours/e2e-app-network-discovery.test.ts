// An app that looks for devices on the local network, through the real shell: the page's `window.orivon`, the
// preload, the port relay, the broker's grant checks and real sockets on this computer's own network card. Two
// sockets of the app find each other by group and by broadcast, and a Python program outside the browser is
// found on a discovery port it already holds. On a computer with no network card but loopback, only the refusals
// run and joining is `unreachable`. On macOS the system asks the person before a program may send to the local
// network, and nobody answers a test: what is proven there is that the app is told `unreachable`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-network-discovery.test.ts
import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Orivon, UdpSocket } from '../../src/contracts/index.js'
import { reachableCards } from '../../src/broker/policy/local-addresses.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

const RANGE = '47400-47500'
/** BitTorrent's local peer discovery port: one of the ports a socket may share, and one few programs hold. */
const SHARED_PORT = 6771
const GROUP = '239.255.77.78'
const QUESTION = 'who has _orivon-test._tcp.local?'

const card = reachableCards(networkInterfaces()).flatMap((one) => one.addresses).find((one) => one.family === 'IPv4')?.address
const PYTHON = spawnSync('python3', ['-c', 'import socket']).status === 0

/** Whether what a send came to is macOS keeping it back until the person allows Orivon the local network. */
const askedByMacos = (outcome: string | undefined): boolean => process.platform === 'darwin' && outcome?.startsWith('refused') === true

let app: ElectronApplication
let chrome: Page
let server: AppServer
let view: Page
let responder: ChildProcess | undefined

const CAPABILITIES = { net: { udp: { bind: { network: [RANGE, String(SHARED_PORT)] }, discovery: true } } } as const
const BIND = { capability: 'udp.bind.network', patterns: [RANGE, String(SHARED_PORT)] }

beforeAll(async () => {
  if (card !== undefined && PYTHON) {
    const script = fileURLToPath(new URL('./discovery-responder.py', import.meta.url))
    responder = spawn('python3', [script, GROUP, String(SHARED_PORT), card], { stdio: ['ignore', 'pipe', 'inherit'] })
    await createInterface({ input: responder.stdout! })[Symbol.asyncIterator]().next()
  }
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  server = await startAppServer()
  await grantApp(app, server.origin, appManifest('net-discovery', CAPABILITIES), [BIND])
  view = await visit(app, chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  responder?.kill()
  await app.close().catch(() => {})
  await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:udp-discovery-needs-its-grant] without udp.discovery a site can neither join a group, share a discovery port nor send to a group or a broadcast address', async () => {
  const result = await pageCall(server, view, async (port: number) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const code = async (call: () => Promise<unknown>): Promise<string> => await call().then(() => 'done', (error: { code: string }) => error.code)
    const socket = await orivon.net.udpBind({ port: 0, scope: 'network' })
    const writer = socket.writable.getWriter()
    const refusals = socket.refusals.getReader()
    const refused: string[] = []
    for (const address of ['239.255.77.78', '255.255.255.255']) {
      await writer.write({ data: new Uint8Array([1]), address, port: socket.localPort, family: 'IPv4' })
      refused.push((await refusals.read()).value!.code)
    }
    return {
      has: typeof socket.joinGroup,
      join: await code(async () => { await socket.joinGroup!('239.255.77.78') }),
      share: await code(async () => await orivon.net.udpBind({ port, scope: 'network', reuseAddress: true })),
      refused
    }
  }, SHARED_PORT)

  expect(result).toEqual({ has: 'function', join: 'denied', share: 'denied', refused: ['denied', 'denied'] })
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-discovery-finds-by-group-and-broadcast] two sockets of a site that holds udp.discovery find each other through a multicast group and by broadcast', async () => {
  await grantApp(app, server.origin, appManifest('net-discovery', CAPABILITIES), [BIND, { capability: 'udp.discovery', patterns: [] }])
  const result = await pageCall(server, view, async (group: string) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const receiver = await orivon.net.udpBind({ port: 0, scope: 'network' })
    const sender = await orivon.net.udpBind({ port: 0, scope: 'network' })
    const addresses = (await orivon.net.localAddresses()).filter((one) => one.family === 'IPv4')
    const address = addresses[0]?.address
    if (address === undefined) return { heard: [], join: await receiver.joinGroup!(group).then(() => 'done', (error: { code: string }) => error.code) }

    await receiver.joinGroup!(group, { address })
    await sender.setMulticastInterface!(address)
    const writer = sender.writable.getWriter()
    const reader = receiver.readable.getReader()
    const refusals = sender.refusals.getReader()
    const heard: string[] = []
    // What came, or why nothing did: a system that keeps the packet back says so here and nowhere else.
    const hear = async (): Promise<string> => await Promise.race([
      reader.read().then(({ value }) => new TextDecoder().decode(value!.data)),
      refusals.read().then(({ value }) => `refused ${value!.code}`),
      new Promise<string>((resolve) => { setTimeout(() => { resolve('nothing in 10 s') }, 10_000) })
    ])
    for (const [text, to] of [['by group', group], ['by broadcast', '255.255.255.255']] as const) {
      await writer.write({ data: new TextEncoder().encode(text), address: to, port: receiver.localPort, family: 'IPv4' })
      heard.push(await hear())
    }
    await receiver.leaveGroup!(group, { address })
    return { heard, join: 'done' }
  }, GROUP)

  const heard = askedByMacos(result.heard[0]) ? ['refused unreachable', 'refused unreachable'] : ['by group', 'by broadcast']
  expect(result).toEqual(card === undefined ? { heard: [], join: 'unreachable' } : { heard, join: 'done' })
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-discovery-shares-a-port-another-program-holds] a socket bound with reuseAddress on a discovery port another program holds asks the group and hears that program answer', async () => {
  const result = await pageCall(server, view, async (port: number, group: string, question: string, answered: boolean) => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const address = (await orivon.net.localAddresses()).find((one) => one.family === 'IPv4')?.address
    const socket: UdpSocket = await orivon.net.udpBind({ port, scope: 'network', reuseAddress: true })
    if (address === undefined) return 'no network card'
    await socket.joinGroup!(group, { address })
    await socket.setMulticastInterface!(address)
    if (!answered) return 'no other program'
    await socket.writable.getWriter().write({ data: new TextEncoder().encode(question), address: group, port, family: 'IPv4' })
    const reader = socket.readable.getReader()
    const silence = new Promise<string>((resolve) => { setTimeout(() => { resolve('nothing in 10 s') }, 10_000) })
    const refusal = socket.refusals.getReader().read().then(({ value }) => `refused ${value!.code}`)
    for (;;) {
      const text = await Promise.race([reader.read().then(({ value }) => new TextDecoder().decode(value!.data)), refusal, silence])
      // Its own question comes back too, loopback being on.
      if (text !== question) { await socket.close(); return text }
    }
  }, SHARED_PORT, GROUP, QUESTION, responder !== undefined)

  expect(result).toBe(card === undefined ? 'no network card' : responder === undefined ? 'no other program' : askedByMacos(result) ? 'refused unreachable' : 'printer.local has it')
}, QA_TEST_TIMEOUT_MS)
