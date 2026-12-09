// The search for the least gas limit a call succeeds at, against a call that fails below a threshold. The two measured cases are a call into another contract on Ethereum: the gas one run used,
// the least limit it succeeds at, and what a full node (geth) answers. The search starts one gas above geth's lower bound, having tried the gas a run used, so it ends within a gas of geth.

import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { MAX_TRIES, MAX_TX_GAS, failedInTheCall, leastGas } from '../least-gas.js'
import type { LeastGasRequest } from '../least-gas.js'

const reverted = (): Error => Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })

/** A call that succeeds from `needs` gas and reverts below it; `asked` records every limit it was tried at. */
function callNeeding (needs: bigint): { readonly tryAt: LeastGasRequest['tryAt'], readonly asked: bigint[] } {
  const asked: bigint[] = []
  return { asked, tryAt: async (gas) => { asked.push(gas); if (gas < needs) throw reverted() } }
}

const ALWAYS = (): boolean => true

describe('the least gas limit a call succeeds at', () => {
  it('finds the limit a full node finds for a call into another contract, setName at block 26538116 (a run used 36,104; the least is 36,223; geth answers 36,466)', async () => {
    const call = callNeeding(36_223n)
    const found = await leastGas({ used: 36_104n, tryAt: call.tryAt, mayTry: ALWAYS })
    expect(found).toEqual({ kind: 'found', gas: 36_467n, tries: 5, closed: true })
    expect(call.asked.slice(0, 2)).toEqual([36_104n, (36_104n + 2_300n) * 64n / 63n])
  })

  it('finds the limit a full node finds for the ENS multicall (a run used 153,397; the least is 157,538; geth answers 158,168)', async () => {
    const found = await leastGas({ used: 153_397n, tryAt: callNeeding(157_538n).tryAt, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'found', gas: 158_168n, closed: true })
  })

  it('never gives less than the call needs, and never more than 1.5 percent above it, whatever it used and needs', async () => {
    for (const used of [21_000n, 21_001n, 46_000n, 36_104n, 153_397n, 900_000n, 5_000_000n]) {
      for (const extra of [0n, 1n, 100n, 119n, 2_000n, used / 60n, used / 3n, used * 3n]) {
        const needs = used + extra
        if (needs > MAX_TX_GAS) continue
        const found = await leastGas({ used, tryAt: callNeeding(needs).tryAt, mayTry: ALWAYS })
        if (found.kind !== 'found') throw new Error(`no answer for ${String(used)} used and ${String(needs)} needed`)
        expect(found.gas, `${String(used)} used, ${String(needs)} needed`).toBeGreaterThanOrEqual(needs)
        expect((found.gas - needs) * 1000n, `${String(used)} used, ${String(needs)} needed`).toBeLessThan(found.gas * 15n)
        expect(found.tries).toBeLessThanOrEqual(MAX_TRIES)
      }
    }
  })

  it('gives the gas a run used, exactly and after one try, for a call that runs at it, a plain transfer among them', async () => {
    const call = callNeeding(21_000n)
    expect(await leastGas({ used: 21_000n, tryAt: call.tryAt, mayTry: ALWAYS })).toEqual({ kind: 'found', gas: 21_000n, tries: 1, closed: true })
    expect(call.asked).toEqual([21_000n])
  })

  it('goes on to the optimistic limit, the used gas and the stipend a call gets, a 64th more, when the call fails at the gas it used', async () => {
    const call = callNeeding(50_000n)
    await leastGas({ used: 46_000n, tryAt: call.tryAt, mayTry: ALWAYS })
    expect(call.asked.slice(0, 2)).toEqual([46_000n, 48_300n * 64n / 63n])
  })

  it('goes past the optimistic limit by doubling when the call needs much more than it used, and ends within the tries it may make', async () => {
    const needs = 1_000_000n
    const call = callNeeding(needs)
    const found = await leastGas({ used: 30_000n, tryAt: call.tryAt, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'found', closed: true })
    if (found.kind === 'found') {
      expect(found.gas).toBeGreaterThanOrEqual(needs)
      expect((found.gas - needs) * 1000n).toBeLessThan(found.gas * 15n)
    }
    expect(call.asked).toContain(MAX_TX_GAS)
    expect(call.asked.length).toBeLessThanOrEqual(MAX_TRIES)
  })

  it('says a call that fails at every limit fails, with its own error, after three tries (the used gas, the optimistic limit and the most it may be given)', async () => {
    const error = Object.assign(new Error('execution reverted'), { code: 3, data: '0x08c379a0' })
    const asked: bigint[] = []
    const found = await leastGas({ used: 40_000n, tryAt: async (gas) => { asked.push(gas); throw error }, mayTry: ALWAYS })
    expect(found).toEqual({ kind: 'fails', error, tries: 3 })
    expect(asked[2]).toBe(MAX_TX_GAS)
  })

  it('holds the call to the gas the page named: that is the most it is tried at, and a call that needs more fails', async () => {
    const enough = callNeeding(36_223n)
    const found = await leastGas({ used: 36_104n, named: 50_000n, tryAt: enough.tryAt, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'found', gas: 36_467n })
    expect(Math.max(...enough.asked.map(Number))).toBeLessThanOrEqual(50_000)
    // A run given 30,000 gas used all of it and stopped: the gas it used is the gas it was given, and the only limit to try.
    const short = callNeeding(36_223n)
    expect(await leastGas({ used: 30_000n, named: 30_000n, tryAt: short.tryAt, mayTry: ALWAYS })).toMatchObject({ kind: 'fails', tries: 1 })
    expect(short.asked).toEqual([30_000n])
  })

  it('takes a named gas under the cost of a transaction for none', async () => {
    const found = await leastGas({ used: 36_104n, named: 1_000n, tryAt: callNeeding(36_223n).tryAt, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'found', gas: 36_467n })
  })

  it('gives the run\'s own figure, unproven, when it is already more than a transaction may be given', async () => {
    const found = await leastGas({ used: MAX_TX_GAS + 1n, tryAt: async () => { throw new Error('not tried') }, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'unproven', gas: MAX_TX_GAS + 1n, tries: 0 })
  })

  it('gives the run\'s own figure, unproven, when the first try cannot be run, and the limit it showed to succeed when a later one cannot', async () => {
    const down = new Error('the servers did not answer')
    expect(await leastGas({ used: 36_104n, tryAt: async () => { throw down }, mayTry: ALWAYS })).toEqual({ kind: 'unproven', gas: 36_104n, tries: 1, why: down })
    let calls = 0
    const found = await leastGas({ used: 36_104n, tryAt: async (gas) => { calls += 1; if (calls === 3) throw down; if (gas < 36_223n) throw reverted() }, mayTry: ALWAYS })
    expect(found).toEqual({ kind: 'found', gas: (36_104n + 2_300n) * 64n / 63n, tries: 3, closed: false })
  })

  it('treats a halt for lack of gas as the call failing, which a larger limit may cure, and a failure of the means as an end', async () => {
    const halted = new Error('execution reverted: execution halted')
    const found = await leastGas({ used: 36_104n, tryAt: async (gas) => { if (gas < 36_223n) throw halted }, mayTry: ALWAYS })
    expect(found).toMatchObject({ kind: 'found', gas: 36_467n })
    const refused = new ResolutionError('unverifiable', 'the light client refused an answer')
    expect(await leastGas({ used: 36_104n, tryAt: async () => { throw refused }, mayTry: ALWAYS })).toMatchObject({ kind: 'unproven', why: refused })
  })

  it('stops starting tries when it is told to, and when it has made as many as it may', async () => {
    let allowed = 2
    const found = await leastGas({ used: 36_104n, tryAt: callNeeding(36_223n).tryAt, mayTry: () => allowed-- > 0 })
    expect(found).toMatchObject({ kind: 'found', tries: 2, closed: false })
    const never = await leastGas({ used: 36_104n, tryAt: callNeeding(36_223n).tryAt, mayTry: () => false })
    expect(never).toMatchObject({ kind: 'unproven', gas: 36_104n, tries: 0 })
    // A call that succeeds only at the very cap: every try before it fails, and the tries run out first.
    const asked: bigint[] = []
    const endless = await leastGas({ used: 1n, tryAt: async (gas) => { asked.push(gas); if (gas < MAX_TX_GAS) throw reverted() }, mayTry: ALWAYS })
    expect(asked.length).toBeLessThanOrEqual(MAX_TRIES)
    expect(endless.kind === 'found' || endless.kind === 'unproven').toBe(true)
  })
})

describe('what is the call failing, and what is not', () => {
  it.each([
    ['a revert as a server gives it, with its data', Object.assign(new Error('x'), { code: 3, data: '0x08c379a0' })],
    ['a revert as a server gives it, with none', Object.assign(new Error('execution reverted'), { code: 3 })],
    ['a revert as Helios words it, with a reason', new Error('execution reverted: Insufficient balance')],
    ['a halt as Helios words it', new Error('execution reverted: execution halted')],
    ['a revert that a wrapper prefixes', new Error('Error: execution reverted: 08c379a0')],
    ['a revert that a wrapper caused', Object.assign(new Error('the call failed'), { cause: new Error('execution reverted: execution halted') })],
    ['a limit below the cost of the transaction as Helios\'s EVM words it', new Error('Error: evm error: "generic: transaction validation error: call gas cost (21356) exceeds the gas limit (21248)"')],
    ['a limit below the data floor as Helios\'s EVM words it', new Error('evm error: "generic: transaction validation error: gas floor (21400) exceeds the gas limit (21248)"')],
    ['a limit below the cost of the transaction as a node words it', Object.assign(new Error('intrinsic gas too low'), { code: -32000 })]
  ])('%s is the call failing', (_name, error) => { expect(failedInTheCall(error)).toBe(true) })

  it.each([
    ['a server that did not answer', new Error('fetch failed')],
    ['a proof that failed', new ResolutionError('unverifiable', 'the light client refused an answer: invalid account proof')],
    ['a light client that is not synced', new ResolutionError('not-synced', 'execution reverted: while syncing')],
    ['a server\'s words quoted in another failure', new Error('the server said: execution reverted')],
    ['an error of the EVM that a limit does not cure', new Error('evm error: "generic: nonce too low"')],
    ['a call cancelled', new DOMException('aborted', 'AbortError')],
    ['nothing at all', undefined]
  ])('%s is not', (_name, error) => { expect(failedInTheCall(error)).toBe(false) })
})
