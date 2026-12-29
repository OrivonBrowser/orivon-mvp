// An integration behind the system's proxy, where a company's proxy opens HTTPS and answers with a certificate that only this computer's own store vouches for: it is believed for the peers of the
// internet the proxy is asked for, by address and by a name the grant writes out, and only while the store holds that root.

import { createSecureContext, createServer, getCACertificates } from 'node:tls'
import type { SecureContext, Server } from 'node:tls'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { generateTlsFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../../adapters/tests/tls-adapter.test-helpers.js'
import { closeAll, startConnectProxy } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import { NODE, PEER, failure, http, via, world } from './integration-ways.test-helpers.js'

const store = vi.hoisted(() => ({ context: undefined as SecureContext | undefined }))
vi.mock('../../../protocols/system-roots.js', () => ({ systemRoots: { context: async () => store.context, extra: async () => [] } }))

const NAME = 'api.provider.com'
let fixture: TlsFixture
let server: Server
let port: number

beforeAll(async () => {
  fixture = generateTlsFixture(NAME)
  server = createServer({ cert: fixture.leafCert, key: fixture.leafKey }, (socket) => { socket.on('error', () => {}); socket.end('opened') })
  server.on('tlsClientError', () => {})
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  port = (server.address() as { port: number }).port
})
beforeEach(() => { store.context = createSecureContext({ ca: [...getCACertificates('default'), fixture.caCert] }) })
afterAll(async () => { server.close(); await closeAll() })

/** A connection to `NAME` under `patterns`, through a proxy that leads every request to the server above. */
async function connected (patterns: readonly string[]): Promise<{ authorized: Promise<boolean>, asked: () => string[] }> {
  const proxy = await startConnectProxy({ targets: { [`${PEER}:443`]: port, [`${NAME}:443`]: port }, byName: true })
  const w = await world(via(http(proxy.port)), { names: { lookup: async () => [{ address: PEER, family: 'IPv4' as const }], ask: async () => undefined } })
  await w.broker.grant(NODE, 'https.connect', patterns)
  return {
    authorized: w.broker.net.connectSecure(NODE, { host: NAME, port: 443 }).then((socket) => socket.authorized),
    asked: () => proxy.seen.map(({ requestLine }) => requestLine)
  }
}

it.each([
  ['its address, under a wide grant', ['*:443'], `CONNECT ${PEER}:443 HTTP/1.1`],
  ['its name, which the grant writes out', [`${NAME}:443`], `CONNECT ${NAME}:443 HTTP/1.1`]
])('is believed for a server the proxy is asked for by %s', async (_how, patterns, line) => {
  const { authorized, asked } = await connected(patterns)
  expect(await authorized).toBe(true)
  expect(asked()).toEqual([line])
})

it('is refused while the store holds no such root', async () => {
  store.context = undefined
  const { authorized } = await connected(['*:443'])
  expect((await failure(authorized)).code).toBe('unreachable')
})
