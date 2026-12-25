// What the chain asks of the calls of an installed facilitator's leg: the money and the network it needs, the nonce a payment that did not
// go out gives back, and the time after which signed bytes are never sent.

import { describe, expect, it } from 'vitest'
import { DEPOSIT_LATE_FAILURE } from '../chain-transfer.js'
import { LegError, REFUSAL_GRACE_MS } from '../executor.js'
import type { LegState } from '../executor.js'
import { createPlaceLedger } from '../place-ledger.js'
import { PortError } from '../ports.js'
import { readSignedTransaction } from '../../../../../test/support/signed-transactions.js'
import { hexToBytes } from '@noble/hashes/utils.js'
import { channelRig, ETH_INPUT } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { NOW, PAYEE, receiptOf } from './rig.js'

const failure = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

const nonceOf = (state: LegState): number | undefined => readSignedTransaction(hexToBytes(state.signedHex))?.nonce

async function held (r: ChannelRig, sendBy?: number) {
  const executor = r.executor()
  const signed = await executor.start(await r.confirm(), r.signal)
  r.world.mine = false
  return { executor, state: sendBy === undefined ? signed : { ...signed, sendBy } }
}

describe('what the calls of an installed facilitator need of the chain', () => {
  it('signs nothing for a payer that cannot cover the amount and the gas, or a wallet on another network', async () => {
    const poor = channelRig()
    const leg = await poor.confirm()
    poor.eth.world.coin = ETH_INPUT
    expect((await failure(poor.executor().start(leg, poor.signal))).kind).toBe('refused')
    const elsewhere = channelRig()
    const other = await elsewhere.confirm()
    elsewhere.eth.world.chain = 11_155_111
    expect((await failure(elsewhere.executor().start(other, elsewhere.signal))).reason).toMatch(/network/)
    expect(poor.eth.world.signs + elsewhere.eth.world.signs).toBe(0)
  })

  it('keeps nothing and leaves the nonce free when the quote ends while the person is signing', async () => {
    const r = channelRig()
    const nonces = createPlaceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    const leg = await r.confirm()
    const sign = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { r.world.now = leg.leg.expiresAt; return await sign(transaction, payer, signal) }
    await failure(executor.start(leg, r.signal))
    r.ports.sign.ethereum = sign
    r.world.now = NOW
    expect(nonceOf(await executor.start(await r.confirm(), r.signal))).toBe(5)
  })

  it('never sends the signed call once its quote is about to end, and gives its nonce back', async () => {
    const r = channelRig()
    const nonces = createPlaceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    const leg = await r.confirm()
    const signed = await executor.start(leg, r.signal)
    expect(signed.sendBy).toBeLessThan(leg.leg.expiresAt)
    r.world.now = leg.leg.expiresAt
    expect(await executor.advance(signed, r.signal)).toBe(signed)
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'failed', failure: DEPOSIT_LATE_FAILURE })
    expect(r.eth.world.attempts).toHaveLength(0)
    r.world.now = NOW
    expect(nonceOf(await executor.start(await r.confirm(), r.signal))).toBe(5)
  })

  it('uses no signature that came with too little of the quote left to send it', async () => {
    const r = channelRig()
    const leg = await r.confirm()
    const sign = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { r.world.now = leg.leg.expiresAt - 1_000; return await sign(transaction, payer, signal) }
    expect((await failure(r.executor().start(leg, r.signal))).reason).toMatch(/quote ended/)
  })

  it('gives each of two payments from one address a nonce of its own', async () => {
    const r = channelRig()
    const executor = r.executor()
    const first = await executor.start(await r.confirm(), r.signal)
    r.eth.world.count = 5
    await executor.advance(first, r.signal)
    const second = await executor.start(await r.confirm(PAYEE), r.signal)
    expect([nonceOf(first), nonceOf(second)]).toEqual([5, 6])
  })

  it('is given up with its nonce handed back when the site stops accepting it and the network does not know it, and waits inside the grace', async () => {
    const r = channelRig()
    const nonces = createPlaceLedger(() => r.world.now)
    const executor = r.executor({ nonces })
    const state = await executor.start(await r.confirm(), r.signal)
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed' })
    r.world.now = NOW
    expect(nonceOf(await executor.start(await r.confirm(), r.signal))).toBe(5)
  })

  it('never sends a signed call past its time, and ends it as not sent', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    r.world.now = NOW + 30_001
    expect(await h.executor.advance(h.state, r.signal)).toBe(h.state)
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await h.executor.advance(h.state, r.signal)).toMatchObject({ phase: 'failed', failure: DEPOSIT_LATE_FAILURE })
    expect(r.eth.world.attempts).toHaveLength(0)
  })

  it('waits when the network cannot be asked whether it knows a late call', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await h.executor.advance(h.state, r.signal)).toBe(h.state)
    expect(r.eth.world.attempts).toHaveLength(0)
  })

  it('follows a late call the network already knows, and never sends it again', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    r.eth.world.known.add(h.state.txid)
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    const found = await h.executor.advance(h.state, r.signal)
    expect(found.phase).toBe('broadcast')
    r.eth.world.known.delete(h.state.txid)
    await h.executor.advance(found, r.signal)
    expect(r.eth.world.attempts).toHaveLength(0)
  })

  it('does not send again, past its time, a call that was sent and is not in a block', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    const broadcast = await h.executor.advance(h.state, r.signal)
    const attempts = r.eth.world.attempts.length
    r.eth.world.known.clear()
    r.world.now = NOW + 30_001
    await h.executor.advance(broadcast, r.signal)
    expect(r.eth.world.attempts).toHaveLength(attempts)
  })
  it('ends, past its time, a call that was sent and that no node shows a grace after its send, and its nonce goes to the next payment', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    const broadcast = await h.executor.advance(h.state, r.signal)
    const attempts = r.eth.world.attempts.length
    r.eth.world.known.clear()
    r.world.now = NOW + REFUSAL_GRACE_MS
    expect(await h.executor.advance(broadcast, r.signal)).toMatchObject({ phase: 'broadcast' })
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await h.executor.advance(broadcast, r.signal)).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
    expect(r.eth.world.attempts).toHaveLength(attempts)
    r.world.now = NOW
    expect((await h.executor.start(await r.confirm(), r.signal)).nonce).toBe(h.state.nonce)
  })

  it('is followed past its time while a node shows it or nobody can say, and for a grace after a node last did', async () => {
    const r = channelRig()
    const h = await held(r, NOW + 30_000)
    let state = await h.executor.advance(h.state, r.signal)
    r.eth.world.known.add(state.txid)
    const day = 86_400_000
    r.world.now = NOW + day
    state = await h.executor.advance(state, r.signal)
    expect(state.phase).toBe('broadcast')
    r.eth.world.known.clear()
    r.world.now = NOW + day + REFUSAL_GRACE_MS
    expect((await h.executor.advance(state, r.signal)).phase).toBe('broadcast')
    const { isKnown } = r.eth.port
    r.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    r.world.now = NOW + 30 * day
    expect((await h.executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.eth.port.isKnown = isKnown
    expect((await h.executor.advance(state, r.signal)).phase).toBe('failed')
  })
  it('is never paid out, nor its deposit taken for made, on a receipt nobody checked, however many blocks lie on it', async () => {
    const r = channelRig()
    const h = await held(r)
    const sent = await h.executor.advance(h.state, r.signal)
    const receipt = receiptOf(sent.txid, 1)
    r.eth.world.receipts.set(sent.txid, { receipt, verified: false })
    r.eth.world.count = 6
    Object.assign(r.eth.port, { head: receipt.blockNumber + 1_000 })
    const after = await h.executor.advance(sent, r.signal)
    expect(after.phase).toBe('broadcast')
    expect(after).not.toHaveProperty('depositMined')
    expect(after).not.toHaveProperty('unchecked')
  })
})
