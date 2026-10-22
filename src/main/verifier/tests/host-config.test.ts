import { describe, expect, it } from 'vitest'
import { ipfsFromNode, swarmEndpoints } from '../host-config.js'
import type { EthTestSeam } from '../test-seam.js'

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
})
