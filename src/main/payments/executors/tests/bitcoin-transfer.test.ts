import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { BITCOIN_ASSET } from '../../../../payments/assets.js'
import { MAX_BTC_FEE_RATE } from '../../../../payments/fees.js'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { confirmedLeg, LegError } from '../executor.js'
import type { LegExecutor, LegState } from '../executor.js'
import { MEMPOOL_GIVE_UP_MS, SEEN_STEP_MS } from '../bitcoin-transfer.js'
import { MAY_ARRIVE_FAILURE, REFUSAL_GRACE_MS } from '../executor.js'
import { PortError } from '../ports.js'
import type { Rig } from './rig.js'
import { ask, BTC_ADDRESS, BTC_PAYEE, fundedCoin, NOW, PAYER, rig } from './rig.js'

const AMOUNT = 250_000n

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

describe('a Bitcoin transfer', () => {
  it('signs once, holds the bytes and the id of the finished transaction, and sends nothing yet', async () => {
    const r = rig()
    const state = await r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    expect(state).toMatchObject({ phase: 'signed', network: 'bitcoin', from: BTC_ADDRESS, expected: { kind: 'bitcoin', to: BTC_PAYEE, amount: AMOUNT.toString() } })
    expect(state.txid).toMatch(/^[0-9a-f]{64}$/)
    expect(readSignedBitcoinTransaction(Uint8Array.from(Buffer.from(state.signedHex, 'hex')))?.txid).toBe(state.txid)
    expect(r.btc.world.signs).toBe(1)
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('advance after a crash between sign and broadcast signs nothing and broadcasts identical bytes', async () => {
    const r = rig()
    const before = await r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    const stored = JSON.parse(JSON.stringify(before)) as typeof before
    const restarted = r.executor()
    const after = await restarted.advance(stored, r.signal)
    expect(r.btc.world.signs).toBe(1)
    expect(r.btc.world.sent.map((raw) => bytesToHex(raw))).toEqual([stored.signedHex])
    expect(after).toMatchObject({ phase: 'broadcast', txid: stored.txid, signedHex: stored.signedHex })
  })

  it('is done at one confirmation and not before, and a node that does not know it gets the same bytes again', async () => {
    const r = rig()
    const executor = r.executor()
    let state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    state = await executor.advance(state, r.signal)
    expect(state.phase).toBe('broadcast')
    expect(r.btc.world.sent).toHaveLength(1)
    state = await executor.advance(state, r.signal)
    expect(r.btc.world.sent).toHaveLength(2)
    expect(r.btc.world.sent[1]).toEqual(r.btc.world.sent[0])
    r.btc.world.confirmations.set(state.txid, 0)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    r.btc.world.confirmations.set(state.txid, 1)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', delivered: AMOUNT.toString() })
    expect(r.btc.world.signs).toBe(1)
  })

  it('calls a transaction the node forgot and refuses failed after three days, and not before', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.advance(await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal), r.signal)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS
    expect((await executor.advance(state, r.signal)).phase).toBe('broadcast')
    r.clock.now += 1
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: MAY_ARRIVE_FAILURE })
  })

  it('stays signed while the node cannot be reached, and is never called unsent after it, since that answer may be one of a send that went through', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.btc.world.sendError = new PortError('unavailable')
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(state, r.signal)).phase).toBe('signed')
    r.btc.world.confirmations.set(state.txid, 0)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('waits out a refusal of the first send, and gives the leg up as one that may still arrive three days after it when the bytes stay unknown', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.btc.world.sendError = new PortError('rejected')
    const stamped = await executor.advance(state, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW })
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(stamped, r.signal)).phase).toBe('signed')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect(await executor.advance(stamped, r.signal)).toMatchObject({ phase: 'failed', ending: 'may-arrive' })
    r.btc.world.confirmations.set(state.txid, 0)
    expect((await executor.advance(stamped, r.signal)).phase).toBe('confirming')
  })
})

describe('a Bitcoin leg signed and not yet sent when the site stops accepting the payment', () => {
  it('is given up when the node does not know its bytes, with nothing sent', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    const gone = await executor.abandon?.(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', txid: state.txid })
    expect(gone?.failure).toMatch(/before it was sent/)
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('is left alone when the node already knows it, when it was sent, and when the node cannot say', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS + 1
    r.btc.world.confirmations.set(state.txid, 0)
    expect(await executor.abandon?.(state, r.signal)).toEqual(state)
    r.btc.world.confirmations.delete(state.txid)
    const sent = await executor.advance(state, r.signal)
    expect(await executor.abandon?.(sent, r.signal)).toEqual(sent)
    r.btc.port.confirmations = async () => { throw new PortError('unavailable') }
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
  })

  it('waits inside the grace for a leg the node does not know yet: a send that timed out may still show', async () => {
    const r = rig()
    const executor = r.executor()
    const state = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed' })
  })
})

describe('what is checked before a Bitcoin payment is signed', () => {
  const unsigned = async (adjust: (r: ReturnType<typeof rig>) => void, reason?: string): Promise<void> => {
    const r = rig()
    adjust(r)
    const error = await refusal(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal))
    expect(error.kind).toBe('refused')
    if (reason !== undefined) expect(error.reason).toContain(reason)
    expect(r.btc.world.signs).toBe(0)
  }

  it('offers no route above the fee rate bound, or without a rate', async () => {
    const r = rig()
    const leg = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE)
    r.btc.world.rate = MAX_BTC_FEE_RATE + 1
    await refusal(r.executor().start(leg, r.signal))
    r.btc.world.rate = null
    await refusal(r.executor().start(leg, r.signal))
    expect(r.btc.world.signs).toBe(0)
  })

  it('refuses a built payment whose fee is the PSBT\'s inputs minus outputs above the bound, whatever the node said', async () => {
    await unsigned((r) => { r.btc.world.feeSats = 300_000n }, 'fee')
  })

  it('refuses an address that does not hold the amount', async () => {
    await unsigned((r) => { r.btc.world.coins = [{ txid: '11'.repeat(32), index: 0, sats: 100, address: BTC_ADDRESS }] }, 'enough')
  })

  it('refuses a payment that pays somebody else, or whose change goes to an address the wallet did not name', async () => {
    await unsigned((r) => { r.btc.world.payTo = () => new Uint8Array([0, 20, ...new Array<number>(20).fill(9)]) }, 'does not pay')
    await unsigned((r) => { r.btc.world.changeAddress = null }, 'does not pay')
  })

  it('refuses a payee that is not a Bitcoin address, and a prepared leg for another payee', async () => {
    const r = rig()
    const leg = await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE)
    await refusal(r.executor().start(confirmedLeg({ ...leg, destination: 'not-an-address', prepared: { ...leg.prepared, target: 'not-an-address' } }), r.signal))
    await refusal(r.executor().start(confirmedLeg({ ...leg, prepared: { ...leg.prepared, target: BTC_ADDRESS } }), r.signal))
    await refusal(r.executor().start(confirmedLeg({ ...leg, payer: PAYER, prepared: { ...leg.prepared, output: AMOUNT + 1n } }), r.signal))
    expect(r.btc.world.signs).toBe(0)
  })

  it('refuses a signed transaction whose outputs are not the ones that were confirmed', async () => {
    const r = rig()
    r.btc.world.tamperOutputs = (outputs) => outputs.map((output, at) => at === 0 ? { ...output, amount: output.amount + 1n } : output)
    expect((await refusal(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal))).reason).toContain('not the payment')
    const second = rig()
    second.btc.world.tamperOutputs = (outputs) => [...outputs, { script: outputs[0]?.script ?? new Uint8Array(), amount: 1_000n }]
    await refusal(second.executor().start(await second.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), second.signal))
  })

  it('refuses a signed transaction that spends other coins than the ones the payment was judged on', async () => {
    const r = rig()
    r.btc.world.signInputs = () => [`${fundedCoin(2).txid}:0`]
    expect((await refusal(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal))).reason).toContain('not the payment')
    const more = rig()
    more.btc.world.signInputs = (outpoints) => [...outpoints, `${fundedCoin(2).txid}:0`]
    await refusal(more.executor().start(await more.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), more.signal))
  })

  it('passes a declined signature up and holds nothing', async () => {
    const r = rig()
    r.btc.world.declines = true
    expect((await refusal(r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal))).kind).toBe('declined')
    expect(r.btc.world.sent).toHaveLength(0)
  })
})

describe('a Bitcoin transfer whose send may have reached the node', () => {
  const MINUTE = 60_000
  /** A signed leg whose first send timed out, `ms` after signing, with the node having taken the bytes. */
  async function timedOut (r: Rig, ms: number): Promise<{ executor: LegExecutor, tried: LegState }> {
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + ms
    r.btc.world.sendError = new PortError('unknown')
    return { executor, tried: await executor.advance(signed, r.signal) }
  }

  it('waits when a send that timed out is followed by a refusal and the node does not list the transaction yet', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.clock.now = NOW + 10 * MINUTE + 5_000
    r.btc.world.sendError = new PortError('rejected')
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
  })

  it('keeps the leg signed and stamps the time of a send that timed out', async () => {
    const r = rig()
    const { tried } = await timedOut(r, 9 * MINUTE + 50_000)
    expect(tried).toMatchObject({ phase: 'signed', signedAt: NOW, broadcastAt: NOW + 9 * MINUTE + 50_000 })
  })

  it('does not read "did not accept" for a send it tried, past the grace or not: the transaction may be carried by another node', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS
    expect((await executor.advance(tried, r.signal)).phase).toBe('signed')
    r.clock.now += 1
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
  })

  it('moves on to broadcast when the node lists the transaction after the send that timed out', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.btc.world.sendError = new PortError('rejected')
    r.btc.world.confirmations.set(tried.txid, 0)
    r.clock.now += 15_000
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'confirming', broadcastAt: NOW + 9 * MINUTE + 50_000 })
  })

  it('stamps the first send the node refused, as one that may have been made, and counts the grace from it', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 9 * MINUTE + 50_000
    r.btc.world.sendError = new PortError('rejected')
    const stamped = await executor.advance(signed, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW + 9 * MINUTE + 50_000 })
    r.clock.now = NOW + 10 * MINUTE + 5_000
    expect(await executor.advance(stamped, r.signal)).toEqual(stamped)
    r.clock.now = NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS + 1
    expect((await executor.advance(stamped, r.signal)).phase).toBe('signed')
  })

  it('stamps a send that was not answered at all, as one that may have been made, so that it is never called unsent', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 9 * MINUTE + 50_000
    r.btc.world.sendError = new PortError('unavailable')
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'signed', broadcastAt: NOW + 9 * MINUTE + 50_000 })
    r.clock.now = NOW + 10 * MINUTE + 5_000
    r.btc.world.sendError = new PortError('rejected')
    expect((await executor.advance(signed, r.signal)).phase).toBe('signed')
  })

  it('is not called dropped by the mempool inside the grace of a resend that timed out', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal), r.signal)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS - 10_000
    r.btc.world.sendError = new PortError('unknown')
    const tried = await executor.advance(sent, r.signal)
    expect(tried).toMatchObject({ phase: 'broadcast', broadcastAt: r.clock.now })
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 5_000
    expect(await executor.advance(tried, r.signal)).toEqual(tried)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS - 10_000 + MEMPOOL_GIVE_UP_MS
    expect((await executor.advance(tried, r.signal)).phase).toBe('broadcast')
    r.clock.now += 1
    expect(await executor.advance(tried, r.signal)).toMatchObject({ phase: 'failed', failure: MAY_ARRIVE_FAILURE })
  })

  it('stamps nothing for a resend that was refused or never made', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal), r.signal)
    r.clock.now = NOW + MINUTE
    r.btc.world.sendError = new PortError('rejected')
    expect(await executor.advance(sent, r.signal)).toEqual(sent)
    r.btc.world.sendError = new PortError('unavailable')
    expect(await executor.advance(sent, r.signal)).toEqual(sent)
  })

  it('reads the node in the step of a send that timed out, so a first send that was mined reads paid and one that is pooled reads confirming', async () => {
    const r = rig()
    const executor = r.executor()
    const signed = await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + MINUTE
    r.btc.world.sendError = new PortError('unknown')
    r.btc.world.confirmations.set(signed.txid, 1)
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'done', delivered: AMOUNT.toString(), broadcastAt: NOW + MINUTE })
    r.btc.world.confirmations.set(signed.txid, 0)
    expect(await executor.advance(signed, r.signal)).toMatchObject({ phase: 'confirming', broadcastAt: NOW + MINUTE })
    expect(r.btc.world.sent).toHaveLength(0)
  })

  it('does not send again in the step of a send that timed out', async () => {
    const r = rig()
    const { tried } = await timedOut(r, MINUTE)
    expect(tried).toMatchObject({ phase: 'signed', broadcastAt: NOW + MINUTE })
    expect(r.btc.world.sent).toHaveLength(0)
    expect(r.btc.world.attempts).toHaveLength(1)
  })

  it('waits a grace after a relaunch even when the stamp of a send cut off at quit was never saved, and never calls the leg unsent for a refusal after it', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 21 * MINUTE
    const relaunched = r.executor()
    r.btc.world.sendError = new PortError('rejected')
    const stamped = await relaunched.advance(signed, r.signal)
    expect(stamped).toMatchObject({ phase: 'signed', broadcastAt: NOW + 21 * MINUTE })
    r.clock.now = NOW + 21 * MINUTE + REFUSAL_GRACE_MS
    expect((await relaunched.advance(stamped, r.signal)).phase).toBe('signed')
    r.clock.now += 1
    expect((await relaunched.advance(stamped, r.signal)).phase).toBe('signed')
  })

  it('waits a grace after a relaunch before it gives up a leg that was signed and not sent', async () => {
    const r = rig()
    const signed = await r.executor().start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal)
    r.clock.now = NOW + 21 * MINUTE
    const relaunched = r.executor()
    expect(await relaunched.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now = NOW + 21 * MINUTE + REFUSAL_GRACE_MS
    expect(await relaunched.abandon?.(signed, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await relaunched.abandon?.(signed, r.signal)).toMatchObject({ phase: 'failed' })
  })

  it('waits a grace after a relaunch before it calls a sent leg dropped three days on, whatever stamp the saved state holds', async () => {
    const r = rig()
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal), r.signal)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + MINUTE
    const relaunched = r.executor()
    r.btc.world.sendError = new PortError('rejected')
    expect(await relaunched.advance(sent, r.signal)).toEqual(sent)
    r.clock.now += REFUSAL_GRACE_MS + 1
    expect((await relaunched.advance(sent, r.signal)).phase).toBe('failed')
  })

  it('waits inside the grace of a send that timed out, and goes on to the steps that send it again after it: it is not given up unsent', async () => {
    const r = rig()
    const { executor, tried } = await timedOut(r, 9 * MINUTE + 50_000)
    r.btc.world.sendError = null
    r.clock.now = NOW + 10 * MINUTE + 5_000
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now = NOW + 9 * MINUTE + 50_000 + REFUSAL_GRACE_MS
    expect(await executor.abandon?.(tried, r.signal)).toBeUndefined()
    r.clock.now += 1
    expect(await executor.abandon?.(tried, r.signal)).toEqual(tried)
  })
})

describe('a Bitcoin transfer the node may still carry three days on', () => {
  const HOUR = 3_600_000
  /** A leg sent at `NOW` whose node now answers nothing for it. */
  async function forgotten (r: Rig): Promise<{ executor: LegExecutor, sent: LegState }> {
    const executor = r.executor()
    const sent = await executor.advance(await executor.start(await r.confirm(ask(BITCOIN_ASSET, AMOUNT), BTC_PAYEE), r.signal), r.signal)
    return { executor, sent }
  }

  it('is not given up in a step whose resend the node took, and is only a give-up time after the resend that was last taken', async () => {
    const r = rig()
    const { executor, sent } = await forgotten(r)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 5_000
    const again = await executor.advance(sent, r.signal)
    expect(again).toMatchObject({ phase: 'broadcast', broadcastAt: r.clock.now })
    expect(r.btc.world.sent).toHaveLength(2)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now += 15_000
    expect(await executor.advance(again, r.signal)).toEqual(again)
    r.clock.now = NOW + 2 * MEMPOOL_GIVE_UP_MS + 5_000
    expect((await executor.advance(again, r.signal)).phase).toBe('broadcast')
    r.clock.now += 1
    expect((await executor.advance(again, r.signal)).phase).toBe('failed')
  })

  it('is not given up in a step whose resend timed out', async () => {
    const r = rig()
    const { executor, sent } = await forgotten(r)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 5_000
    r.btc.world.sendError = new PortError('unknown')
    expect(await executor.advance(sent, r.signal)).toMatchObject({ phase: 'broadcast', broadcastAt: r.clock.now })
  })

  it('sends the bytes again before it gives up, so a node that takes them back keeps the leg', async () => {
    const r = rig()
    const { executor, sent } = await forgotten(r)
    r.clock.now = NOW + MEMPOOL_GIVE_UP_MS + 1
    expect((await executor.advance(sent, r.signal)).phase).toBe('broadcast')
    expect(r.btc.world.sent).toHaveLength(2)
  })

  it('counts the three days from the last read that found the transaction, a pooled one included', async () => {
    const r = rig()
    const { executor, sent } = await forgotten(r)
    r.clock.now = NOW + 60 * HOUR
    r.btc.world.confirmations.set(sent.txid, 0)
    const seen = await executor.advance(sent, r.signal)
    expect(seen).toMatchObject({ phase: 'confirming', seenAt: NOW + 60 * HOUR })
    r.btc.world.confirmations.delete(sent.txid)
    r.btc.world.sendError = new PortError('rejected')
    r.clock.now = NOW + 60 * HOUR + MEMPOOL_GIVE_UP_MS
    expect((await executor.advance(seen, r.signal)).phase).toBe('confirming')
    r.clock.now += 1
    expect(await executor.advance(seen, r.signal)).toMatchObject({ phase: 'failed', failure: MAY_ARRIVE_FAILURE })
  })

  it('moves the time it last saw the transaction only a step at a time, so a pooled leg does not rewrite its file at every poll', async () => {
    const r = rig()
    const { executor, sent } = await forgotten(r)
    r.btc.world.confirmations.set(sent.txid, 0)
    r.clock.now = NOW + HOUR
    const seen = await executor.advance(sent, r.signal)
    expect(seen).toMatchObject({ seenAt: NOW + HOUR })
    r.clock.now += SEEN_STEP_MS - 1
    expect(await executor.advance(seen, r.signal)).toEqual(seen)
    r.clock.now += 1
    expect(await executor.advance(seen, r.signal)).toMatchObject({ seenAt: r.clock.now })
  })
})
