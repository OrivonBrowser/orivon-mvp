// What a website's load says of the tunnel it leaves through: the wait for the first connection is listed once a request of the load goes out
// through the tunnel, ends at the first answer, and is listed by no load after one request through that tunnel has been answered. The reader of an integration
// leaves through main, whose front for the tunnel says when a byte came back (`tunnel-answered`): what the reader answers says nothing of it.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { AnsweredRoute, FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { isLoopbackHost } from '../../../broker/policy/origin.js'
import { ipfsOrder, startHostOverIpfs } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { LoadRow } from '../../resolution/load-order.js'
import type { HostDeps, RunningHost } from '../service.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const config = (overrides: Partial<HostConfig> = {}): HostConfig => ({
  port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {},
  tunnelSitesReadIntegrations: { nym: true, socks5: true }, fixtures: { 'first.eth': `ipfs://${dag.root.toString()}`, 'second.eth': `ipfs://${dag.root.toString()}` }, ...overrides
})

/**
 * A host whose fetches serve the gateway while `down` says no, and fail while it does; `posted` holds what it told main. The reader's requests are carried by main, whose
 * front for the tunnel tells the host the first byte of an answer came back, for a target that is not this computer: that is played here, for the route the next load
 * leaves by (`carried.route`; none: the request is answered from the reader's own store, with no carried request).
 */
function deps (down: () => boolean = () => false): HostDeps & { readonly posted: FromHost[], readonly carried: { route: AnsweredRoute | undefined, host: RunningHost | undefined } } {
  const posted: FromHost[] = []
  const carried: { route: AnsweredRoute | undefined, host: RunningHost | undefined } = { route: undefined, host: undefined }
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => {
    if (down()) throw new Error('the tunnel is down')
    const response = await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
    if (carried.route !== undefined && !isLoopbackHost(new URL(url).hostname)) carried.host?.tunnelAnswered(carried.route)
    return response
  }
  return {
    posted,
    carried,
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

/** The host over the IPFS package's rows, which `spied.carried` is told of, and which `afterEach` closes. */
async function start (spied: ReturnType<typeof deps>, overrides: Partial<HostConfig> = {}, order?: readonly LoadRow[]): Promise<RunningHost> {
  const host = await startHostOverIpfs(config(overrides), spied, order)
  running.push(host)
  spied.carried.host = host
  return host
}

async function load (running: Pick<RunningHost, 'port' | 'routePorts'>, host: string, tunnel: TunnelRoute | undefined): Promise<number> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(running, tunnel), path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}`, 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }, (res) => {
      res.resume()
      res.on('end', () => { resolve(res.statusCode ?? 0) })
    }).on('error', reject).end()
  })
}

/** The steps a load of `host` ended with, as the host told main. */
function endedSteps (posted: readonly FromHost[], host: string) {
  const last = posted.filter((message) => message.type === 'load-progress' && message.host === host && message.steps.ended !== undefined).at(-1)
  return last?.type === 'load-progress' ? last.steps.steps.map(({ stage, by, label, state }) => ({ stage, by, label, state })) : undefined
}

describe('the wait for a tunnel, listed by the loads that leave through it', () => {
  it('lists it first for the first load of a tunnel-profile website, and for no load after', async () => {
    const spied = deps()
    const host = await start(spied)
    spied.carried.route = 'nym'
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    expect(await load(host, 'second.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toEqual({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'done' })
    expect(endedSteps(spied.posted, 'second.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })

  it('tells main the route each load travels, so one name opened direct and through a tunnel is two loads', async () => {
    const spied = deps()
    const host = await start(spied)
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    spied.carried.route = 'nym'
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    spied.carried.route = 'socks5'
    expect(await load(host, 'first.eth', 'socks5')).toBe(200)
    const routes = new Set(spied.posted.flatMap((message) => message.type === 'load-progress' && message.host === 'first.eth' ? [message.route] : []))
    expect([...routes].sort()).toEqual(['direct', 'nym', 'socks5'])
    const stagesOf = (route: string): readonly string[] | undefined => {
      const last = spied.posted.filter((message) => message.type === 'load-progress' && message.route === route && message.steps.ended !== undefined).at(-1)
      return last?.type === 'load-progress' ? last.steps.steps.map((step) => step.stage) : undefined
    }
    expect(stagesOf('direct')).toEqual(['name', 'content', 'page'])
    expect(stagesOf('nym')).toEqual(['route', 'name', 'content', 'page'])
  })

  it('lists it for the first load while the whole browser is on the tunnel, and for no load after', async () => {
    const spied = deps()
    const host = await start(spied, { front: { port: 1 } })
    spied.carried.route = 'browser'
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(await load(host, 'second.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toEqual({ stage: 'route', by: 'the tunnel', label: 'Connecting through the tunnel', state: 'done' })
    expect(endedSteps(spied.posted, 'second.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })

  it('lists it for no load of a browser that is on no tunnel', async () => {
    const spied = deps()
    const host = await start(spied)
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })

  it('lists it for a load of a tunnel-profile website whose reader is an integration, from the request its calls carry until the first byte of an answer comes back through the tunnel', async () => {
    const spied = deps()
    const host = await start(spied)
    spied.carried.route = 'socks5'
    expect(await load(host, 'first.eth', 'socks5')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toEqual({ stage: 'route', by: 'your proxy', label: 'Connecting through your proxy', state: 'done' })
  })

  it('answers the wait only for the tunnel whose front carried the byte, and a tunnel told before its table started has answered when it does', async () => {
    const spied = deps()
    const host = await start(spied)
    host.tunnelAnswered('socks5')
    expect(await load(host, 'first.eth', 'socks5')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
    spied.carried.route = 'nym'
    expect(await load(host, 'second.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'second.eth')?.[0]).toEqual({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'done' })
  })

  it('lists it again for the next load once main said what carries the tunnel changed, for that tunnel alone', async () => {
    const spied = deps()
    const host = await start(spied)
    host.tunnelAnswered('socks5')
    host.tunnelAnswered('nym')
    expect(await load(host, 'first.eth', 'socks5')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
    host.tunnelForgotten('socks5')
    spied.carried.route = 'socks5'
    expect(await load(host, 'second.eth', 'socks5')).toBe(200)
    expect(endedSteps(spied.posted, 'second.eth')?.[0]).toEqual({ stage: 'route', by: 'your proxy', label: 'Connecting through your proxy', state: 'done' })
    spied.carried.route = undefined
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])  })

  it('lists it again for the next load of a browser on a tunnel once main said the tunnel it is on changed', async () => {
    const spied = deps()
    const host = await start(spied, { front: { port: 1 } })
    host.tunnelAnswered('browser')
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
    host.tunnelForgotten('browser')
    spied.carried.route = 'browser'
    expect(await load(host, 'second.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'second.eth')?.[0]).toEqual({ stage: 'route', by: 'the tunnel', label: 'Connecting through the tunnel', state: 'done' })
  })

  it('lists it again for the next load when the reader answered from its own store, with no request carried through the tunnel', async () => {
    const spied = deps()
    const host = await start(spied)
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toMatchObject({ stage: 'route', by: 'Nym' })
    expect(endedSteps(spied.posted, 'first.eth')?.[0]?.state).not.toBe('done')
    spied.carried.route = 'nym'
    expect(await load(host, 'second.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'second.eth')?.[0]).toEqual({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'done' })
  })

  it('lists it again for the next load when the request carried through the tunnel failed and no byte came back', async () => {
    let down = true
    const spied = deps(() => down)
    const host = await start(spied)
    spied.carried.route = 'nym'
    expect(await load(host, 'first.eth', 'nym')).not.toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toMatchObject({ stage: 'route', by: 'Nym' })
    expect(endedSteps(spied.posted, 'first.eth')?.[0]?.state).not.toBe('done')
    down = false
    expect(await load(host, 'second.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'second.eth')?.[0]).toEqual({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'done' })
  }, 60_000)

  it('lists it again for the next load when the nodes follow the tunnel and the reader was answered by the local node over loopback, which no front carries', async () => {
    const spied = deps()
    const host = await start(spied, { tunnelSitesReadNodes: { nym: true, socks5: true } }, ipfsOrder('on', 'off'))
    spied.carried.route = 'nym'
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toMatchObject({ stage: 'route', by: 'Nym' })
    expect(endedSteps(spied.posted, 'first.eth')?.[0]?.state).not.toBe('done')
  })

  it('lists it for no load that the integrations setting refuses, since nothing is asked of the integration and nothing goes out', async () => {
    const spied = deps()
    const host = await start(spied, { tunnelSitesReadIntegrations: { nym: false, socks5: true } })
    expect(await load(host, 'first.eth', 'nym')).not.toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage) ?? []).not.toContain('route')
  })
})
