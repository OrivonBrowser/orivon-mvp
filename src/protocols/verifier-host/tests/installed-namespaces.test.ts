// The names of the namespaces installed resolvers claim are served by the same registry in the direct set and in each tunnel
// set, from the one list in the host's config: a reserved or malformed entry is dropped on its own, and a name that no
// resolver answers is a name not found, never one this server refuses to read.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'fixture.eth': `ipfs://${dag.root.toString()}` }, ...overrides }
}

function deps (): HostDeps {
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (_message: FromHost) => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

async function status (port: number, host: string, tunnel?: TunnelRoute): Promise<number> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}`, ...(tunnel === undefined ? {} : { 'x-orivon-route': tunnel }) } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
    }).on('error', reject).end()
  })
}

const NOT_SERVED = 421

describe('the namespaces installed resolvers claim', () => {
  it('are served by the direct registry and by each tunnel set alike, as names nothing resolves yet', async () => {
    const host = await startHost(config({ namespaces: ['.fixturens'] }), deps())
    running.push(host)
    for (const tunnel of [undefined, 'nym', 'socks5'] as const) {
      expect(await status(host.port, 'site.fixturens', tunnel)).toBe(404)
      expect(await status(host.port, 'site.other', tunnel)).toBe(NOT_SERVED)
    }
  })

  it('serve nothing when the config lists none', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(await status(host.port, 'site.fixturens')).toBe(NOT_SERVED)
    expect(await status(host.port, 'site.fixturens', 'nym')).toBe(NOT_SERVED)
  })

  it('drop a reserved or malformed entry on its own and keep the rest', async () => {
    const host = await startHost(config({ namespaces: ['.localhost', '.123', '.onion', 'sol', '.fixturens', '.lan', 'a,b'] }), deps())
    running.push(host)
    expect(await status(host.port, 'site.fixturens')).toBe(404)
    for (const name of ['host.123', 'x.onion', 'router.lan']) expect(await status(host.port, name)).toBe(NOT_SERVED)
  })

  it('leave the check for a name ICANN delegates to main, which filters before it hands the snapshot over', async () => {
    const host = await startHost(config({ namespaces: ['.com'] }), deps())
    running.push(host)
    expect(await status(host.port, 'x.com')).toBe(404)
  })

  it('leave a name a built-in protocol serves to that protocol', async () => {
    const host = await startHost(config({ namespaces: ['.eth', '.fixturens'] }), deps())
    running.push(host)
    expect(await status(host.port, 'fixture.eth')).toBe(200)
  })
})
