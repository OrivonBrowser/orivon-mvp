// What a website's load says of the tunnel it leaves through: the wait for the first connection is listed once a request of the load goes out
// through the tunnel, ends at the first answer, and is listed by no load after one request through that tunnel has been answered. The content here is read by an integration's row, so the request is one main carries.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHostOverIpfs } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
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

/** A host whose fetches serve the gateway; `posted` holds what it told main. */
function deps (): HostDeps & { readonly posted: FromHost[] } {
  const posted: FromHost[] = []
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    posted,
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
    const host = await startHostOverIpfs(config(), spied)
    running.push(host)
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
    expect(await load(host, 'second.eth', 'nym')).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toEqual({ stage: 'route', by: 'Nym', label: 'Connecting through Nym', state: 'done' })
    expect(endedSteps(spied.posted, 'second.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })

  it('tells main the route each load travels, so one name opened direct and through a tunnel is two loads', async () => {
    const spied = deps()
    const host = await startHostOverIpfs(config(), spied)
    running.push(host)
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(await load(host, 'first.eth', 'nym')).toBe(200)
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
    const host = await startHostOverIpfs(config({ front: { port: 1 } }), spied)
    running.push(host)
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(await load(host, 'second.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.[0]).toEqual({ stage: 'route', by: 'the tunnel', label: 'Connecting through the tunnel', state: 'done' })
    expect(endedSteps(spied.posted, 'second.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })

  it('lists it for no load of a browser that is on no tunnel', async () => {
    const spied = deps()
    const host = await startHostOverIpfs(config(), spied)
    running.push(host)
    expect(await load(host, 'first.eth', undefined)).toBe(200)
    expect(endedSteps(spied.posted, 'first.eth')?.map((step) => step.stage)).toEqual(['name', 'content', 'page'])
  })
})
