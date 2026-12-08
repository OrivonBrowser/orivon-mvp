// A typed address of a claimed scheme whose name is a DNS name (`ipns://docs.example`): the browser reads what the name publishes through the host's own lookup, on the route the
// load is on, and loads the record it leaves through the rows as any name's record is. The integration is asked about the content the value names and never about the DNS name.

import { request } from 'node:https'
import { afterEach, describe, expect, it } from 'vitest'
import { CID as Cid } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { HostConfig, TunnelRoute } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { NODE_NOT_TUNNELLED } from '../integration-source.js'
import { dnsRecordOf } from '../serve/scheme-dns-name.js'
import { ProtocolAddresses } from '../../address.js'
import { BUILTIN_PROTOCOLS } from '../../builtin.js'
import { NameRouter } from '../../name-router.js'
import { ETH_PATHS } from '../../tests/name-router.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const DOCUMENT = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
const ALL_TUNNELS = { nym: true, socks5: true, integration: true }
const dag = await buildDag({ 'index.html': '<h1>fixture</h1>' })
const CID = dag.root.toString()
/** A content id no gateway holds, whose `/ipfs/` value sorts before the served one's, as the sort of DNSLink's values would put it first. */
const UNSERVED = await (async (): Promise<string> => {
  for (let n = 0; ; n++) {
    const cid = Cid.createV1(0x55, await sha256.digest(new TextEncoder().encode(`unserved ${String(n)}`))).toString()
    if (`/ipfs/${cid}` < `/ipfs/${CID}`) return cid
  }
})()
/** `docs.example` as the one label of the address's host. */
const HOST = 'docs-example.ipns.orivon'
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

describe('a name that is a DNS name, written after a scheme whose claim names the record type of what a DNS name publishes', () => {
  const addresses = new ProtocolAddresses(BUILTIN_PROTOCOLS)

  it('is the record the host looks up, as DNS says it', () => {
    expect(dnsRecordOf(addresses, { identity: 'ipfs' }, 'Docs.Example')).toEqual({ type: 'contenthash', pointer: { kind: 'dnslink', domain: 'docs.example' }, provenance: { via: 'dns', domain: 'docs.example' } })
  })

  it('is none for a key or an id, a claim of another type or none, and a name the browser serves itself', () => {
    expect(dnsRecordOf(addresses, { identity: 'ipfs' }, CID)).toBeUndefined()
    expect(dnsRecordOf(addresses, { identity: 'bzz' }, 'docs.example')).toBeUndefined()
    expect(dnsRecordOf(addresses, {}, 'docs.example')).toBeUndefined()
    const router = new NameRouter()
    router.setPaths(ETH_PATHS as never)
    expect(dnsRecordOf(new ProtocolAddresses(BUILTIN_PROTOCOLS, router), { identity: 'ipfs' }, 'site.eth')).toBeUndefined()
  })
})

interface Looked {
  readonly direct: string[]
  readonly routed: string[]
}

/** A fetch that answers the DNS-over-HTTPS query for the `_dnslink` name of docs.example with `answer`, and serves the gateway for anything else; `looked` says which fetch the query went by. */
function deps (answer: 'value' | 'values' | 'none', looked: Looked) {
  const gw = fakeGateways(dag.blocks)
  const serve = (side: 'direct' | 'routed') => async (url: string, init?: RequestInit): Promise<Response> => {
    if (url.startsWith('https://dns.example/q')) {
      const asked = new URL(url).searchParams.get('name') ?? ''
      looked[side].push(asked)
      if (asked === 'docs.example') return new Response(JSON.stringify({ Status: 0 }), { status: 200, headers: { 'content-type': 'application/dns-json' } })
      const values = answer === 'values' ? [UNSERVED, CID] : [CID]
      const body = answer !== 'none' ? { Status: 0, Answer: values.map((cid) => ({ name: '_dnslink.docs.example', type: 16, data: `"dnslink=/ipfs/${cid}"` })) } : { Status: 3 }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/dns-json' } })
    }
    return await gw.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  }
  const base: HostDeps = {
    fetch: serve('direct'),
    routedFetch: () => serve('routed'),
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  return base
}

async function started (answer: 'value' | 'values' | 'none', overrides: Partial<HostConfig> = {}, reaches = false) {
  const looked: Looked = { direct: [], routed: [] }
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, ipfsOrder())
  // What the integration is asked about, in order: its two calls that carry a name.
  const named: string[] = []
  const row = reader.row as { canonical: (...args: never[]) => Promise<unknown>, mount: (...args: never[]) => Promise<unknown> }
  for (const fn of ['canonical', 'mount'] as const) {
    const original = row[fn].bind(row) as (...args: unknown[]) => Promise<unknown>
    row[fn] = (async (...args: unknown[]) => { named.push(String(args[2])); return await original(...args) }) as never
  }
  const marked = reaches
    ? { protocolRows: (reader.config.protocolRows ?? []).map((each) => ({ ...each, reachesNode: true as const })), protocolSchemes: (reader.config.protocolSchemes ?? []).map((claim) => ({ ...claim, reachesNode: true as const })) }
    : {}
  const host = await startHost({ port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, namePaths: ETH_PATHS, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, ...reader.config, ...marked, protocolPartitionSalt: SALT, tunnelSitesReadIntegrations: ALL_TUNNELS, ...overrides }, { ...deps(answer, looked), post: reader.post(() => {}) })
  reader.attach(host)
  running.push(host)
  return { host, reader, looked, named }
}

async function get (host: RunningHost, tunnel: TunnelRoute | undefined, name: string, path = '/'): Promise<{ status: number, body: string, location: string | undefined }> {
  return await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: tunnel === undefined ? host.port : host.routePorts[tunnel], path, servername: name, rejectUnauthorized: false, headers: { host: name, 'x-orivon-partition': `https://${name}`, ...DOCUMENT } }, (res) => {
      let body = ''
      res.on('data', (chunk: Buffer) => { body += chunk.toString() })
      res.on('end', () => { resolve({ status: res.statusCode ?? 0, body, location: res.headers.location }) })
    }).on('error', reject).end()
  })
}

describe('a typed address that is a DNS name', () => {
  it('goes to the origin of the name itself, and the integration is asked nothing for it', async () => {
    const { host, reader, named } = await started('value')
    const answer = await get(host, undefined, 'ipns.orivon', '/docs.example')
    expect(answer.status).toBeGreaterThanOrEqual(300)
    expect(answer.status).toBeLessThan(400)
    expect(answer.location).toBe(`https://${HOST}/`)
    expect(reader.calls).toEqual([])
    expect(named).toEqual([])
  })

  it('loads the content the name\'s DNSLink record names, through the row, asking the integration about that content and never about the DNS name', async () => {
    const { host, reader, looked, named } = await started('value')
    expect(await get(host, undefined, HOST)).toEqual({ status: 200, body: '<h1>fixture</h1>', location: undefined })
    expect([...new Set(looked.direct)].sort()).toEqual(['_dnslink.docs.example', 'docs.example'])
    expect(reader.calls).toContain('node:mount')
    expect(reader.calls.some((call) => call.startsWith('typed:'))).toBe(false)
    expect(named.length).toBeGreaterThan(0)
    expect(named.every((name) => name === CID)).toBe(true)
  })

  it('tries each DNSLink value of the name in the order they sort, and loads the first that serves, asking DNS for the name\'s own records beside them', async () => {
    const { host, looked, named } = await started('values')
    expect(await get(host, undefined, HOST)).toEqual({ status: 200, body: '<h1>fixture</h1>', location: undefined })
    expect([...new Set(looked.direct)].sort()).toEqual(['_dnslink.docs.example', 'docs.example'])
    expect(named.indexOf(UNSERVED)).toBeGreaterThanOrEqual(0)
    expect(named.indexOf(UNSERVED)).toBeLessThan(named.indexOf(CID))
  })

  it('says that the name publishes no DNSLink, in the words of the lookup, and asks the integration nothing', async () => {
    const { host, reader } = await started('none')
    const answer = await get(host, undefined, HOST)
    expect(answer.status).toBe(404)
    expect(answer.body).toContain('docs.example publishes no DNSLink')
    expect(reader.calls).toEqual([])
  })

  it('is looked up through the tunnel of a website that has one, and never directly', async () => {
    const { host, looked } = await started('value', { tunnelSitesReadNodes: { nym: true } })
    expect(await get(host, 'nym', HOST)).toEqual({ status: 200, body: '<h1>fixture</h1>', location: undefined })
    expect([...new Set(looked.routed)].sort()).toEqual(['_dnslink.docs.example', 'docs.example'])
    expect(looked.direct).toEqual([])
  })

  it('looks nothing up, and wakes no node, for a tunnel\'s website the nodes do not run through when the integration reaches a node', async () => {
    const { host, reader, looked } = await started('value', { tunnelSitesReadNodes: {} }, true)
    const answer = await get(host, 'nym', HOST)
    expect(answer.status).toBe(502)
    expect(answer.body).toContain(NODE_NOT_TUNNELLED.replaceAll('"', '&#34;'))
    expect(looked).toEqual({ direct: [], routed: [] })
    expect(reader.calls).toEqual([])
  })
})
