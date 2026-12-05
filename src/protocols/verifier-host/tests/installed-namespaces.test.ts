// The names of the domains the name router puts on the integration path are served by the same registry in the direct set and in each tunnel
// set, from the one `namePaths` in the host's config: a list that is not what main sends leaves every name on the engine path, and a name that no
// resolver answers is a name not found, never one this server refuses to read.

import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_ROWS } from '../../tests/name-router.test-helpers.js'
import { ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: EVERY_TUNNEL_PORT, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, fixtures: { 'fixture.eth': `ipfs://${dag.root.toString()}` }, ...overrides }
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

async function status (running: Pick<RunningHost, 'port' | 'routePorts'>, host: string, tunnel?: TunnelRoute): Promise<number> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(running, tunnel), path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}` } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
    }).on('error', reject).end()
  })
}

const NOT_SERVED = 421

const pathsOf = (...integration: string[]): Pick<HostConfig, 'namePaths'> => ({ namePaths: { integration, engine: [], other: 'engine', found: [] } })

describe('the domains on the integration path an installed resolver brought', () => {
  it('are served by the direct registry and by each tunnel set alike, as names nothing resolves yet', async () => {
    const host = await startHost(config(pathsOf('fixturens')), deps())
    running.push(host)
    for (const tunnel of [undefined, 'nym', 'socks5'] as const) {
      expect(await status(host, 'site.fixturens', tunnel)).toBe(404)
      expect(await status(host, 'site.other', tunnel)).toBe(NOT_SERVED)
    }
  })

  it('serve nothing when the config lists none', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(await status(host, 'site.fixturens')).toBe(NOT_SERVED)
    expect(await status(host, 'site.fixturens', 'nym')).toBe(NOT_SERVED)
  })

  it('are none when the list is not what main sends, whatever else it names', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const host = await startHost(config(pathsOf('fixturens', 'a,b', '.tunnelled')), deps())
    running.push(host)
    expect(await status(host, 'site.fixturens')).toBe(NOT_SERVED)
  })

  it('include a name ICANN delegates when main put its domain on the path', async () => {
    const host = await startHost(config(pathsOf('com')), deps())
    running.push(host)
    expect(await status(host, 'x.com')).toBe(404)
  })

  it('leave a name a group of its own has a row for to that group, though another domain is on the path too', async () => {
    const reader = ipfsWorld({ fetch: fakeGateways(dag.blocks).fetch, gateways: ['https://a.gateway'], nameServices: [] }, ipfsOrder('off', 'on'))
    const host = await startHost(config({ ...pathsOf('eth', 'fixturens'), nameResolvers: ETH_ROWS, ...reader.config }), { ...deps(), post: reader.post() })
    reader.attach(host)
    running.push(host)
    expect(await status(host, 'fixture.eth')).toBe(200)
  })
})
