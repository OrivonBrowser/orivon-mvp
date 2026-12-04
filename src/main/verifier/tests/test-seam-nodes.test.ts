import { describe, expect, it } from 'vitest'
import { parseEthTestSeam, parseFixtureNodes } from '../test-seam.js'

const ENDPOINT = 'http://127.0.0.1:18545'

describe('parseFixtureNodes -- the nodes a suite stands in front of the rows', () => {
  it('is none when unset or blank', () => {
    expect(parseFixtureNodes(undefined)).toBeUndefined()
    expect(parseFixtureNodes('  ')).toBeUndefined()
    expect(parseFixtureNodes('{}')).toBeUndefined()
  })

  it('reads a code with its endpoint bare, or with the block its answers about code and storage are proven at', () => {
    expect(parseFixtureNodes(JSON.stringify({ ETH_NET_0_1: ENDPOINT, GNOSIS_NET_0_1: { endpoint: `${ENDPOINT}/`, provenBlock: 12 } }))).toEqual({
      ETH_NET_0_1: { endpoint: ENDPOINT },
      GNOSIS_NET_0_1: { endpoint: ENDPOINT, provenBlock: 12 }
    })
  })

  it('refuses what is not the code of a module: a profile, a definer, a name', () => {
    for (const code of ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1@bisq', 'eth', 'ETH_NET']) {
      expect(() => parseFixtureNodes(JSON.stringify({ [code]: ENDPOINT }))).toThrow(/not the code of a module/)
    }
  })

  it('refuses an endpoint that is not a loopback origin, and a block that is not a whole number', () => {
    for (const entry of ['https://rpc.example', 'http://10.0.0.1:8545', 7, null, { endpoint: ENDPOINT, provenBlock: -1 }, { endpoint: ENDPOINT, provenBlock: 1.5 }, { endpoint: ENDPOINT, provenBlock: '3' }, { provenBlock: 3 }]) {
      expect(() => parseFixtureNodes(JSON.stringify({ ETH_NET_0_1: entry }))).toThrow('ORIVON_TEST_NODE_RPC')
    }
    expect(() => parseFixtureNodes('[]')).toThrow('ORIVON_TEST_NODE_RPC')
  })

  it('is part of the seam a suite starts with its fixture names', () => {
    expect(parseEthTestSeam({ ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_NODE_RPC: JSON.stringify({ ETH_NET_0_1: ENDPOINT }) })?.nodes).toEqual({ ETH_NET_0_1: { endpoint: ENDPOINT } })
    expect(parseEthTestSeam({ ORIVON_TEST_ETH_FIXTURES: '{}' })?.nodes).toBeUndefined()
    expect(parseEthTestSeam({ ORIVON_TEST_NODE_RPC: JSON.stringify({ ETH_NET_0_1: ENDPOINT }) })).toBeUndefined()
  })
})
