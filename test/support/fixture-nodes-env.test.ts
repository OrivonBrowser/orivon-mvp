import { describe, expect, it } from 'vitest'
import { fixtureNodesOf } from './fixture-nodes-env.mjs'

const parsed = (env: Record<string, string>): unknown => JSON.parse(fixtureNodesOf(env) ?? 'null')

describe('the fixture nodes a suite\'s chain variables give a test build', () => {
  it('names no node for a suite that names no chain', () => {
    expect(fixtureNodesOf({})).toBeUndefined()
    expect(fixtureNodesOf({ ORIVON_TEST_ETH_RPC: ' ' })).toBeUndefined()
  })

  it('gives a bare origin to mainnet\'s code and a named network to its own', () => {
    expect(parsed({ ORIVON_TEST_ETH_RPC: 'http://127.0.0.1:1' })).toEqual({ ETH_NET_0_1: { endpoint: 'http://127.0.0.1:1' } })
    expect(parsed({ ORIVON_TEST_ETH_RPC: 'http://127.0.0.1:1,sepolia=http://127.0.0.1:2,hoodi=http://127.0.0.1:3' })).toEqual({
      ETH_NET_0_1: { endpoint: 'http://127.0.0.1:1' },
      SEPOLIA_NET_0_1: { endpoint: 'http://127.0.0.1:2' },
      HOODI_NET_0_1: { endpoint: 'http://127.0.0.1:3' }
    })
  })

  it('puts the proven block on mainnet alone', () => {
    expect(parsed({ ORIVON_TEST_ETH_RPC: 'http://127.0.0.1:1,sepolia=http://127.0.0.1:2', ORIVON_TEST_ETH_PROVEN_BLOCK: '77' })).toEqual({
      ETH_NET_0_1: { endpoint: 'http://127.0.0.1:1', provenBlock: 77 },
      SEPOLIA_NET_0_1: { endpoint: 'http://127.0.0.1:2' }
    })
  })

  it('leaves a block that is no whole number, and a network no module is named for, to the core to refuse', () => {
    expect(parsed({ ORIVON_TEST_ETH_RPC: 'http://127.0.0.1:1', ORIVON_TEST_ETH_PROVEN_BLOCK: 'later' })).toEqual({ ETH_NET_0_1: { endpoint: 'http://127.0.0.1:1' } })
    expect(fixtureNodesOf({ ORIVON_TEST_ETH_RPC: 'goerli=http://127.0.0.1:1' })).toBeUndefined()
  })
})
