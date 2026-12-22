// The carry over the payments file an earlier version wrote: `recorded/` holds legs of each state, with and without allowances, made by that version's executor.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { UNISWAP_PAYMENT_CARRY } from '../earlier-legs.js'

type Json = Record<string, any>
const PAIRS = ['eth-usdc', 'dai-usdc'] as const
const recorded = (row: string, pair: string): Json => (JSON.parse(readFileSync(new URL(`recorded/${row}-${pair}.json`, import.meta.url), 'utf8')) as Json).payments[0].legs[0]
const carry = (leg: Json): Json => UNISWAP_PAYMENT_CARRY.leg(leg, undefined) as Json
const ID = 'https://uniswap.orivon.eth#swap'

describe('the carry of the swaps of an earlier version', () => {
  it('names the row, the declaration and the executor, and reads no other file', () => {
    expect(UNISWAP_PAYMENT_CARRY).toMatchObject({ payment: 'builtin:uniswap', declaration: 'swap', executor: 'uniswap' })
    expect(UNISWAP_PAYMENT_CARRY.beside).toBeUndefined()
  })

  it.each(PAIRS)('quotes a leg again when nothing of it is signed (%s)', (pair) => {
    const after = carry(recorded('unsigned', pair))
    expect(after.state).toBe('quoted')
    expect(after).not.toHaveProperty('prepared')
    expect(after.leg).toMatchObject({ facilitator: ID, provider: 'https://uniswap.orivon.eth' })
  })

  it.each(PAIRS.flatMap((pair) => [['signed', pair], ['sent', pair], ['ended', pair]] as const))('keeps the signed bytes, the nonce and the payout of a %s swap (%s)', (row, pair) => {
    const before = recorded(row, pair)
    const after = carry(before)
    expect(after.state).toBe(before.state)
    expect(after.leg.facilitator).toBe(ID)
    expect(after.held).toEqual({ ...before.held, executor: 'facilitator-channel' })
    expect({ sent: after.sent, pending: after.pending }).toEqual({ sent: before.sent, pending: before.pending })
  })

  it('keeps the allowance that was sent, and the one still waiting for a block, on the leg', () => {
    const sent = recorded('allowance', 'dai-usdc')
    expect(carry(sent)).toMatchObject({ state: 'quoted', sent: 'allowance' })
    const waiting = recorded('allowance-pending', 'dai-usdc')
    expect(waiting.pending).toBeDefined()
    expect(carry(waiting).pending).toEqual(waiting.pending)
  })

  it('leaves a leg of another service as it is written', () => {
    const other = { leg: { facilitator: 'builtin:thorchain' }, held: { executor: 'thorchain' } }
    expect(carry(other)).toBe(other)
  })
})
