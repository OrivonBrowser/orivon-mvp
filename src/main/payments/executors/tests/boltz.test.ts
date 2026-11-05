import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { sha256 } from '@noble/hashes/sha2.js'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { REFUND_SEQUENCE } from '../../../../wallet/btc/swap-refund.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { readPsbt } from '../../../../wallet/btc/psbt-inspect.js'
import { decodeAddress } from '../../../../wallet/btc/btc-address.js'
import { validInvoice } from '../../../../payments/lightning/tests/invoice-builder.js'
import type { BoltzPorts } from '../boltz-ports.js'
import { createBoltzExecutor, PAID_WORDS, STATUS_BACKOFF_MS } from '../boltz.js'
import type { LegState } from '../executor.js'
import { LegError, RefundAccountError } from '../executor.js'
import { PortError } from '../ports.js'
import { BACKGROUND, claimOf, FRESH_ADDRESS, FRESH_OK, FRESH_PATH, INVOICE, NOW, OWN_ADDRESS, PAYER, PREIMAGE, rig, STRANGER_ADDRESS, TIMEOUT } from './boltz-rig.js'
import type { Rig } from './boltz-rig.js'

const refusal = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

/** The swap script's output of the signed lockup. */
function lockupVout (r: Rig, state: LegState): number {
  const made = readSignedBitcoinTransaction(hexToBytes(state.signedHex))
  return made?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? -1
}

/** A leg started and sent: the lockup is signed, broadcast and in the node's mempool, held as the runner would hold it. */
async function sent (r: Rig): Promise<{ state: LegState, executor: ReturnType<Rig['executor']> }> {
  const executor = r.executor()
  const started = await executor.start(await r.confirm(), r.signal)
  const state = await executor.advance(started, r.signal)
  expect(state.phase).toBe('confirming')
  return { state, executor }
}

/** The lockup mined: the node lists it as unspent and knows its bytes. */
function mine (r: Rig, state: LegState, depth = 1): void {
  r.w.confirmations.set(state.txid, depth)
  r.w.history = [state.txid]
  r.w.utxos = [{ txid: state.txid, index: lockupVout(r, state), sats: r.w.record.expectedAmount }]
  r.w.raws.set(state.txid, hexToBytes(state.signedHex))
}

/** Boltz claims through the claim leaf, which puts the preimage on chain. */
function claim (r: Rig, state: LegState, preimage = PREIMAGE): string {
  const raw = claimOf(r.w, state.txid, lockupVout(r, state), preimage)
  const id = readSpendingTransaction(raw)?.txid ?? ''
  r.w.history = [state.txid, id]
  r.w.raws.set(id, raw)
  r.w.utxos = []
  return id
}

const HOUR = 3_600_000
const unreadable = async (): Promise<never> => { throw new PortError('unavailable') }

/** An executor over the rig's world whose chain answers `over` instead: reads that fail, as a crowded swap address makes them. */
function withChain (r: Rig, over: Partial<BoltzPorts['chain']>): ReturnType<Rig['executor']> {
  const base = r.deps.portsFor(PAYER.origin)
  return createBoltzExecutor({ ...r.deps, portsFor: () => ({ ...base, chain: { ...base.chain, ...over } }) })
}

describe('the lockup of a swap', () => {
  it('locks exactly the amount the record names to the address the record names, signs once, and sends nothing yet', async () => {
    const r = rig()
    const state = await r.executor().start(await r.confirm(), r.signal)
    expect(state).toMatchObject({ executor: 'boltz-swap', phase: 'signed', network: 'bitcoin', payer: PAYER.origin, from: OWN_ADDRESS, refundAfterBlock: TIMEOUT, expected: { kind: 'bitcoin', to: r.w.record.address, amount: String(r.w.record.expectedAmount) } })
    const made = readSignedBitcoinTransaction(hexToBytes(state.signedHex))
    expect(made?.outputs.filter((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`).map((output) => output.amount)).toEqual([BigInt(r.w.record.expectedAmount)])
    expect(r.w.lockupSigns).toBe(1)
    expect(r.w.sent).toHaveLength(0)
  })

  it.each<[string, (r: Rig) => void]>([
    ['a swap that is not kept', (r) => { r.w.kept = undefined }],
    ['a kept swap whose address is not its tree\'s', (r) => { r.w.kept = { ...r.w.record, internalKey: 'ab'.repeat(32) } }],
    ['a kept swap of the other network', (r) => { r.w.kept = { ...r.w.record, network: 'regtest' } }],
    ['a kept swap made for another invoice', (r) => { r.w.kept = { ...r.w.record, paymentHash: 'ab'.repeat(32) } }],
    ['too few blocks before the refund height', (r) => { r.w.tip = TIMEOUT - 35 }],
    ['a refund height beyond what is accepted', (r) => { r.w.tip = TIMEOUT - 1153 }],
    ['a wallet whose refund key is not the swap\'s', (r) => { r.w.walletKeyAt = () => new Uint8Array([2, ...new Uint8Array(32).fill(1)]) }],
    ['coins already sent to the swap', (r) => { r.w.history = ['ab'.repeat(32)] }]
  ])('refuses %s before anything is signed', async (_name, change) => {
    const r = rig()
    change(r)
    expect((await refusal(r.executor().start(await r.confirm(), r.signal))).kind).toMatch(/refused|unavailable/)
    expect(r.w.lockupSigns).toBe(0)
    expect(r.w.sent).toHaveLength(0)
  })

  it('refuses an invoice with a bad checksum, one for another payment hash, and one that lapses before the lockup would confirm', async () => {
    const r = rig()
    const leg = await r.confirm()
    expect((await refusal(r.executor().start({ ...leg, destination: `${INVOICE.slice(0, -6)}qqqqqq` }, r.signal))).kind).toBe('refused')
    const stranger = validInvoice({ hash: new Uint8Array(32).fill(1), amountSats: 100_000, expirySeconds: 86_400, timestamp: NOW / 1000 })
    expect((await refusal(r.executor().start({ ...leg, destination: stranger }, r.signal))).kind).toBe('refused')
    const lapsing = createBoltzExecutor({ ...r.deps, now: () => NOW + 86_400_000 - 1_000 })
    expect((await refusal(lapsing.start(leg, r.signal))).kind).toBe('refused')
    expect(r.w.lockupSigns).toBe(0)
  })

  it('refuses amounts that are not the record\'s', async () => {
    const r = rig()
    const leg = await r.confirm()
    expect((await refusal(r.executor().start({ ...leg, prepared: { ...leg.prepared, input: leg.prepared.input + 1n } }, r.signal))).kind).toBe('refused')
    expect((await refusal(r.executor().start({ ...leg, prepared: { ...leg.prepared, target: STRANGER_ADDRESS } }, r.signal))).kind).toBe('refused')
    expect(r.w.lockupSigns).toBe(0)
  })

  it('sends the same bytes after a restart and never signs the lockup a second time', async () => {
    const r = rig()
    const started = await r.executor().start(await r.confirm(), r.signal)
    const stored = JSON.parse(JSON.stringify(started)) as LegState
    const after = await r.executor().advance(stored, r.signal)
    expect(r.w.lockupSigns).toBe(1)
    expect(r.w.sent.map((raw) => bytesToHex(raw))).toEqual([stored.signedHex])
    expect(after).toMatchObject({ phase: 'confirming', txid: stored.txid })
  })
})

describe('a lockup held until it is sent', () => {
  it.each<[string, (r: Rig) => (() => number) | undefined]>([
    ['the invoice has lapsed', () => () => NOW + 86_400_000],
    ['too few blocks remain before the refund height', (r) => { r.w.tip = TIMEOUT - 10; return undefined }]
  ])('is not sent once %s, and fails the leg', async (_name, change) => {
    const r = rig()
    const started = await r.executor().start(await r.confirm(), r.signal)
    const later = change(r)
    const executor = later === undefined ? r.executor() : createBoltzExecutor({ ...r.deps, now: later })
    expect((await executor.advance(started, r.signal)).phase).toBe('failed')
    expect(r.w.sent).toHaveLength(0)
  })

  it('is not sent when the tip cannot be read, and is sent when the node already holds it', async () => {
    const r = rig()
    const started = await r.executor().start(await r.confirm(), r.signal)
    r.w.tip = undefined
    expect((await r.executor().advance(started, r.signal)).phase).toBe('signed')
    expect(r.w.sent).toHaveLength(0)
    r.w.confirmations.set(started.txid, 0)
    r.w.tip = TIMEOUT - 10
    expect((await createBoltzExecutor({ ...r.deps, now: () => NOW + 86_400_000 }).advance(started, r.signal)).phase).not.toBe('failed')
  })
})

describe('a lockup that may be locked is never ended by a missed read of the chain', () => {
  it('stays when the node answers nothing for a mined lockup after the mempool give-up time, and goes on to its refund at the height', async () => {
    const r = rig()
    const { state } = await sent(r)
    mine(r, state)
    r.w.confirmations.delete(state.txid)
    const later = createBoltzExecutor({ ...r.deps, now: () => NOW + 73 * HOUR })
    expect((await later.advance(state, r.signal)).phase).toBe('confirming')
    r.w.tip = TIMEOUT
    expect((await later.advance(state, r.signal)).phase).toBe('refund-pending')
  })

  it('goes on to its refund when the node answers nothing at the height for a lockup the swap address lists', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
  })

  it('fails a sent lockup that neither the node nor the swap address holds at the height, and sends no more bytes', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    expect((await executor.advance(state, r.signal)).phase).toBe('failed')
    expect(r.w.sent).toHaveLength(1)
  })

  it('goes on to its refund when the node answers nothing at the height and the swap address cannot be listed but the node holds the lockup bytes', async () => {
    const r = rig()
    const { state } = await sent(r)
    mine(r, state)
    r.w.confirmations.delete(state.txid)
    r.w.tip = TIMEOUT
    expect((await withChain(r, { history: unreadable }).advance(state, r.signal)).phase).toBe('refund-pending')
  })

  it('waits when the node answers nothing at the height, the swap address cannot be listed and the lockup bytes are unknown', async () => {
    const r = rig()
    const { state } = await sent(r)
    mine(r, state)
    r.w.confirmations.delete(state.txid)
    r.w.raws.delete(state.txid)
    r.w.tip = TIMEOUT
    expect((await withChain(r, { history: unreadable }).advance(state, r.signal)).phase).toBe('confirming')
  })

  it.each<[string, (r: Rig) => (() => number) | undefined]>([
    ['the invoice has lapsed', () => () => NOW + 86_400_000],
    ['too few blocks remain before the refund height', (r) => { r.w.tip = TIMEOUT - 10; return undefined }]
  ])('does not send a lockup the node forgot again once %s, and leaves it to the refund height', async (_name, change) => {
    const r = rig()
    const { state } = await sent(r)
    r.w.confirmations.delete(state.txid)
    const later = change(r)
    const executor = later === undefined ? r.executor() : createBoltzExecutor({ ...r.deps, now: later })
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    expect(r.w.sent).toHaveLength(1)
  })

  it('sends a lockup the node forgot again while the swap can still be paid', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    r.w.confirmations.delete(state.txid)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    expect(r.w.sent.map((raw) => bytesToHex(raw))).toEqual([state.signedHex, state.signedHex])
  })
})

describe('watching the swap', () => {
  it('waits while the lockup is unmined and while Boltz has not paid, reading the chain for no claim', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    mine(r, state)
    r.w.historyCalls = 0
    r.w.word = 'transaction.confirmed'
    const waiting = await executor.advance(state, r.signal)
    expect(waiting.phase).toBe('confirming')
    expect(r.w.historyCalls).toBe(0)
    expect(waiting.preimage).toBeUndefined()
    // The lockup being mined delivered nothing to the invoice yet.
    expect(waiting.delivered).toBeUndefined()
  })

  it('ends only when Boltz says the invoice is paid and the claim on chain shows a preimage whose sha256 is the payment hash', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.word = 'invoice.paid'
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    claim(r, state)
    const done = await executor.advance(state, r.signal)
    expect(done).toMatchObject({ phase: 'done', delivered: String(r.w.record.invoiceSats) })
    expect(done.preimage).toBe(bytesToHex(PREIMAGE))
    expect(bytesToHex(sha256(hexToBytes(done.preimage ?? '')))).toBe(r.w.record.paymentHash)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('does not end on the word of Boltz alone, and does not end on a claim with another preimage, which stays refundable', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.word = 'invoice.paid'
    claim(r, state, new Uint8Array(32).fill(0x66))
    const wrong = await executor.advance(state, r.signal)
    expect(wrong.phase).toBe('confirming')
    expect(wrong.preimage).toBeUndefined()
    r.w.tip = TIMEOUT
    expect((await executor.advance(state, r.signal)).phase).toBe('refund-pending')
  })

  it('reads the chain when Boltz cannot answer, backs off asking it, and never fails the leg for it', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.down = true
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    expect(r.w.statusCalls).toBe(1)
    const claimId = claim(r, state)
    expect(claimId).not.toBe('')
    const done = await executor.advance(state, r.signal)
    expect(r.w.statusCalls).toBe(1)
    expect(done.phase).toBe('done')
  })

  it('asks Boltz again once the backoff has passed', async () => {
    const r = rig()
    let clock = NOW
    const executor = createBoltzExecutor({ ...r.deps, now: () => clock })
    const started = await executor.start(await r.confirm(), r.signal)
    const state = await executor.advance(started, r.signal)
    mine(r, state)
    r.w.down = true
    await executor.advance(state, r.signal)
    await executor.advance(state, r.signal)
    expect(r.w.statusCalls).toBe(1)
    clock += STATUS_BACKOFF_MS + 1
    await executor.advance(state, r.signal)
    expect(r.w.statusCalls).toBe(2)
  })

  it('counts the three words that say the invoice is paid, and no other', () => {
    expect([...PAID_WORDS].sort()).toEqual(['invoice.paid', 'transaction.claim.pending', 'transaction.claimed'])
  })
})

describe('the refund height', () => {
  it('turns a lockup nobody claimed into a refund due, by the tip of the person\'s own node, whatever Boltz says', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.word = 'invoice.paid'
    r.w.tip = TIMEOUT - 1
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
    r.w.down = true
    r.w.tip = TIMEOUT
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'refund-pending', refundAfterBlock: TIMEOUT })
  })

  it('still ends the leg when the claim is on chain at the refund height', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    claim(r, state)
    r.w.tip = TIMEOUT + 5
    expect((await executor.advance(state, r.signal)).phase).toBe('done')
  })

  it('goes on to its refund when the chain read failed at the height, and the refund ends it paid when Boltz had claimed', async () => {
    const r = rig()
    const { state } = await sent(r)
    mine(r, state)
    claim(r, state)
    r.w.tip = TIMEOUT
    const pending = await withChain(r, { history: unreadable }).advance(state, r.signal)
    expect(pending.phase).toBe('refund-pending')
    const ended = await r.executor().refund?.(pending, PAYER, r.signal)
    expect(ended).toMatchObject({ phase: 'done', preimage: bytesToHex(PREIMAGE) })
    expect(r.w.refundSigns).toBe(0)
  })

  it('goes on to its refund at the height when the swap address cannot be listed, a swap address crowded with transactions included', async () => {
    const r = rig()
    const { state } = await sent(r)
    mine(r, state)
    r.w.tip = TIMEOUT
    expect((await withChain(r, { history: unreadable }).advance(state, r.signal)).phase).toBe('refund-pending')
  })

  it('finds the claim among payments to the public swap address', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    const dust = Array.from({ length: 12 }, (_, at) => at.toString(16).padStart(64, 'd'))
    const id = claim(r, state)
    r.w.history = [state.txid, ...dust, id]
    r.w.deposits = dust
    r.w.word = 'invoice.paid'
    expect((await executor.advance(state, r.signal)).phase).toBe('done')
  })

  it('fails a lockup the node never held and sends no more bytes after the height', async () => {
    const r = rig()
    const executor = r.executor()
    const started = await executor.start(await r.confirm(), r.signal)
    r.w.tip = TIMEOUT
    expect((await executor.advance(started, r.signal)).phase).toBe('failed')
    expect(r.w.sent).toHaveLength(0)
  })

  it('does not move on a tip it cannot read', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.tip = undefined
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })
})

describe('the refund', () => {
  async function due (r: Rig): Promise<{ state: LegState, executor: ReturnType<Rig['executor']> }> {
    const { state, executor } = await sent(r)
    mine(r, state)
    r.w.tip = TIMEOUT
    const pending = await executor.advance(state, r.signal)
    expect(pending.phase).toBe('refund-pending')
    return { state: pending, executor }
  }

  it('spends exactly the lockup at the record\'s height with the sequence that lets it count, and pays the person\'s own address', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    const refunded = await executor.refund?.(state, PAYER, r.signal)
    expect(refunded?.phase).toBe('refunded')
    const psbt = readPsbt(r.w.refundPsbts[0] ?? new Uint8Array())
    expect(psbt?.lockTime).toBe(TIMEOUT)
    const sentRefund = readSpendingTransaction(r.w.sent[r.w.sent.length - 1] ?? new Uint8Array())
    expect(sentRefund).toMatchObject({ lockTime: TIMEOUT })
    expect(sentRefund?.inputs).toHaveLength(1)
    expect(sentRefund?.inputs[0]).toMatchObject({ txid: state.txid, index: lockupVout(r, state), sequence: REFUND_SEQUENCE })
    expect(sentRefund?.outputs).toHaveLength(1)
    expect(sentRefund?.outputs[0]?.script).toEqual(decodeAddress(OWN_ADDRESS)?.script)
    expect(sentRefund?.outputs[0]?.amount).toBeLessThan(BigInt(r.w.record.expectedAmount))
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.settled).toEqual([r.w.record.id])
    expect(r.w.confirmations.has(sentRefund?.txid ?? '')).toBe(true)
  })

  it('pays the address that funded the lockup, and names no path, when the wallet has no fresh address to give', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    await executor.refund?.(state, PAYER, r.signal)
    expect(r.w.refundPayeePaths).toEqual([undefined])
    expect(r.w.updates).toEqual([])
  })

  describe('the address of the person\'s own that a refund pays', () => {
    const paidTo = (r: Rig): Uint8Array | undefined => readSpendingTransaction(r.w.sent[r.w.sent.length - 1] ?? new Uint8Array())?.outputs[0]?.script

    it('is taken when the refund falls due, kept with the swap before the signature is asked, paid, and named to the wallet by its path', async () => {
      const r = rig({ fresh: FRESH_OK })
      const { state, executor } = await due(r)
      expect(r.w.freshAsks).toBe(0)
      r.w.address = STRANGER_ADDRESS
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(r.w.freshAsks).toBe(1)
      expect(r.w.updates).toEqual([{ id: r.w.record.id, refundAddress: FRESH_ADDRESS, refundAddressPath: FRESH_PATH }])
      expect(r.w.events).toEqual(['address kept', 'signature asked'])
      expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
      expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
    })

    it('is not taken for a swap that is claimed, nor while the refund is only due', async () => {
      const r = rig({ fresh: FRESH_OK })
      const { state, executor } = await sent(r)
      mine(r, state)
      r.w.word = 'transaction.claimed'
      claim(r, state)
      expect((await executor.advance(state, r.signal)).phase).toBe('done')
      expect(r.w.freshAsks).toBe(0)
      expect(r.w.updates).toEqual([])
      const waiting = rig({ fresh: FRESH_OK })
      await due(waiting)
      expect(waiting.w.freshAsks).toBe(0)
    })

    it('is the same after a restart, however the first signature ended: the wallet is asked once, and the kept address is used', async () => {
      const r = rig({ fresh: FRESH_OK })
      const { state, executor } = await due(r)
      r.w.refundAnswer = 'cancel'
      await refusal(Promise.resolve(executor.refund?.(state, PAYER, r.signal)))
      expect(r.w.updates).toHaveLength(1)
      r.w.refundAnswer = 'sign'
      r.w.fresh = { ok: true, address: STRANGER_ADDRESS, path: "m/84'/0'/0'/0/9" }
      expect((await r.executor().refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(r.w.freshAsks).toBe(1)
      expect(r.w.refundPayeePaths).toEqual([FRESH_PATH, FRESH_PATH])
      expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
    })

    it('is the address already kept with the record, and the wallet is not asked', async () => {
      const r = rig({ fresh: FRESH_OK, recorded: true })
      const { state, executor } = await due(r)
      r.w.address = STRANGER_ADDRESS
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(r.w.freshAsks).toBe(0)
      expect(r.w.updates).toEqual([])
      expect(paidTo(r)).toEqual(decodeAddress(FRESH_ADDRESS)?.script)
      expect(r.w.refundPayeePaths).toEqual([FRESH_PATH])
    })

    it.each([
      ['the wallet has handed out as many as the balance reads', { ok: false as const, reason: 'the wallet already keeps 100 addresses of its own' }],
      ['the wallet could not save the address it was giving', { ok: false as const, reason: 'the wallet could not save the address it was giving' }],
      ['the wallet gives an address that is not a Bitcoin address', { ok: true as const, address: 'hello', path: FRESH_PATH }],
      ['the wallet gives a path of another coin', { ok: true as const, address: FRESH_ADDRESS, path: "m/84'/1'/0'/0/7" }]
    ])('falls back to the address that funded the lockup, and says so in the log, when %s: a refund is never lost for want of an address', async (_name, answer) => {
      const r = rig({ fresh: answer })
      const { state, executor } = await due(r)
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(paidTo(r)).toEqual(decodeAddress(OWN_ADDRESS)?.script)
      expect(r.w.refundPayeePaths).toEqual([undefined])
      expect(r.w.updates).toEqual([])
      expect(r.w.logs).toHaveLength(1)
      expect(r.w.logs[0]).toContain(r.w.record.id)
      expect(r.w.logs[0]).toContain('address that funded')
    })

    it('falls back to the address that funded the lockup, and says so in the log, when the store cannot keep the address: nothing is signed to an address that a restart would not know', async () => {
      const r = rig({ fresh: FRESH_OK })
      const { state, executor } = await due(r)
      r.w.updateFails = true
      expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
      expect(paidTo(r)).toEqual(decodeAddress(OWN_ADDRESS)?.script)
      expect(r.w.refundPayeePaths).toEqual([undefined])
      expect(r.w.logs).toHaveLength(1)
      expect(r.w.logs[0]).toContain('could not be kept')
    })

    it('is not asked for again when signed bytes are held for the address that funded the lockup: they are sent again to it', async () => {
      const r = rig({ fresh: { ok: false, reason: 'the wallet already keeps 100 addresses of its own' } })
      r.w.refundConfirmations = 0
      const { state, executor } = await due(r)
      const held = await executor.refund?.(state, PAYER, r.signal)
      expect(held?.refundHex).toBeDefined()
      r.w.fresh = FRESH_OK
      expect((await r.executor().refund?.(held as LegState, PAYER, r.signal))?.phase).toBe('refund-pending')
      expect(r.w.freshAsks).toBe(1)
      expect(r.w.refundSigns).toBe(1)
      expect(r.w.updates).toEqual([])
    })
  })

  it('asks over the wallet\'s page, as a payment in progress, when no tab is open', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    await executor.refund?.(state, BACKGROUND, r.signal)
    expect(r.w.refundPayers).toEqual([BACKGROUND])
  })

  it('stays due when the person says no or the sheet closes, builds the same refund again, and asks again', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundAnswer = 'decline'
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('declined')
    r.w.refundAnswer = 'cancel'
    expect((await refusal(executor.refund?.(state, BACKGROUND, r.signal) ?? Promise.resolve())).kind).toBe('cancelled')
    expect(r.w.sent).toHaveLength(1)
    r.w.refundAnswer = 'sign'
    const again = r.executor()
    expect((await again.refund?.(JSON.parse(JSON.stringify(state)) as LegState, BACKGROUND, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(3)
    expect(new Set(r.w.refundPsbts.map((psbt) => bytesToHex(psbt))).size).toBe(1)
  })

  it('is built from the kept swap after a restart, whatever Boltz says by then', async () => {
    const r = rig()
    const { state } = await due(r)
    r.w.down = true
    const stored = JSON.parse(JSON.stringify(state)) as LegState
    expect((await r.executor().refund?.(stored, BACKGROUND, r.signal))?.phase).toBe('refunded')
  })

  it('is not asked before the height', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.tip = TIMEOUT - 1
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('unavailable')
    expect(r.w.refundSigns).toBe(0)
  })

  it('is not signed when the lockup is gone from the node\'s list, and ends paid when Boltz claimed it', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.utxos = []
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('unavailable')
    claim(r, state)
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('done')
    expect(r.w.refundSigns).toBe(0)
  })

  it('is not signed when the lockup holds another value than the record says', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.utxos = [{ txid: state.txid, index: lockupVout(r, state), sats: r.w.record.expectedAmount - 1 }]
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('unavailable')
    expect(r.w.refundSigns).toBe(0)
  })

  it('is refused when the wallet returns a refund that pays someone else', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundAnswer = 'elsewhere'
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('refused')
    expect(r.w.sent).toHaveLength(1)
    expect(STRANGER_ADDRESS).not.toBe(OWN_ADDRESS)
  })

  it('sends the same signed bytes again, and asks no second signature, when the first send did not reach the network', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.sendError = new PortError('unavailable')
    const held = await executor.refund?.(state, PAYER, r.signal)
    expect(held).toMatchObject({ phase: 'refund-pending', refundHex: bytesToHex(r.w.signedRefund ?? new Uint8Array()) })
    expect(r.w.refundSigns).toBe(1)
    r.w.sendError = null
    expect((await executor.refund?.(held as LegState, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
  })

  it('is over without a signature when the lockup was already taken back by this wallet\'s own refund', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    await executor.refund?.(state, PAYER, r.signal)
    const signed = r.w.signedRefund ?? new Uint8Array()
    const id = readSpendingTransaction(signed)?.txid ?? ''
    r.w.history = [state.txid, id]
    r.w.raws.set(id, signed)
    r.w.utxos = []
    const restarted = r.executor()
    expect((await restarted.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
  })

  it('is signed once when the coins of the swap address cannot be listed, a swap address crowded with coins included', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    const crowded = withChain(r, { unspent: unreadable })
    expect((await crowded.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
    expect(executor.id).toBe('boltz-swap')
  })

  it('is signed once when neither the coins nor the history of the swap address can be read', async () => {
    const r = rig()
    const { state } = await due(r)
    const crowded = withChain(r, { unspent: unreadable, history: unreadable })
    expect((await crowded.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
  })

  it('is not signed when the coins cannot be listed and the chain shows what spent the lockup', async () => {
    const r = rig()
    const { state } = await due(r)
    claim(r, state)
    expect(await withChain(r, { unspent: unreadable }).refund?.(state, PAYER, r.signal)).toMatchObject({ phase: 'done', preimage: bytesToHex(PREIMAGE) })
    expect(r.w.refundSigns).toBe(0)
  })

  it('ends paid, with the preimage and no signature, when Boltz claims after the refund became due', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    claim(r, state)
    const ended = await executor.refund?.(state, PAYER, r.signal)
    expect(ended).toMatchObject({ phase: 'done', preimage: bytesToHex(PREIMAGE), delivered: String(r.w.record.invoiceSats) })
    expect(ended?.refundHex).toBeUndefined()
    expect(sha256(hexToBytes(ended?.preimage ?? ''))).toEqual(hexToBytes(r.w.record.paymentHash))
    expect(r.w.refundSigns).toBe(0)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('ends paid when Boltz claims after the refund was signed and sent, and drops the refund it held', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundConfirmations = 0
    const held = await executor.refund?.(state, PAYER, r.signal)
    expect(held?.refundHex).toBeDefined()
    r.w.confirmations.delete(readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? '')
    r.w.sendError = new PortError('unavailable')
    claim(r, state)
    const ended = await r.executor().refund?.(JSON.parse(JSON.stringify(held)) as LegState, PAYER, r.signal)
    expect(ended).toMatchObject({ phase: 'done', preimage: bytesToHex(PREIMAGE) })
    expect(ended?.refundHex).toBeUndefined()
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('is not signed when the main Bitcoin Account is not the one the swap was made with, and says which Account that is, and is signed when it is main again', async () => {
    const r = rig({ account: 'Savings' })
    const { state, executor } = await due(r)
    const swapsKey = r.w.walletKeyAt
    r.w.walletKeyAt = () => new Uint8Array([2, ...new Uint8Array(32).fill(1)])
    const refused = await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())
    expect(refused.kind).toBe('unavailable')
    expect(refused).toBeInstanceOf(RefundAccountError)
    expect((refused as RefundAccountError).account).toBe('Savings')
    expect(r.w.refundSigns).toBe(0)
    expect(r.w.sent).toHaveLength(1)
    r.w.walletKeyAt = swapsKey
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
  })

  it('names no Account for a swap kept without one, and is still not signed', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.walletKeyAt = () => new Uint8Array([2, ...new Uint8Array(32).fill(1)])
    const refused = await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())
    expect(refused).toBeInstanceOf(RefundAccountError)
    expect((refused as RefundAccountError).account).toBeUndefined()
    expect(r.w.refundSigns).toBe(0)
  })

  it('refuses a leg that is not waiting on a refund', async () => {
    const r = rig()
    const { state, executor } = await sent(r)
    expect((await refusal(executor.refund?.(state, PAYER, r.signal) ?? Promise.resolve())).kind).toBe('refused')
  })

  it('stays due, holding the signed bytes, until a block has the refund, and signs only once', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundConfirmations = 0
    const pending = await executor.refund?.(state, PAYER, r.signal)
    expect(pending?.phase).toBe('refund-pending')
    expect(pending?.refundHex).toBe(bytesToHex(r.w.signedRefund ?? new Uint8Array()))
    expect(r.w.settled).toEqual([])
    const stored = JSON.parse(JSON.stringify(pending)) as LegState
    r.w.sent.length = 0
    const restarted = r.executor()
    expect((await restarted.refund?.(stored, BACKGROUND, r.signal))?.phase).toBe('refund-pending')
    expect(r.w.sent.map((raw) => bytesToHex(raw))).toEqual([stored.refundHex])
    expect(r.w.refundSigns).toBe(1)
    r.w.confirmations.set(readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? '', 1)
    const done = await restarted.refund?.(stored, BACKGROUND, r.signal)
    expect(done?.phase).toBe('refunded')
    expect(done?.refundHex).toBeUndefined()
    expect(r.w.settled).toEqual([r.w.record.id])
    expect(r.w.refundSigns).toBe(1)
  })

  it('ends refunded when held refund bytes are unknown to the node and a refund under another id is mined', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundConfirmations = 0
    await executor.refund?.(state, PAYER, r.signal)
    const earlier = r.w.signedRefund ?? new Uint8Array()
    const earlierId = readSpendingTransaction(earlier)?.txid ?? ''
    r.w.rate = (r.w.rate ?? 1) + 5
    const later = await r.executor().refund?.(state, PAYER, r.signal) as LegState
    expect(readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid).not.toBe(earlierId)
    r.w.confirmations.delete(readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? '')
    r.w.sendError = new PortError('unavailable')
    r.w.history = [state.txid, earlierId]
    r.w.raws.set(earlierId, earlier)
    r.w.confirmations.set(earlierId, 1)
    expect((await r.executor().refund?.(later, PAYER, r.signal))?.phase).toBe('refunded')
  })

  it('does not send held bytes that are not its refund and signs a new one, and ends paid when a claim won the lockup', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.refundConfirmations = 0
    const pending = await executor.refund?.(state, PAYER, r.signal)
    const held = { ...(pending as LegState), refundHex: bytesToHex(claimOf(r.w, state.txid, lockupVout(r, state))) }
    const resigned = await r.executor().refund?.(held, PAYER, r.signal)
    expect(resigned?.refundHex).toBe(bytesToHex(r.w.signedRefund ?? new Uint8Array()))
    expect(r.w.refundSigns).toBe(2)
    expect(r.w.sent.map((raw) => bytesToHex(raw))).not.toContain(held.refundHex)
    const sentBefore = r.w.sent.length
    r.w.confirmations.delete(readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? '')
    r.w.sendError = new PortError('unavailable')
    claim(r, state)
    expect((await r.executor().refund?.(pending as LegState, PAYER, r.signal))?.phase).toBe('done')
    expect(r.w.sent).toHaveLength(sentBefore)
  })

  it('pays a refund at the highest rate it accepts for an estimate above the bound', async () => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.rate = 100_000
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    const made = readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())
    const fee = BigInt(r.w.record.expectedAmount) - (made?.outputs[0]?.amount ?? 0n)
    expect(fee).toBeGreaterThan(5_000n)
    expect(fee).toBeLessThanOrEqual(500n * 200n)
  })

  it.each([['no estimate', null]])('pays a refund at the fallback rate for %s', async (_name, rate) => {
    const r = rig()
    const { state, executor } = await due(r)
    r.w.rate = rate
    expect((await executor.refund?.(state, PAYER, r.signal))?.phase).toBe('refunded')
    const made = readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())
    const fee = BigInt(r.w.record.expectedAmount) - (made?.outputs[0]?.amount ?? 0n)
    expect(fee).toBeGreaterThan(0n)
    expect(fee).toBeLessThan(5_000n)
  })
})
