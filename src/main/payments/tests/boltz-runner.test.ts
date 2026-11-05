import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { BOLTZ_FACILITATOR_ID } from '../../../payments/facilitators/boltz.js'
import { NO_RULES } from '../../../payments/rules.js'
import { readSignedBitcoinTransaction } from '../../../wallet/btc/btc-signed.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { BOLTZ_EXECUTOR_ID } from '../executors/boltz.js'
import { BACKGROUND, claimOf, INVOICE, NOW, PAYER, PREIMAGE, rig, TIMEOUT } from '../executors/tests/boltz-rig.js'
import type { Rig } from '../executors/tests/boltz-rig.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'

/** A runner over the Boltz executor and the rig's world. `tick` runs at every wait between polls, as the world moves on. */
function runnerOver (r: Rig, dir: string, options: { live: boolean, tick: (n: number) => void }): PaymentRunner {
  const executor = r.executor()
  let ticks = 0
  return createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => facilitatorId === BOLTZ_FACILITATOR_ID ? executor : undefined,
    knownExecutors: new Set([BOLTZ_EXECUTOR_ID]),
    facilitatorFor: () => undefined,
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => options.live,
    now: () => NOW,
    delay: async () => { ticks += 1; options.tick(ticks); await Promise.resolve() },
    log: () => {}
  })
}

async function planOf (r: Rig) {
  const leg = await r.confirm()
  return confirmedPayment({
    payer: PAYER,
    legs: [leg.leg],
    details: [{ destination: INVOICE }],
    first: leg.prepared,
    unit: { symbol: 'BTC', decimals: 8 },
    amount: '0.001',
    waived: []
  })
}

const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-run-'))
const stored = (dir: string): { legs: { state: string, held?: { phase: string, txid: string, signedHex: string, preimage?: string } }[] } => JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments[0]

/** The lockup mined and listed, as the node shows it once a block has it. */
function mine (r: Rig): void {
  const [raw] = r.w.sent
  const made = readSignedBitcoinTransaction(raw ?? new Uint8Array())
  if (raw === undefined || made === null) return
  const vout = made.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`)
  r.w.confirmations.set(made.txid, 1)
  r.w.history = [made.txid]
  r.w.utxos = [{ txid: made.txid, index: vout, sats: r.w.record.expectedAmount }]
  r.w.raws.set(made.txid, raw)
}

describe('a Lightning payment through Boltz, carried by the runner', () => {
  it('locks the coins on the paying tab, watches the swap and ends paid when the claim shows the preimage', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, {
      live: true,
      tick (n) {
        if (n === 1) mine(r)
        if (n === 2) {
          const raw = r.w.sent[0] ?? new Uint8Array()
          const lockup = readSignedBitcoinTransaction(raw)
          const vout = lockup?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? 0
          const claim = claimOf(r.w, lockup?.txid ?? '', vout)
          const id = readSpendingTransaction(claim)?.txid ?? ''
          r.w.word = 'invoice.paid'
          r.w.history = [lockup?.txid ?? '', id]
          r.w.raws.set(id, claim)
        }
      }
    })
    const begun = runner.begin(await planOf(r))
    expect(begun.ok).toBe(true)
    await runner.settled()
    if (begun.ok) {
      expect(await begun.outcome).toBe('paid')
      // The receipt of a Lightning payment is the preimage the claim showed, and only that.
      expect(await begun.preimage).toBe(bytesToHex(PREIMAGE))
    }
    expect(r.w.lockupSigns).toBe(1)
    expect(r.w.sent).toHaveLength(1)
    expect(r.w.refundSigns).toBe(0)
    expect(runner.view().items).toEqual([])
    expect(r.w.settled).toEqual([r.w.record.id])
    expect(bytesToHex(PREIMAGE)).toHaveLength(64)
  })

  it('leaves the refund due when the sheet is cancelled, shows it as waiting, and takes it up again on a request', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
    r.w.refundAnswer = 'cancel'
    const begun = runner.begin(await planOf(r))
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(runner.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.sent).toHaveLength(1)
    r.w.refundAnswer = 'sign'
    const id = begun.ok ? begun.id : ''
    expect(runner.askAgain(id)).toBe(true)
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.sent).toHaveLength(2)
    expect(r.w.refundSigns).toBe(2)
    expect(runner.problems()).toEqual([])
  })

  it('ends paid, and holds no slot, when Boltz claims after the refund became due and the person had not signed it', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) r.w.tip = TIMEOUT } })
    r.w.refundAnswer = 'cancel'
    const begun = runner.begin(await planOf(r))
    await runner.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    const lockup = readSignedBitcoinTransaction(r.w.sent[0] ?? new Uint8Array())
    const vout = lockup?.outputs.findIndex((output) => bytesToHex(output.script) === `5120${r.w.record.outputKey}`) ?? 0
    const claim = claimOf(r.w, lockup?.txid ?? '', vout)
    const claimId = readSpendingTransaction(claim)?.txid ?? ''
    r.w.history = [lockup?.txid ?? '', claimId]
    r.w.raws.set(claimId, claim)
    r.w.utxos = []
    expect(runner.askAgain(begun.ok ? begun.id : '')).toBe(true)
    await runner.settled()
    if (begun.ok) expect(await begun.outcome).toBe('paid')
    expect(runner.view().items).toEqual([])
    expect(runner.problems()).toEqual([])
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.settled).toEqual([r.w.record.id])
  })

  it('keeps a refund that no block has yet, asks nothing more of the person, and ends it when a block has it', async () => {
    const r = rig()
    const dir = dirOf()
    r.w.refundConfirmations = 0
    let refundId = ''
    const runner = runnerOver(r, dir, {
      live: true,
      tick (n) {
        if (n === 1) mine(r)
        if (n === 2) r.w.tip = TIMEOUT
        if (n === 5) { refundId = readSpendingTransaction(r.w.signedRefund ?? new Uint8Array())?.txid ?? ''; r.w.confirmations.set(refundId, 1) }
      }
    })
    runner.begin(await planOf(r))
    await runner.settled()
    expect(refundId).not.toBe('')
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.refundSigns).toBe(1)
    expect(r.w.sent.length).toBeGreaterThan(2)
  })

  it('carries a payment whose invoice was given in capitals, which the file reads back', async () => {
    const r = rig()
    const dir = dirOf()
    const runner = runnerOver(r, dir, { live: true, tick () {} })
    const plan = await planOf(r)
    const begun = runner.begin(confirmedPayment({ ...plan, details: [{ destination: INVOICE.toUpperCase() }] }))
    expect(begun.ok).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).payments[0].legs[0].destination).toBe(INVOICE)
    runner.stop()
  })

  it('asks a refund that is due at the next launch over the wallet\'s page, and stays refund-pending when that is declined', async () => {
    const r = rig()
    const dir = dirOf()
    const first = runnerOver(r, dir, { live: true, tick (n) { if (n === 1) mine(r); if (n === 2) { r.w.tip = TIMEOUT; first.stop() } } })
    first.begin(await planOf(r))
    await first.settled()
    expect(stored(dir).legs[0]?.state).toBe('confirming')

    const second = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'decline'
    second.resume()
    await second.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(r.w.refundPayers).toEqual([BACKGROUND])
    expect(r.w.lockupSigns).toBe(1)
    expect(second.problems()).toMatchObject([{ reason: 'waiting-refund' }])

    const closed = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'cancel'
    closed.resume()
    await closed.settled()
    expect(stored(dir).legs[0]?.state).toBe('refund-pending')
    expect(closed.problems()).toMatchObject([{ reason: 'waiting-refund' }])
    expect(r.w.refundPayers).toEqual([BACKGROUND, BACKGROUND])

    const third = runnerOver(r, dir, { live: false, tick () {} })
    r.w.refundAnswer = 'sign'
    third.resume()
    await third.settled()
    expect(stored(dir).legs[0]?.state).toBe('refunded')
    expect(r.w.refundPayers).toEqual([BACKGROUND, BACKGROUND, BACKGROUND])
    expect(hexToBytes(stored(dir).legs[0]?.held?.signedHex ?? '').length).toBeGreaterThan(0)
  })
})
