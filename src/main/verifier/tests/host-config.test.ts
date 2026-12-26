import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { setOwnRequests } from '../../route/own-requests.js'
import { buildHostConfig, effectiveLoadOrder } from '../host-config.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from '../../../packages/ipfs/main/node-rows.js'
import { addLocalNode, resetLocalNodes } from '../local-nodes.js'
import { configureNodeRoute } from '../node-route.js'
import { createPageNode } from '../page-node.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { loopbackPort, routePort } from '../loopback-port.js'
import type { HostConfigInputs } from '../host-config.js'
import { recordHttpDirectFor, tunnelFront } from '../host-proxy.js'
import { ethTestSeam } from '../test-seam.js'
import type { EthTestSeam } from '../test-seam.js'
import type { VerifierStore } from '../verifier-store.js'

vi.mock('../host-proxy.js', () => ({
  tunnelFront: vi.fn(async (): Promise<{ port: number } | undefined> => undefined),
  ccipDirectFor: async () => false,
  recordHttpDirectFor: vi.fn(async () => false),
  tunnelProfileFronts: async () => ({}),
  proxyAsksNow: () => ({})
}))
vi.mock('../test-seam.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../test-seam.js')>(), ethTestSeam: vi.fn(() => undefined) }))

/** The rows the IPFS package declares, under the ids the registry gives them: one reads through a node on this computer, one over the network. */
const [PACKAGE_NODE, PACKAGE_GATEWAYS] = rowCarriesOf([IPFS_PACKET]).map((carry) => carry.to) as [string, string]
const PACKAGE_SOURCES = [{ row: PACKAGE_NODE, record: 'ipfs', scheme: 'ipfs', reachesNode: true }, { row: PACKAGE_GATEWAYS, record: 'ipfs', scheme: 'ipfs' }] as never as ReturnType<HostConfigInputs['installedSources']['rowsForHost']>
/** The order of a profile that reads IPFS from the node (the node On, the gateways asked) or from public gateways (the node Off, the gateways On). */
const orderReading = (source: 'node' | 'gateways'): readonly LoadRow[] => [...DEFAULT_LOAD_ORDER, { id: PACKAGE_NODE, mode: source === 'node' ? 'on' : 'off' }, { id: PACKAGE_GATEWAYS, mode: source === 'node' ? 'ask' : 'on' }]
const seam = (extra: Partial<EthTestSeam> = {}): EthTestSeam => ({ fixtures: {}, dnsOverHttps: undefined, ...extra })
/** A local node the shell knows, with a stand-in a test build names for it, or with none. */
const knowNode = (standsIn: boolean): void => {
  addLocalNode({ name: 'a-node', node: createPageNode({ node: () => undefined, missing: 'not installed', ...(standsIn && { standIn: () => ({ endpoint: 'http://127.0.0.1:5001' }) }) }) })
}

describe('effectiveLoadOrder and ipfsNodeRowUsed', () => {
  afterEach(() => { resetLocalNodes() })
  // The rows of the IPFS package as the integrations that brought them describe them: one reads through a node on this computer, one reads gateways over the network.
  const NODE = 'https://a.example#t@a.node'
  const GATEWAYS = 'https://a.example#t@a.gateways'
  const SOURCES = [{ row: NODE, record: 'ipfs', scheme: 'ipfs', reachesNode: true as const }, { row: GATEWAYS, record: 'ipfs', scheme: 'ipfs' }]
  const rowsOf = (node: LoadRow['mode'], gateways: LoadRow['mode']): LoadRow[] => [...DEFAULT_LOAD_ORDER, { id: NODE, mode: node }, { id: GATEWAYS, mode: gateways }]
  const used = (seamValue: EthTestSeam | undefined, rows: readonly LoadRow[]): boolean => ipfsNodeRowUsed(effectiveLoadOrder(rows, seamValue), SOURCES)

  it('follows the person\'s order in an ordinary build, and the node is used unless its row is Off', () => {
    const nodeOrder = rowsOf('on', 'ask')
    expect(effectiveLoadOrder(nodeOrder, undefined)).toBe(nodeOrder)
    expect(used(undefined, nodeOrder)).toBe(true)
    expect(used(undefined, rowsOf('off', 'on'))).toBe(false)
    expect(used(undefined, rowsOf('ask', 'ask'))).toBe(true)
  })

  it('reads nothing from the node while the order holds no row that reaches one: a person\'s Off is never undone by a row that is not there yet', () => {
    // An earlier build's word for the node, which no integration declares now: it is no row of the registry, so it says nothing.
    const dropped = [...DEFAULT_LOAD_ORDER, { id: 'ipfs-node', mode: 'off' as const }]
    expect(ipfsNodeRowUsed(dropped, []), 'the packet that brings the row is not in the registry yet').toBe(false)
    expect(ipfsNodeRowUsed(DEFAULT_LOAD_ORDER, []), 'the package was removed').toBe(false)
    expect(used(undefined, DEFAULT_LOAD_ORDER), 'the package is installed and its row is not in the order').toBe(false)
    expect(used(undefined, rowsOf('off', 'on')), 'the row is there, Off').toBe(false)
    expect(used(undefined, rowsOf('on', 'ask')), 'the row is there, On').toBe(true)
  })

  it('counts only the rows of the integration that serves IPFS\'s own scheme: another protocol\'s row for the record type turns the node neither on nor into the gateways\' reading', () => {
    const OTHER = 'https://b.example#mynet@ipfs.local'
    const other = [{ row: OTHER, record: 'ipfs', scheme: 'mynet', reachesNode: true as const }, { row: `${OTHER}2`, record: 'ipfs', scheme: 'mynet' }]
    const rows = [...rowsOf('off', 'ask'), { id: OTHER, mode: 'on' as const }, { id: `${OTHER}2`, mode: 'on' as const }]
    expect(ipfsNodeRowUsed(rows, [...SOURCES, ...other]), 'the package\'s node row is Off').toBe(false)
    expect(ipfsGatewaysOn(rows, [...SOURCES, ...other]), 'the package\'s gateways row is only asked').toBe(false)
    expect(ipfsNodeRowUsed(rowsOf('on', 'ask'), [...SOURCES, ...other]), 'the package\'s own row still counts').toBe(true)
    expect(ipfsNodeRowUsed(rows, other), 'no row of the package is in the registry').toBe(false)
  })

  it('turns on a row an integration declares for public gateways in a test build, and leaves every other declared row and an ordinary build alone', () => {
    const declared: LoadRow[] = [{ id: 'https://a.example#t@a.gateways', mode: 'ask' }, { id: 'https://a.example#t@a.node', mode: 'ask' }]
    const rows = [...DEFAULT_LOAD_ORDER, ...declared]
    expect(effectiveLoadOrder(rows, seam()).filter((row) => row.id.startsWith('https://a.example'))).toEqual([{ id: 'https://a.example#t@a.gateways', mode: 'on' }, { id: 'https://a.example#t@a.node', mode: 'ask' }])
    expect(effectiveLoadOrder(rows, undefined)).toEqual(rows)
  })

  it('leaves the node row as the person set it in a test seam with no stand-in for a local node, since the node itself is held back by the seam, and Off stays Off', () => {
    knowNode(false)
    expect(effectiveLoadOrder(rowsOf('on', 'ask'), seam()).find((row) => row.id === NODE)?.mode).toBe('on')
    expect(used(seam(), rowsOf('off', 'ask'))).toBe(false)
  })

  it('keeps the node and the gateways as the person\'s order has them for a test seam in which a local node has a stand-in, so the gateways Ask or are Off as they are for a person', () => {
    knowNode(true)
    const named = seam()
    const asking = rowsOf('on', 'ask')
    expect(effectiveLoadOrder(asking, named)).toBe(asking)
    expect(effectiveLoadOrder(rowsOf('on', 'off'), named)).toEqual(rowsOf('on', 'off'))
    expect(effectiveLoadOrder(rowsOf('off', 'on'), named)).toEqual(rowsOf('off', 'on'))
    expect(used(named, asking)).toBe(true)
    expect(used(named, rowsOf('off', 'on'))).toBe(false)
  })

  it('keeps the other rows of the order as they are', () => {
    const mine = setMode(DEFAULT_LOAD_ORDER, 'https', 'ask')
    expect(effectiveLoadOrder(mine, seam()).find((row) => row.id === 'https')?.mode).toBe('ask')
  })

  describe('the line a test build tells when it overrides the person\'s order', () => {
    const told = (rows: readonly LoadRow[], seamValue: EthTestSeam | undefined): string[] => {
      const lines: string[] = []
      effectiveLoadOrder(rows, seamValue, (line) => { lines.push(line) })
      return lines
    }

    it('names the gateways rows it turned On and why, once the person\'s order had them on Ask or Off and the build names no stand-in for a local node', () => {
      knowNode(false)
      expect(told(rowsOf('on', 'ask'), seam())).toEqual([`[test] the load order's gateways rows read as On (${GATEWAYS}): this test build names no stand-in for a local node`])
      expect(told(rowsOf('on', 'off'), seam())).toHaveLength(1)
    })

    it('is not told when the order already has the gateways On, so nothing was overridden', () => {
      expect(told(rowsOf('off', 'on'), seam())).toEqual([])
    })

    it('is not told when a stand-in is set, where the order is the person\'s', () => {
      knowNode(true)
      expect(told(rowsOf('on', 'ask'), seam())).toEqual([])
    })

    it('is not told in a build that is not a test build', () => {
      expect(told(rowsOf('on', 'ask'), undefined)).toEqual([])
    })
  })
})

describe('buildHostConfig', () => {
  const store = { partitionSalt: () => 'salt', allNameSchemes: () => ({ 'page.eth': 'ipfs' }), allProvedNames: () => ({}) } as unknown as VerifierStore
  const inputs = (ipfsSource: 'node' | 'gateways'): HostConfigInputs => ({
    loadOrder: () => orderReading(ipfsSource),
    installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => PACKAGE_SOURCES },
    routesOf: () => undefined,
    nameResolvers: () => [],
    namePaths: () => ({ integration: ['orivon'], engine: [], other: 'engine', found: [] }),
    requestsCarried: () => false,
    protocolSchemes: () => [],
    store: () => store,
    throughTunnel: () => {}
  })

  beforeEach(() => {
    vi.mocked(ethTestSeam).mockReturnValue(undefined)
    vi.mocked(recordHttpDirectFor).mockResolvedValue(false)
    vi.mocked(tunnelFront).mockResolvedValue(undefined)
  })

  it('tells the host plain HTTP is unproxied only when the check says so, and never while the whole browser is on the tunnel', async () => {
    expect((await buildHostConfig(inputs('node'))).recordHttpDirect, 'a proxy applies to plain HTTP').toBeUndefined()
    vi.mocked(recordHttpDirectFor).mockResolvedValue(true)
    expect((await buildHostConfig(inputs('node'))).recordHttpDirect).toBe(true)
    expect(recordHttpDirectFor).toHaveBeenLastCalledWith(false)
    vi.mocked(tunnelFront).mockResolvedValue({ port: 1 })
    expect((await buildHostConfig(inputs('node'))).recordHttpDirect, 'through the tunnel nothing is dialled around it').toBeUndefined()
    vi.mocked(tunnelFront).mockResolvedValue(undefined)
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    await buildHostConfig(inputs('node'))
    expect(recordHttpDirectFor, 'a test build asks with its seam').toHaveBeenLastCalledWith(true)
  })

  it('loads by the order as it stands after the proxy checks: a change made while they run is in it', async () => {
    let source: 'node' | 'gateways' = 'node'
    vi.mocked(recordHttpDirectFor).mockImplementationOnce(async () => { source = 'gateways'; return false })
    expect((await buildHostConfig({ ...inputs('node'), loadOrder: () => orderReading(source) })).loadOrder).toEqual(orderReading('gateways'))
  })

  it('holds no server list but the DNS-over-HTTPS ones: what an integration asks is its own, and a proxy check is made for the hosts the host dials, not for a gateway', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(Object.keys(config).filter((key) => /gateway|nameservice|sequence/i.test(key))).toEqual([])
    expect(config.dnsOverHttps.length).toBeGreaterThan(0)
  })

  it('hands the host a port to listen on for each tunnel, beside the own road\'s, which the fronts of that tunnel splice their connections to', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(config.port).toBe(loopbackPort())
    expect(config.routePorts).toEqual({ nym: routePort('nym'), socks5: routePort('socks5'), integration: routePort('integration') })
    expect(new Set([config.port, ...Object.values(config.routePorts ?? {})]).size).toBe(4)
  })

  it('hands the host the scheme each name was last found under, so its own pages spell a name as the address bar does', async () => {
    expect((await buildHostConfig(inputs('node'))).nameSchemes).toEqual({ 'page.eth': 'ipfs' })
  })

  it('hands the host the paths of the top-level domains as the name router holds them, read once for each start', async () => {
    const paths = { integration: ['eth', 'orivon', 'orv'], engine: ['com'], other: 'integration', found: ['tunnelled'] } as const
    const namePaths = vi.fn(() => paths)
    expect((await buildHostConfig({ ...inputs('node'), namePaths })).namePaths).toEqual(paths)
    expect(namePaths).toHaveBeenCalledTimes(1)
  })

  it('tells the host its requests leave by a front that decides a name only while they do, read once for each start', async () => {
    const requestsCarried = vi.fn(() => true)
    expect((await buildHostConfig({ ...inputs('node'), requestsCarried })).requestsCarried).toBe(true)
    expect(requestsCarried).toHaveBeenCalledTimes(1)
    expect(await buildHostConfig(inputs('node'))).not.toHaveProperty('requestsCarried')
  })

  it('hands the host the installed name resolvers as main lists them, read once for each start', async () => {
    const list = [{ namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }]
    const nameResolvers = vi.fn(() => list)
    expect((await buildHostConfig({ ...inputs('node'), nameResolvers })).nameResolvers).toEqual(list)
    expect(nameResolvers).toHaveBeenCalledTimes(1)
    expect((await buildHostConfig(inputs('node'))).nameResolvers).toEqual([])
  })

  it('hands the host the address schemes integrations claim, read last with the other lists, and none when none is claimed', async () => {
    const claim = { scheme: 'mynet', followsNames: false, by: { row: 'pabc', name: 'My network' } }
    const protocolSchemes = vi.fn(() => [claim])
    expect((await buildHostConfig({ ...inputs('node'), protocolSchemes })).protocolSchemes).toEqual([claim])
    expect(protocolSchemes).toHaveBeenCalledTimes(1)
    expect((await buildHostConfig(inputs('node'))).protocolSchemes).toEqual([])
  })

  it('gives the host the profile\'s salt for the keys of the spaces the row of a scheme is asked in, whether or not any scheme is claimed', async () => {
    expect((await buildHostConfig(inputs('node'))).protocolPartitionSalt).toBe('salt')
  })

  it('names no light client in its config: chains are read through the nodes of the person\'s order', async () => {
    const keys = Object.keys(await buildHostConfig(inputs('node')))
    expect(keys).not.toContain('lightClient')
    expect(keys).not.toContain('gnosis')
  })

  it('hands the host no setting for Ethereum outside the tunnel, whatever the nodes setting says, and logs the route the nodes get', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await buildHostConfig(inputs('node'))).not.toHaveProperty('ethereumOutside')
      expect(logged).toHaveBeenCalledWith('[verifier] routes: whole browser off the tunnel, nodes direct')
    } finally {
      logged.mockRestore()
    }
  })

  it('lets no tunnelled website read a node that is on the tunnel only because a proxy of the system applies when the config is built: the node fixes its route when it starts, and the answer may have moved by then', async () => {
    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel: async () => new Response(), direct: async () => new Response(), directSession: () => ({}) })
    configureNodeRoute({ followTunnel: () => false, systemProxyApplies: () => true })
    try {
      const config = await buildHostConfig(inputs('node'))
      expect(config.nodesRouted, 'the nodes do run through the tunnel while the proxy applies').toBe(true)
      expect(config.tunnelSitesReadNodes).toEqual({ nym: false, socks5: false, integration: false })
    } finally {
      setOwnRequests(undefined)
      configureNodeRoute({ followTunnel: () => false })
    }
  })

  it('names no node\'s endpoint, whatever the person\'s order reads: the host asks for no node', async () => {
    for (const reading of ['node', 'gateways'] as const) {
      const config = await buildHostConfig(inputs(reading))
      expect(config, reading).not.toHaveProperty('ipfsNode')
      expect(config, reading).not.toHaveProperty('swarmEndpoints')
    }
  })

  it('hands the host the partition salt, with no key scope: the node\'s keys are the node page\'s', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(config.protocolPartitionSalt).toBe('salt')
    expect(config).not.toHaveProperty('keyScopeSalt')
    expect(config).not.toHaveProperty('siteNames')
  })

  it('hands the host the order it loads by, the seam\'s conversion included', async () => {
    expect((await buildHostConfig(inputs('gateways'))).loadOrder).toEqual(orderReading('gateways'))
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    // A test build reads public gateways from its own endpoints, so the package's gateways row is On whatever the person's order says; the node row stays as it was.
    expect((await buildHostConfig(inputs('node'))).loadOrder).toEqual([...DEFAULT_LOAD_ORDER, { id: PACKAGE_NODE, mode: 'on' }, { id: PACKAGE_GATEWAYS, mode: 'on' }])
  })

  it('reads the name resolvers after everything it awaits, so a change that arrives while it waits is in the list', async () => {
    let list: Array<{ namespace: string, handle: string, name: string, reaches: boolean }> = []
    vi.mocked(recordHttpDirectFor).mockImplementation(async () => { list = [{ namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }]; return false })
    expect((await buildHostConfig({ ...inputs('node'), nameResolvers: () => list })).nameResolvers).toEqual([{ namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }])
  })

  it('hands the host the sources installed integrations brought that load by asking a server, and nothing when there are none', async () => {
    expect((await buildHostConfig(inputs('node'))).endpointSources).toBeUndefined()
    const sources = [{ row: 'https://source.example#mirror', record: 'ipfs' as const, endpoint: 'https://gateway.example', name: 'Example mirror' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => sources, gatherForHost: () => [], rowsForHost: () => [] } })).endpointSources).toEqual(sources)
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => sources, gatherForHost: () => [], rowsForHost: () => [] } })).endpointSources, 'a test build serves them too').toEqual(sources)
  })

  it('hands the host the rows protocols brought, each read by the integration that declared it, and nothing when there are none', async () => {
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => [] } })).protocolRows).toBeUndefined()
    expect((await buildHostConfig(inputs('node'))).protocolRows, 'the IPFS package\'s own rows are handed over like any other').toEqual(PACKAGE_SOURCES)
    const rows = [{ row: 'https://protocol.example#fixture@web3', record: 'web3', scheme: 'web3', handle: 'p0123456789ab', name: 'Fixture' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => rows } })).protocolRows).toEqual(rows)
  })

  it('hands the host the sources that run as pages with the salt their keys are made with, and nothing when there are none', async () => {
    expect((await buildHostConfig(inputs('node'))).gather).toBeUndefined()
    const sources = [{ row: 'https://source.example#arw', record: 'arw' as const, name: 'Example Arweave source' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => [], gatherForHost: () => sources, rowsForHost: () => [] } })).gather).toEqual({ sources, partitionSalt: 'salt' })
  })

  it('says for each tunnel whether the sources that run as pages may serve its websites: true for a tunnel that has an address, whether or not the whole browser is on it', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(Object.keys(config.tunnelSitesReadIntegrations ?? {}).sort()).toEqual(['integration', 'nym', 'socks5'])
    expect(config.tunnelSitesReadIntegrations, 'no tunnel has an address until the routes say so').toEqual({ nym: false, socks5: false, integration: false })
    try {
      configureNodeRoute({ followTunnel: () => false, tunnelHasTarget: (kind) => kind === 'nym' || kind === 'socks5' })
      expect((await buildHostConfig(inputs('node'))).tunnelSitesReadIntegrations).toEqual({ nym: true, socks5: true, integration: false })
    } finally {
      configureNodeRoute({ followTunnel: () => false })
    }
  })

  it('hands the host a test seam\'s object fixtures and loopback record urls, and nothing in an ordinary build', async () => {
    const fixtures = { 'many.eth': { contenthash: 'ipfs://x', 'content.https': 'https://127.0.0.1:9/' } }
    vi.mocked(ethTestSeam).mockReturnValue(seam({ fixtures, recordUrlsOnLoopback: true }))
    const config = await buildHostConfig(inputs('node'))
    expect(config.fixtures).toEqual(fixtures)
    expect(config.recordUrlsOnLoopback).toBe(true)
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    expect((await buildHostConfig(inputs('node'))).recordUrlsOnLoopback).toBeUndefined()
    vi.mocked(ethTestSeam).mockReturnValue(undefined)
    const ordinary = await buildHostConfig(inputs('node'))
    expect(ordinary.fixtures).toBeUndefined()
    expect(ordinary.recordUrlsOnLoopback).toBeUndefined()
  })
})
