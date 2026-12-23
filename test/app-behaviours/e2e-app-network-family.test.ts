// An app that accepts peers over IPv6 as well as IPv4, sends a packet that may only travel so far, and tells a
// peer where to reach it. This proves those calls through the real shell, over loopback: the page's
// `window.orivon`, the preload, the port relay, the broker's grant check and the real sockets. A listener
// open to the network cannot be reached from another computer here; the local ones are reached on both
// loopback addresses.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-network-family.test.ts
import { createSocket } from 'node:dgram'
import { connect } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'

const RANGE = '47200-47300'

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function openApp (id: string, capabilities: Parameters<typeof appManifest>[1], grants: Parameters<typeof grantApp>[3]): Promise<{ server: AppServer, view: Page }> {
  const server = await startAppServer()
  servers.push(server)
  await grantApp(app, server.origin, appManifest(id, capabilities), grants)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

/** What the server at `host`:`port` writes before it closes, or the error code. */
async function greetingFrom (host: string, port: number): Promise<string> {
  return await new Promise((resolve) => {
    const socket = connect(port, host)
    let text = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => { text += chunk })
    socket.once('end', () => { resolve(text) })
    socket.once('error', (error: NodeJS.ErrnoException) => { resolve(String(error.code)) })
  })
}

it('[app:listen-takes-an-ip-family] a listener opened with family both accepts IPv4 and IPv6 on one port and names each peer by its ordinary address, and an ipv6 one takes no IPv4', async () => {
  const { server, view } = await openApp('net-family',
    { net: { tcp: { listen: { local: [RANGE] } } } },
    [{ capability: 'tcp.listen.local', patterns: [RANGE] }])

  const listening = await pageCall(server, view, async () => {
    const orivon = (window as unknown as { orivon: Orivon }).orivon
    const open = async (family: 'ipv6' | 'both'): Promise<{ address: string, port: number }> => {
      const listener = await orivon.net.listen({ port: 0, family })
      void (async () => {
        for await (const socket of listener.connections as unknown as AsyncIterable<{ remoteAddress: string, writable: WritableStream<Uint8Array> }>) {
          const writer = socket.writable.getWriter()
          await writer.write(new TextEncoder().encode(`hello ${socket.remoteAddress}`))
          await writer.close()
        }
      })()
      return { address: listener.localAddress, port: listener.localPort }
    }
    return { both: await open('both'), six: await open('ipv6') }
  })

  expect(listening.both.address).toBe('::1')
  expect(await greetingFrom('127.0.0.1', listening.both.port)).toBe('hello 127.0.0.1')
  expect(await greetingFrom('::1', listening.both.port)).toBe('hello ::1')
  expect(listening.six.address).toBe('::1')
  expect(await greetingFrom('::1', listening.six.port)).toBe('hello ::1')
  expect(await greetingFrom('127.0.0.1', listening.six.port)).toBe('ECONNREFUSED')
}, QA_TEST_TIMEOUT_MS)

it('[app:udp-datagram-takes-its-own-hop-limit] a datagram with a ttl is sent and so is the next one without, a ttl outside 1 to 255 is refused and reaches nobody, and the socket says it applies them', async () => {
  const peer = createSocket('udp4')
  const got: string[] = []
  peer.on('message', (data) => { got.push(data.toString()) })
  await new Promise<void>((resolve) => { peer.bind(0, '127.0.0.1', resolve) })
  try {
    const port = (peer.address() as AddressInfo).port
    const target = `127.0.0.1:${String(port)}`
    const { server, view } = await openApp('net-ttl',
      { net: { udp: { bind: { local: [RANGE] }, send: [target] } } },
      [{ capability: 'udp.bind.local', patterns: [RANGE] }, { capability: 'udp.send', patterns: [target] }])

    const result = await pageCall(server, view, async (to: number) => {
      const orivon = (window as unknown as { orivon: Orivon }).orivon
      const socket = await orivon.net.udpBind({ port: 0 })
      const writer = socket.writable.getWriter()
      const write = async (text: string, ttl?: number): Promise<void> => {
        await writer.write({ data: new TextEncoder().encode(text), address: '127.0.0.1', port: to, family: 'IPv4', ...(ttl === undefined ? {} : { ttl }) })
      }
      await write('short', 1)
      await write('refused', 300)
      await write('usual')
      const refusal = await socket.refusals.getReader().read()
      return { applies: socket.datagramTtl, code: refusal.value?.code }
    }, port)

    expect(result).toEqual({ applies: true, code: 'invalid' })
    await expect.poll(() => [...got].sort()).toEqual(['short', 'usual'])
  } finally {
    peer.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:local-addresses-need-a-network-grant] net.localAddresses is denied to a site that may only listen locally, and answers addresses that are not loopback or link-local to one that may be reached from the network', async () => {
  const read = async (scope: 'local' | 'network'): Promise<{ code?: string, addresses?: ReadonlyArray<{ address: string, family: string }> }> => {
    const { server, view } = await openApp(`net-addresses-${scope}`,
      { net: { tcp: { listen: { [scope]: [RANGE] } } } },
      [{ capability: `tcp.listen.${scope}`, patterns: [RANGE] }])
    return await pageCall(server, view, async () => {
      const orivon = (window as unknown as { orivon: Orivon }).orivon
      try {
        return { addresses: await orivon.net.localAddresses() }
      } catch (error) {
        return { code: (error as { code: string }).code }
      }
    })
  }

  expect(await read('local')).toEqual({ code: 'denied' })
  const allowed = await read('network')
  expect(allowed.code).toBeUndefined()
  for (const one of allowed.addresses ?? []) {
    expect(Object.keys(one).sort()).toEqual(['address', 'family'])
    expect(one.address).not.toMatch(/^(127\.|169\.254\.|fe80:|::1$)/)
  }
}, QA_TEST_TIMEOUT_MS)
