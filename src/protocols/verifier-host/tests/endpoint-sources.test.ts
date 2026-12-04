import { describe, expect, it } from 'vitest'
import { ipfsProtocolOf } from '../../../packages/ipfs/reader/protocol.js'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import type { Dag, FakeGateway } from '../../ipfs/tests/dag.test-helpers.js'
import { swarmProtocolOf } from '../../swarm/protocol.js'
import type { LoadSource } from '../../protocol.js'
import type { DataGatherer, MountedSite } from '../../resolution/providers.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { EndpointTransport } from '../endpoint-fence.js'
import { acceptedEndpointSources, ipfsEndpointRows, swarmEndpointRows } from '../endpoint-sources.js'
import type { IpfsEndpointDeps, SwarmEndpointDeps } from '../endpoint-sources.js'
import { MAX_ENDPOINT_SOURCES, MAX_ENDPOINT_SOURCE_NAME } from '../protocol.js'
import type { EndpointSource } from '../protocol.js'
import { DIRECT_ROUTE } from '../../route-pace.js'

const PUBLIC = '93.184.216.34'
const ORIGIN = 'https://gateway.example'
const ROW = 'https://integrations.example#mirror'

const source = (over: Partial<EndpointSource> = {}): EndpointSource => ({ row: ROW, record: 'ipfs', endpoint: ORIGIN, name: 'Example mirror', ...over })

const onChain = (cid: string): NameRecord => ({ type: 'contenthash', pointer: { kind: 'ipfs', cid }, provenance: { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

interface Rig {
  readonly deps: IpfsEndpointDeps & SwarmEndpointDeps
  readonly gateway: FakeGateway
  readonly resolved: string[]
}

function rig (dag: Dag, dns: Record<string, string[]> = { 'gateway.example': [PUBLIC] }): Rig {
  const gateway = fakeGateways(dag.blocks)
  const resolved: string[] = []
  const transport: EndpointTransport = {
    resolveHost: async (name) => { resolved.push(name); return dns[name] ?? [] },
    fetch: async (url, init) => await gateway.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal }),
    directFetch: async () => { throw new Error('not dialled in this rig') },
    direct: false
  }
  const deps: Rig['deps'] = {
    transport,
    allowLoopback: false,
    resolveTxt: async () => [],
    ipnsSequences: { highest: () => undefined, record: () => {} },
    feedIndexes: { highest: () => undefined, record: () => {} },
    route: DIRECT_ROUTE,
    log: () => {}
  }
  return { deps, gateway, resolved }
}

async function read (site: MountedSite, path: string): Promise<string> {
  const file = await site.open(path)
  let text = ''
  for await (const chunk of file.body) text += new TextDecoder().decode(chunk)
  return text
}

/** What a load through `row` ends in: the page it served, or what stopped it. */
async function loadOutcome (row: LoadSource, dag: Dag, signal?: AbortSignal): Promise<string | Error> {
  try {
    return await read(await row.gatherer.mount('vitalik.eth', [onChain(dag.root.toString())], signal), '/')
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
}

describe('acceptedEndpointSources', () => {
  it('keeps a well-formed source, with its endpoint reduced to the origin', () => {
    expect(acceptedEndpointSources([source({ endpoint: 'https://Gateway.Example:443/' })])).toEqual([source()])
  })

  it('keeps what it is given in order, and the rows of one declaration that gathers two kinds of record', () => {
    const two = [source({ row: `${ROW}@ipfs` }), source({ row: `${ROW}@bzz`, record: 'bzz', endpoint: 'https://bee.example' })]
    expect(acceptedEndpointSources(two).map((s) => s.row)).toEqual([`${ROW}@ipfs`, `${ROW}@bzz`])
  })

  it.each([
    ['a built-in row id', source({ row: 'ipfs-gateways' })],
    ['an id that is no row of the table', source({ row: 'not a row' })],
    ['a plain http endpoint', source({ endpoint: 'http://gateway.example' })],
    ['an endpoint with credentials', source({ endpoint: 'https://user:pw@gateway.example' })],
    ['an endpoint with a path', source({ endpoint: 'https://gateway.example/ipfs' })],
    ['a kind of record the host has no gatherer for', { ...source(), record: 'arw' } as unknown as EndpointSource],
    ['something that is no source', null as unknown as EndpointSource]
  ])('drops %s', (_what, bad) => {
    expect(acceptedEndpointSources([bad, source({ row: `${ROW}-two` })]).map((s) => s.row)).toEqual([`${ROW}-two`])
  })

  it('keeps the first of two sources for one row', () => {
    expect(acceptedEndpointSources([source(), source({ endpoint: 'https://other.example' })])).toEqual([source()])
  })

  it('stops at the most sources a host takes, and cuts a name to what a row shows', () => {
    const many = Array.from({ length: MAX_ENDPOINT_SOURCES + 5 }, (_, i) => source({ row: `https://integrations.example#row-${i}` }))
    expect(acceptedEndpointSources(many)).toHaveLength(MAX_ENDPOINT_SOURCES)
    expect(acceptedEndpointSources([source({ name: 'x'.repeat(500) })])[0]!.name).toHaveLength(MAX_ENDPOINT_SOURCE_NAME)
  })

  it('names a source by its server when the declaration gave it no name', () => {
    expect(acceptedEndpointSources([source({ name: '  ' })])[0]!.name).toBe('gateway.example')
  })

  it('takes nothing from no sources', () => {
    expect(acceptedEndpointSources(undefined)).toEqual([])
    expect(acceptedEndpointSources([])).toEqual([])
  })
})

describe('the rows of the sources', () => {
  it('builds no row, and nothing to ask, from no sources', async () => {
    const { deps } = rig(await buildDag({ 'index.html': 'x' }))
    expect(ipfsEndpointRows(undefined, deps)).toEqual([])
    expect(swarmEndpointRows([], deps)).toEqual([])
  })

  it('builds one row for each source, under its own id with its kind and name, the IPFS ones apart from the Swarm ones', async () => {
    const { deps } = rig(await buildDag({ 'index.html': 'x' }))
    const sources = [source(), source({ row: `${ROW}-bee`, record: 'bzz', endpoint: 'https://bee.example', name: 'Bee' })]
    expect(ipfsEndpointRows(sources, deps).map((r) => [r.row, r.installed])).toEqual([[ROW, { type: 'ipfs', name: 'Example mirror' }]])
    expect(swarmEndpointRows(sources, deps).map((r) => [r.row, r.installed])).toEqual([[`${ROW}-bee`, { type: 'bzz', name: 'Bee' }]])
  })

  it('loads a site from the endpoint, every block checked, after resolving the endpoint to a public address', async () => {
    const dag = await buildDag({ 'index.html': '<h1>mirrored</h1>' })
    const { deps, gateway, resolved } = rig(dag)
    const [row] = ipfsEndpointRows([source()], deps)
    expect(await loadOutcome(row!, dag)).toBe('<h1>mirrored</h1>')
    expect(gateway.requests.length).toBeGreaterThan(0)
    expect(gateway.requests.every((url) => url.startsWith(`${ORIGIN}/ipfs/`))).toBe(true)
    expect(new Set(resolved)).toEqual(new Set(['gateway.example']))
  })

  it('does not serve a block the endpoint changed, and says the source failed', async () => {
    const dag = await buildDag({ 'index.html': '<h1>mirrored</h1>' })
    const { deps, gateway } = rig(dag)
    gateway.tamper(dag.root.toString())
    const [row] = ipfsEndpointRows([source()], deps)
    expect(await loadOutcome(row!, dag)).toBeInstanceOf(ResolutionError)
  })

  it('asks nothing of an endpoint whose name resolves to a private address, for as long as the load waits', async () => {
    const dag = await buildDag({ 'index.html': 'x' })
    const { deps, gateway } = rig(dag, { 'gateway.example': ['10.0.0.8'] })
    const [row] = ipfsEndpointRows([source()], deps)
    expect(await loadOutcome(row!, dag, AbortSignal.timeout(300))).toBeInstanceOf(Error)
    expect(gateway.requests).toEqual([])
  })

  it('shares nothing between two sources: one failing endpoint leaves the other loading', async () => {
    const dag = await buildDag({ 'index.html': '<h1>second</h1>' })
    const { deps, gateway } = rig(dag, { 'gateway.example': [PUBLIC], 'second.example': [PUBLIC] })
    gateway.failing.add(ORIGIN)
    const rows = ipfsEndpointRows([source(), source({ row: `${ROW}-two`, endpoint: 'https://second.example', name: 'Second' })], deps)
    expect(await loadOutcome(rows[0]!, dag)).toBeInstanceOf(ResolutionError)
    expect(await loadOutcome(rows[1]!, dag)).toBe('<h1>second</h1>')
  })
})

describe('the rows in a protocol', () => {
  const stub = (id: string): DataGatherer => ({ id, supports: () => false, mount: async () => { throw new ResolutionError('unavailable', 'stub') } })

  it('puts the IPFS rows of installed sources after the built-in IPFS rows, and the Swarm ones after the Swarm node', async () => {
    const { deps } = rig(await buildDag({ 'index.html': 'x' }))
    const sources = [source(), source({ row: `${ROW}-bee`, record: 'bzz', endpoint: 'https://bee.example' })]
    expect(ipfsProtocolOf({ node: stub('node'), gateways: stub('gateways') }, deps.resolveTxt, ipfsEndpointRows(sources, deps)).sources.map((s) => s.row)).toEqual(['ipfs-node', 'ipfs-gateways', ROW])
    expect(swarmProtocolOf(stub('swarm'), swarmEndpointRows(sources, deps)).sources.map((s) => s.row)).toEqual(['swarm-node', `${ROW}-bee`])
  })
})
