// One rule for a reader that reaches a node when a website has a tunnel on by itself: a row a protocol brought, or the scheme it claims, whose declaration reaches a node is
// read for that website only while the nodes run through the same tunnel (`tunnel-reads.ts`). It is refused before the integration is asked, so no node is woken; a reader that
// reaches none follows the integrations flag alone.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { INTEGRATION_NOT_TUNNELLED, NODE_NOT_TUNNELLED } from '../integration-source.js'
import { tunnelReadRefusal } from '../tunnel-reads.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const PRESS = { 'sec-fetch-mode': 'navigate', 'sec-fetch-user': '?1' }
const ALL_TUNNELS = { nym: true, socks5: true, integration: true }
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
/** The words as an error page spells them: its quotes are escaped. */
const onPage = (words: string): string => words.replaceAll('"', '&#34;')
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

describe('the rule for what a tunnel\'s website may be read through', () => {
  const allowed = { tunnelSitesReadIntegrations: { nym: true }, tunnelSitesReadNodes: { nym: true } }

  it('refuses nothing on no tunnel', () => {
    expect(tunnelReadRefusal({}, undefined, { reachesNode: true })).toBeUndefined()
  })

  it('refuses a tunnel the integrations may not serve, whatever the reader reaches', () => {
    expect(tunnelReadRefusal({ tunnelSitesReadIntegrations: { socks5: true } }, 'nym', {})?.message).toBe(INTEGRATION_NOT_TUNNELLED)
    expect(tunnelReadRefusal({ tunnelSitesReadIntegrations: { nym: false }, tunnelSitesReadNodes: { nym: true } }, 'nym', { reachesNode: true })?.message).toBe(INTEGRATION_NOT_TUNNELLED)
  })

  it('refuses a reader that reaches a node while the nodes do not run through that tunnel, and reads one that reaches none', () => {
    const integrationsOnly = { tunnelSitesReadIntegrations: { nym: true } }
    expect(tunnelReadRefusal(integrationsOnly, 'nym', { reachesNode: true })?.message).toBe(NODE_NOT_TUNNELLED)
    expect(tunnelReadRefusal({ ...integrationsOnly, tunnelSitesReadNodes: { socks5: true } }, 'nym', { reachesNode: true })?.message).toBe(NODE_NOT_TUNNELLED)
    expect(tunnelReadRefusal(integrationsOnly, 'nym', {})).toBeUndefined()
  })

  it('reads a reader that reaches a node while the nodes run through that tunnel', () => {
    expect(tunnelReadRefusal(allowed, 'nym', { reachesNode: true })).toBeUndefined()
  })
})

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures: { 'fixture.eth': `ipfs://${dag.root.toString()}` }, ...overrides }
}

/** A host whose fetches all serve the gateways, and each says when it was used; the reader reads on its own. */
function deps (): HostDeps & { readonly direct: string[], readonly routed: string[] } {
  const direct: string[] = []
  const routed: string[] = []
  const gw = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  return {
    direct,
    routed,
    fetch: async (url, init) => { direct.push(url); return await serve(url, init) },
    routedFetch: () => async (url, init) => { routed.push(url); return await serve(url, init) },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
}

/** The package's reader in a host. `reaches`: its declaration reaches a node, as main marks it: its claims, and each row that does not say it reads only the network. */
async function started (reaches: boolean, overrides: Partial<HostConfig> = {}) {
  const spied = deps()
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, ipfsOrder(), reaches)
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT, tunnelSitesReadIntegrations: ALL_TUNNELS, ...overrides }), { ...spied, post: reader.post((_message: FromHost) => {}) })
  reader.attach(host)
  running.push(host)
  return { host, reader, gw, spied }
}

async function get (host: RunningHost, tunnel: TunnelRoute, name: string, headers: Record<string, string> = DOCUMENT, path = '/'): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: host.routePorts[tunnel], path, servername: name, rejectUnauthorized: false, headers: { host: name, 'x-orivon-partition': `https://${name}`, ...headers } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

describe('a tunnel\'s website and a row that reaches a node', () => {
  it('never wakes or asks the node, and reads nothing, while the nodes do not run through that tunnel', async () => {
    const { host, reader, gw, spied } = await started(true, { tunnelSitesReadNodes: {} })
    const answer = await get(host, 'nym', 'fixture.eth')
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    expect(spied.direct).toEqual([])
    expect(spied.routed).toEqual([])
  })

  it('reads through the node row once the nodes run through that tunnel', async () => {
    const { host, reader, gw } = await started(true, { tunnelSitesReadNodes: { nym: true } })
    expect(await get(host, 'nym', 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('node:mount')
    expect(gw.requests.every((url) => url.startsWith(`${NODE}/`))).toBe(true)
  })

  it('refuses a website of a tunnel the nodes do not run through, though they run through another', async () => {
    const { host, reader, gw } = await started(true, { tunnelSitesReadNodes: { socks5: true } })
    const answer = await get(host, 'nym', 'fixture.eth')
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('follows the integrations flag alone for a row whose declaration reaches no node', async () => {
    const { host, reader } = await started(false, { tunnelSitesReadNodes: {} })
    expect(await get(host, 'nym', 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('node:mount')
    const away = await started(false, { tunnelSitesReadIntegrations: {}, tunnelSitesReadNodes: { nym: true } })
    const refused = await get(away.host, 'nym', 'fixture.eth')
    expect(refused.status).toBe(502)
    expect(refused.body).toContain(onPage(INTEGRATION_NOT_TUNNELLED))
    expect(away.reader.calls).toEqual([])
  })
})

/** The address of the button the error page offers for a row set to Ask. */
const offerOf = (body: string): string => /class="retry" id="load-through-[^"]*" href="([^"]+)"/.exec(body)?.[1]?.replaceAll('&#38;', '&') ?? ''

describe('a tunnel\'s website and a declaration that serves a row that reaches the node and a row that reads only the network', () => {
  it('reads nothing before the press, then reads the gateways and never asks the node, while the nodes do not run through that tunnel', async () => {
    const { host, reader, gw } = await started(true, { tunnelSitesReadNodes: {} })
    const refused = await get(host, 'nym', 'fixture.eth')
    expect(refused.status).toBe(502)
    // The node's row is refused before the reader is asked, and the gateways' row is on Ask: the reader was asked nothing and no server was read.
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    const href = offerOf(refused.body)
    expect(decodeURIComponent(/source=([^&]+)/.exec(href)?.[1] ?? '')).toBe(GATEWAYS_ROW_ID)
    expect(await get(host, 'nym', 'fixture.eth', PRESS, href)).toMatchObject({ status: 303 })
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    // After the yes the gateways are read, for this tunnel's profile; the node is never asked.
    expect(await get(host, 'nym', 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls.every((call) => call.startsWith('gateways:'))).toBe(true)
    expect(reader.calls).toContain('gateways:mount')
    expect(gw.requests.length).toBeGreaterThan(0)
    expect(gw.requests.every((url) => url.startsWith(`${GATEWAY}/`))).toBe(true)
    // Every call of the load, the reads of its mount among them, asks the integration on the tunnel's route.
    expect(reader.routes.length).toBeGreaterThan(0)
    expect(reader.routes.every((call) => call.endsWith('@nym'))).toBe(true)
    expect(reader.routes).toContain('gateways:read@nym')
  })

  it('asks the integration on no tunnel for a website on none', async () => {
    const { host, reader } = await started(true, { tunnelSitesReadNodes: {} })
    const direct = await new Promise<{ status: number }>((resolve, reject) => {
      request({ host: '127.0.0.1', port: host.port, path: '/', servername: 'fixture.eth', rejectUnauthorized: false, headers: { host: 'fixture.eth', 'x-orivon-partition': 'https://fixture.eth', ...DOCUMENT } }, (res) => { res.resume(); res.on('end', () => { resolve({ status: res.statusCode ?? 0 }) }) }).on('error', reject).end()
    })
    expect(direct.status).toBe(200)
    expect(reader.routes.length).toBeGreaterThan(0)
    expect(reader.routes.every((call) => call.endsWith('@direct'))).toBe(true)
  })

  it('refuses the node\'s row for a tunnel the nodes do not run through, though they run through another, and still offers the gateways', async () => {
    const { host, reader, gw } = await started(true, { tunnelSitesReadNodes: { socks5: true } })
    const refused = await get(host, 'nym', 'fixture.eth')
    expect(refused.status).toBe(502)
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
    expect(decodeURIComponent(/source=([^&]+)/.exec(offerOf(refused.body))?.[1] ?? '')).toBe(GATEWAYS_ROW_ID)
  })

  it('serves both rows as before while the nodes run through that tunnel: the node reads first, and the gateways after a yes when it cannot', async () => {
    const up = await started(true, { tunnelSitesReadNodes: { nym: true } })
    expect(await get(up.host, 'nym', 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(up.reader.calls).toContain('node:mount')
    expect(up.reader.calls.some((call) => call.startsWith('gateways:'))).toBe(false)
    const down = await started(true, { tunnelSitesReadNodes: { nym: true } })
    down.gw.missing.add(NODE)
    const refused = await get(down.host, 'nym', 'fixture.eth')
    expect(refused.status).toBe(502)
    expect(down.reader.calls).toContain('node:mount')
    expect(down.reader.calls.some((call) => call.startsWith('gateways:'))).toBe(false)
    const href = offerOf(refused.body)
    expect(await get(down.host, 'nym', 'fixture.eth', PRESS, href)).toMatchObject({ status: 303 })
    expect(await get(down.host, 'nym', 'fixture.eth')).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(down.reader.calls).toContain('gateways:mount')
  })
})

describe('a tunnel\'s website and the address of a scheme whose integration reaches a node', () => {
  const typed = `${dag.root.toString()}.ipfs.orivon`

  it('is refused before the integration is asked while the nodes do not run through that tunnel', async () => {
    const { host, reader, gw } = await started(true, { tunnelSitesReadNodes: {} })
    const answer = await get(host, 'nym', typed)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(onPage(NODE_NOT_TUNNELLED))
    expect(reader.calls).toEqual([])
    expect(gw.requests).toEqual([])
  })

  it('is read from the node once the nodes run through that tunnel', async () => {
    const { host, reader } = await started(true, { tunnelSitesReadNodes: { nym: true } })
    expect(await get(host, 'nym', typed)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('typed:mount')
  })

  it('follows the integrations flag alone when the integration reaches no node', async () => {
    const { host, reader } = await started(false, { tunnelSitesReadNodes: {} })
    expect(await get(host, 'nym', typed)).toEqual({ status: 200, body: '<h1>fixture</h1>' })
    expect(reader.calls).toContain('typed:mount')
  })
})
