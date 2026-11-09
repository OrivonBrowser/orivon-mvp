// A lockup that was sent is ended as never locked only when a block holds a transaction that spends a coin of it, and its swap is let go then.
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { MEMPOOL_GIVE_UP_MS } from '../bitcoin-transfer.js'
import { createBoltzExecutor } from '../boltz.js'
import type { LegState } from '../executor.js'
import { REFUSAL_GRACE_MS, SPEND_READ_STEP_MS, SUPERSEDED_CONFIRMATIONS, SUPERSEDED_FAILURE } from '../executor.js'
import { PortError } from '../ports.js'
import { createUnresolvedSends } from '../unresolved-sends.js'
import { claimOf, FUNDING_COIN, NOW, OWN_ADDRESS, rig, spenderOf, TIMEOUT } from './boltz-rig.js'
import type { Rig } from './boltz-rig.js'
import { forgotten, sent } from './boltz-steps.js'

const OTHER = 'aa'.repeat(32)

/** A block-held transaction that the person's key signed spends the coin the lockup is funded from. */
const spentBy = (r: Rig, confirmations: number): void => { r.w.outspends.set(FUNDING_COIN, { spent: true, txid: spenderOf(r.w).txid, confirmations }) }

describe('a lockup the node and the swap address do not show, at the refund height', () => {
  it('is ended, its swap settled and nothing sent, when a block holds another transaction that spends its coin', async () => {
    const { r, state, executor } = await forgotten()
    spentBy(r, SUPERSEDED_CONFIRMATIONS)
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    const ended = await executor.advance(state, r.signal)
    expect(ended).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE, ending: 'superseded' })
    expect(ended.failure).toMatch(/can no longer be mined/)
    expect(r.w.settled).toEqual([r.w.record.id])
    expect(r.w.sent).toHaveLength(1)
  })

  it.each([
    ['a block holds the other transaction with too few blocks on it', (r: Rig) => { spentBy(r, SUPERSEDED_CONFIRMATIONS - 1) }],
    ['the other transaction is only in a mempool', (r: Rig) => { spentBy(r, 0) }],
    ['the node does not know the transaction the coin is in', (r: Rig) => { r.w.outspends.set(FUNDING_COIN, null) }],
    ['nothing proves the spender: its bytes are not served', (r: Rig) => { r.w.outspends.set(FUNDING_COIN, { spent: true, txid: OTHER, confirmations: SUPERSEDED_CONFIRMATIONS }) }],
    ['the spender is signed with another key', (r: Rig) => { r.w.outspends.set(FUNDING_COIN, { spent: true, txid: spenderOf(r.w, { key: Uint8Array.from({ length: 32 }, (_, at) => at + 90) }).txid, confirmations: SUPERSEDED_CONFIRMATIONS }) }],
    ['the node cannot say what spends the coin', (r: Rig) => { r.w.outspendDown = true }],
    ['the coin is unspent', () => {}]
  ])('waits, its swap kept, when %s', async (_name, arrange) => {
    const { r, state, executor } = await forgotten()
    arrange(r)
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.settled).toEqual([])
  })

  it('does not read what spends its coin inside the grace of its send, whatever the coin says', async () => {
    const { r, state, executor } = await forgotten()
    spentBy(r, SUPERSEDED_CONFIRMATIONS)
    r.w.now = NOW + 60_000
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.outspendReads).toBe(0)
  })

  it('reads what spends its coin at most once in SPEND_READ_STEP_MS', async () => {
    const { r, state, executor } = await forgotten()
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    await executor.advance(state, r.signal)
    r.w.now += 60_000
    await executor.advance(state, r.signal)
    expect(r.w.outspendReads).toBe(1)
    r.w.now += SPEND_READ_STEP_MS
    await executor.advance(state, r.signal)
    expect(r.w.outspendReads).toBe(2)
  })
})

describe('a payment of this wallet that a node names as the spender of the coin of a lockup', () => {
  /** A lockup sent, forgotten by the node, at the refund height, with another payment of this launch that spends other coins already in the ledger. */
  async function withOther () {
    const r = rig()
    const unresolved = createUnresolvedSends()
    const executor = createBoltzExecutor({ ...r.deps, unresolved })
    const state = await executor.advance(await executor.start(await r.confirm(), r.signal), r.signal)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    const raw = claimOf(r.w, 'ab'.repeat(32), 0)
    const made = readSignedBitcoinTransaction(raw)
    const other: LegState = { ...state, phase: 'confirming', signedHex: bytesToHex(raw), txid: made?.txid ?? '', from: OWN_ADDRESS }
    unresolved.track(other, true)
    return { r, state, executor, other }
  }

  it('does not end the lockup or settle its swap when it does not spend a coin of the lockup', async () => {
    const { r, state, executor, other } = await withOther()
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: other.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.settled).toEqual([])
  })

  it('does not end the watch of a given-up lockup or settle its swap, whatever the node serves of it', async () => {
    const { r, state, executor, other } = await withOther()
    r.w.now = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0) + MEMPOOL_GIVE_UP_MS + 1
    const gone = await executor.advance(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', ending: 'watched-lockup' })
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: other.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.w.now += SPEND_READ_STEP_MS
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.settled).toEqual([])
  })
})

describe('a payment of this wallet that spends the coin of a lockup and that its own record does not show to a node', () => {
  /** A lockup sent and forgotten by the node at the refund height, and a payment of this launch that spends its coin, in the phase given. */
  async function withSpender (phase: LegState['phase'], over: Partial<LegState> = {}) {
    const r = rig()
    const unresolved = createUnresolvedSends()
    const executor = createBoltzExecutor({ ...r.deps, unresolved })
    const state = await executor.advance(await executor.start(await r.confirm(), r.signal), r.signal)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    const spender = spenderOf(r.w)
    const other: LegState = { ...state, phase, ...over, signedHex: bytesToHex(spender.raw), txid: spender.txid, from: OWN_ADDRESS }
    unresolved.track(other, true)
    r.w.outspends.set(FUNDING_COIN, { spent: true, txid: spender.txid, confirmations: SUPERSEDED_CONFIRMATIONS })
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    return { r, state, executor }
  }

  it.each(['signed', 'broadcast'] as const)('does not end the lockup or settle its swap while that payment is only %s: a node never showed it, so it may never be mined and the lockup may still be', async (phase) => {
    const { r, state, executor } = await withSpender(phase)
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.settled).toEqual([])
  })

  it('does not end the watch of a given-up lockup or settle its swap while that payment is only signed', async () => {
    const { r, state, executor } = await withSpender('signed')
    r.w.now = Math.max(state.broadcastAt ?? state.signedAt, state.seenAt ?? 0) + MEMPOOL_GIVE_UP_MS + 1
    const gone = await executor.advance(state, r.signal)
    expect(gone).toMatchObject({ phase: 'failed', ending: 'watched-lockup' })
    r.w.now += SPEND_READ_STEP_MS
    expect(await executor.watch?.(gone, r.signal)).toEqual(gone)
    expect(r.w.settled).toEqual([])
  })

  it('ends the lockup and settles its swap once a node showed that payment', async () => {
    const { r, state, executor } = await withSpender('confirming')
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', ending: 'superseded' })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it.each([
    ['lockup-refunded', true],
    ['watched-lockup', false],
    ['lockup-spent-elsewhere', false],
    ['superseded', false]
  ] as const)('counts that payment, whose leg ended as %s, as shown to a node only when a refund took its coins back (%s)', async (ending, counts) => {
    const { r, state, executor } = await withSpender('failed', { ending })
    expect(await executor.advance(state, r.signal)).toMatchObject(counts ? { phase: 'failed', ending: 'superseded' } : { phase: state.phase })
    expect(r.w.settled).toEqual(counts ? [r.w.record.id] : [])
  })
})

describe('a lockup the node dropped before the refund height', () => {
  /** A lockup sent and mined for a moment, then dropped by the node, whose resend the node refuses. */
  async function dropped (): Promise<{ r: Rig, state: Awaited<ReturnType<typeof sent>>['state'], executor: Awaited<ReturnType<typeof sent>>['executor'] }> {
    const r = rig()
    const { state, executor } = await sent(r)
    r.w.confirmations.delete(state.txid)
    r.w.sendError = new PortError('rejected')
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    return { r, state, executor }
  }

  it('is ended and its swap settled when a block holds another transaction that spends its coin', async () => {
    const { r, state, executor } = await dropped()
    spentBy(r, SUPERSEDED_CONFIRMATIONS)
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE })
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('stays as it is, its swap kept, while its coin is unspent', async () => {
    const { r, state, executor } = await dropped()
    expect(await executor.advance(state, r.signal)).toEqual(state)
    expect(r.w.settled).toEqual([])
  })
})

describe('a lockup whose send timed out and whose site stopped accepting the payment', () => {
  it('is ended and its swap settled when a block holds another transaction that spends its coin; otherwise it waits and settles nothing', async () => {
    const r = rig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    r.w.sendError = new PortError('unknown')
    const state = await executor.advance(started, r.signal)
    expect(state.phase).toBe('signed')
    r.w.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await executor.abandon?.(state, r.signal)).toBeUndefined()
    expect(r.w.settled).toEqual([])
    r.w.now += SPEND_READ_STEP_MS
    spentBy(r, SUPERSEDED_CONFIRMATIONS)
    expect(await executor.abandon?.(state, r.signal)).toMatchObject({ phase: 'failed', failure: SUPERSEDED_FAILURE })
    expect(r.w.settled).toEqual([r.w.record.id])
  })
})
