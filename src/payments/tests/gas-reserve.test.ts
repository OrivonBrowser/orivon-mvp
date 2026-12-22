import { describe, expect, it } from 'vitest'
import { STEP_GAS_LIMIT } from '../fees.js'
import { gasReserve, signingCap } from '../gas-reserve.js'

describe('the gas reserved for the signatures of a facilitator\'s leg', () => {
  it('is the ceiling of a step for each, when the quote states no cap', () => {
    expect(signingCap({ kind: 'steps', count: 3 })).toBe(STEP_GAS_LIMIT * 3n)
  })

  it('is the cap the quote states for each signature, in signing order, and the ceiling for one it states none for', () => {
    expect(signingCap({ kind: 'steps', count: 2, caps: [150_000n, 250_000n] })).toBe(400_000n)
    expect(signingCap({ kind: 'steps', count: 2, caps: [150_000n] })).toBe(150_000n + STEP_GAS_LIMIT)
  })

  it('counts no cap beyond the signatures of the leg', () => {
    expect(signingCap({ kind: 'steps', count: 1, caps: [150_000n, 700_000n] })).toBe(150_000n)
  })

  it('is priced at the fee cap', () => {
    expect(gasReserve({ kind: 'steps', count: 1, caps: [150_000n] }, { maxFeePerGas: 10n, maxPriorityFeePerGas: 1n })).toBe(1_500_000n)
  })
})
