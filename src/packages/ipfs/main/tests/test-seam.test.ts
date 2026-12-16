// The stand-in a test build names for the IPFS node: what its environment words say, that only a test build with the seam's fixtures reads them, and that the node and the list core follows both see it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EthTestSeam } from '../../../../main/verifier/test-seam.js'
import { parseIpfsNodeStandIn } from '../test-seam.js'

const seamOf = vi.hoisted(() => ({ current: undefined as object | undefined }))
vi.mock('../../../../main/verifier/test-seam.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../../../main/verifier/test-seam.js')>(), ethTestSeam: () => seamOf.current }))

const SEAM = { fixtures: {}, dnsOverHttps: undefined } as EthTestSeam

describe('parseIpfsNodeStandIn', () => {
  it('reads the endpoint a suite serves as the IPFS node, and leaves the wait before a block is asked for again to the IPFS reader', () => {
    expect(parseIpfsNodeStandIn({ ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999', ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '1500' })).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('has no node unless a suite names one', () => {
    expect(parseIpfsNodeStandIn({})).toBeUndefined()
    expect(parseIpfsNodeStandIn({ ORIVON_TEST_IPFS_NODE: '  ' })).toBeUndefined()
    expect(parseIpfsNodeStandIn({ ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' })).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })

  it('reads how long the node runs before its reach counts, and ignores anything that is not a whole wait', () => {
    const node = { ORIVON_TEST_IPFS_NODE: 'http://127.0.0.1:9999' }
    expect(parseIpfsNodeStandIn({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: '0' })).toEqual({ endpoint: 'http://127.0.0.1:9999', settleMs: 0 })
    expect(parseIpfsNodeStandIn({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: '250' })).toEqual({ endpoint: 'http://127.0.0.1:9999', settleMs: 250 })
    expect(parseIpfsNodeStandIn({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: 'soon' })).toEqual({ endpoint: 'http://127.0.0.1:9999' })
    expect(parseIpfsNodeStandIn({ ...node, ORIVON_TEST_IPFS_SETTLE_MS: '-5' })).toEqual({ endpoint: 'http://127.0.0.1:9999' })
  })
})

describe('the stand-in in a build', () => {
  let held: typeof import('../../../../main/verifier/local-nodes.js') | undefined
  beforeEach(() => {
    vi.resetModules()
    seamOf.current = undefined
    vi.stubEnv('ORIVON_TEST_IPFS_NODE', 'http://127.0.0.1:9999')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    held?.resetLocalNodes()
    held = undefined
  })

  const ready = async (compiled: boolean): Promise<{ subsystem: typeof import('../node-subsystem.js'), seamed: typeof import('../test-seam.js'), cores: typeof import('../../../../main/verifier/local-nodes.js') }> => {
    if (compiled) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    const cores = await import('../../../../main/verifier/local-nodes.js')
    held = cores
    const subsystem = await import('../node-subsystem.js')
    subsystem.lendIpfsNode()
    return { subsystem, seamed: await import('../test-seam.js'), cores }
  }

  it('is read from the environment in a test build that has the seam\'s fixtures, and the node and the list core follows both see it', async () => {
    seamOf.current = SEAM
    const { subsystem, seamed, cores } = await ready(true)
    expect(seamed.ipfsNodeStandIn()).toEqual({ endpoint: 'http://127.0.0.1:9999' })
    expect(subsystem.ipfsNode.endpoint()).toBe('http://127.0.0.1:9999')
    expect(subsystem.ipfsNode.state()).toEqual({ state: 'ready', peers: 0 })
    expect(subsystem.ipfsNode.standsIn()).toBe(true)
    expect(cores.localNodeStandsIn()).toBe(true)
  })

  it('is none where the seam has no fixtures, and none in a build not compiled as a test build, so the node is the person\'s', async () => {
    const plain = await ready(true)
    expect(plain.seamed.ipfsNodeStandIn(), 'no fixtures: not a test build').toBeUndefined()
    expect(plain.cores.localNodeStandsIn()).toBe(false)
    vi.unstubAllGlobals()
    vi.resetModules()
    seamOf.current = SEAM
    const ordinary = await ready(false)
    expect(ordinary.seamed.ipfsNodeStandIn(), 'compiled without the flag').toBeUndefined()
    expect(ordinary.cores.localNodeStandsIn()).toBe(false)
  })

  it('leaves a test build that names no node serving IPFS from its own endpoints, with the node off and no stand-in', async () => {
    vi.stubEnv('ORIVON_TEST_IPFS_NODE', '')
    seamOf.current = SEAM
    const { subsystem, cores } = await ready(true)
    expect(subsystem.ipfsNode.state()).toEqual({ state: 'off', reason: 'a test build serves IPFS from its own endpoints' })
    expect(subsystem.ipfsNode.standsIn()).toBe(false)
    expect(cores.localNodeStandsIn()).toBe(false)
  })
})
