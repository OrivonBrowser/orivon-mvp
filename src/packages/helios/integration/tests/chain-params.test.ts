import { describe, expect, it } from 'vitest'
import { CHAIN_PARAMS } from '../chain-params.js'
import type { LightClientNetwork } from '../chain-params.js'
import { ETH_NETWORKS } from '../../../../protocols/verifier-host/protocol.js'

const DAY = 24 * 60 * 60

describe('the parameters of the chains a light client follows', () => {
  it('hold Ethereum mainnet, Sepolia and Hoodi at the values their light clients have always been given', () => {
    expect(CHAIN_PARAMS.mainnet).toEqual({ name: 'Ethereum mainnet', chainId: 1, genesisSeconds: 1_606_824_023, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: 14 * DAY, checkpointShipped: true })
    expect(CHAIN_PARAMS.sepolia).toMatchObject({ chainId: 11_155_111, genesisSeconds: 1_655_733_600, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: 14 * DAY, checkpointShipped: true })
    expect(CHAIN_PARAMS.hoodi).toMatchObject({ chainId: 560_048, genesisSeconds: 1_742_213_400, secondsPerSlot: 12, slotsPerEpoch: 32, maxCheckpointAgeSeconds: 14 * DAY, checkpointShipped: true })
  })

  it('hold Gnosis Chain\'s: 5 s slots, 16 slots an epoch, its own first slot, ten hours, and no shipped checkpoint', () => {
    expect(CHAIN_PARAMS.gnosis).toEqual({ name: 'Gnosis Chain', chainId: 100, genesisSeconds: 1_638_993_340, secondsPerSlot: 5, slotsPerEpoch: 16, maxCheckpointAgeSeconds: 10 * 60 * 60, checkpointShipped: false })
  })

  it('name every network the host knows, and no other', () => {
    const networks: LightClientNetwork[] = [...ETH_NETWORKS, 'gnosis']
    expect(Object.keys(CHAIN_PARAMS).sort()).toEqual([...networks].sort())
  })

  it('give each chain an id and a name of its own', () => {
    const all = Object.values(CHAIN_PARAMS)
    expect(new Set(all.map((chain) => chain.chainId)).size).toBe(all.length)
    expect(new Set(all.map((chain) => chain.name)).size).toBe(all.length)
  })
})
