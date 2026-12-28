// The endpoint of a scheme an integration claims asks the row for the spelling in the route its connection arrived on: a request on a tunnel's listener asks the row's instance on that tunnel,
// and one on the own road's asks as before. A request cannot name its own route.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { DIRECT_ROUTE } from '../../../route-pace.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import type { FetchRoute } from '../../protocol.js'
import { createRunCertificate } from '../certificate.js'
import { ListenerRoutes } from '../route-of.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites } from '../sites.js'

const claim: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol', site: 'fixture.example' } }
const sites = { get: async () => { throw new Error('this test mounts nothing') }, latest: async () => { throw new Error('this test mounts nothing') } } as unknown as ServedSites

const asked: Array<FetchRoute | undefined> = []
const servers: Server[] = []
const listeners = new ListenerRoutes()
const ports: Partial<Record<FetchRoute, number>> = {}

/** One server listening on a port for each route, as the host listens: the route of a connection is the port it came in on. */
async function listenFor (route: FetchRoute, registry: ProtocolRegistry): Promise<void> {
  const server = createVerifierServer(registry, sites, createRunCertificate(), undefined, { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE, listeners }, undefined, undefined, undefined, async (_scheme, written, _signal, _scope, _partition, arrived) => { asked.push(arrived); return written.toLowerCase() })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  listeners.bind(port, route)
  ports[route] = port
  servers.push(server)
}

beforeAll(async () => {
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
  registry.addresses.claimSchemes([claim])
  await listenFor('direct', registry)
  await listenFor('nym', registry)
})
afterAll(() => { for (const server of servers) server.close() })

async function endpoint (route: FetchRoute, path: string, headers: Record<string, string> = {}): Promise<{ status: number, location: string | undefined }> {
  return await new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: ports[route], path, method: 'GET', servername: 'fixproto.orivon', rejectUnauthorized: false, headers: { host: 'fixproto.orivon', ...headers } }, (res) => {
      res.resume()
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, location: res.headers['location'] }) })
    })
    req.on('error', reject)
    req.end()
  })
}

describe('the endpoint of a scheme an integration claims, in a route', () => {
  it('asks the row for the spelling in the route of the connection: the tunnel\'s listener names the tunnel, the own road\'s the direct route', async () => {
    asked.length = 0
    expect(await endpoint('nym', '/Hello/page')).toEqual({ status: 301, location: 'https://hello.fixproto.orivon/page' })
    expect(await endpoint('direct', '/Hello/page')).toEqual({ status: 301, location: 'https://hello.fixproto.orivon/page' })
    expect(asked).toEqual(['nym', 'direct'])
  })

  it('lets no request name its own route: a header that claims one changes nothing', async () => {
    asked.length = 0
    await endpoint('direct', '/Hello', { 'x-orivon-route': 'nym', route: 'nym' })
    expect(asked).toEqual(['direct'])
  })
})
