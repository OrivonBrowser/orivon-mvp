import { describe, expect, it } from 'vitest'
import { CHAIN_FRESH_MS, CHAIN_READ_MS, createWalletChain } from '../wallet-chain.js'

const SEPOLIA = 11_155_111

/** A clock the test moves, and a read it answers or fails by turns. */
function rig (answers: Array<unknown | Error>) {
  const state = { now: 1_000_000, reads: 0, signals: [] as AbortSignal[] }
  const chain = createWalletChain({
    now: () => state.now,
    read: async (signal) => {
      state.signals.push(signal)
      const answer = answers[Math.min(state.reads, answers.length - 1)]
      state.reads += 1
      if (answer instanceof Error) throw answer
      return await Promise.resolve(answer)
    }
  })
  return { state, chain }
}

describe('the chain the wallet sends on', () => {
  it('answers the chain the wallet\'s Ethereum reads answer, mainnet or not', async () => {
    expect(await rig([1]).chain()).toBe(1)
    expect(await rig([SEPOLIA]).chain()).toBe(SEPOLIA)
  })

  it('reads once for every caller within the fresh time, and again after it', async () => {
    const { state, chain } = rig([SEPOLIA, 1])
    expect(await Promise.all([chain(), chain(), chain()])).toEqual([SEPOLIA, SEPOLIA, SEPOLIA])
    state.now += CHAIN_FRESH_MS - 1
    expect(await chain()).toBe(SEPOLIA)
    expect(state.reads).toBe(1)
    state.now += 2
    expect(await chain(), 'the wallet moved to another network').toBe(1)
    expect(state.reads).toBe(2)
  })

  it('gives each read a bound of its own, so a node that never answers ends it', async () => {
    const { state, chain } = rig([SEPOLIA])
    await chain()
    expect(state.signals).toHaveLength(1)
    expect(CHAIN_READ_MS).toBeGreaterThan(0)
    expect(state.signals[0]?.aborted).toBe(false)
  })

  it('keeps the chain it last read when a read fails, and tries again after the fresh time', async () => {
    const { state, chain } = rig([SEPOLIA, new Error('no node'), SEPOLIA])
    expect(await chain()).toBe(SEPOLIA)
    state.now += CHAIN_FRESH_MS + 1
    expect(await chain(), 'a failed read says nothing of the network').toBe(SEPOLIA)
    expect(await chain(), 'and is not asked again at once').toBe(SEPOLIA)
    expect(state.reads).toBe(2)
    state.now += CHAIN_FRESH_MS + 1
    expect(await chain()).toBe(SEPOLIA)
    expect(state.reads).toBe(3)
  })

  it('says mainnet, the chain of the node the browser ships, before any read ever answered', async () => {
    const { chain } = rig([new Error('light client starting')])
    expect(await chain()).toBe(1)
  })

  it('takes an answer that is not a whole chain id for a failed read', async () => {
    for (const bad of [0, -1, 1.5, '0x1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
      const { state, chain } = rig([SEPOLIA, bad])
      expect(await chain()).toBe(SEPOLIA)
      state.now += CHAIN_FRESH_MS + 1
      expect(await chain(), String(bad)).toBe(SEPOLIA)
      expect(state.reads).toBe(2)
    }
    for (const bad of [0, -1, 1.5, '0x1', null, undefined]) expect(await rig([bad]).chain(), String(bad)).toBe(1)
  })
})
