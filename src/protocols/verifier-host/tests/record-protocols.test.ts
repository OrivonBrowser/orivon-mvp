// The `https` and `http` rows as the host wires them: the route each website's record fetches take, the fence every one passes,
// and the second gate a loopback record needs.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { createDirectFetch } from '../direct-fetch.js'
import type { DirectFetch } from '../direct-fetch.js'
import type { FromHost, HostConfig, TunnelRoute } from '../protocol.js'
import { DEFAULT_LOAD_ORDER, setMode } from '../../resolution/load-order.js'
import { startProtocols } from '../protocols.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { TunnelUnavailable } from '../routed-fetch.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'
import { EVERY_TUNNEL_PORT, portFor } from './route-ports.test-helpers.js'
import { withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const PUBLIC = '93.184.216.34'
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const order = (http: 'on' | 'off') => setMode(withIpfsRows(DEFAULT_LOAD_ORDER, 'gateways'), 'http', http)

function config (fixtures: NonNullable<HostConfig['fixtures']>, overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: EVERY_TUNNEL_PORT, namePaths: ETH_PATHS, lightClient: undefined, gateways: ['https://gateway.test'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, fixtures, loadOrder: order('on'), ...overrides }
}

const html = (title: string): Response => new Response(`<h1>${title}</h1>`, { headers: { 'content-type': 'text/html', 'content-length': String(title.length + 9) } })

interface Spied extends HostDeps {
  /** What each route was asked for, by URL. */
  readonly via: { readonly fetch: string[], readonly record: string[], readonly routed: Record<TunnelRoute, string[]>, readonly resolved: string[] }
  readonly posted: FromHost[]
}

/** A host whose three ways out each serve every server with the same page and say what they were asked for. */
function deps (overrides: Partial<HostDeps> = {}, resolve: (host: string) => readonly string[] = () => [PUBLIC]): Spied {
  const via: Spied['via'] = { fetch: [], record: [], routed: { nym: [], socks5: [], integration: [] }, resolved: [] }
  const posted: FromHost[] = []
  return {
    via,
    posted,
    fetch: async (url) => { via.fetch.push(url); return html('by name') },
    recordFetch: async (url) => { via.record.push(url); return html('pinned') },
    routedFetch: (tunnel) => async (url) => { via.routed[tunnel].push(url); return html('routed') },
    resolveHost: async (host) => { via.resolved.push(host); return resolve(host) },
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    ...overrides
  }
}

async function get (running: Pick<RunningHost, 'port' | 'routePorts'>, host: string, tunnel?: TunnelRoute): Promise<{ status: number, body: string }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: portFor(running, tunnel), path: '/', servername: host, rejectUnauthorized: false, headers: { host, 'x-orivon-partition': `https://${host}`, 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } }, (res) => {
      let body = ''
      res.on('data', (c: Buffer) => { body += c.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body }) })
    }).on('error', reject).end()
  })
}

async function started (fixtures: NonNullable<HostConfig['fixtures']>, spied: Spied, overrides: Partial<HostConfig> = {}): Promise<RunningHost> {
  const host = await startHost(config(fixtures, overrides), spied)
  running.push(host)
  return host
}

describe('a website whose record names a server', () => {
  it('is read by name through the host\'s ordinary fetch while a proxy applies, with the fence applied first', async () => {
    const spied = deps()
    const host = await started({ 'rec.eth': { 'content.https': 'https://site.example/' } }, spied)
    expect(await get(host, 'rec.eth')).toEqual({ status: 200, body: '<h1>by name</h1>' })
    expect(spied.via.fetch).toEqual(['https://site.example/'])
    expect(spied.via.resolved).toContain('site.example')
    expect(spied.via.record).toEqual([])
  })

  it('is dialled at the address the fence checked, by the record source\'s own client, while no proxy applies', async () => {
    const dialled: Array<{ url: string, addresses: readonly string[] }> = []
    const spied = deps({ recordFetch: async (url, _init, addresses) => { dialled.push({ url, addresses }); return html('pinned') } })
    const host = await started({ 'rec.eth': { 'content.https': 'https://site.example/' } }, spied, { ccipDirect: true })
    expect(await get(host, 'rec.eth')).toEqual({ status: 200, body: '<h1>pinned</h1>' })
    expect(dialled).toEqual([{ url: 'https://site.example/', addresses: [PUBLIC] }])
    expect(spied.via.fetch, 'and not once by name').toEqual([])
  })

  it('loads an http record on port 80 only when the person turned the HTTP row on, pinned like the https one', async () => {
    const dialled: string[] = []
    const spied = deps({ recordFetch: async (url, _init, addresses) => { dialled.push(`${url} ${addresses.join(',')}`); return html('plain') } })
    const fixtures = { 'plain.eth': { 'content.http': 'http://site.example/' } }
    const off = await started(fixtures, spied, { ccipDirect: true, recordHttpDirect: true, loadOrder: order('off') })
    expect((await get(off, 'plain.eth')).status).toBeGreaterThanOrEqual(400)
    expect(dialled, 'with the row Off nothing is asked').toEqual([])
    const on = await started(fixtures, spied, { ccipDirect: true, recordHttpDirect: true })
    expect(await get(on, 'plain.eth')).toEqual({ status: 200, body: '<h1>plain</h1>' })
    expect(dialled).toEqual([`http://site.example/ ${PUBLIC}`])
  })

  it('does not load an http record by name while a proxy applies or the whole browser is on the tunnel, and loads one that is an address', async () => {
    const front = { port: 9 }
    for (const overrides of [{}, { front }] as const) {
      const spied = deps()
      const host = await started({ 'plain.eth': { 'content.http': 'http://site.example/' }, 'rebind.eth': { 'content.http': 'http://192-168-1-1.nip.io/' }, 'bare.eth': { 'content.http': `http://${PUBLIC}/` } }, spied, { ccipDirect: false, ...overrides })
      for (const name of ['plain.eth', 'rebind.eth']) expect((await get(host, name)).status, name).toBeGreaterThanOrEqual(400)
      expect(spied.via.fetch, 'nothing was asked by name').toEqual([])
      expect(await get(host, 'bare.eth')).toEqual({ status: 200, body: '<h1>by name</h1>' })
      expect(spied.via.fetch).toEqual([`http://${PUBLIC}/`])
    }
  })

  it('is never dialled around a proxy that applies to plain HTTP, though none applies to https, and is not reached by name through it either', async () => {
    const dialled: string[] = []
    const spied = deps({ recordFetch: async (url) => { dialled.push(url); return html('pinned') } })
    const fixtures = { 'plain.eth': { 'content.http': 'http://site.example/' }, 'secure.eth': { 'content.https': 'https://site.example/' } }
    const host = await started(fixtures, spied, { ccipDirect: true, recordHttpDirect: false })
    expect((await get(host, 'plain.eth')).status, 'the http row is neither pinned nor sent through the proxy by name').toBeGreaterThanOrEqual(400)
    expect(spied.via.fetch, 'no plain-HTTP request by name').toEqual([])
    expect(dialled, 'no plain-HTTP dial around the proxy').toEqual([])
    expect(await get(host, 'secure.eth'), 'the https row is dialled, as no proxy applies to https').toEqual({ status: 200, body: '<h1>pinned</h1>' })
    expect(dialled).toEqual(['https://site.example/'])
  })

  it('cannot be turned on a loopback or LAN address by a name that resolves there, or by one whose answer mixes in such an address', async () => {
    for (const answer of [['127.0.0.1'], ['10.1.2.3'], ['192.168.0.9'], ['169.254.1.1'], ['::1'], [PUBLIC, '10.0.0.1']]) {
      const spied = deps({}, () => answer)
      const host = await started({ 'rebind.eth': { 'content.http': 'http://rebind.example/' } }, spied, { ccipDirect: true, recordHttpDirect: true })
      expect((await get(host, 'rebind.eth')).status, answer.join(',')).toBeGreaterThanOrEqual(400)
      expect([...spied.via.record, ...spied.via.fetch], `${answer.join(',')} was never dialled`).toEqual([])
    }
  })

  it('has the real pinned client refuse an address that is not public unicast, whatever the check let through', async () => {
    const client: DirectFetch = createDirectFetch({ allowHttp: true, allowRedirect: true })
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '169.254.1.1', '::1', 'fe80::1']) {
      await expect(client('http://rebind.example/', undefined, [address]), address).rejects.toThrow(/refuses to dial|not a canonical public/)
    }
    await expect(client('http://rebind.example:8080/', undefined, [PUBLIC])).rejects.toThrow(/only reaches port 80/)
    await expect(createDirectFetch()('http://rebind.example/', undefined, [PUBLIC])).rejects.toThrow(/only reaches https/)
  })

  it('honours a record that names a server on this computer only in a test build that asked for it: both gates are needed', async () => {
    const mountOf = async (row: 'https' | 'http', url: string, overrides: Partial<HostConfig>, build: Partial<HostDeps>) => {
      const source = startProtocols(config({}, overrides), deps(build)).protocols.flatMap((protocol) => protocol.sources).find((candidate) => candidate.row === row)?.gatherer
      if (source === undefined) throw new Error(`no source for the ${row} row`)
      return await source.mount('local.eth', [{ type: row, pointer: { kind: 'url', scheme: row, url }, provenance: { via: 'fixture' } }])
    }
    for (const [row, url] of [['https', 'https://127.0.0.1:8443/'], ['http', 'http://localhost:8080/']] as const) {
      await expect(mountOf(row, url, { recordUrlsOnLoopback: true }, { fixturesAllowed: true }), `${row}: both gates`).resolves.toMatchObject({ gatherer: row })
      await expect(mountOf(row, url, { recordUrlsOnLoopback: true }, { fixturesAllowed: false }), `${row}: an ordinary build`).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('refused') })
      await expect(mountOf(row, url, {}, { fixturesAllowed: true }), `${row}: a test build that did not ask`).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('refused') })
    }
  })
})

describe('a website in a tunnel profile whose record names a server', () => {
  it('is read through that tunnel\'s routed fetch alone: nothing by name, nothing pinned, nothing resolved on this computer', async () => {
    const spied = deps({ resolveHost: async () => { throw new Error('a name is resolved at the far end of the tunnel') } })
    const host = await started({ 'rec.eth': { 'content.https': 'https://site.example/' } }, spied, { ccipDirect: true })
    expect(await get(host, 'rec.eth', 'nym')).toEqual({ status: 200, body: '<h1>routed</h1>' })
    expect(spied.via.routed.nym).toEqual(['https://site.example/'])
    expect(spied.via.routed.socks5, 'the other tunnel\'s').toEqual([])
    expect([...spied.via.fetch, ...spied.via.record]).toEqual([])
  })

  it('keeps the fence in front of the tunnel: a local name is refused with no request through it', async () => {
    const spied = deps()
    const host = await started({ 'lan.eth': { 'content.https': 'https://printer.local/' }, 'bare.eth': { 'content.https': 'https://intranet/' } }, spied)
    for (const name of ['lan.eth', 'bare.eth']) expect((await get(host, name, 'socks5')).status, name).toBeGreaterThanOrEqual(400)
    expect(spied.via.routed.socks5).toEqual([])
  })

  it('fails when the tunnel does, and reads nothing around it', async () => {
    const spied = deps({ routedFetch: () => async () => { throw new TunnelUnavailable('the tunnel is down') } })
    const host = await started({ 'rec.eth': { 'content.https': 'https://site.example/' } }, spied)
    expect((await get(host, 'rec.eth', 'nym')).status).toBeGreaterThanOrEqual(500)
    expect([...spied.via.fetch, ...spied.via.record]).toEqual([])
  }, 40_000)

  it('does not load an http record by name through a tunnel, whatever its routed fetch takes', async () => {
    const spied = deps()
    const host = await started({ 'plain.eth': { 'content.http': 'http://site.example/' } }, spied)
    expect((await get(host, 'plain.eth', 'nym')).status).toBeGreaterThanOrEqual(400)
    expect([...spied.via.fetch, ...spied.via.record, ...spied.via.routed.nym, ...spied.via.routed.socks5]).toEqual([])
  })
})
