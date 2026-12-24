// An app that accepts peers over IPv6 as well as IPv4, sends a packet that may only travel so far, and tells a
// peer where to reach it. This proves those calls through the real shell, over loopback: the page's
// `window.orivon`, the preload, the port relay, the broker's grant check and the real sockets. A listener
// open to the network cannot be reached from another computer here; the local ones are reached on both
// loopback addresses.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-network-family.test.ts
import { createSocket } from 'node:dgram'
import { connect, createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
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
let server: AppServer
let view: Page
const peer = createSocket('udp4')
const heard: string[] = []
let target: string

// One app for the three rows: it starts with what stays on this machine, and the last row grants it the network.
const DECLARED = (send: string): Parameters<typeof appManifest>[1] => ({
  net: {
    tcp: { listen: { local: [RANGE], network: [RANGE] } },
    udp: { bind: { local: [RANGE] }, send: [send] }
  }
})

beforeAll(async () => {
  peer.on('message', (data) => { heard.push(data.toString()) })
  await new Promise<void>((resolve) => { peer.bind(0, '127.0.0.1', resolve) })
  target = `127.0.0.1:${String((peer.address() as AddressInfo).port)}`
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  server = await startAppServer()
  await grantApp(app, server.origin, appManifest('net-family', DECLARED(target)), [
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'udp.bind.local', patterns: [RANGE] },
    { capability: 'udp.send', patterns: [target] }
  ])
  view = await visit(app, chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  peer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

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
  }, (peer.address() as AddressInfo).port)

  expect(result).toEqual({ applies: true, code: 'invalid' })
  await expect.poll(() => [...heard].sort()).toEqual(['short', 'usual'])
}, QA_TEST_TIMEOUT_MS)

it('[app:local-addresses-need-a-network-grant] net.localAddresses is denied to a site that may only listen locally, and answers addresses that are not loopback or link-local to one that may be reached from the network', async () => {
  const read = async (): Promise<{ code?: string, addresses?: ReadonlyArray<{ address: string, family: string }> }> => {
    return await pageCall(server, view, async () => {
      const orivon = (window as unknown as { orivon: Orivon }).orivon
      try {
        return { addresses: await orivon.net.localAddresses() }
      } catch (error) {
        return { code: (error as { code: string }).code }
      }
    })
  }

  expect(await read()).toEqual({ code: 'denied' })
  await grantApp(app, server.origin, appManifest('net-family', DECLARED(target)), [{ capability: 'tcp.listen.network', patterns: [RANGE] }])
  const allowed = await read()
  expect(allowed.code).toBeUndefined()
  for (const one of allowed.addresses ?? []) {
    expect(Object.keys(one).sort()).toEqual(['address', 'family'])
    expect(one.address).not.toMatch(/^(127\.|169\.254\.|fe80:|::1$)/)
  }
}, QA_TEST_TIMEOUT_MS)

/** Listens with `server` on 127.0.0.1 at the first port of `RANGE` from `from` up that no other program holds, and answers it. */
async function holdPort (server: Server, from: number): Promise<number> {
  for (let port = from; ; port++) {
    const failed = await new Promise<NodeJS.ErrnoException | undefined>((resolve) => {
      server.once('error', resolve)
      server.listen(port, '127.0.0.1', () => { server.off('error', resolve); resolve(undefined) })
    })
    if (failed === undefined) return port
    if (failed.code !== 'EADDRINUSE' || port === Number(RANGE.split('-')[1])) throw failed
  }
}

// Windows and macOS let a listener on every interface open beside a program that holds 127.0.0.1; the site has the network grant from the row above.
it('[app:listen-takes-an-ip-family] a port another program listens on at 127.0.0.1 is taken, for the network as for this computer', async () => {
  const other = createServer((socket) => { socket.end('the other program') })
  const port = await holdPort(other, 47290)
  try {
    const outcomes = await pageCall(server, view, async (taken: number) => {
      const orivon = (window as unknown as { orivon: Orivon }).orivon
      const out: string[] = []
      for (const scope of ['local', 'network'] as const) {
        for (const family of ['ipv6', 'both'] as const) {
          try {
            await (await orivon.net.listen({ port: taken, scope, family })).close()
            out.push(`${scope} ${family}: opened`)
          } catch (error) {
            const { code, platformCode } = error as { code: string, platformCode?: string }
            out.push(`${scope} ${family}: ${code}/${String(platformCode)}`)
          }
        }
      }
      return out
    }, port)
    expect(outcomes).toEqual(['local ipv6', 'local both', 'network ipv6', 'network both'].map((one) => `${one}: limit/EADDRINUSE`))
    expect(await greetingFrom('127.0.0.1', port)).toBe('the other program')
  } finally {
    await new Promise<void>((resolve) => { other.close(() => { resolve() }) })
  }
}, QA_TEST_TIMEOUT_MS)
