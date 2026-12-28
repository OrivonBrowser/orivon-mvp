// The shapes FACILITATOR_0_2 adds to a leg: what a quote may state, the check of a later leg's payee and the later step the person signs.
import { describe, expect, it } from 'vitest'
import { createOfficialRegistry } from '../official/index.js'

const registry = createOfficialRegistry()
const CODE = 'FACILITATOR_0_2'
const asset = (name: string) => ({ standard: name === 'BTC' ? 'BTC_0_1' : 'ETH_0_1', asset: name })
const leg = {
  from: asset('BTC'), to: asset('ETH'), mechanism: 'swap', input: '100000', output: '1000', fee: { asset: asset('BTC'), amount: '500' },
  expiresAt: 1_800_000_060_000, duration: { expected: 1, worst: 2 }, custody: 'network', whoCanStop: ['network'], ifItFails: 'Nothing moves.', contracts: [], steps: 1
}
const call = (fn: string, args: unknown[]): boolean => registry.checkCall(CODE, fn, args).ok
const answer = (fn: string, value: unknown): boolean => registry.checkResult(CODE, fn, value).ok

describe('FACILITATOR_0_2', () => {
  it('is the browser\'s own, like the first version', () => {
    expect(registry.isBrowserOnly(CODE)).toBe(true)
  })

  it('lets a quote state the gas of each signature, within bounds, a deposit\'s least fee rate and the need for a key', () => {
    const quoted = (extra: Record<string, unknown>) => ({ legs: [{ ...leg, ...extra }] })
    expect(answer('quote', quoted({ gas: [700_000, 150_000], feeRate: 5, key: true }))).toBe(true)
    expect(answer('quote', quoted({ gas: [20_999] }))).toBe(false)
    expect(answer('quote', quoted({ gas: [700_001] }))).toBe(false)
    expect(answer('quote', quoted({ gas: [21_000, 21_000, 21_000, 21_000, 21_000] }))).toBe(false)
    expect(answer('quote', quoted({ feeRate: 0 }))).toBe(false)
    expect(answer('quote', quoted({ feeRate: 501 }))).toBe(false)
  })

  it('asks where a later leg pays, and takes a refusal of at most 160 characters', () => {
    expect(call('check', [leg, 'l'.repeat(4096)])).toBe(true)
    expect(call('check', [leg, 'l'.repeat(4097)])).toBe(false)
    expect(answer('check', {})).toBe(true)
    expect(answer('check', { refused: 'r'.repeat(160) })).toBe(true)
    expect(answer('check', { refused: 'r'.repeat(161) })).toBe(false)
  })

  it('takes a destination as long as an invoice at prepare', () => {
    expect(call('prepare', [leg, { destination: 'l'.repeat(4096) }])).toBe(true)
    expect(call('prepare', [leg, { destination: 'l'.repeat(4097) }])).toBe(false)
  })

  it('takes a deposit with the least fee rate and the time after which it is never sent, and a note of at most 2,048 characters', () => {
    const prepared = (keep: string) => ({ input: '1', output: '1', fee: leg.fee, target: 'bc1q', steps: [{ kind: 'deposit', to: 'bc1q', amount: '1', feeRate: 2, sendBy: 1_800_000_000_000 }], keep })
    expect(answer('prepare', prepared('k'.repeat(2048)))).toBe(true)
    expect(answer('prepare', prepared('k'.repeat(2049)))).toBe(false)
  })

  it('answers a status of five states, with the proof of a paid invoice and the facilitator\'s words', () => {
    for (const state of ['waiting', 'sent', 'returned', 'failed', 'step']) expect(answer('status', { state }), state).toBe(true)
    expect(answer('status', { state: 'done' })).toBe(false)
    expect(answer('status', { state: 'sent', proof: 'a'.repeat(64), words: 'w'.repeat(160) })).toBe(true)
    expect(answer('status', { state: 'sent', words: 'w'.repeat(161) })).toBe(false)
  })

  it('answers the next step as one spend of at most 10,000 bytes that says how the leg ends', () => {
    expect(call('next', ['ab'.repeat(32), 'k', { address: 'bc1q', feeRate: 5 }])).toBe(true)
    expect(call('next', ['ab'.repeat(32), 'k', { address: 'bc1q', feeRate: 501 }])).toBe(false)
    const spend = { kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array(10_000), ends: 'returned' }
    expect(answer('next', spend)).toBe(true)
    expect(answer('next', { ...spend, psbt: new Uint8Array(10_001) })).toBe(false)
    expect(answer('next', { ...spend, ends: 'failed' })).toBe(false)
    expect(answer('next', { ...spend, standard: 'ETH_0_1' })).toBe(false)
  })
})
