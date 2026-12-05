import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode, withIpfsSource } from '../../../protocols/resolution/load-order.js'
import { setOwnRequests } from '../../route/own-requests.js'
import { buildHostConfig, effectiveLoadOrder, ipfsNodeRowUsed } from '../host-config.js'
import { configureNodeRoute } from '../node-route.js'
import { swarmEndpoints } from '../node-endpoints.js'
import { loopbackPort, routePort } from '../loopback-port.js'
import type { HostConfigInputs } from '../host-config.js'
import { EthServersSource } from '../eth-servers-source.js'
import { swarmNodeEndpoint } from '../swarm-node-subsystem.js'
import { recordHttpDirectFor, tunnelFront } from '../host-proxy.js'
import { ethTestSeam } from '../test-seam.js'
import type { EthTestSeam } from '../test-seam.js'
import type { VerifierStore } from '../verifier-store.js'

vi.mock('../host-proxy.js', () => ({
  tunnelFront: vi.fn(async (): Promise<{ port: number } | undefined> => undefined),
  unproxiedGatewaysFor: async () => [],
  ccipDirectFor: async () => false,
  recordHttpDirectFor: vi.fn(async () => false),
  tunnelProfileFronts: async () => ({})
}))
vi.mock('../test-seam.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../test-seam.js')>(), ethTestSeam: vi.fn(() => undefined) }))

const seam = (extra: Partial<EthTestSeam> = {}): EthTestSeam => ({ fixtures: {}, gateways: undefined, swarmEndpoints: undefined, dnsOverHttps: undefined, ...extra })

describe('effectiveLoadOrder and ipfsNodeRowUsed', () => {
  const nodeOrder: typeof DEFAULT_LOAD_ORDER = withIpfsSource(DEFAULT_LOAD_ORDER, 'node')
  const gatewaysOrder: typeof DEFAULT_LOAD_ORDER = withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways')
  const used = (seamValue: EthTestSeam | undefined, rows: typeof DEFAULT_LOAD_ORDER): boolean => ipfsNodeRowUsed(effectiveLoadOrder(rows, seamValue))

  it('follows the person\'s order in an ordinary build, and the node is used unless its row is Off', () => {
    expect(effectiveLoadOrder(nodeOrder, undefined)).toBe(nodeOrder)
    expect(used(undefined, nodeOrder)).toBe(true)
    expect(used(undefined, gatewaysOrder)).toBe(false)
    expect(used(undefined, setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'ask'))).toBe(true)
  })

  it('turns the order of a test seam with no IPFS node fixture into the gateways one, whatever the order says', () => {
    expect(effectiveLoadOrder(nodeOrder, seam())).toEqual(gatewaysOrder)
    expect(used(seam(), nodeOrder)).toBe(false)
  })

  it('keeps the node for a test seam that names a fixture for it, whatever the order says', () => {
    expect(effectiveLoadOrder(gatewaysOrder, seam({ ipfsNode: { endpoint: 'http://127.0.0.1:5001' } }))).toEqual(nodeOrder)
    expect(used(seam({ ipfsNode: { endpoint: 'http://127.0.0.1:5001' } }), gatewaysOrder)).toBe(true)
  })

  it('keeps the other rows of the order as they are', () => {
    const mine = setMode(DEFAULT_LOAD_ORDER, 'https', 'ask')
    expect(effectiveLoadOrder(mine, seam()).find((row) => row.id === 'https')?.mode).toBe('ask')
  })
})

describe('swarmEndpoints', () => {
  it('lists the endpoints a test seam names, or none', () => {
    expect(swarmEndpoints(seam({ swarmEndpoints: ['http://127.0.0.1:1633'] }))).toEqual(['http://127.0.0.1:1633'])
    expect(swarmEndpoints(seam())).toEqual([])
  })

  it('lists the Swarm node Orivon runs in an ordinary build', () => {
    expect(swarmEndpoints(undefined)).toEqual([swarmNodeEndpoint()])
  })
})

describe('buildHostConfig', () => {
  let chunkPlace: { readonly dir: string, readonly salt: string } | undefined
  let keyScopeSalt: () => string
  const store = { ipnsSequences: () => ({}), partitionSalt: () => 'salt', keyScopeSalt: () => keyScopeSalt(), swarmFeedIndexes: () => ({}), allNameSchemes: () => ({ 'page.eth': 'ipfs' }), swarmChunks: () => chunkPlace } as unknown as VerifierStore
  const inputs = (ipfsSource: 'node' | 'gateways'): HostConfigInputs => ({
    loadOrder: () => withIpfsSource(DEFAULT_LOAD_ORDER, ipfsSource),
    installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => [] },
    ipfsLookupServiceChoice: () => true,
    routesOf: () => undefined,
    nameResolvers: () => [],
    namePaths: () => ({ integration: ['orivon'], engine: [], other: 'engine', found: [] }),
    requestsCarried: () => false,
    protocolSchemes: () => [],
    store: () => store,
    lightClientSwitchedOff: () => true,
    gnosis: { servers: new EthServersSource(), artifact: async () => ({ ok: false, reason: 'no files' }), files: [] },
    ethProviders: () => undefined,
    throughTunnel: () => {}
  })

  beforeEach(() => {
    chunkPlace = undefined
    keyScopeSalt = () => 'key-scope-salt'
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

  it('starts the host with no light client of its own, whatever the switch says: Ethereum is read through the nodes of the person\'s order', async () => {
    expect((await buildHostConfig({ ...inputs('node'), lightClientSwitchedOff: () => false })).lightClient).toBeUndefined()
    expect((await buildHostConfig({ ...inputs('node'), lightClientSwitchedOff: () => true })).lightClient).toBeUndefined()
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

  it('hands the host no test network, whatever a test seam names for them: they are read through the nodes of the order too', async () => {
    vi.mocked(ethTestSeam).mockReturnValue(seam({ testnetRpcs: { sepolia: 'http://127.0.0.1:8546' } }))
    expect((await buildHostConfig(inputs('node'))).ethTestnets).toBeUndefined()
  })

  it('hands the host the place to keep Swarm chunks when the profile has one, and none when it has not', async () => {
    expect((await buildHostConfig(inputs('node'))).swarmChunks, 'a profile that cannot hold a salt starts a host without the store').toBeUndefined()
    chunkPlace = { dir: '/profile/verifier', salt: 'salt' }
    expect((await buildHostConfig(inputs('node'))).swarmChunks).toEqual({ dir: '/profile/verifier', salt: 'salt' })
  })

  it('gives the node its endpoint in an ordinary build that reads IPFS from it', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(config.ipfsNode).toBeDefined()
    expect(config.swarmEndpoints).toEqual([swarmNodeEndpoint()])
  })

  it('gives the host the key scope salt beside the partition salt, each its own, so a replaced partition salt does not move the keys', async () => {
    keyScopeSalt = () => 'scope-salt'
    expect((await buildHostConfig(inputs('node'))).ipfsNode).toMatchObject({ partitionSalt: 'salt', keyScopeSalt: 'scope-salt' })
  })

  it('starts the host without a key scope when the salt cannot be read, so IPFS is read as before and no key is made', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    keyScopeSalt = () => { throw new Error('the key scope salt file is not a salt; it is left as it is') }
    const config = await buildHostConfig(inputs('node'))
    expect(config.ipfsNode).toMatchObject({ partitionSalt: 'salt' })
    expect(config.ipfsNode).not.toHaveProperty('keyScopeSalt')
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('the key scope could not be read'), expect.any(String))
    logged.mockRestore()
  })

  it('hands the host the order it loads by, the seam\'s conversion included', async () => {
    expect((await buildHostConfig(inputs('gateways'))).loadOrder).toEqual(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    expect((await buildHostConfig(inputs('node'))).loadOrder).toEqual(withIpfsSource(DEFAULT_LOAD_ORDER, 'gateways'))
  })

  it('hands the host the Ethereum nodes in the order main holds them, and none before the standards exist', async () => {
    const providers = [{ kind: 'node' as const, handle: 'n1', name: 'dRPC' }, { kind: 'helios' as const }]
    expect((await buildHostConfig({ ...inputs('node'), ethProviders: () => providers })).ethProviders).toEqual(providers)
    expect(await buildHostConfig(inputs('node'))).not.toHaveProperty('ethProviders')
  })

  it('reads the Ethereum nodes after everything it awaits, so a change that arrives while it waits is in the list', async () => {
    let list = [{ kind: 'helios' as const }] as ReturnType<HostConfigInputs['ethProviders']>
    vi.mocked(recordHttpDirectFor).mockImplementation(async () => { list = [{ kind: 'node' as const, handle: 'n1', name: 'dRPC' }, { kind: 'helios' as const }]; return false })
    expect((await buildHostConfig({ ...inputs('node'), ethProviders: () => list })).ethProviders).toEqual([{ kind: 'node', handle: 'n1', name: 'dRPC' }, { kind: 'helios' }])
  })

  it('gives the node while its row is Ask, and none while it is Off', async () => {
    const withMode = (mode: 'ask' | 'off'): HostConfigInputs => ({ ...inputs('node'), loadOrder: () => setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', mode) })
    expect((await buildHostConfig(withMode('ask'))).ipfsNode).toBeDefined()
    expect((await buildHostConfig(withMode('off'))).ipfsNode).toBeUndefined()
  })

  it('hands the host the sources installed integrations brought that load by asking a server, and nothing when there are none', async () => {
    expect((await buildHostConfig(inputs('node'))).endpointSources).toBeUndefined()
    const sources = [{ row: 'https://source.example#mirror', record: 'ipfs' as const, endpoint: 'https://gateway.example', name: 'Example mirror' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => sources, gatherForHost: () => [], rowsForHost: () => [] } })).endpointSources).toEqual(sources)
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => sources, gatherForHost: () => [], rowsForHost: () => [] } })).endpointSources, 'a test build serves them too').toEqual(sources)
  })

  it('hands the host the rows protocols brought, each read by the integration that declared it, and nothing when there are none', async () => {
    expect((await buildHostConfig(inputs('node'))).protocolRows).toBeUndefined()
    const rows = [{ row: 'https://protocol.example#fixture@web3', record: 'web3', scheme: 'web3', handle: 'p0123456789ab', name: 'Fixture' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => rows } })).protocolRows).toEqual(rows)
  })

  it('hands the host the sources that run as pages with the salt their keys are made with, and nothing when there are none', async () => {
    expect((await buildHostConfig(inputs('node'))).gather).toBeUndefined()
    const sources = [{ row: 'https://source.example#arw', record: 'arw' as const, name: 'Example Arweave source' }]
    expect((await buildHostConfig({ ...inputs('node'), installedSources: { forHost: () => [], gatherForHost: () => sources, rowsForHost: () => [] } })).gather).toEqual({ sources, partitionSalt: 'salt' })
  })

  it('says for each tunnel whether the sources that run as pages may serve its websites', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(Object.keys(config.tunnelSitesReadIntegrations ?? {}).sort()).toEqual(['integration', 'nym', 'socks5'])
  })

  it('gives no node when the person reads IPFS from gateways', async () => {
    expect((await buildHostConfig(inputs('gateways'))).ipfsNode).toBeUndefined()
  })

  it('gives no node to a test seam with no IPFS node fixture', async () => {
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    expect((await buildHostConfig(inputs('node'))).ipfsNode).toBeUndefined()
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
