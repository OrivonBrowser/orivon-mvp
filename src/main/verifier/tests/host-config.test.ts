import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CheckpointRenewal } from '../checkpoint-renewal.js'
import { buildHostConfig, ipfsFromNode, swarmEndpoints } from '../host-config.js'
import type { HostConfigInputs } from '../host-config.js'
import { ListeningGate } from '../listening-gate.js'
import { swarmNodeEndpoint } from '../swarm-node-subsystem.js'
import { ethTestSeam } from '../test-seam.js'
import type { EthTestSeam } from '../test-seam.js'
import type { VerifierStore } from '../verifier-store.js'

vi.mock('../host-proxy.js', () => ({
  tunnelFront: async () => undefined,
  unproxiedGatewaysFor: async () => [],
  ccipDirectFor: async () => false,
  tunnelProfileFronts: async () => ({})
}))
vi.mock('../test-seam.js', () => ({ ethTestSeam: vi.fn(() => undefined) }))

const seam = (extra: Partial<EthTestSeam> = {}): EthTestSeam => ({ fixtures: {}, gateways: undefined, swarmEndpoints: undefined, dnsOverHttps: undefined, ...extra })

describe('ipfsFromNode', () => {
  it('follows the person\'s choice in an ordinary build', () => {
    expect(ipfsFromNode(undefined, () => 'node')).toBe(true)
    expect(ipfsFromNode(undefined, () => 'gateways')).toBe(false)
  })

  it('gives no node to a test seam with no IPFS node fixture, whatever the choice says', () => {
    expect(ipfsFromNode(seam(), () => 'node')).toBe(false)
  })

  it('gives the node to a test seam that names a fixture for it', () => {
    expect(ipfsFromNode(seam({ ipfsNode: { endpoint: 'http://127.0.0.1:5001' } }), () => 'gateways')).toBe(true)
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
  const store = { ipnsSequences: () => ({}), partitionSalt: () => 'salt', swarmFeedIndexes: () => ({}) } as unknown as VerifierStore
  const inputs = (ipfsSource: 'node' | 'gateways'): HostConfigInputs => ({
    ipfsSourceChoice: () => ipfsSource,
    ipfsLookupServiceChoice: () => true,
    routesOf: () => undefined,
    renewal: { start: () => undefined } as unknown as CheckpointRenewal,
    store: () => store,
    listeningGate: new ListeningGate(1_000),
    lightClientSwitchedOff: () => true,
    throughTunnel: () => {}
  })

  beforeEach(() => { vi.mocked(ethTestSeam).mockReturnValue(undefined) })

  it('gives the node its endpoint in an ordinary build that reads IPFS from it', async () => {
    const config = await buildHostConfig(inputs('node'))
    expect(config.ipfsNode).toBeDefined()
    expect(config.swarmEndpoints).toEqual([swarmNodeEndpoint()])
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
