import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveHost } from '../../../../../broker/adapters/node-adapters.js'
import { dialTls } from '../../../../../broker/adapters/tls-adapter.js'
import { mapTlsError } from '../../../../../broker/io-errors.js'
import { createProxyRoute } from '../../../../../broker/system-proxy/proxy-route.js'
import type { ProxyRouteOptions } from '../../../../../broker/system-proxy/proxy-route.js'
import type { FetchRouteSocket } from '../../../../../preload/routed/types.js'
import { bytes, fakeSocket, fakeTarget, installRouted } from '../../../../../preload/routed/tests/routed.test-helpers.js'
import type { WebFetch } from '../../../../../protocols/verifier-host/egress.js'
import { failoverBeacon } from '../beacon-failover.js'
import { FINALITY_FRESH_MS } from '../older-head.js'

// The first beacon server cannot be reached, in the words the package's page really reads: the browser's own dial, lookup and proxy
// route fail, and the page's own fetch says so. The second has only an old finality update.

vi.mock('node:dns/promises', () => ({ lookup: async (host: string) => { throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${host}`), { code: 'ENOTFOUND', syscall: 'getaddrinfo' }) } }))

const NAME = 'https://direct-consensus.orivon.invalid'
const FINALITY = '/eth/v1/beacon/light_client/finality_update'

let server: Server | undefined
let port = 0
/** What the server on the port does with a connection; undefined for a port nothing listens on. */
async function listen (answer?: string): Promise<void> {
  server = createServer((socket) => { socket.on('error', () => {}); socket.once('data', () => { socket.end(answer ?? '') }) })
  await new Promise<void>((resolve) => { server!.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as AddressInfo).port
  if (answer === undefined) await close()
}
const close = async (): Promise<void> => { await new Promise<void>((resolve) => { if (server === undefined) resolve(); else server.close(() => { resolve() }) }); server = undefined }

/** A finality update signed `ageSeconds` ago. */
const update = (ageSeconds: number): string => {
  const slot = Math.floor((Date.now() / 1000 - ageSeconds - 1_606_824_023) / 12)
  return JSON.stringify({ data: { signature_slot: String(slot), attested_header: { beacon: { slot: String(slot - 1) } }, finality_branch: [] } })
}
const answering = (body: string): FetchRouteSocket => fakeSocket([bytes(`HTTP/1.1 200 OK\r\ncontent-length: ${String(body.length)}\r\n\r\n${body}`)])

/** One finality update asked of both servers: how often the first was asked, what was said of it, and the age of what came. */
async function poll (first: (asks: number) => Promise<FetchRouteSocket>): Promise<{ asks: number, said: string | undefined, old: boolean }> {
  let asks = 0
  let said: string | undefined
  const target = fakeTarget({
    connectSecure: async ({ host }) => {
      if (host === 'second.example') return answering(update(300))
      // What every secure dial of the broker's net goes through on its way to a page.
      return await first(++asks).catch((error: unknown) => { throw mapTlsError(error) })
    }
  })
  installRouted(target)
  const beacon = failoverBeacon(['https://first.example', 'https://second.example'], NAME, target.fetch as WebFetch, 5_000, undefined, (which, problem) => { if (which === 'https://first.example') said ??= problem }, 'mainnet', { head: { served: async () => {}, updates: () => {} } })
  const { data } = await (await beacon(`${NAME}${FINALITY}`, { method: 'GET' })).json() as { data: { signature_slot: string } }
  return { asks, said, old: Date.now() - (1_606_824_023 + Number(data.signature_slot) * 12) * 1000 > FINALITY_FRESH_MS }
}

const signal = (): AbortSignal => new AbortController().signal

beforeEach(async () => { await listen() })
afterEach(close)

describe('a first beacon server that cannot be reached, in the page\'s own words', () => {
  it.each<[string, string, () => Promise<unknown>]>([
    ['nothing listens there', 'ECONNREFUSED', async () => await dialTls({ host: 'first.example', port, addresses: ['127.0.0.1'] }, {}, signal())],
    ['its name is not found', 'ENOTFOUND', async () => await resolveHost('first.example')],
    // No test can take a computer's routes away: the error is the one Node gives then.
    ['no route leads to it', 'ENETUNREACH', async () => { throw Object.assign(new Error('connect ENETUNREACH 192.0.2.1:443'), { code: 'ENETUNREACH', syscall: 'connect' }) }]
  ])('is not waited for or asked again when %s', async (_why, code, fails) => {
    expect(await poll(async () => await fails() as FetchRouteSocket)).toEqual({ asks: 1, said: `could not be reached (${code})`, old: true })
  })

  it.each<[string, string, ProxyRouteOptions]>([
    ['the system\'s proxy asks for a sign-in nobody gave', 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Accounts"\r\n\r\n', { signIn: { ahead: () => undefined, asked: async () => undefined, taken: () => {}, over: () => {} } }],
    ['the system\'s proxy could not reach it', 'HTTP/1.1 502 Bad Gateway\r\n\r\n', {}]
  ])('is asked again when %s, and followed when it answers', async (_why, answer, options) => {
    await listen(answer)
    const route = createProxyRoute(options)
    const got = await poll(async (asks) => {
      if (asks > 1) return answering(update(6))
      return await route.connect({ kind: 'proxies', proxies: [{ scheme: 'http', host: '127.0.0.1', port }] }, 'first.example', 443, signal()) as unknown as FetchRouteSocket
    })
    expect(got).toEqual({ asks: 2, said: 'could not be reached', old: false })
  })
})
