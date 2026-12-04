// A request the shell marked as a tunnel-profile website's is served from protocols that reach the network through the
// routed fetch and nothing else: the choice per route, the Swarm refusal, the light client of its own, and CCIP-Read.

import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { referenceCid } from '../../swarm/reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { EgressRefused, guardedCcipRequest } from '../egress.js'
import type { ClientLane } from '../light-client/light-client.js'
import type { FromHost, HostConfig, LightClientConfig, TunnelRoute } from '../protocol.js'
import { ResolutionError } from '../../resolution/records.js'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../route-pace.js'
import { paceOn } from '../pace.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { SWARM_NOT_TUNNELLED, tunnelCcipDeps } from '../tunnel-protocols.js'
import { INTEGRATION_NOT_TUNNELLED } from '../integration-source.js'
import { TunnelUnavailable } from '../routed-fetch.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const DIRECT_PACE = paceOn(DIRECT_ROUTE)
const TUNNEL_PACE = paceOn(new RouteMeter(TUNNEL_PROFILE))

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'fixture.eth': `ipfs://${dag.root.toString()}` }, ...overrides }
}

interface Spied extends HostDeps {
  readonly direct: string[]
  readonly routed: string[]
  readonly posted: FromHost[]
}

/** A host whose direct fetch and routed fetch both serve the gateway, and each says when it was used. */
function deps (overrides: Partial<HostDeps> = {}): Spied {
  const direct: string[] = []
  const routed: string[] = []
  const posted: FromHost[] = []
  const gw = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    direct,
    routed,
    posted,
    fetch: async (url, init) => { direct.push(url); return await serve(url, init) },
    routedFetch: () => async (url, init) => { routed.push(url); return await serve(url, init) },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    ...overrides
  }
}

const NODE = 'http://127.0.0.1:20123'
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const SALT = 'ab'.repeat(32)
/** The person let integrations serve the websites of every tunnel. */
const ALL_TUNNELS = { nym: true, socks5: true, integration: true }

/**
 * A host that loads IPFS through the package's reader, which reads on its own: its fetch is no fetch of the host's, so `spied.direct` and `spied.routed` stay empty for it, and the
 * host tells it a key of the profile space for each route a load is made on. `taken` is the keys the reader was asked to mount under since it was last called.
 */
async function hostWithReader (spied: Spied, overrides: Partial<HostConfig> = {}, order = ipfsOrder()) {
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order)
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT, tunnelSitesReadIntegrations: ALL_TUNNELS, ...overrides }), { ...spied, post: reader.post((message) => { spied.posted.push(message) }) })
  reader.attach(host)
  running.push(host)
  return { host, reader, gw, taken: (): string[] => [...new Set(reader.mounts.splice(0))] }
}

/** The keys the reader mounts a website of `fixture.eth` under when it is read on `tunnel`, in a host of its own so no earlier load is remembered. */
async function readUnder (tunnel: boolean | TunnelRoute, spied = deps()): Promise<string[]> {
  const { host, taken } = await hostWithReader(spied)
  expect(await get(host, 'fixture.eth', tunnel)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
  return taken()
}

/** The port a request for a website of `tunnel` (or of none: the own road's) is made on: the front of that route's profile splices its connections to that listener alone. */
const portOf = (running: RunningHost, tunnel: boolean | TunnelRoute): number => tunnel === false ? running.port : running.routePorts[tunnel === true ? 'nym' : tunnel] as number

/** `document`: asked for as a page is, so a failure is not read again before the error page, as a file of a page would be. `marks` is what the request says of itself, which no route follows. */
async function get (running: RunningHost, host: string, tunnel: boolean | TunnelRoute, path = '/', document = false, marks: Record<string, string> = {}): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portOf(running, tunnel), path, servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}`, ...(document ? { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } : {}), ...marks } }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => { body += c.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

/** A light client that cannot yet prove anything: its provider and its server reads both say so. */
function unsynced (message = 'x'): LightClient {
  const provider = { request: async (): Promise<never> => { throw new ResolutionError('not-synced', message) } }
  return { status: () => ({ state: 'off' }), provider, serverReads: provider }
}

describe('the route a request takes', () => {
  it('reads a tunnel-profile website through the reader under the tunnel\'s own key, and fetches nothing itself', async () => {
    const spied = deps()
    const direct = await readUnder(false)
    const tunnelled = await readUnder(true, spied)
    expect(tunnelled.length).toBeGreaterThan(0)
    expect(tunnelled.some((key) => direct.includes(key))).toBe(false)
    expect(spied.routed).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('reads any other website under the key of the direct route, and the host fetches nothing for it', async () => {
    const spied = deps()
    const direct = await readUnder(false, spied)
    expect(direct.length).toBeGreaterThan(0)
    expect(await readUnder(false)).toEqual(direct)
    expect(spied.routed).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('keeps what each route mounted apart: a name proved through the tunnel is not the record a direct website is served', async () => {
    const { host } = await hostWithReader(deps())
    await get(host, 'fixture.eth', true)
    expect(await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth', route: 'nym' })).not.toBeNull()
    expect(await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth' })).toBeNull()
    expect(await host.answer({ kind: 'mount', host: 'fixture.eth', partition: 'https://fixture.eth', route: 'nym' })).toMatchObject({ host: 'fixture.eth' })
  })

  it('fails when the tunnel does, and reads nothing around it', async () => {
    const spied = deps({ routedFetch: () => async () => { throw new TunnelUnavailable('the tunnel is down') } })
    const host = await startHost(config(), spied)
    running.push(host)
    const answer = await get(host, 'fixture.eth', true, '/', true)
    expect(answer.status).toBeGreaterThanOrEqual(500)
    expect(spied.direct).toEqual([])
  }, 40_000)

  it('is the route of the listener the connection arrived on, so a request with no mark on a tunnel\'s port is that tunnel\'s, as one the shell stamped before its host was decided is', async () => {
    const seen: string[] = [...await readUnder(false)]
    for (const tunnel of ['nym', 'socks5', 'integration'] as const) {
      const keys = await readUnder(tunnel)
      expect(keys.length, tunnel).toBeGreaterThan(0)
      expect(keys.some((key) => seen.includes(key)), `${tunnel} is read under a key of its own`).toBe(false)
      seen.push(...keys)
    }
  })

  it('does not take the route from the request: a mark naming a tunnel on the own road\'s port is read direct, and one naming another tunnel on a tunnel\'s port is that tunnel\'s', async () => {
    const marked = async (tunnel: boolean | TunnelRoute, route: string): Promise<string[]> => {
      const { host, taken } = await hostWithReader(deps())
      expect(await get(host, 'fixture.eth', tunnel, '/', false, { 'x-orivon-route': route })).toEqual({ status: 200, body: '<h1>fixture</h1>' })
      return taken()
    }
    const direct = await readUnder(false)
    const socks = await readUnder('socks5')
    expect(socks).not.toEqual(direct)
    expect(await marked(false, 'nym')).toEqual(direct)
    expect(await marked('socks5', 'nym')).toEqual(socks)
  })

  it('serves the own road\'s request for a host only a tunnel\'s front decided as the own road\'s: the connection says whose it is, and a decision does not', async () => {
    const direct = await readUnder(false)
    const { host, taken } = await hostWithReader(deps())
    expect(await host.answer({ kind: 'name-outcome', host: 'fixture.eth', route: 'nym' })).toMatchObject({ kind: expect.stringMatching(/content|stop/) })
    taken()
    expect(await get(host, 'fixture.eth', false)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(taken()).toEqual(direct)
  })

  it('listens for the tunnels the config names and for no other', async () => {
    const host = await startHost(config({ routePorts: { nym: 0 } }), deps())
    running.push(host)
    expect(Object.keys(host.routePorts)).toEqual(['nym'])
    expect(new Set([host.port, host.routePorts.nym]).size).toBe(2)
    const noPorts = config()
    delete (noPorts as { routePorts?: unknown }).routePorts
    const bare = await startHost(noPorts, deps())
    running.push(bare)
    expect(bare.routePorts).toEqual({})
  })

  it('stops listening on the tunnels\' ports when the host closes', async () => {
    const host = await startHost(config(), deps())
    await new Promise<void>((resolve) => { host.server.close(() => { resolve() }) })
    await expect(get(host, 'fixture.eth', 'nym')).rejects.toThrow()
  })
})

describe('two tunnels at once', () => {
  /** A host whose routed fetch is told apart by the tunnel it was made for, so each says what went through it. */
  function perTunnel () {
    const made: TunnelRoute[] = []
    const through: Record<TunnelRoute, string[]> = { nym: [], socks5: [], integration: [] }
    const gw = fakeGateways(dag.blocks)
    const spied = deps({
      routedFetch: (tunnel) => {
        made.push(tunnel)
        return async (url, init) => { through[tunnel].push(url); return await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }) }
      }
    })
    return { spied, made, through }
  }

  it('reads a website of each tunnel under that tunnel\'s key alone, and the host fetches nothing itself', async () => {
    const { spied } = perTunnel()
    const nym = await readUnder('nym', spied)
    const socks = await readUnder('socks5', spied)
    expect(nym.length).toBeGreaterThan(0)
    expect(socks.length).toBeGreaterThan(0)
    expect(socks.some((key) => nym.includes(key)), 'the proxy\'s website was never read under Nym\'s key').toBe(false)
    expect(spied.direct).toEqual([])
  })

  it('reads a website of the third-party tunnel under its own key, never another tunnel\'s and never direct', async () => {
    const { spied } = perTunnel()
    const third = await readUnder('integration', spied)
    expect(third.length).toBeGreaterThan(0)
    const others = [...await readUnder(false), ...await readUnder('nym'), ...await readUnder('socks5')]
    expect(third.some((key) => others.includes(key))).toBe(false)
    expect(spied.direct).toEqual([])
  })

  it('fails the website of a third-party tunnel that is down without trying the built-in tunnels or the direct fetch', async () => {
    const { spied, through } = perTunnel()
    const down = deps({ routedFetch: (tunnel) => tunnel === 'integration' ? async () => { throw new TunnelUnavailable('the tunnel integration is down') } : spied.routedFetch(tunnel) })
    const host = await startHost(config(), down)
    running.push(host)
    const answer = await get(host, 'fixture.eth', 'integration', '/', true)
    expect(answer.status).toBeGreaterThanOrEqual(500)
    expect(through.nym).toEqual([])
    expect(through.socks5).toEqual([])
    expect(down.direct).toEqual([])
  }, 40_000)

  it('starts the protocols of a tunnel at the first request that names it, and no more than once', async () => {
    const { spied, made } = perTunnel()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(made, 'nothing for a tunnel nobody uses').toEqual([])
    await get(host, 'fixture.eth', 'socks5')
    await get(host, 'fixture.eth', 'socks5')
    expect(made).toEqual(['socks5'])
  })

  it('keeps what each tunnel mounted apart from the other\'s and from the direct route\'s', async () => {
    const { spied } = perTunnel()
    const { host } = await hostWithReader(spied)
    await get(host, 'fixture.eth', 'nym')
    const asked = async (route?: TunnelRoute) => await host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth', ...(route === undefined ? {} : { route }) })
    expect(await asked('nym')).not.toBeNull()
    expect(await asked('socks5')).toBeNull()
    expect(await asked()).toBeNull()
  })

  it('fails the website of a tunnel that is down without trying the other tunnel or the direct fetch', async () => {
    const { spied, through } = perTunnel()
    const down = deps({ routedFetch: (tunnel) => tunnel === 'socks5' ? async () => { throw new TunnelUnavailable('the proxy is down') } : spied.routedFetch(tunnel) })
    const host = await startHost(config(), down)
    running.push(host)
    const answer = await get(host, 'fixture.eth', 'socks5', '/', true)
    expect(answer.status).toBeGreaterThanOrEqual(500)
    expect(through.nym).toEqual([])
    expect(down.direct).toEqual([])
  }, 40_000)

  it('proves the names of each tunnel\'s websites with a light client of its own', async () => {
    const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
    const starts: Array<ClientLane | undefined> = []
    const quiet = (): LightClient => unsynced()
    const host = await startHost(config({ lightClient: CONFIG }), deps({ startLightClient: (_config, _fetch, _report, route) => { starts.push(route); return quiet() } }))
    running.push(host)
    await get(host, 'unknown.eth', 'nym')
    await get(host, 'unknown.eth', 'socks5')
    await get(host, 'other.eth', 'socks5')
    await get(host, 'unknown.eth', 'integration')
    expect(starts).toEqual([undefined, 'nym', 'socks5', 'integration'])
  })
})

const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

describe('the IPFS reader for a tunnel-profile website', () => {
  async function tunnelGet (port: number | undefined, headers: Record<string, string> = {}, path = '/'): Promise<{ status: number, body: string }> {
    return await new Promise((resolve, reject) => {
      request({ host: '127.0.0.1', port, path, servername: 'fixture.eth', rejectUnauthorized: false, headers: { host: 'fixture.eth', 'x-orivon-partition': 'https://fixture.eth', ...headers } }, (res) => {
        let body = ''
        res.on('data', (c: Buffer) => { body += c.toString() })
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
      }).on('error', reject).end()
    })
  }

  it('asks the node row for the website when the person let integrations serve the tunnel\'s websites, and the host fetches nothing itself', async () => {
    const spied = deps()
    const { host, reader, gw } = await hostWithReader(spied, { tunnelSitesReadIntegrations: { nym: true } })
    expect(await tunnelGet(host.routePorts.nym)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('node:mount')
    expect(gw.requests.length).toBeGreaterThan(0)
    expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
    expect(spied.routed).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('never asks the reader for a website on a tunnel whose websites integrations may not serve, though they serve the other tunnel\'s', async () => {
    const spied = deps()
    const { host, reader, gw } = await hostWithReader(spied, { tunnelSitesReadIntegrations: { socks5: true } })
    const answer = await tunnelGet(host.routePorts.nym, DOCUMENT)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(INTEGRATION_NOT_TUNNELLED)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('never asks the reader, and reads no gateway, for a tunnel\'s website while the person has not let integrations serve any tunnel\'s websites', async () => {
    const spied = deps()
    const { host, reader, gw } = await hostWithReader(spied, { tunnelSitesReadIntegrations: {} })
    const answer = await tunnelGet(host.routePorts.nym, DOCUMENT)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(INTEGRATION_NOT_TUNNELLED)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    expect(spied.routed).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('reads the gateways row, and only it, after the person\'s yes for this site', async () => {
    const spied = deps()
    const { host, reader, gw } = await hostWithReader(spied, {}, ipfsOrder('off', 'ask'))
    const refused = await tunnelGet(host.routePorts.nym, DOCUMENT)
    expect(refused.status).toBe(502)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    const href = /class="retry" id="load-through-[^"]*" href="([^"]+)"/.exec(refused.body)?.[1]?.replaceAll('&#38;', '&') ?? ''
    expect(decodeURIComponent(/source=([^&]+)/.exec(href)?.[1] ?? '')).toBe(GATEWAYS_ROW_ID)
    expect((await tunnelGet(host.routePorts.nym, { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }, href)).status).toBe(303)
    expect(await tunnelGet(host.routePorts.nym, DOCUMENT)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls.every((call) => call.startsWith('gateways:'))).toBe(true)
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
  })

  it('follows a new load order in the tunnel\'s websites too: the node row is no longer asked once it is Off', async () => {
    const spied = deps()
    const { host, reader } = await hostWithReader(spied, { tunnelSitesReadIntegrations: { nym: true } })
    expect((await tunnelGet(host.routePorts.nym)).status).toBe(200)
    expect(reader.calls).toContain('node:mount')
    reader.calls.length = 0
    host.loadOrder(ipfsOrder('off', 'on'))
    expect((await tunnelGet(host.routePorts.nym)).status).toBe(200)
    expect(reader.calls).toContain('gateways:mount')
    expect(reader.calls).not.toContain('node:mount')
  })

  it('reads the gateways row, as the person chose, when the node row is Off and the gateways row On', async () => {
    const spied = deps()
    const { host, reader } = await hostWithReader(spied, {}, ipfsOrder('off', 'on'))
    expect(await get(host, 'fixture.eth', true)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('gateways:mount')
    expect(spied.direct).toEqual([])
  })
})

describe('Swarm for a tunnel-profile website', () => {
  async function swarmHost () {
    const chunks = new Map<string, Uint8Array>()
    const site = buildSite({ 'index.html': '<h1>on swarm</h1>' }, chunks)
    const spied = deps()
    const host = await startHost(config({ swarmEndpoints: ['https://swarm.endpoint'], fixtures: { 'swarm.eth': `bzz://${site}` } }), spied)
    running.push(host)
    return { host, spied, cid: referenceCid(site) }
  }

  it('is refused with a plain sentence, for an address and for a name, and nothing is fetched', async () => {
    const { host, spied, cid } = await swarmHost()
    for (const name of [`${cid}.bzz.orivon`, 'swarm.eth']) {
      const answer = await get(host, name, true)
      expect(answer.status).toBeGreaterThanOrEqual(400)
      expect(answer.body).toContain('cannot send its traffic through the tunnel')
    }
    expect(spied.direct).toEqual([])
    expect(spied.routed).toEqual([])
  })

  it('says the same words everywhere it is told', () => {
    expect(SWARM_NOT_TUNNELLED).toContain('Swarm node Orivon runs on this computer')
  })
})

describe('the light client of a tunnel-profile website', () => {
  const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }

  it('starts at the first tunnel-profile name that needs it, never before, and fetches through the routed fetch only', async () => {
    const starts: Array<{ route: ClientLane | undefined, fetch: HostDeps['fetch'] }> = []
    const lightClient = (): LightClient => unsynced('the light client is still syncing')
    const spied = deps({ startLightClient: (_config, fetch, _report, route) => { starts.push({ route, fetch }); return lightClient() } })
    const host = await startHost(config({ lightClient: CONFIG }), spied)
    running.push(host)
    expect(starts.map((start) => start.route)).toEqual([undefined])

    await get(host, 'unknown.eth', true)
    expect(starts.map((start) => start.route)).toEqual([undefined, 'nym'])
    await get(host, 'other.eth', true)
    expect(starts).toHaveLength(2)

    const tunnelFetch = starts[1]?.fetch as HostDeps['fetch']
    await tunnelFetch('https://rpc.example/', { method: 'POST', body: '{}' }).catch(() => {})
    await tunnelFetch('https://beacon.example/eth/v1/beacon/headers').catch(() => {})
    expect(spied.routed).toEqual(['https://rpc.example/', 'https://beacon.example/eth/v1/beacon/headers'])
    expect(spied.direct).toEqual([])
    await expect(tunnelFetch('https://elsewhere.example/')).rejects.toBeInstanceOf(EgressRefused)
  })

  it('is told to wait the tunnel\'s time for a first sync and for its execution servers, and the shared client is told the same, and to start late, only while the whole browser is on the tunnel', async () => {
    const waits: Array<{ route: ClientLane | undefined, wait: number | undefined, startAfter: number | undefined, hedge: number | undefined }> = []
    const lightClient = (): LightClient => unsynced()
    const record = (_config: LightClientConfig, _fetch: HostDeps['fetch'], _report: unknown, route?: ClientLane, pace?: { syncWaitMs: number, startAfterMs: number, rpcHedgeMs: number }): LightClient => { waits.push({ route, wait: pace?.syncWaitMs, startAfter: pace?.startAfterMs, hedge: pace?.rpcHedgeMs }); return lightClient() }
    const direct = await startHost(config({ lightClient: CONFIG }), deps({ startLightClient: record }))
    running.push(direct)
    await get(direct, 'unknown.eth', true)
    expect(waits).toEqual([{ route: undefined, wait: DIRECT_PACE.syncWaitMs, startAfter: 0, hedge: DIRECT_PACE.rpcHedgeMs }, { route: 'nym', wait: TUNNEL_PACE.syncWaitMs, startAfter: 0, hedge: TUNNEL_PACE.rpcHedgeMs }])
    waits.length = 0
    const through = await startHost(config({ lightClient: CONFIG, front: { port: 1 } }), deps({ startLightClient: record }))
    running.push(through)
    expect(waits).toEqual([{ route: undefined, wait: TUNNEL_PACE.syncWaitMs, startAfter: TUNNEL_PACE.lightClientStartAfterMs, hedge: TUNNEL_PACE.rpcHedgeMs }])
  })

  describe('when the light client runs outside the tunnel', () => {
    const FRONT = { port: 1 }
    const quiet = (): LightClient => unsynced()

    it('leaves through the outside fetch while the whole browser is on the tunnel, never the front, and syncs at the direct pace', async () => {
      const starts: Array<{ fetch: HostDeps['fetch'], pace: { syncWaitMs: number, startAfterMs: number } | undefined }> = []
      const outside: string[] = []
      const spied = deps({
        startLightClient: (_config, fetch, _report, _route, pace) => { starts.push({ fetch, pace }); return quiet() },
        outside: { send: async (url) => { outside.push(url); return new Response('{}') }, resolveHost: async () => ['93.184.216.34'] }
      })
      const host = await startHost(config({ lightClient: CONFIG, front: FRONT, ethereumOutside: true }), spied)
      running.push(host)
      expect(starts).toHaveLength(1)
      expect(starts[0]?.pace).toEqual({ syncWaitMs: DIRECT_PACE.syncWaitMs, startAfterMs: 0, rpcHedgeMs: DIRECT_PACE.rpcHedgeMs, rpcAttemptTimeoutMs: DIRECT_PACE.rpcAttemptTimeoutMs })
      await starts[0]?.fetch('https://rpc.example/', { method: 'POST', body: '{}' })
      expect(outside).toEqual(['https://rpc.example/'])
      expect(spied.direct).toEqual([])
      expect(spied.routed).toEqual([])
    })

    it('proves a tunnel-profile website\'s name with the shared client, and starts no client of its own', async () => {
      const routes: Array<ClientLane | undefined> = []
      const spied = deps({ startLightClient: (_config, _fetch, _report, route) => { routes.push(route); return quiet() } })
      const host = await startHost(config({ lightClient: CONFIG, ethereumOutside: true }), spied)
      running.push(host)
      await get(host, 'unknown.eth', true)
      await get(host, 'other.eth', true)
      expect(routes).toEqual([undefined])
    })

    it('follows the front when the host has no way outside the tunnel', async () => {
      const fetched: string[] = []
      const starts: Array<HostDeps['fetch']> = []
      const spied = deps({ fetch: async (url) => { fetched.push(url); return new Response('{}') }, startLightClient: (_config, fetch) => { starts.push(fetch); return quiet() } })
      const host = await startHost(config({ lightClient: CONFIG, front: FRONT, ethereumOutside: true }), spied)
      running.push(host)
      await starts[0]?.('https://rpc.example/', { method: 'POST', body: '{}' })
      expect(fetched).toEqual(['https://rpc.example/'])
    })
  })

  describe('a server the person runs on this computer or their home network', () => {
    const OWN: LightClientConfig = {
      executionRpcs: ['https://rpc.example/v3/FAKE-KEY-0123456789', 'http://192.168.1.20:8545/rpc/FAKE-KEY-0123456789'],
      consensusRpc: 'http://127.0.0.1:5052',
      checkpoint: `0x${'ab'.repeat(32)}`,
      localEndpoints: ['http://192.168.1.20:8545/rpc/FAKE-KEY-0123456789', 'http://127.0.0.1:5052'],
      ownServers: { execution: true, consensus: true }
    }
    const FRONT = { port: 1 }
    const quiet = (): LightClient => unsynced()
    const local: string[] = []
    const localFetch = async (url: string): Promise<Response> => { local.push(url); return new Response('{}') }
    const asked = async (fetch: HostDeps['fetch'] | undefined): Promise<void> => {
      await fetch?.('http://192.168.1.20:8545/rpc/FAKE-KEY-0123456789', { method: 'POST', body: '{}' })
      await fetch?.('http://127.0.0.1:5052/eth/v1/beacon/headers')
    }
    const LOCAL_ASKED = ['http://192.168.1.20:8545/rpc/FAKE-KEY-0123456789', 'http://127.0.0.1:5052/eth/v1/beacon/headers']
    afterEach(() => { local.length = 0 })

    it('is never sent through the routed fetch of a tunnel-profile website\'s client, whose internet servers still are', async () => {
      const starts: Array<{ route: ClientLane | undefined, fetch: HostDeps['fetch'] }> = []
      const spied = deps({ localFetch, startLightClient: (_config, fetch, _report, route) => { starts.push({ route, fetch }); return quiet() } })
      const host = await startHost(config({ lightClient: OWN }), spied)
      running.push(host)
      await get(host, 'unknown.eth', true)
      const tunnelFetch = starts.find((start) => start.route === 'nym')?.fetch
      await asked(tunnelFetch)
      await tunnelFetch?.('https://rpc.example/v3/FAKE-KEY-0123456789', { method: 'POST', body: '{}' })
      expect(local).toEqual(LOCAL_ASKED)
      expect(spied.routed).toEqual(['https://rpc.example/v3/FAKE-KEY-0123456789'])
      expect(spied.direct).toEqual([])
    })

    it('is never sent through the front while the whole browser is on the tunnel, nor through the outside fetch', async () => {
      const starts: Array<HostDeps['fetch']> = []
      const outside: string[] = []
      const spied = deps({
        localFetch,
        startLightClient: (_config, fetch) => { starts.push(fetch); return quiet() },
        outside: { send: async (url) => { outside.push(url); return new Response('{}') }, resolveHost: async () => ['93.184.216.34'] }
      })
      for (const ethereumOutside of [false, true]) {
        local.length = 0
        starts.length = 0
        const host = await startHost(config({ lightClient: OWN, front: FRONT, ...(ethereumOutside && { ethereumOutside }) }), spied)
        running.push(host)
        await asked(starts[0])
        expect(local, `outside ${String(ethereumOutside)}`).toEqual(LOCAL_ASKED)
        expect(spied.direct).toEqual([])
        expect(spied.routed).toEqual([])
        expect(outside).toEqual([])
      }
    })

    it('is never sent through the net fetch of a direct connection either', async () => {
      const starts: Array<HostDeps['fetch']> = []
      const spied = deps({ localFetch, startLightClient: (_config, fetch) => { starts.push(fetch); return quiet() } })
      const host = await startHost(config({ lightClient: OWN }), spied)
      running.push(host)
      await asked(starts[0])
      expect(local).toEqual(LOCAL_ASKED)
      expect(spied.direct).toEqual([])
    })

    it('starts no light client, and says why, when the host has no way to a local server', async () => {
      const starts = vi.fn(() => quiet())
      const host = await startHost(config({ lightClient: OWN }), deps({ startLightClient: starts }))
      running.push(host)
      const page = await get(host, 'unknown.eth', false, '/', true)
      expect(starts).not.toHaveBeenCalled()
      expect(page.body).toContain('cannot be used')
      expect(page.body).not.toContain('FAKE-KEY')
    })

    it('tells the shell why the shared client did not start, so the status page and a bug report say it, with no key in it', async () => {
      const spied = deps({ startLightClient: vi.fn(() => quiet()) })
      const host = await startHost(config({ lightClient: OWN }), spied)
      running.push(host)
      const statuses = spied.posted.filter((message) => message.type === 'status')
      expect(statuses).toHaveLength(1)
      expect(statuses[0]).toMatchObject({ status: { state: 'failed', reason: expect.stringMatching(/Ethereum servers set in Settings cannot be used: .*no way to a server on this computer/), retryAt: undefined } })
      expect(JSON.stringify(spied.posted)).not.toContain('FAKE-KEY')
    })

    it('says nothing to the shell about a light client that starts', async () => {
      const spied = deps({ localFetch, startLightClient: vi.fn(() => quiet()) })
      const host = await startHost(config({ lightClient: OWN }), spied)
      running.push(host)
      expect(spied.posted.filter((message) => message.type === 'status')).toEqual([])
    })

    it('starts no light client when a local address among the servers is not named local', async () => {
      const starts = vi.fn(() => quiet())
      const { localEndpoints: _named, ...unnamed } = OWN
      const host = await startHost(config({ lightClient: unnamed }), deps({ localFetch, startLightClient: starts }))
      running.push(host)
      await get(host, 'unknown.eth', false, '/', true)
      expect(starts).not.toHaveBeenCalled()
    })
  })

  it('never starts for a website that is not in the tunnel profile', async () => {
    const starts = vi.fn(() => { throw new Error('unexpected') })
    const host = await startHost(config({ lightClient: undefined }), deps({ startLightClient: starts }))
    running.push(host)
    await get(host, 'fixture.eth', false)
    expect(starts).not.toHaveBeenCalled()
  })
})

describe('CCIP-Read for a tunnel-profile website', () => {
  const parameters = (url: string): Parameters<typeof guardedCcipRequest>[0] => ({ sender: '0x0000000000000000000000000000000000000001', data: '0x1234', urls: [url] }) as never

  it('is sent through the routed fetch with the name unresolved here', async () => {
    const seen: string[] = []
    const fetch: HostDeps['fetch'] = async (url) => { seen.push(url); return new Response(JSON.stringify({ data: '0xabcd' }), { headers: { 'content-type': 'application/json' } }) }
    await expect(guardedCcipRequest(parameters('https://ccip.example/{sender}/{data}.json'), tunnelCcipDeps(fetch))).resolves.toBe('0xabcd')
    expect(seen).toEqual(['https://ccip.example/0x0000000000000000000000000000000000000001/0x1234.json'])
  })

  it('still refuses what the fence refuses: a private address, a port other than 443, and plain http', async () => {
    const fetch: HostDeps['fetch'] = async () => { throw new Error('must not be reached') }
    for (const url of ['https://10.0.0.1/{data}', 'https://127.0.0.1/{data}', 'https://ccip.example:8443/{data}', 'http://ccip.example/{data}']) {
      await expect(guardedCcipRequest(parameters(url), tunnelCcipDeps(fetch))).rejects.toThrow(/no offchain gateway answered/)
    }
  })
})
