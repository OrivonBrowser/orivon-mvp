// The carry over the payments file an earlier version wrote: `recorded/` holds one leg of each state and pair, made by that version's executor.
import { readFileSync } from 'node:fs'
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { ALLOWANCE_SENT_FAILURE } from '../../../../main/payments/executors/executor.js'
import type { LegState } from '../../../../main/payments/executors/executor.js'
import { channelRig, paying } from '../../../../main/payments/executors/tests/channel-rig.js'
import { readKeep } from '../../integration/keep.js'
import { DEPOSIT_VALID_MS } from '../../integration/swap-row.js'
import { THORCHAIN_PAYMENT_CARRY } from '../earlier-legs.js'

type Json = Record<string, any>
const PAIRS = ['btc-eth', 'btc-usdc', 'eth-btc', 'usdc-btc'] as const
const recorded = (row: string, pair: string): Json => (JSON.parse(readFileSync(new URL(`recorded/${row}-${pair}.json`, import.meta.url), 'utf8')) as Json).payments[0].legs[0]
const carry = (leg: Json): Json => THORCHAIN_PAYMENT_CARRY.leg(leg, undefined) as Json

describe('the carry of the swaps of an earlier version', () => {
  it('names the row, the declaration and the executor, and reads no other file', () => {
    expect(THORCHAIN_PAYMENT_CARRY).toMatchObject({ payment: 'builtin:thorchain', declaration: 'swap', executor: 'thorchain' })
    expect(THORCHAIN_PAYMENT_CARRY.beside).toBeUndefined()
  })

  it.each(PAIRS)('quotes a leg again when nothing of it is signed (%s)', (pair) => {
    const after = carry(recorded('unsigned', pair))
    expect(after.state).toBe('quoted')
    expect(after).not.toHaveProperty('prepared')
    expect(after.leg).toMatchObject({ facilitator: 'https://thorchain.orivon.eth#swap', provider: 'https://thorchain.orivon.eth' })
  })

  it.each(PAIRS)('keeps the signed bytes, the nonce and the payout of a deposit that is in, and follows it from a block (%s)', (pair) => {
    const before = recorded('swapping', pair)
    const after = carry(before)
    const { held } = after
    expect(held).toMatchObject({ executor: 'facilitator-channel', phase: before.held.phase, signedHex: before.held.signedHex, txid: before.held.txid, from: before.held.from, depositMined: { block: 0 } })
    expect(held.nonce).toBe(before.held.nonce)
    expect(held).not.toHaveProperty('swap')
    const { payout } = before.held.swap
    expect(held.expected).toEqual({ kind: payout.kind, to: payout.destination, amount: payout.minimum, ...(payout.token === undefined ? {} : { token: payout.token }) })
    expect(readKeep(held.keep)).toMatchObject({ source: before.held.swap.source, payout: { to: payout.destination, asset: payout.notation, min: payout.minimum } })
    expect(readKeep(held.keep)?.deposit === undefined).toBe(before.held.swap.source === 'BTC')
  })

  it('ends a carried Bitcoin deposit that paid a token as paid, by the token\'s own Transfer and the deposit\'s id', async () => {
    const held = carry(recorded('swapping', 'btc-usdc')).held as LegState
    const { to, amount, token } = held.expected
    const r = channelRig()
    const payout = `0x${'cd'.repeat(32)}`
    r.btc.world.confirmations.set(held.txid, 3)
    r.world.status = () => ({ state: 'sent', transaction: payout, delivered: amount })
    r.eth.world.receipts.set(payout, paying(payout, BigInt(amount), 100, to, token))
    expect((await r.executor().advance(held, r.signal)).phase).toBe('confirming')
    r.eth.world.inputs.set(payout, { input: hexToBytes(held.txid), verified: true })
    expect(await r.executor().advance(held, r.signal)).toMatchObject({ phase: 'done', delivered: amount })
  })

  it.each(PAIRS)('follows a deposit that was sent and is in no block as any send, sent again only for ten minutes after its signature (%s)', (pair) => {
    const before = recorded('sent', pair)
    const { held } = carry(before)
    expect(held).toMatchObject({ phase: 'broadcast', broadcastAt: before.held.broadcastAt, sendBy: before.held.signedAt + DEPOSIT_VALID_MS, signedHex: before.held.signedHex })
    expect(held).not.toHaveProperty('depositMined')
  })

  it.each(['btc-eth', 'btc-usdc', 'eth-btc'] as const)('sends a signed deposit with no send recorded only within ten minutes of its signature (%s)', (pair) => {
    const before = recorded('signed', pair)
    const after = carry(before)
    expect(after.state).toBe(before.state)
    expect(after.held).toMatchObject({ phase: 'signed', sendBy: before.held.signedAt + DEPOSIT_VALID_MS, signedHex: before.held.signedHex })
  })

  it('ends a token deposit signed beside an allowance, and holds the allowance\'s nonce until the chain tells', () => {
    const before = recorded('signed', 'usdc-btc')
    const { approval } = before.held.swap
    const after = carry(before)
    expect(after).toMatchObject({ state: 'failed', sent: 'allowance', pending: { chainId: 1, from: before.held.from, nonce: approval.nonce, txid: approval.txid, sentAt: before.held.signedAt } })
    expect(after.held).toMatchObject({ phase: 'failed', failure: ALLOWANCE_SENT_FAILURE, nonce: before.held.nonce })
  })

  it.each(PAIRS)('keeps an ended leg ended (%s)', (pair) => {
    const before = recorded('ended', pair)
    const after = carry(before)
    expect(after.state).toBe(before.state)
    expect(after.held).toMatchObject({ executor: 'facilitator-channel', phase: 'done' })
    expect(after.held).not.toHaveProperty('swap')
  })

  it('leaves a leg of another service, and one it cannot read, as it is written', () => {
    const other = { leg: { facilitator: 'builtin:uniswap' }, held: { executor: 'uniswap' } }
    expect(carry(other)).toBe(other)
    const broken = recorded('swapping', 'btc-eth')
    delete broken.held.swap
    expect(THORCHAIN_PAYMENT_CARRY.leg(broken, undefined)).toBe('wait')
  })
})
