// A request the shell marked as a tunnel-profile website's is served from protocols that reach the network through the
// routed fetch and nothing else: the choice per route, the Swarm refusal, the light client of its own, and CCIP-Read.

import { request } from 'node:https'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { ChainError } from '../../og/chain.js'
import bundledCensus from '../../og/census.json'
import { VECTORS } from '../../og/tests/vectors.js'
import { fakeProvider, worldOf } from '../../og/tests/world.js'
import { referenceCid } from '../../swarm/reference.js'
import { buildSite } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { EgressRefused, guardedCcipRequest } from '../egress.js'
import type { ClientLane } from '../light-client/light-client.js'
import type { FromHost, HostConfig, LightClientConfig, TunnelRoute } from '../protocol.js'
import { DEFAULT_LOAD_ORDER, withIpfsSource } from '../../resolution/load-order.js'
import { ResolutionError } from '../../resolution/records.js'
import { DIRECT_ROUTE, RouteMeter, TUNNEL_PROFILE } from '../../route-pace.js'
import { paceOn } from '../pace.js'
import { startHost } from '../service.js'
import type { HostDeps, LightClient, RunningHost } from '../service.js'
import { IPFS_NOT_TUNNELLED, SWARM_NOT_TUNNELLED, tunnelCcipDeps } from '../tunnel-protocols.js'
import { TunnelUnavailable } from '../routed-fetch.js'
import { ETH_OG_PATHS, ETH_PATHS } from '../../tests/name-router.test-helpers.js'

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
  it('reads a tunnel-profile website from the routed fetch alone', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', true)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.routed.length).toBeGreaterThan(0)
    expect(spied.direct).toEqual([])
  })

  it('reads any other website from the ordinary fetch, and never from the routed one', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', false)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.direct.length).toBeGreaterThan(0)
    expect(spied.routed).toEqual([])
  })

  it('keeps what each route mounted apart: a name proved through the tunnel is not the record a direct website is served', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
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
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    for (const tunnel of ['nym', 'socks5', 'integration'] as const) {
      spied.routed.length = 0
      expect(await get(host, 'fixture.eth', tunnel), tunnel).toEqual({ status: 200, body: '<h1>fixture</h1>' })
      expect(spied.routed.length, tunnel).toBeGreaterThan(0)
    }
    expect(spied.direct).toEqual([])
  })

  it('does not take the route from the request: a mark naming a tunnel on the own road\'s port is read direct, and one naming another tunnel on a tunnel\'s port is that tunnel\'s', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', false, '/', false, { 'x-orivon-route': 'nym' })).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.routed).toEqual([])
    expect(spied.direct.length).toBeGreaterThan(0)
    spied.direct.length = 0
    expect(await get(host, 'fixture.eth', 'socks5', '/', false, { 'x-orivon-route': 'nym' })).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.direct).toEqual([])
  })

  it('serves the own road\'s request for a host only a tunnel\'s front decided as the own road\'s: the connection says whose it is, and a decision does not', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await host.answer({ kind: 'name-outcome', host: 'fixture.eth', route: 'nym' })).toMatchObject({ kind: expect.stringMatching(/content|stop/) })
    expect(await get(host, 'fixture.eth', false)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.routed).toEqual([])
    expect(spied.direct.length).toBeGreaterThan(0)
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

  it('reads a website of each tunnel through that tunnel\'s fetch alone', async () => {
    const { spied, through } = perTunnel()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', 'nym')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(through.nym.length).toBeGreaterThan(0)
    expect(through.socks5, 'Nym\'s website never used the proxy\'s fetch').toEqual([])
    const before = through.nym.length
    expect(await get(host, 'fixture.eth', 'socks5')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(through.socks5.length).toBeGreaterThan(0)
    expect(through.nym.length, 'and the proxy\'s website never used Nym\'s').toBe(before)
    expect(spied.direct).toEqual([])
  })

  it('reads a website of the third-party tunnel through its fetch alone, never another tunnel\'s and never direct', async () => {
    const { spied, through, made } = perTunnel()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', 'integration')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(through.integration.length).toBeGreaterThan(0)
    expect(through.nym).toEqual([])
    expect(through.socks5).toEqual([])
    expect(spied.direct).toEqual([])
    expect(made).toEqual(['integration'])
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
    const host = await startHost(config(), spied)
    running.push(host)
    await get(host, 'fixture.eth', 'nym')
    const asked = (route?: TunnelRoute) => host.answer({ kind: 'provenance', host: 'fixture.eth', partition: 'https://fixture.eth', ...(route === undefined ? {} : { route }) })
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

describe('the IPFS node for a tunnel-profile website', () => {
  const NODE = 'http://127.0.0.1:20123'
  const NODE_CONFIG = { endpoint: NODE, partitionSalt: 'ab'.repeat(32), lookupService: true }

  async function started (overrides: Partial<HostConfig>) {
    const spied = deps({
      // The node is on loopback and answers like a gateway; the routed fetch answers the gateways only.
      fetch: async (url, init) => { spied.direct.push(url); return await fakeGateways(dag.blocks).fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }) }
    })
    const host = await startHost(config({ ipfsNode: NODE_CONFIG, ...overrides }), spied)
    running.push(host)
    return { host, spied }
  }

  async function tunnelGet (port: number | undefined, headers: Record<string, string> = {}): Promise<{ status: number, body: string }> {
    return await new Promise((resolve, reject) => {
      request({ host: '127.0.0.1', port, path: '/', servername: 'fixture.eth', rejectUnauthorized: false, headers: { host: 'fixture.eth', 'x-orivon-partition': 'https://fixture.eth', ...headers } }, (res) => {
        let body = ''
        res.on('data', (c: Buffer) => { body += c.toString() })
        res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
      }).on('error', reject).end()
    })
  }

  it('serves the website from the node when the nodes may serve such a website, reading the node on loopback and nothing through the tunnel', async () => {
    const { host, spied } = await started({ tunnelSitesReadNodes: { nym: true } })
    const page = tunnelGet(host.routePorts.nym)
    await vi.waitFor(() => { expect(spied.posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    expect(await page).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.direct.length).toBeGreaterThan(0)
    expect(spied.direct.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
    expect(spied.routed).toEqual([])
  })

  it('never asks the node for a website on a tunnel the nodes do not use, though they serve the other tunnel\'s', async () => {
    const { host, spied } = await started({ tunnelSitesReadNodes: { socks5: true } })
    const answer = await tunnelGet(host.routePorts.nym, DOCUMENT)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(IPFS_NOT_TUNNELLED.replaceAll('"', '&#34;'))
    expect(spied.posted).not.toContainEqual({ type: 'node-wanted', node: 'ipfs-node' })
    expect(spied.direct).toEqual([])
  })

  it('never asks the node, and reads no gateway, when the nodes run outside a tunnel they were asked to follow; it offers the gateways instead', async () => {
    const { host, spied } = await started({})
    const answer = await tunnelGet(host.routePorts.nym, DOCUMENT)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(IPFS_NOT_TUNNELLED.replaceAll('"', '&#34;'))
    expect(answer.body).toContain('the tunnel&#39;s exit address')
    expect(spied.posted).not.toContainEqual({ type: 'node-wanted', node: 'ipfs-node' })
    expect(spied.routed).toEqual([])
    expect(spied.direct).toEqual([])
  })

  it('reads the gateways through the tunnel, and only those, after the person\'s yes for this site', async () => {
    const { host, spied } = await started({})
    const refused = await tunnelGet(host.routePorts.nym, DOCUMENT)
    const href = /id="load-through-gateways" href="([^"]+)"/.exec(refused.body)?.[1]?.replaceAll('&#38;', '&') ?? ''
    const accepted = await new Promise<number>((resolve, reject) => {
      request({ host: '127.0.0.1', port: host.routePorts.nym, path: href, servername: 'fixture.eth', rejectUnauthorized: false, headers: { host: 'fixture.eth', 'x-orivon-partition': 'https://fixture.eth', 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' } }, (res) => { res.resume(); res.on('end', () => { resolve(res.statusCode ?? 0) }) }).on('error', reject).end()
    })
    expect(accepted).toBe(303)
    expect(await tunnelGet(host.routePorts.nym, DOCUMENT)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(spied.routed.length).toBeGreaterThan(0)
    expect(spied.direct).toEqual([])
  })

  it('follows a new load order in the tunnel\'s websites too: the node is no longer asked once its row is Off', async () => {
    const { host, spied } = await started({ tunnelSitesReadNodes: { nym: true } })
    const page = tunnelGet(host.routePorts.nym)
    await vi.waitFor(() => { expect(spied.posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    expect((await page).status).toBe(200)
    expect(spied.routed).toEqual([])
    host.loadOrder(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    expect((await tunnelGet(host.routePorts.nym)).status).toBe(200)
    expect(spied.routed.length).toBeGreaterThan(0)
  })

  it('reads the gateways through the tunnel, as the person chose, when the source is gateways and no node is configured', async () => {
    const spied = deps()
    const host = await startHost(config(), spied)
    running.push(host)
    expect(await get(host, 'fixture.eth', true)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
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

describe('the servers a `.og` name\'s old history is asked of', () => {
  const CONFIG: LightClientConfig = { executionRpcs: ['https://rpc.example'], consensusRpc: 'https://beacon.example', checkpoint: `0x${'ab'.repeat(32)}` }
  const NAME = VECTORS.find((one) => one.id === 'unwrapped-passes') as (typeof VECTORS)[number]
  const HEAD = bundledCensus.block + 60_000
  const RING = 8_191
  /** Written after the bundled census and before the newest 8,191 blocks, so only the servers can still read it. */
  const world = worldOf(NAME, { spread: 300, head: HEAD, first: bundledCensus.block + 2_000 })
  const outsideRing = (block: number): ChainError | undefined => block < HEAD - RING ? new ChainError('invalid', `block ${String(block)} is outside EIP-2935 ring buffer range`) : undefined
  const lightClient = (): ReturnType<typeof fakeProvider> => fakeProvider(world, { faults: { logs: (filter) => outsideRing(filter.fromBlock), transactionAt: outsideRing } })

  /** Two light clients, as a host starts them: the shared one (no route) and a tunnel's (`nym`), each with servers of its own. */
  function started (): { clients: (route?: ClientLane) => LightClient, shared: ReturnType<typeof fakeProvider>, tunnel: ReturnType<typeof fakeProvider> } {
    const shared = fakeProvider(world, { maxSpan: 10_000 })
    const tunnel = fakeProvider(world, { maxSpan: 10_000 })
    return { shared, tunnel, clients: (route) => ({ status: () => ({ state: 'off' }), provider: lightClient(), serverReads: route === undefined ? shared : tunnel }) }
  }

  it('is the shared light client\'s own servers, for a website outside a tunnel', async () => {
    const { clients, shared, tunnel } = started()
    const host = await startHost(config({ lightClient: CONFIG, namePaths: ETH_OG_PATHS }), deps({ startLightClient: (_config, _fetch, _report, route) => clients(route) }))
    running.push(host)
    await get(host, `${NAME.label}.og`, false, '/', true)
    expect(shared.asked.logs.length).toBeGreaterThan(0)
    expect(tunnel.asked.logs).toEqual([])
  }, 40_000)

  it('is the light client of its own servers, for a website in a tunnel\'s profile, and never the shared client\'s', async () => {
    const { clients, shared, tunnel } = started()
    const host = await startHost(config({ lightClient: CONFIG, namePaths: ETH_OG_PATHS }), deps({ startLightClient: (_config, _fetch, _report, route) => clients(route) }))
    running.push(host)
    await get(host, `${NAME.label}.og`, true, '/', true)
    expect(tunnel.asked.logs.length).toBeGreaterThan(0)
    expect(shared.asked.logs).toEqual([])
  }, 40_000)
})
