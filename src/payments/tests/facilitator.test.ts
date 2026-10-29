import { describe, expect, it } from 'vitest'
import { changesOnPrepare } from '../facilitator.js'
import type { PreparedLeg } from '../facilitator.js'
import { ETH, leg } from './fixtures.js'

const quotedLeg = leg({ input: 1000n, output: 900n, fee: { asset: ETH, amount: 5n }, target: '0xrouter' })
const same: PreparedLeg = { input: 1000n, output: 900n, fee: { asset: ETH, amount: 5n }, target: '0xrouter' }

describe('what preparing a leg may change', () => {
  it('changes nothing when the final answer matches the quote', () => {
    expect(changesOnPrepare(quotedLeg, same)).toEqual([])
  })

  it('names a changed amount in, a smaller amount out, a dearer fee and another contract', () => {
    expect(changesOnPrepare(quotedLeg, { ...same, input: 1001n })).toEqual(['input'])
    expect(changesOnPrepare(quotedLeg, { ...same, output: 899n })).toEqual(['output'])
    expect(changesOnPrepare(quotedLeg, { ...same, fee: { asset: ETH, amount: 6n } })).toEqual(['fee'])
    expect(changesOnPrepare(quotedLeg, { ...same, target: '0xother' })).toEqual(['target'])
  })

  it('takes a target the quote did not name as new information, not a change', () => {
    const { target: _target, ...noTarget } = quotedLeg
    expect(changesOnPrepare(noTarget, same)).toEqual([])
  })
})

describe('a malformed prepared answer counts as a change', () => {
  it('reports NaN, undefined and a missing fee', () => {
    expect(changesOnPrepare(quotedLeg, { ...same, input: undefined as never })).toContain('input')
    expect(changesOnPrepare(quotedLeg, { ...same, output: Number.NaN as never })).toContain('output')
    expect(changesOnPrepare(quotedLeg, { ...same, output: undefined as never })).toContain('output')
    expect(changesOnPrepare(quotedLeg, { ...same, fee: undefined as never })).toContain('fee')
    expect(changesOnPrepare(quotedLeg, { ...same, fee: { amount: 5n } as never })).toContain('fee')
  })
})
