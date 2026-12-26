// A transaction the person let go of its address may still be mined at its nonce, so no payment signed afterwards takes that nonce: every executor picks its nonces through the
// ledger, whether the chain's count is below it, has reached it, or a step of the same leg is signed before the transaction is mined. The transaction ends as dropped only
// when the chain has passed its nonce with no receipt for it, not because a server does not know it.
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { readSignedTransaction } from '../../../../../test/support/signed-transactions.js'
import { directExecutor } from './rig.js'
import { createGraces, REFUSAL_GRACE_MS } from '../executor.js'
import type { LegState } from '../executor.js'
import { releaseHold, settleHold, unholdStep } from '../place-holds.js'
import { createPlaceLedger, GAP_AFTER_MS } from '../place-ledger.js'
import type { PlaceLedger } from '../place-ledger.js'
import { PortError } from '../ports.js'
import { channelRig, quoteFor } from './channel-rig.js'
import type { EthWorld } from './rig.js'
import { ask, ethWorld, ETH_ADDRESS, PAYEE, receiptOf, rig } from './rig.js'

const KEY = `1:${ETH_ADDRESS.toLowerCase()}`
const ETH = ethereumAsset('mainnet', 'ETH')
const DAI = ethereumAsset('mainnet', 'DAI')
const USDC = ethereumAsset('mainnet', 'USDC')
const LET_GO = `0x${'bb'.repeat(32)}`
const SATS = 50_000n

/** A transaction of the address at `nonce`, waiting behind the missing `missing`, let go: the floor is `missing` again and `nonce` stays spoken for. */
function letGoAt (nonces: PlaceLedger, nonce: number, missing: number): void {
  nonces.take(KEY, nonce)
  nonces.hold(KEY, nonce, nonces.now() + 86_400_000, { txid: LET_GO })
  nonces.letGo(LET_GO, missing)
}

const sentNonces = (world: EthWorld): number[] => world.sent.map((raw) => readSignedTransaction(raw)?.nonce ?? -1)

describe('a direct payment after a transaction was let go', () => {
  function direct () {
    const plain = rig()
    const nonces = createPlaceLedger(() => plain.clock.now)
    const executor = directExecutor({ now: () => plain.clock.now, monotonic: () => plain.clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: plain.eth.port, btc: plain.btc.port, sign: { ...plain.eth.sign, ...plain.btc.sign } }), nonces })
    return { plain, nonces, executor }
  }

  it('signs at the missing nonce while the chain\'s count is below it, and past the let-go nonce once the count has reached it', async () => {
    const { plain, nonces, executor } = direct()
    letGoAt(nonces, 6, 5)
    expect((await executor.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), plain.signal)).nonce).toBe(5)

    const later = direct()
    letGoAt(later.nonces, 6, 5)
    later.plain.eth.world.count = 6
    expect((await later.executor.start(await later.plain.confirm(ask(ETH, 10n ** 17n), PAYEE), later.plain.signal)).nonce).toBe(7)
  })

  /** A payment at nonce 6 behind the missing 5, sent, stuck there, and let go. */
  async function letGoLeg () {
    const made = direct()
    made.nonces.take(KEY, 5)
    const state = await made.executor.start(await made.plain.confirm(ask(ETH, 10n ** 17n), PAYEE), made.plain.signal)
    expect(state.nonce).toBe(6)
    const sent = await made.executor.advance(state, made.plain.signal)
    made.plain.clock.now += GAP_AFTER_MS
    await made.executor.advance(sent, made.plain.signal)
    made.nonces.letGo(state.txid)
    expect(made.nonces.holdOn(state.txid)).toEqual({ letGo: 5 })
    // The network refuses its bytes and no server lists them, long after the last send.
    made.plain.eth.world.sendError = new PortError('rejected')
    made.plain.clock.now += 3_600_000 + REFUSAL_GRACE_MS
    return { ...made, state, sent }
  }

  it('is followed while the chain\'s count is below its nonce, however long no server knows it', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    plain.clock.now += 3_600_000
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(nonces.holdOn(state.txid)).toEqual({ letGo: 5 })
  })

  it('ends as dropped once the chain\'s count is past its nonce and no receipt shows it', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 7
    plain.eth.port.answersNoReceipt = true
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
    expect(nonces.holdOn(state.txid)).toBeUndefined()
  })

  it('waits when the count is past its nonce and no receipt can be read, since no node proves that it is gone', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 7
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(nonces.holdOn(state.txid)).toMatchObject({ letGo: 5 })
  })

  it('is paid and not dropped when a block has it and the count is past its nonce', async () => {
    const { plain, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 7
    plain.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: true })
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'done' })
  })

  it('is not dropped at a step that could read nothing of it, which sends its bytes again, and is paid at the next one that can', async () => {
    const { plain, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 7
    plain.eth.world.receipts.set(state.txid, { receipt: receiptOf(state.txid, 1), verified: true })
    const { receipt, isKnown } = plain.eth.port
    const tried = plain.eth.world.attempts.length
    plain.eth.port.receipt = async () => { throw new PortError('unavailable') }
    plain.eth.port.isKnown = async () => { throw new PortError('unavailable') }
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(plain.eth.world.attempts.slice(tried).map((raw) => bytesToHex(raw))).toEqual([sent.signedHex])
    Object.assign(plain.eth.port, { receipt, isKnown })
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'done' })
  })

  it('is not dropped at a step that could not read the receipt and finds the transaction, and nothing is sent', async () => {
    const { plain, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 7
    plain.eth.world.known.add(state.txid)
    plain.eth.port.receipt = async () => { throw new PortError('unavailable') }
    const tried = plain.eth.world.attempts.length
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(plain.eth.world.attempts).toHaveLength(tried)
  })

  it('ends as dropped once the chain\'s count has reached its nonce, the network refuses its bytes again and no server or receipt shows it, and the next payment takes its place', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 6
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'failed', failure: 'the network dropped the payment' })
    expect(nonces.holdOn(state.txid)).toBeUndefined()
    expect(nonces.heldAt(KEY, 6)).toBe(false)
    expect((await executor.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), plain.signal)).nonce).toBe(6)
  })

  it('is still followed when the count has reached its nonce and the network lists it or takes its bytes again', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    plain.eth.world.count = 6
    plain.eth.world.known.add(state.txid)
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    plain.eth.world.known.delete(state.txid)
    plain.eth.world.sendError = null
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(nonces.holdOn(state.txid)).toMatchObject({ letGo: 5 })
  })

  it('is told as first in line once the count has reached its nonce, and not while another transaction is tracked at the number the count stands at', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    plain.eth.world.known.add(state.txid)
    nonces.hold(KEY, 5, nonces.now() + 86_400_000, { txid: LET_GO })
    plain.eth.world.count = 5
    await executor.advance(sent, plain.signal)
    expect(nonces.holdOn(state.txid)).toEqual({ letGo: 5, taken: true })
    plain.eth.world.count = 6
    await executor.advance(sent, plain.signal)
    expect(nonces.holdOn(state.txid)).toEqual({ letGo: 5, taken: true, first: true })
  })

  it('lets a payment signed behind it get its gap note, and so its Dismiss, once it has ended as dropped', async () => {
    const { plain, nonces, executor, sent, state } = await letGoLeg()
    // Another payment took the missing 5 and was mined; the person pays again and the new payment is signed behind the transaction let go.
    plain.eth.world.count = 6
    plain.eth.world.sendError = null
    const later = await executor.start(await plain.confirm(ask(ETH, 10n ** 17n), PAYEE), plain.signal)
    expect(later.nonce).toBe(7)
    const laterSent = await executor.advance(later, plain.signal)
    plain.eth.world.known.add(later.txid)
    plain.eth.world.sendError = new PortError('rejected')
    await executor.advance(laterSent, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    expect(nonces.holdOn(later.txid)).toEqual({})
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'failed' })
    await executor.advance(laterSent, plain.signal)
    plain.clock.now += GAP_AFTER_MS
    await executor.advance(laterSent, plain.signal)
    expect(nonces.holdOn(later.txid)).toEqual({ missing: 6 })
  })

  it('is not dropped when a block has it between the reads of the network and of the count: the node listed it only after the first read', async () => {
    const { plain, executor, sent } = await letGoLeg()
    plain.eth.world.count = 7
    plain.eth.port.answersNoReceipt = true
    const listed = plain.eth.port.isKnown
    let reads = 0
    plain.eth.port.isKnown = async (...asked) => { reads += 1; return reads > 2 ? true : await listed(...asked) }
    expect(await executor.advance(sent, plain.signal)).toMatchObject({ phase: 'broadcast' })
    expect(reads).toBe(3)
  })
})

describe('the hold of a transaction let go is ended only by that transaction', () => {
  const leg = (txid: string): LegState => ({ executor: 'direct-transfer', phase: 'done', network: 'ethereum', payer: 'https://shop.eth', chainId: 1, from: ETH_ADDRESS, nonce: 6, signedHex: '02', txid, expected: { kind: 'ether', to: PAYEE, amount: '1' }, signedAt: 0 })
  const graces = createGraces(() => 0, () => 0)

  it('is kept by the end of another leg at its nonce, whatever way that leg ends', () => {
    const nonces = createPlaceLedger(() => 0)
    letGoAt(nonces, 6, 5)
    const other = `0x${'cc'.repeat(32)}`
    settleHold(nonces, leg(other), 0)
    releaseHold(nonces, leg(other), graces)
    unholdStep(nonces, { chainId: 1, from: ETH_ADDRESS, nonce: 6, txid: other })
    expect(nonces.holdOn(LET_GO)).toEqual({ letGo: 5 })
    settleHold(nonces, leg(LET_GO), 0)
    expect(nonces.holdOn(LET_GO)).toBeUndefined()
  })

  it('is ended by its own step, its own release and its own unhold', () => {
    const nonces = createPlaceLedger(() => 0)
    letGoAt(nonces, 6, 5)
    releaseHold(nonces, leg(LET_GO), graces)
    expect(nonces.holdOn(LET_GO)).toBeUndefined()
    letGoAt(nonces, 6, 5)
    unholdStep(nonces, { chainId: 1, from: ETH_ADDRESS, nonce: 6, txid: LET_GO })
    expect(nonces.holdOn(LET_GO)).toBeUndefined()
  })
})

describe('the steps of a leg signed after a transaction was let go', () => {
  /** Where the chain's count stands when the leg is signed: below the let-go nonce with each block counted, lagging behind the blocks, or already at the let-go nonce. */
  type Count = 'counted' | 'lagging' | 'reached'
  const place = (eth: ReturnType<typeof ethWorld>, count: Count): void => {
    if (count === 'lagging') eth.port.transactionCount = async () => 5
    if (count === 'reached') eth.world.count = 6
  }

  const channelOf = async (count: Count) => {
    const r = channelRig()
    r.world.from = 'DAI'
    r.world.quote = () => [quoteFor('DAI', { expiresAt: r.world.now + 120_000 })]
    place(r.eth, count)
    const nonces = createPlaceLedger(() => r.world.now)
    letGoAt(nonces, 6, 5)
    const state = await r.executor({ nonces }).start(await r.confirm(), r.signal)
    return [...sentNonces(r.eth.world), state.nonce ?? -1]
  }

  const legs = [['a leg of an installed facilitator', channelOf]] as const
  const counts = [
    ['counted', 'when a block has the step before it and the count has reached the let-go nonce'],
    ['lagging', 'when its second step is signed before the node counts the first'],
    ['reached', 'when the count had reached the let-go nonce before the first signature']
  ] as const

  describe.each(legs)('%s', (_name, make) => {
    it.each(counts)('signs none of its steps at the let-go nonce, %s: %s', async (count) => {
      const signed = await make(count)
      expect(signed).not.toContain(6)
      expect(new Set(signed).size).toBe(signed.length)
    })
  })
})
