import { describe, expect, it } from 'vitest'
import { gasLimitOfBlock, gasWithMargin, TX_GAS_CAP } from '../gas-margin.js'

/** What two real calls on Ethereum mainnet cost (block 26538116, the state a signed transaction ran in), each measured three ways. */
const REAL_CALLS = [
  // `setName(address,string)` on the reverse registrar: it calls the resolver once. A run with no limit used 36,104 gas, which a light client answered as its estimate; at that limit the call
  // inside got 63/64 of what was left (10,292 gas) and needed 10,409, so the transaction ran out of gas. The least limit that succeeds is 36,223 and a full node answered 36,466.
  { name: 'setName', used: 36_104, least: 36_223 },
  // The profile save of the ENS app: a multicall that delegates five calls deep to the resolver, used 153,397 gas at no limit and needs 157,538, and a full node answered 158,168.
  { name: 'multicall', used: 153_397, least: 157_538 }
]

describe('the gas limit of a transaction whose page named none', () => {
  it('is the estimate and a half more, as long as that stays under nine tenths of the block\'s gas limit', () => {
    expect(gasWithMargin(21_000, 30_000_000)).toBe(31_500)
    expect(gasWithMargin(100_001, 30_000_000)).toBe(150_001)
    expect(gasWithMargin(7, 30_000_000)).toBe(10)
  })

  it('covers a call that needs more than the gas a run of it uses, which a limit set to the estimate does not', () => {
    for (const call of REAL_CALLS) {
      expect(call.used, call.name).toBeLessThan(call.least)
      expect(gasWithMargin(call.used, 60_000_000), call.name).toBeGreaterThanOrEqual(call.least)
    }
  })

  it('covers the all-but-one-sixty-fourth rule of any depth a call can reach', () => {
    // A call hands on at most 63/64 of the gas it has left, so a frame needs its callee's gas times 64/63 and a chain of calls needs that for each of them. Past 1024 frames nothing runs.
    for (const depth of [1, 5, 10, 20]) {
      const used = 200_000
      const needed = Math.ceil(used * (64 / 63) ** depth)
      expect(gasWithMargin(used, 60_000_000), `${String(depth)} calls deep`).toBeGreaterThanOrEqual(needed)
    }
  })

  it('is held at nine tenths of the block\'s gas limit, and an estimate above that is left as it is', () => {
    expect(gasWithMargin(10_000_000, 12_000_000)).toBe(10_800_000)
    expect(gasWithMargin(10_800_001, 12_000_000)).toBe(10_800_001)
    // Exactly at the share: the padded value is not under it, so the share is the answer, which is the estimate itself.
    expect(gasWithMargin(10_800_000, 12_000_000)).toBe(10_800_000)
  })

  it('stays under what one transaction may ask for, whatever the block holds', () => {
    // From Osaka no node takes a transaction over 2^24 gas, so a margin that would cross it stops there and a larger estimate stands as it is.
    expect(TX_GAS_CAP).toBe(16_777_216)
    expect(gasWithMargin(12_000_000, 60_000_000)).toBe(TX_GAS_CAP)
    expect(gasWithMargin(TX_GAS_CAP, 60_000_000)).toBe(TX_GAS_CAP)
    expect(gasWithMargin(20_000_000, 60_000_000)).toBe(20_000_000)
  })

  it('is held by the per-transaction cap alone when the network gave no block limit', () => {
    expect(gasWithMargin(21_000, undefined)).toBe(31_500)
    expect(gasWithMargin(12_000_000, undefined)).toBe(TX_GAS_CAP)
  })
})

describe('the gas limit of a block', () => {
  it('is read from a number or a quantity, and from nothing else', () => {
    expect(gasLimitOfBlock({ gasLimit: 36_000_000 })).toBe(36_000_000)
    expect(gasLimitOfBlock({ gasLimit: '0x1c9c380' })).toBe(30_000_000)
    for (const bad of [undefined, null, 'x', [], {}, { gasLimit: 0 }, { gasLimit: -1 }, { gasLimit: 1.5 }, { gasLimit: 'nope' }, { gasLimit: '0x' }, { gasLimit: `0x${'f'.repeat(40)}` }, { gasLimit: Number.MAX_SAFE_INTEGER + 1 }]) {
      expect(gasLimitOfBlock(bad), JSON.stringify(bad)).toBeUndefined()
    }
  })
})
