import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckpointRenewal } from '../checkpoint-renewal.js'
import { DEFAULT_LOAD_ORDER, setMode } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { buildHostConfig, effectiveLoadOrder, ipfsGatewaysOn, ipfsNodeRowUsed } from '../host-config.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { swarmEndpoints } from '../node-endpoints.js'
import { loopbackPort, routePort } from '../loopback-port.js'
import type { HostConfigInputs } from '../host-config.js'
import { EthServersSource } from '../eth-servers-source.js'
import { effectiveEthServers } from '../eth-servers.js'
import { ListeningGate } from '../listening-gate.js'
import { swarmNodeEndpoint } from '../swarm-node-subsystem.js'
import { recordHttpDirectFor, tunnelFront } from '../host-proxy.js'
import hoodiShipped from '../hoodi-checkpoint.json'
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

/** The rows the IPFS package declares, under the ids the registry gives them: one reads through a node on this computer, one over the network. */
const [PACKAGE_NODE, PACKAGE_GATEWAYS] = rowCarriesOf([IPFS_PACKET]).map((carry) => carry.to) as [string, string]
const PACKAGE_SOURCES = [{ row: PACKAGE_NODE, record: 'ipfs', scheme: 'ipfs', reachesNode: true }, { row: PACKAGE_GATEWAYS, record: 'ipfs', scheme: 'ipfs' }] as never as ReturnType<HostConfigInputs['installedSources']['rowsForHost']>
/** The order of a profile that reads IPFS from the node (the node On, the gateways asked) or from public gateways (the node Off, the gateways On). */
const orderReading = (source: 'node' | 'gateways'): readonly LoadRow[] => [...DEFAULT_LOAD_ORDER, { id: PACKAGE_NODE, mode: source === 'node' ? 'on' : 'off' }, { id: PACKAGE_GATEWAYS, mode: source === 'node' ? 'ask' : 'on' }]
const seam = (extra: Partial<EthTestSeam> = {}): EthTestSeam => ({ fixtures: {}, swarmEndpoints: undefined, dnsOverHttps: undefined, ...extra })

describe('effectiveLoadOrder and ipfsNodeRowUsed', () => {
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

  it('leaves the node row as the person set it in a test seam with no IPFS node fixture, since the node itself is held back by the seam, and Off stays Off', () => {
    expect(effectiveLoadOrder(rowsOf('on', 'ask'), seam()).find((row) => row.id === NODE)?.mode).toBe('on')
    expect(used(seam(), rowsOf('off', 'ask'))).toBe(false)
  })

  it('keeps the node and the gateways as they are for a test seam that names a fixture for the node, but for the gateways row, which a test build reads', () => {
    const named = seam({ ipfsNode: { endpoint: 'http://127.0.0.1:5001' } })
    expect(effectiveLoadOrder(rowsOf('on', 'off'), named)).toEqual(rowsOf('on', 'on'))
    expect(used(named, rowsOf('on', 'ask'))).toBe(true)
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
    loadOrder: () => orderReading(ipfsSource),
    installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => PACKAGE_SOURCES },
    ipfsLookupServiceChoice: () => true,
    routesOf: () => undefined,
    nameResolvers: () => [],
    namePaths: () => ({ integration: ['orivon'], engine: [], other: 'engine', found: [] }),
    requestsCarried: () => false,
    protocolSchemes: () => [],
    renewal: { start: () => undefined } as unknown as CheckpointRenewal,
    ethServers: new EthServersSource(),
    store: () => store,
    listeningGate: new ListeningGate(1_000),
    lightClientSwitchedOff: () => true,
    gnosis: { servers: new EthServersSource(), artifact: async () => ({ ok: false, reason: 'no files' }), files: [] },
    ethProviders: () => undefined,
    ethTestnets: () => false,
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

  it('starts the light client on the servers the person named, and remembers them for the next change', async () => {
    const ethServers = new EthServersSource()
    ethServers.configure(() => effectiveEthServers({ choice: 'custom', rpcs: 'https://rpc.example.com/x', beacon: '' }))
    const renewal = { start: () => undefined, chooseForStart: () => ({ ok: true, checkpoint: { root: `0x${'a'.repeat(64)}`, timestamp: 0 }, source: 'release', ageSeconds: 1 }), problem: () => undefined } as unknown as CheckpointRenewal
    const config = await buildHostConfig({ ...inputs('node'), ethServers, renewal, lightClientSwitchedOff: () => false })
    expect(config.lightClient?.executionRpcs).toEqual(['https://rpc.example.com/x'])
    expect(config.lightClient?.ownServers).toEqual({ execution: true, consensus: false })
    expect(ethServers.changed(), 'the host was built with these servers').toBe(false)
  })

  it('hands the host no test network unless the person has them on, whatever a test seam names for them', async () => {
    vi.mocked(ethTestSeam).mockReturnValue(seam({ testnetRpcs: { sepolia: 'http://127.0.0.1:8546' } }))
    expect((await buildHostConfig(inputs('node'))).ethTestnets).toBeUndefined()
  })

  it('hands the host the test networks while they are on: the reason for each when the light client is off, a client for each when it is not, and the seam\'s endpoints', async () => {
    const on = (switchedOff: boolean): HostConfigInputs => ({ ...inputs('node'), lightClientSwitchedOff: () => switchedOff, ethTestnets: () => true })
    const off = (await buildHostConfig(on(true))).ethTestnets
    expect(off?.clients).toEqual({})
    expect(off?.off?.sepolia).toMatch(/switched off/)
    vi.mocked(ethTestSeam).mockReturnValue(seam({ testnetRpcs: { hoodi: 'http://127.0.0.1:8547' } }))
    expect((await buildHostConfig(on(true))).ethTestnets?.fixtureRpcs).toEqual({ hoodi: 'http://127.0.0.1:8547' })
    vi.useFakeTimers({ now: new Date((hoodiShipped.timestamp + 86_400) * 1000), toFake: ['Date'] })
    try {
      const renewal = { start: () => undefined, chooseForStart: () => ({ ok: false, problem: 'clock-behind' }), problem: () => undefined } as unknown as CheckpointRenewal
      const running = (await buildHostConfig({ ...on(false), renewal })).ethTestnets
      expect(running?.clients.hoodi).toMatchObject({ network: 'hoodi', checkpoint: hoodiShipped.root })
    } finally {
      vi.useRealTimers()
    }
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
    expect((await buildHostConfig(inputs('gateways'))).loadOrder).toEqual(orderReading('gateways'))
    vi.mocked(ethTestSeam).mockReturnValue(seam())
    // A test build reads public gateways from its own endpoints, so the package's gateways row is On whatever the person's order says; the node row stays as it was.
    expect((await buildHostConfig(inputs('node'))).loadOrder).toEqual([...DEFAULT_LOAD_ORDER, { id: PACKAGE_NODE, mode: 'on' }, { id: PACKAGE_GATEWAYS, mode: 'on' }])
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

  it('gives the host no node while the package\'s node row is Off, whatever another integration\'s row that reaches a node says', async () => {
    const other = { row: 'https://other.example#mynet@ipfs.local', record: 'ipfs', scheme: 'mynet', reachesNode: true }
    const config = await buildHostConfig({
      ...inputs('gateways'),
      loadOrder: () => [...orderReading('gateways'), { id: other.row, mode: 'on' }],
      installedSources: { forHost: () => [], gatherForHost: () => [], rowsForHost: () => [...PACKAGE_SOURCES, other] as never as ReturnType<HostConfigInputs['installedSources']['rowsForHost']> }
    })
    expect(config.ipfsNode).toBeUndefined()
  })

  it('gives the node while its row is Ask, and none while it is Off', async () => {
    const withMode = (mode: 'ask' | 'off'): HostConfigInputs => ({ ...inputs('node'), loadOrder: () => setMode(orderReading('node'), PACKAGE_NODE, mode) })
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
